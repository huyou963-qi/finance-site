import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSecFundamentalVintages, listSecPeriodicFilings } from "./fundamentalVintages";
import { planQuarterlyWrite } from "./quarterlyWritePlan";
import { extractQuarterlyFundamentals, fetchSecCompanyFacts, type SecFactPoint } from "./secFundamentals";
import { isolateQuarterFacts } from "./secQuarterIntegrity";

const original = { end: "2020-09-30", filed: "2020-11-23", accn: "0001213900-20-000001", form: "10-Q" };
const later = { ...original, filed: "2021-11-15", accn: "0001213900-21-000002" };
const usd = (...points: SecFactPoint[]) => ({ units: { USD: points } });
const report = (cik = 9999999) => ({ cik, facts: { "us-gaap": {
  Assets: usd({ ...original, val: 466179 }),
  Liabilities: usd({ ...original, val: 446179 }),
  StockholdersEquity: usd({ ...original, val: 20000 }),
  NetIncomeLoss: usd({ ...original, start: "2020-07-10", val: -5000 }),
  Revenues: usd(),
  CashAndCashEquivalentsAtCarryingValue: usd({ ...original, val: 144584 }),
} } });

test("同一 CIK 壳公司与经营前身对比列冲突时，快照和历史回放都隔离该期", () => {
  const f = report();
  f.facts["us-gaap"].Revenues = usd({ ...later, start: "2020-07-01", val: 39006000 },
    { ...later, start: "2021-07-01", end: "2021-09-30", val: 42000000 });
  f.facts["us-gaap"].CashAndCashEquivalentsAtCarryingValue.units.USD.push({ ...later, val: 493047000 });
  assert.ok(isolateQuarterFacts(f, false).disputed.has(original.end));
  for (const rows of [extractQuarterlyFundamentals(f), buildSecFundamentalVintages(f)]) {
    assert.ok(rows.every(r => r.period !== "2020Q3"));
    assert.equal(rows.find(r => r.period === "2021Q3")?.revenue, 42000000);
  }
});

test("已确认存在主体争议的 SOFI 2020Q3 即使仅下载到壳公司一份平衡报表也不能写入", () => {
  assert.deepEqual(extractQuarterlyFundamentals(report(1818874)), []);
  assert.deepEqual(buildSecFundamentalVintages(report(1818874)), []);
});

test("申报代理编号不能充当 CIK，比较列和另一申报封面股本不能补进首报", async () => {
  const f = report();
  await assert.rejects(fetchSecCompanyFacts("1213900", { load: async () => f }), /CIK mismatch/);
  const facts = { ...f.facts,
    dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ ...later, end: "2020-10-20", val: 999999 }] } } },
    "us-gaap": { ...f.facts["us-gaap"], InventoryNet: usd({ ...later, val: 32000 }) },
  };
  const [row] = extractQuarterlyFundamentals({ ...f, facts });
  assert.equal(row!.quarterSource?.accession, original.accn);
  assert.equal(row!.lines?.inventory, undefined);
  assert.equal(row!.sharesOutstanding, null);
  assert.equal(row!.firstReportedAt, original.filed);
});

test("同一 accession 日期或表单冲突、同一份申报总额冲突均不能入库", () => {
  for (const change of [{ filed: later.filed }, { form: "10-Q/A" }, { val: 900000 }]) {
    const f = report();
    f.facts["us-gaap"].Assets.units.USD.push({ ...original, val: 466179, ...change });
    if (!("val" in change)) assert.deepEqual(listSecPeriodicFilings(f), []);
    assert.deepEqual(extractQuarterlyFundamentals(f), []);
    assert.deepEqual(buildSecFundamentalVintages(f), []);
  }
});

test("修订按独立申报日生效，原始版不被提前改写", () => {
  const f = report();
  for (const concept of Object.values(f.facts["us-gaap"])) {
    for (const point of [...concept.units.USD]) concept.units.USD.push({
      ...point, ...later, form: "10-Q/A", val: point.val === -5000 ? -4500 : point.val,
    });
  }
  const rows = buildSecFundamentalVintages(f);
  assert.deepEqual(rows.map(r => [r.firstReportedAt, r.netIncome]), [[original.filed, -5000], [later.filed, -4500]]);
  assert.equal(planQuarterlyWrite([rows[1]!], [rows[0]!]).rows[0]?.netIncome, -4500);
});

test("独立平衡的另一主体、残缺重导、提前披露和首次插入坏表均拒绝，正常季度照常通过", () => {
  const row = extractQuarterlyFundamentals(report())[0]!;
  const changed = { ...row, totalAssets: 900000, totalLiabilities: 880000 };
  for (const suspect of [changed, { ...row, netIncome: null }, { ...row, firstReportedAt: row.fiscalDate },
    { ...row, lines: { currentLiabilities: 5600000 } }, { ...row, sharesOutstanding: 0 }]) {
    for (const fill of [true, false]) {
      const plan = planQuarterlyWrite([suspect], [row], fill);
      assert.equal(plan.quarantined.length, 1);
      assert.equal(plan.rows.length, 0);
    }
  }
  assert.equal(planQuarterlyWrite([{ ...row, equity: -2000000 }], []).rows.length, 0);
  assert.equal(planQuarterlyWrite([row], []).rows.length, 1);
  assert.equal(planQuarterlyWrite([row], [row]).rows.length, 0);
});

test("核实的前身保留自己的原始 accession，不从继任者借入比较列", async () => {
  const prior = report(1364742);
  const now = { cik: 2012383, facts: { "us-gaap": { InventoryNet: usd({ ...later, val: 48 }) } } };
  const facts = await fetchSecCompanyFacts("2012383", { load: async cik => Number(cik) === now.cik ? now : prior });
  const [row] = extractQuarterlyFundamentals(facts);
  assert.equal(row!.quarterSource?.issuer, now.cik);
  assert.equal(row!.quarterSource?.cik, prior.cik);
  assert.equal(row!.lines?.inventory, undefined);
});
