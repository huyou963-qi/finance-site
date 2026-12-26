import { test } from "node:test";
import assert from "node:assert/strict";
import { planQuarterlyWrite, quarterlyWriteWindow, type StoredQuarter } from "./quarterlyWritePlan";
import type { SecQuarterlyFundamentals as Quarter } from "./secFundamentals";

function row(period: string, fiscalDate: string, revenue = 100): Quarter {
  return { period, fiscalDate, fiscalQuarter: 1, revenue, revenueYoY: null, grossMargin: null, opMargin: null, netIncome: 10,
    eps: null, epsYoY: null, ocf: 20, capex: 5, dividendsPaid: null, buybackPaid: null, totalAssets: null,
    totalLiabilities: null, equity: null, longTermDebt: null, cash: null, sharesOutstanding: null, firstReportedAt: "2025-05-01" };
}

test("首周错标链按实际日期重排，补齐新季度且不把旧金额复制到另一财季", () => {
  const old = [row("2025Q2", "2025-04-05", 10), row("2025Q3", "2025-07-05", 20), row("2025Q4", "2025-12-31", 40)];
  const incoming = [row("2025Q1", "2025-04-05", 999), row("2025Q2", "2025-07-05", 999), row("2025Q3", "2025-10-04", 30), row("2025Q4", "2025-12-31", 999)];
  const plan = planQuarterlyWrite(incoming, old, true);
  assert.deepEqual(plan.rows.map(r => [r.period, r.revenue]), [["2025Q1", 10], ["2025Q2", 20], ["2025Q3", 30]]);
  assert.equal(plan.relabelled.length, 2);
  assert.deepEqual(plan.obsolete, []); // 原key已被另一真实财季复用
});

test("跨年迁移保留实际财季；无新财季复用的遗留key才可移除", () => {
  const old = row("2026Q1", "2026-01-04", 25);
  const plan = planQuarterlyWrite([row("2025Q4", "2026-01-04", 99)], [old], true);
  assert.equal(plan.rows[0]?.revenue, 25);
  assert.equal(plan.rows[0]?.period, "2025Q4");
  assert.deepEqual(plan.obsolete, [{ period: "2026Q1", fiscalDate: "2026-01-04" }]);
});

test("迁移后EPS同比按修正季度重算，缺可比基线则清除旧错标同比", () => {
  const prior = { ...row("2024Q1", "2024-03-30"), eps: 2 };
  const old = { ...row("2025Q2", "2025-04-05"), eps: 3, epsYoY: 99 };
  const plan = planQuarterlyWrite([], [prior, old], true);
  assert.equal(plan.rows.find(r => r.period === "2025Q1")?.epsYoY, 0.5);
  assert.equal(planQuarterlyWrite([], [old], true).rows[0]?.epsYoY, null);
});

test("正常日批仍接受非空重述，但缺失的源字段不能清空已入库补充事实", () => {
  const old = row("2025Q1", "2025-03-31", 100);
  const update = { ...old, revenue: 110, capex: null };
  const result = planQuarterlyWrite([update], [old]).rows[0]!;
  assert.equal(result.revenue, 110);
  assert.equal(result.capex, 5);
  assert.equal(planQuarterlyWrite([old], [old]).rows.length, 0);
});

test("只补空值按真实财季保留非空金额并重新锚定财季编号", () => {
  const old = { ...row("2025Q3", "2025-08-16", 100), capex: null };
  const fresh = { ...old, revenue: 999, capex: 9, fiscalQuarter: 2, firstReportedAt: "2026-01-01" };
  const result = planQuarterlyWrite([fresh], [old], true).rows[0]!;
  assert.equal(result.revenue, 100);
  assert.equal(result.capex, 9);
  assert.equal(result.fiscalQuarter, 2);
  assert.equal(result.firstReportedAt, "2026-01-01");
});

test("迁移落点有另一实际财季或不明日期时拒绝，避免覆盖已有事实", () => {
  const moved = row("2025Q2", "2025-04-05", 10);
  assert.throws(() => planQuarterlyWrite([], [moved, row("2025Q1", "2025-03-31", 20)], true), /冲突/);
  assert.throws(() => planQuarterlyWrite([], [moved, { ...row("2025Q1", "2025-03-31"), fiscalDate: null }], true), /缺少真实财季/);
});

test("同一实际财季重复key合并补充字段，删除副本不会导致金额重复计数", () => {
  const correct = { ...row("2025Q1", "2025-04-05", 10), capex: null };
  const legacy = row("2025Q2", "2025-04-05", 10);
  const plan = planQuarterlyWrite([correct], [legacy, correct], true);
  assert.equal(plan.rows[0]?.revenue, 10);
  assert.equal(plan.rows[0]?.capex, 5);
  assert.equal(plan.obsolete.length, 1);
  assert.throws(() => planQuarterlyWrite([correct], [{ ...legacy, revenue: 11 }, correct], true), /副本金额冲突/);
});

test("普通不同季末冲突在只补模式保留原记录；数据库Date与ISO日期一致", () => {
  const old: StoredQuarter = { ...row("2025Q1", "2025-03-30", 10), fiscalDate: new Date("2025-03-30T00:00:00Z") };
  const plan = planQuarterlyWrite([row("2025Q1", "2025-03-31", 20)], [old], true);
  assert.deepEqual(plan.rows, []);
  assert.deepEqual(plan.skipped, ["2025Q1"]);
  assert.throws(() => quarterlyWriteWindow(Array.from({ length: 81 }, () => row("2025Q1", "2025-03-31"))), /1–80/);
  assert.throws(() => quarterlyWriteWindow([row("2025Q1", "2025-03-31"), row("2025Q1", "2025-03-31")] ), /重复/);
});

test("普通重导时允许用 null 清除旧脏 EPS、利润率与负总负债，同时保留已补充现金流", () => {
  const old = {
    ...row("2025Q1", "2025-03-31", -100),
    eps: -60,
    grossMargin: 0.4,
    opMargin: 3.2,
    totalLiabilities: -500,
    capex: 9,
  };
  const clean = {
    ...row("2025Q1", "2025-03-31", -100),
    eps: null,
    grossMargin: null,
    opMargin: null,
    totalLiabilities: null,
    capex: null, // 日批未返回补充 capex，仍应保留旧值 9
  };
  const result = planQuarterlyWrite([clean], [old], false).rows[0]!;
  assert.equal(result.eps, null);
  assert.equal(result.grossMargin, null);
  assert.equal(result.opMargin, null);
  assert.equal(result.totalLiabilities, null);
  assert.equal(result.capex, 9);
});

test("普通重导时允许用 null 清除零资产、超资产现金与小于流动负债的局部负债", () => {
  const old = {
    ...row("2025Q2", "2025-06-30", 100),
    totalAssets: 0,
    cash: 500_000_000,
    totalLiabilities: 1_800_000,
  };
  const cleanZeroAssets = {
    ...row("2025Q2", "2025-06-30", 100),
    totalAssets: null,
    cash: null,
    totalLiabilities: null,
    lines: { currentLiabilities: 331_600_000 },
  };
  const r1 = planQuarterlyWrite([cleanZeroAssets], [old], false).rows[0]!;
  assert.equal(r1.totalAssets, null);
  assert.equal(r1.totalLiabilities, null);

  const oldCash = { ...row("2025Q3", "2025-09-30", 100), totalAssets: 6_197_000, cash: 205_925_000 };
  const cleanCash = { ...row("2025Q3", "2025-09-30", 100), totalAssets: 6_197_000, cash: null };
  const r2 = planQuarterlyWrite([cleanCash], [oldCash], false).rows[0]!;
  assert.equal(r2.cash, null);
});

test("a refresh cannot drop independently reported mezzanine equity and break the identity", () => {
  const prior = { ...row("2025Q1", "2025-03-31"), totalAssets: 500, totalLiabilities: 20,
    equity: -120, lines: { temporaryEquity: 600, currentAssets: 400 } };
  const bad = { ...prior, revenue: 105, totalAssets: 510, lines: { currentAssets: 450, incomeTax: 3 } };
  const result = planQuarterlyWrite([bad], [prior]).rows[0]!;
  assert.equal(result.totalAssets, 500);
  assert.deepEqual(result.lines, { temporaryEquity: 600, currentAssets: 400, incomeTax: 3 });
  assert.equal(result.revenue, 105);
  const revision = { ...bad, equity: 490 };
  assert.equal(planQuarterlyWrite([revision], [prior]).rows[0]!.totalAssets, 510);
});

test("refreshExisting：同主体核心锚点通过时补齐债务/科目、纠正旧股本与误推迟首报日并保留离线 capex；跨主体冲突则拦截", () => {
  const qs = { issuer: 93410, cik: 93410, accession: "0000093410-25-000010", filed: "2025-05-08", form: "10-Q", end: "2025-03-31" };
  const old = {
    ...row("2025Q1", "2025-03-31", 46_000_000_000),
    firstReportedAt: "2026-05-07", // 旧版被 comparative latestFiledAt 误推迟 1 年
    totalAssets: 260_000_000_000,
    totalLiabilities: 100_000_000_000,
    equity: 160_000_000_000,
    longTermDebt: null,
    capex: 3_900_000_000, // 已补充的现金流 capex
    sharesOutstanding: 2_442_676_580, // 旧版误入库的 Issued
    lines: { pretaxIncome: 5_500_000_000 },
  };
  const incoming = {
    ...row("2025Q1", "2025-03-31", 46_000_000_000),
    firstReportedAt: "2025-05-08",
    quarterSource: qs,
    totalAssets: 260_000_000_000,
    totalLiabilities: 100_000_000_000,
    equity: 160_000_000_000,
    longTermDebt: 32_800_000_000,
    capex: null, // 源端缺 capex 时保留旧库已补充值
    sharesOutstanding: 1_746_000_000,
    lines: { pretaxIncome: 5_500_000_000, interestExpense: 210_000_000, depreciationAmortization: 4_120_000_000 },
  };
  const plan = planQuarterlyWrite([incoming], [old], { refreshExisting: true });
  assert.equal(plan.quarantined.length, 0);
  assert.equal(plan.rows.length, 1);
  const updated = plan.rows[0]!;
  assert.equal(updated.longTermDebt, 32_800_000_000);
  assert.equal(updated.sharesOutstanding, 1_746_000_000);
  assert.equal(updated.capex, 3_900_000_000);
  assert.equal(updated.firstReportedAt, "2025-05-08");
  assert.equal(updated.lines?.interestExpense, 210_000_000);

  // 跨主体冲突（如 SPAC 壳公司 vs 经营前身）：总资产与营收不匹配，必须拦截
  const otherEntity = {
    ...incoming,
    revenue: 10_000,
    totalAssets: 500_000,
    totalLiabilities: 200_000,
    equity: 300_000,
    longTermDebt: 50_000,
  };
  const blocked = planQuarterlyWrite([otherEntity], [old], { refreshExisting: true });
  assert.equal(blocked.rows.length, 0);
  assert.equal(blocked.quarantined[0]?.reason, "refresh-identity-mismatch");
});
