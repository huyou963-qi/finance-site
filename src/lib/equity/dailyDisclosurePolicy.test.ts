import test from "node:test";
import assert from "node:assert/strict";
import {
  accessionFilingCik, companyFactsCikCandidates, disclosureDays, parseSecDailyIndex, financialVersionReady,
  isNonFinancialAmendment, isSecMissingIndexError,
} from "./dailyDisclosurePolicy";
import { fetchSecDailyIndex, parseSecReleaseAttachments } from "./secEdgar";

test("default range ends on the previous Eastern date, including UTC/Eastern midnight and DST", () => {
  assert.deepEqual(disclosureDays(new Date("2026-10-25T02:00:00Z"), 2), ["2026-10-22", "2026-10-23"]);
  assert.deepEqual(disclosureDays(new Date("2026-11-02T12:00:00Z"), 2), ["2026-10-31", "2026-11-01"]);
  assert.deepEqual(disclosureDays(new Date("2026-01-02T12:00:00Z"), 2), ["2025-12-31", "2026-01-01"]);
  assert.throws(() => disclosureDays(new Date("2026-10-25T12:00:00Z"), 1, "2026-02-30"));
  assert.throws(() => disclosureDays(new Date("2026-10-25T12:00:00Z"), 1, "2026-10-25"));
  assert.throws(() => disclosureDays(new Date(), 1000));
});

test("daily master index handles amendments, filters unrelated forms and fails on malformed target rows", () => {
  assert.equal(parseSecDailyIndex("CIK|Company Name|Form Type|Date Filed|File Name\n320193|Apple|8-K|20261023|edgar/data/320193/0000320193-26-000001.txt")[0].filedAt, "2026-10-23");
  const header = "CIK|Company Name|Form Type|Date Filed|Filename\r\n";
  assert.deepEqual(parseSecDailyIndex(header +
    "320193|Apple Inc.|10-Q/A|2026-10-23|edgar/data/320193/0000320193-26-000001.txt\r\n" +
    "320193|Apple Inc.|4|2026-10-23|edgar/data/320193/0000320193-26-000002.txt\r\n"),
    [{ cik: "0000320193", form: "10-Q/A", filedAt: "2026-10-23", accession: "0000320193-26-000001" }]);
  assert.throws(() => parseSecDailyIndex("<html>access denied</html>"));
  assert.throws(() => parseSecDailyIndex(header + "320193|Apple|10-Q|2026-10-23|bad.txt"));
});

test("a successful download containing only older financial versions cannot complete the new filing", () => {
  assert.equal(financialVersionReady("new", [{ accession: "old", revenue: 100, eps: 1 }]), false);
  assert.equal(financialVersionReady("new", [{ accession: "new", revenue: null, eps: null }]), false);
  assert.equal(financialVersionReady("new", [{ accession: "new", revenue: null, eps: null, netIncome: null }]), false);
  assert.equal(financialVersionReady("new", [{ accession: "new", revenue: 0, eps: 0 }]), true);
  assert.equal(financialVersionReady("new", [{ accession: "new", revenue: null, eps: null, netIncome: -1 }]), true);
  assert.equal(financialVersionReady("new", [{ accession: "new", revenue: 100, eps: 1, fiscalDate: "2026-06-30" }], "2026-09-30"), false);
  assert.equal(accessionFilingCik("0000065984-26-000325"), "0000065984");
  assert.throws(() => accessionFilingCik("bad"));
  assert.deepEqual(companyFactsCikCandidates("0000071508", "0000065984-26-000325"), ["0000071508", "0000065984"]);
  assert.deepEqual(companyFactsCikCandidates("0002017950", "0001493152-26-047784"), ["0002017950", "0001493152"]);
  assert.deepEqual(companyFactsCikCandidates("0000320193", "0000320193-20-000001"), ["0000320193"]);
});

test("a forbidden daily index uses only the requested day from the official quarter archive", async (t) => {
  const archive = [
    "CIK|Company Name|Form Type|Date Filed|Filename",
    "320193|Apple Inc.|8-K|2026-12-08|edgar/data/320193/0000320193-26-000001.txt",
    "320193|Apple Inc.|10-Q|20261209|edgar/data/320193/0000320193-26-000002.txt",
  ].join("\n");
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) =>
    url.includes("/full-index/") ? new Response(archive) : new Response("", { status: 403 }));
  assert.deepEqual(await fetchSecDailyIndex("2026-12-09"), [{
    cik: "0000320193", form: "10-Q", filedAt: "2026-12-09", accession: "0000320193-26-000002",
  }]);
  assert.deepEqual(await fetchSecDailyIndex("2026-12-08", new Set(["10-Q"])), []);
  await assert.rejects(fetchSecDailyIndex("2026-12-10"), /SEC HTTP 403/);
  assert.equal(fetch.mock.calls.filter(({ arguments: [url] }) => String(url).includes("/full-index/")).length, 1);
});

test("earnings attachments retain evidence links and readable text, excluding scripts and unsafe filenames", () => {
  const document = (type: string, filename: string, body: string) =>
    `<DOCUMENT>\n<TYPE>${type}\n<FILENAME>${filename}\n<TEXT>${body}</TEXT>\n</DOCUMENT>`;
  const attachments = parseSecReleaseAttachments(
    document("8-K", "report.htm", "Main filing") +
    document("EX-99.1", "earnings.htm", "<p>Revenue &amp; growth</p><script>secret()</script><p>Next quarter</p>") +
    document("EX-99.2", "../../evil.htm", "unsafe"), "0000320193", "0000320193-26-000001");
  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].url, "https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/earnings.htm");
  assert.match(attachments[0].text, /Revenue & growth\nNext quarter/);
  assert.doesNotMatch(attachments[0].text, /secret|<script>/);
});

test("earnings attachment retains outlook beyond the legacy 20k boundary", () => {
  const source = `<DOCUMENT>\n<TYPE>EX-99.1\n<FILENAME>earnings.htm\n<TEXT><p>${"Historical financial results. ".repeat(900)}</p><h2>Q3 FY2027 Outlook</h2><p>Revenue is expected to be $30 billion.</p></TEXT>\n</DOCUMENT>`;
  const [attachment] = parseSecReleaseAttachments(source, "0000320193", "0000320193-26-000001");
  assert.ok(attachment.text.length > 20_000);
  assert.match(attachment.text, /Q3 FY2027 Outlook/);
});

test("isSecMissingIndexError exempts 404 and holiday/isolated 403 but keeps site-wide 403 and 500 as failures", () => {
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 404"), "2026-12-28", false), true);
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 403"), "2026-12-25", false), true);
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 403"), "2026-12-24", false), true);
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 403"), "2026-12-28", true), true);
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 403"), "2026-12-28", false), false);
  assert.equal(isSecMissingIndexError(new Error("SEC HTTP 500"), "2026-12-25", true), false);
});

test("isNonFinancialAmendment detects confirmed 10-K/A or 10-Q/A with zero us-gaap monetary facts", () => {
  const accn = "0001437749-26-040572";
  const deiOnly = {
    facts: {
      dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ accn }] } } },
      "us-gaap": { Revenues: { units: { USD: [{ accn: "0001437749-26-000001" }] } } },
    },
  };
  assert.equal(isNonFinancialAmendment(deiOnly, accn, "10-K/A"), true);
  assert.equal(isNonFinancialAmendment(deiOnly, accn, "10-Q/A"), true);
  assert.equal(isNonFinancialAmendment(deiOnly, accn, "10-K"), false);
  assert.equal(isNonFinancialAmendment({ facts: { dei: {}, "us-gaap": {} } }, accn, "10-K/A"), false);
  assert.equal(
    isNonFinancialAmendment({ facts: { "us-gaap": {} }, secFilingInstanceSources: { [accn]: {} } }, accn, "10-K/A"),
    true,
  );
  const withGaap = {
    facts: {
      dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ accn }] } } },
      "us-gaap": { NetIncomeLoss: { units: { USD: [{ accn }] } } },
    },
  };
  assert.equal(isNonFinancialAmendment(withGaap, accn, "10-K/A"), false);
});
