import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  diffPortfoliosQoQ,
  resolveEffectivePortfolio,
  selectEffectiveFilings,
  splitFactorBetweenPeriods,
  type FilingHeaderInput,
  type HoldingItemInput,
} from "./effectivePortfolio";

function mkFiling(overrides: Partial<FilingHeaderInput> & { accession: string; filedAtIso: string }): FilingHeaderInput {
  return {
    filerCik: "0001067983",
    filerName: "BERKSHIRE HATHAWAY INC",
    periodEndIso: "2024-09-30",
    submissionType: "13F-HR",
    isAmendment: false,
    amendmentType: null,
    amendmentNo: null,
    isConfidentialOmitted: false,
    tableEntryTotal: 2,
    tableValueTotal: 1_000_000,
    ...overrides,
  };
}

describe("selectEffectiveFilings & resolveEffectivePortfolio（修正报与 PIT 语义）", () => {
  it("普通 13F-HR 正常计算官方总市值分母、真实权重与 CR10", () => {
    const f1 = mkFiling({ accession: "acc-1", filedAtIso: "2024-11-14", tableValueTotal: 2_000_000, tableEntryTotal: 3 });
    const holdings: HoldingItemInput[] = [
      { accession: "acc-1", cusip: "037833100", putCall: "", symbol: "AAPL", shares: 5000, value: 1_000_000, filedAtIso: "2024-11-14" },
      { accession: "acc-1", cusip: "02079K305", putCall: "", symbol: "GOOGL", shares: 2000, value: 500_000, filedAtIso: "2024-11-14" },
      { accession: "acc-1", cusip: "037833100", putCall: "CALL", symbol: "AAPL", shares: 1000, value: 100_000, filedAtIso: "2024-11-14" },
    ];
    const p = resolveEffectivePortfolio("0001067983", "2024-09-30", [f1], holdings);
    assert.equal(p.totalValueBasis, "official_summary");
    assert.equal(p.totalValue, 2_000_000);
    assert.equal(p.holdingsValueSum, 1_600_000);
    assert.equal(p.coverageRatio, 0.8);
    assert.equal(p.stockCount, 2);
    assert.equal(p.optionCount, 1);
    assert.equal(p.holdings[0]!.weight, 0.5); // 1M / 2M，不是 1M / 1.6M
    assert.equal(p.cr10, 0.75); // 仅正股：(1M + 0.5M) / 2M
  });

  it("NEW HOLDINGS（保密持仓事后解密）追加合并到原报，绝不覆盖原报", () => {
    const orig = mkFiling({
      accession: "acc-orig",
      filedAtIso: "2024-11-14",
      isConfidentialOmitted: true,
      tableEntryTotal: 1,
      tableValueTotal: 1_000_000,
    });
    const newHoldings = mkFiling({
      accession: "acc-add",
      filedAtIso: "2025-02-14",
      submissionType: "13F-HR/A",
      isAmendment: true,
      amendmentType: "NEW HOLDINGS",
      amendmentNo: 1,
      isConfidentialOmitted: false,
      tableEntryTotal: 1,
      tableValueTotal: 300_000,
    });
    const holdings: HoldingItemInput[] = [
      { accession: "acc-orig", cusip: "037833100", putCall: "", symbol: "AAPL", shares: 5000, value: 1_000_000, filedAtIso: "2024-11-14" },
      { accession: "acc-add", cusip: "171232101", putCall: "", symbol: "CB", shares: 1000, value: 300_000, filedAtIso: "2025-02-14" },
    ];

    // 1) 研究视图（不传 asOf）：看到完整合并后的 2 只持仓，且解密行带 fromAmendment=true
    const full = resolveEffectivePortfolio("0001067983", "2024-09-30", [orig, newHoldings], holdings);
    assert.equal(full.selection.effectiveFilings.length, 2);
    assert.equal(full.totalValue, 1_300_000);
    assert.equal(full.holdings.length, 2);
    const cb = full.holdings.find((h) => h.symbol === "CB")!;
    assert.equal(cb.fromAmendment, true);
    assert.equal(cb.amendmentType, "NEW HOLDINGS");
    assert.equal(cb.filedAtIso, "2025-02-14");
    const aapl = full.holdings.find((h) => h.symbol === "AAPL")!;
    assert.equal(aapl.fromAmendment, false);

    // 2) PIT 视图（asOf = 2024-11-30）：严格截断，看不到次年 2 月才解密的 CB
    const pit = resolveEffectivePortfolio("0001067983", "2024-09-30", [orig, newHoldings], holdings, {
      asOf: "2024-11-30",
    });
    assert.equal(pit.selection.effectiveFilings.length, 1);
    assert.equal(pit.totalValue, 1_000_000);
    assert.equal(pit.holdings.length, 1);
    assert.equal(pit.holdings[0]!.symbol, "AAPL");
  });

  it("RESTATEMENT 整份替换原报，且其后出现的 NEW HOLDINGS 继续叠加在重述报之上", () => {
    const orig = mkFiling({ accession: "acc-1", filedAtIso: "2024-11-14", tableValueTotal: 1_000_000 });
    const restate = mkFiling({
      accession: "acc-2",
      filedAtIso: "2024-11-20",
      submissionType: "13F-HR/A",
      isAmendment: true,
      amendmentType: "RESTATEMENT",
      amendmentNo: 1,
      tableValueTotal: 900_000,
    });
    const addAfter = mkFiling({
      accession: "acc-3",
      filedAtIso: "2025-02-14",
      submissionType: "13F-HR/A",
      isAmendment: true,
      amendmentType: "NEW HOLDINGS",
      amendmentNo: 2,
      tableValueTotal: 100_000,
    });
    const holdings: HoldingItemInput[] = [
      { accession: "acc-1", cusip: "OLD000001", putCall: "", symbol: "OLD", shares: 100, value: 1_000_000, filedAtIso: "2024-11-14" },
      { accession: "acc-2", cusip: "NEW000002", putCall: "", symbol: "NEW", shares: 90, value: 900_000, filedAtIso: "2024-11-20" },
      { accession: "acc-3", cusip: "SEC000003", putCall: "", symbol: "SECRET", shares: 10, value: 100_000, filedAtIso: "2025-02-14" },
    ];
    const p = resolveEffectivePortfolio("0001067983", "2024-09-30", [orig, restate, addAfter], holdings);
    assert.equal(p.selection.baseFiling?.accession, "acc-2");
    assert.deepEqual(
      p.selection.additionFilings.map((f) => f.accession),
      ["acc-3"],
    );
    assert.equal(p.totalValue, 1_000_000);
    assert.deepEqual(
      p.holdings.map((h) => h.symbol),
      ["NEW", "SECRET"],
    );
  });

  it("忽略 13F-NT（无持仓通知书）", () => {
    const nt = mkFiling({ accession: "acc-nt", filedAtIso: "2024-11-14", submissionType: "13F-NT" });
    const sel = selectEffectiveFilings([nt]);
    assert.equal(sel.effectiveFilings.length, 0);
  });
});

describe("diffPortfoliosQoQ（跨季调仓对比与拆股归一）", () => {
  it("正确识别新建/加仓/不变/减仓/清仓，并消除 10:1 拆股造成的假加仓", () => {
    const prev = resolveEffectivePortfolio(
      "0001067983",
      "2024-03-31",
      [mkFiling({ accession: "p1", periodEndIso: "2024-03-31", filedAtIso: "2024-05-15", tableValueTotal: 1_000_000 })],
      [
        // NVDA 在 2024-06-10 发生 10 拆 1：上期 1,000 股 → 本期 10,000 股，实际应判为 unchanged！
        { accession: "p1", cusip: "67066G104", putCall: "", symbol: "NVDA", shares: 1_000, value: 400_000, filedAtIso: "2024-05-15" },
        // AAPL 加仓 20%
        { accession: "p1", cusip: "037833100", putCall: "", symbol: "AAPL", shares: 1_000, value: 300_000, filedAtIso: "2024-05-15" },
        // MSFT 减仓 50%
        { accession: "p1", cusip: "594918104", putCall: "", symbol: "MSFT", shares: 400, value: 200_000, filedAtIso: "2024-05-15" },
        // META 清仓
        { accession: "p1", cusip: "30303M102", putCall: "", symbol: "META", shares: 200, value: 100_000, filedAtIso: "2024-05-15" },
      ],
    );

    const cur = resolveEffectivePortfolio(
      "0001067983",
      "2024-06-30",
      [mkFiling({ accession: "c1", periodEndIso: "2024-06-30", filedAtIso: "2024-08-14", tableValueTotal: 1_100_000 })],
      [
        { accession: "c1", cusip: "67066G104", putCall: "", symbol: "NVDA", shares: 10_000, value: 500_000, filedAtIso: "2024-08-14" },
        { accession: "c1", cusip: "037833100", putCall: "", symbol: "AAPL", shares: 1_200, value: 360_000, filedAtIso: "2024-08-14" },
        { accession: "c1", cusip: "594918104", putCall: "", symbol: "MSFT", shares: 200, value: 100_000, filedAtIso: "2024-08-14" },
        // GOOGL 新建仓
        { accession: "c1", cusip: "02079K305", putCall: "", symbol: "GOOGL", shares: 800, value: 140_000, filedAtIso: "2024-08-14" },
      ],
    );

    const splits = new Map([["NVDA", [{ exIso: "2024-06-10", ratio: 10 }]]]);
    assert.equal(splitFactorBetweenPeriods(splits.get("NVDA"), "2024-03-31", "2024-06-30"), 10);

    const diff = diffPortfoliosQoQ(cur, prev, splits);
    assert.deepEqual(diff.counts, {
      newCount: 1,
      addCount: 1,
      unchangedCount: 1,
      trimCount: 1,
      soldCount: 1,
    });

    const nvda = diff.rows.find((r) => r.symbol === "NVDA")!;
    assert.equal(nvda.action, "unchanged");
    assert.equal(nvda.splitFactorApplied, 10);
    assert.equal(nvda.prevSharesAdjusted, 10_000);
    assert.equal(nvda.sharesDelta, 0);

    const aapl = diff.rows.find((r) => r.symbol === "AAPL")!;
    assert.equal(aapl.action, "add");
    assert.ok(Math.abs((aapl.sharesDeltaPct ?? 0) - 0.2) < 1e-9);

    const msft = diff.rows.find((r) => r.symbol === "MSFT")!;
    assert.equal(msft.action, "trim");
    assert.ok(Math.abs((msft.sharesDeltaPct ?? 0) - -0.5) < 1e-9);

    const meta = diff.rows.find((r) => r.symbol === "META")!;
    assert.equal(meta.action, "sold");
    assert.equal(meta.sharesDeltaPct, -1);

    const googl = diff.rows.find((r) => r.symbol === "GOOGL")!;
    assert.equal(googl.action, "new");
    assert.equal(googl.sharesDeltaPct, null);
  });
});
