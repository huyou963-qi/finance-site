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

test("filingIndex 锚定主表期末，不被次年 1 月期后事项附注把原生 10-K 降格为非原生", () => {
  const f10k23 = { accn: "0000313927-24-000010", filed: "2024-02-15", form: "10-K" };
  const f10k24 = { accn: "0000313927-25-000012", filed: "2025-02-13", form: "10-K" };
  const f10q23 = { accn: "0000313927-23-000009", filed: "2023-11-01", form: "10-Q" };
  const f = {
    cik: 313927,
    facts: {
      "us-gaap": {
        Assets: usd(
          { ...f10q23, end: "2023-09-30", val: 8_000_000_000 },
          { ...f10k23, end: "2023-12-31", val: 8_200_000_000 },
          { ...f10k24, end: "2023-12-31", val: 8_200_000_000 },
          { ...f10k24, end: "2024-12-31", val: 8_500_000_000 },
        ),
        Revenues: usd(
          { ...f10q23, start: "2023-01-01", end: "2023-09-30", val: 4_500_000_000 },
          { ...f10k23, start: "2023-01-01", end: "2023-12-31", val: 6_000_000_000 },
          { ...f10k24, start: "2023-01-01", end: "2023-12-31", val: 6_000_000_000 },
          { ...f10k24, start: "2024-01-01", end: "2024-12-31", val: 6_400_000_000 },
        ),
        // 2023 10-K 附注含 2024-01-31 期后事项，不应把 2023 10-K 的 f.end 拉到 2024-01-31
        PaymentsToAcquireBusinessesNetOfCashAcquired: usd(
          { ...f10k23, start: "2024-01-01", end: "2024-01-31", val: 50_000_000 },
        ),
      },
    },
  };
  const iso = isolateQuarterFacts(f, false);
  assert.equal(iso.sources.get("2023-12-31")?.accession, f10k23.accn);
  assert.equal(iso.sources.get("2023-12-31")?.filed, "2024-02-15");
  const rows = extractQuarterlyFundamentals(f);
  const q4 = rows.find(r => r.period === "2023Q4")!;
  assert.equal(q4.firstReportedAt, "2024-02-15");
  assert.equal(q4.revenue, 1_500_000_000);
});

test("隔离后通过只读对比列等价校验完成换 tag 历史拼接，且输出值仍严格来自各自原生申报", () => {
  const q1 = { accn: "0001166691-23-000010", filed: "2023-04-28", form: "10-Q" };
  const q2 = { accn: "0001166691-23-000020", filed: "2023-07-28", form: "10-Q" };
  const q3 = { accn: "0001166691-24-000010", filed: "2024-04-26", form: "10-Q" };
  const q4 = { accn: "0001166691-24-000020", filed: "2024-07-26", form: "10-Q" };
  const f = {
    cik: 1166691,
    facts: {
      "us-gaap": {
        Revenues: usd(
          { ...q1, start: "2023-01-01", end: "2023-03-31", val: 30_000_000_000 },
          { ...q2, start: "2023-04-01", end: "2023-06-30", val: 31_000_000_000 },
        ),
        RevenueFromContractWithCustomerExcludingAssessedTax: usd(
          // 2024 10-Q 对比列证明新旧营收标签完全同口径
          { ...q3, start: "2023-01-01", end: "2023-03-31", val: 30_000_000_000 },
          { ...q3, start: "2024-01-01", end: "2024-03-31", val: 30_500_000_000 },
          { ...q4, start: "2023-04-01", end: "2023-06-30", val: 31_000_000_000 },
          { ...q4, start: "2024-04-01", end: "2024-06-30", val: 31_200_000_000 },
        ),
      },
    },
  };
  const rows = extractQuarterlyFundamentals(f);
  assert.deepEqual(rows.map(r => [r.period, r.revenue, r.quarterSource?.accession]), [
    ["2023Q1", 30_000_000_000, q1.accn],
    ["2023Q2", 31_000_000_000, q2.accn],
    ["2024Q1", 30_500_000_000, q3.accn],
    ["2024Q2", 31_200_000_000, q4.accn],
  ]);
});
