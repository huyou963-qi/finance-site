import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyPortfolioHealth,
  diffPortfoliosQoQ,
  expectedPrevQuarterEnd,
  isAdjacentQuarter,
  reconcileStockHoldersQoQ,
  resolveEffectivePortfolio,
  selectEffectiveFilings,
  splitFactorBetweenPeriods,
  type FilingHeaderInput,
  type HoldingItemInput,
  type StockFilerHoldingInput,
  type ValidFilerPeriodMeta,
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

describe("季度连续性、空解析隔离与个股跨季股东对账（P0/P2 核心口径）", () => {
  it("expectedPrevQuarterEnd 与 isAdjacentQuarter 准确识别连续季度与跨季断档", () => {
    assert.equal(expectedPrevQuarterEnd("2026-09-30"), "2026-06-30");
    assert.equal(expectedPrevQuarterEnd("2026-03-31"), "2025-12-31");
    assert.equal(isAdjacentQuarter("2026-06-30", "2026-09-30"), true);
    assert.equal(isAdjacentQuarter("2025-12-31", "2026-03-31"), true);
    // Janus Henderson 缺失 2026-06-30：2026-03-31 → 2026-09-30 间隔 183 天，非相邻季
    assert.equal(isAdjacentQuarter("2026-03-31", "2026-09-30"), false);
  });

  it("classifyPortfolioHealth 隔离 NBIM 全表保密占位申报与非保密空解析申报", () => {
    const nbim = classifyPortfolioHealth({
      effectiveFilingCount: 1,
      officialTotalValue: 1_011_453_007_122,
      officialEntryTotal: 1490,
      isConfidentialOmitted: true,
      positiveHoldingCount: 0,
    });
    assert.equal(nbim.status, "confidential_placeholder");
    assert.equal(nbim.isQuarantined, true);
    assert.ok(nbim.warning);

    const broken = classifyPortfolioHealth({
      effectiveFilingCount: 1,
      officialTotalValue: 500_000_000,
      officialEntryTotal: 42,
      isConfidentialOmitted: false,
      positiveHoldingCount: 0,
    });
    assert.equal(broken.status, "empty_parse_anomaly");
    assert.equal(broken.isQuarantined, true);

    const ok = classifyPortfolioHealth({
      effectiveFilingCount: 1,
      officialTotalValue: 500_000_000,
      officialEntryTotal: 42,
      isConfidentialOmitted: false,
      positiveHoldingCount: 42,
    });
    assert.equal(ok.status, "ok");
    assert.equal(ok.isQuarantined, false);
  });

  it("reconcileStockHoldersQoQ：早鸟期未同步不判 sold、真清仓取当期 filedAt、缺季机构标 reappeared、主动汇总与净流入准确", () => {
    const mkH = (overrides: Partial<StockFilerHoldingInput> & { filerCik: string; shares: number; value: number }): StockFilerHoldingInput => ({
      canonicalName: `MGR ${overrides.filerCik}`,
      displayNameZh: null,
      displayNameEn: null,
      managerType: "active_long",
      isCurated: false,
      isFeatured: false,
      tableValueTotal: 100_000_000,
      filedAtIso: "2026-11-14",
      fromAmendment: false,
      primaryDocUrl: `https://sec.example/${overrides.filerCik}/q3`,
      ...overrides,
    });

    // Q2（上期）持仓
    const prevHoldings: StockFilerHoldingInput[] = [
      // 1) Greenhaven：Q2 持有，但 Q3 尚未同步 → 绝不能判 sold！
      mkH({ filerCik: "0000846222", shares: 2_000_000, value: 200_000_000, filedAtIso: "2026-08-14", primaryDocUrl: "https://sec.example/greenhaven/q2" }),
      // 2) 真清仓主动基金：Q2 持有 100,000 股，Q3 已有效申报但持仓为 0 → 真实 sold，且 filedAt 取 Q3 申报日！
      mkH({ filerCik: "0000000002", shares: 100_000, value: 10_000_000, filedAtIso: "2026-08-14", primaryDocUrl: "https://sec.example/seller/q2" }),
      // 3) 主动增持机构：Q2 100,000 → Q3 150,000 (+50,000)
      mkH({ filerCik: "0000000003", shares: 100_000, value: 10_000_000, filedAtIso: "2026-08-14" }),
      // 4) 被动巨头 Vanguard：Q2 500,000 → Q3 600,000 (+100,000)，计入 matched，但不计入 activeSummary
      mkH({ filerCik: "0002100119", managerType: "passive", shares: 500_000, value: 50_000_000, filedAtIso: "2026-08-14" }),
    ];

    // Q3（当期）持仓
    const curHoldings: StockFilerHoldingInput[] = [
      mkH({ filerCik: "0000000003", shares: 150_000, value: 18_000_000, filedAtIso: "2026-11-12" }),
      mkH({ filerCik: "0002100119", managerType: "passive", shares: 600_000, value: 72_000_000, filedAtIso: "2026-11-13" }),
      // 5) 真实新建仓主动基金：Q2 有有效申报（未持该股），Q3 买入 80,000 股
      mkH({ filerCik: "0000000005", managerType: "hedge_fund", shares: 80_000, value: 9_600_000, filedAtIso: "2026-11-14" }),
      // 6) Janus Henderson：Q2 缺报（不在 prevValidCiks），Q3 恢复出现 → 标 reappeared，不计入 new/matched/active 净买入！
      mkH({ filerCik: "0001274173", shares: 300_000, value: 36_000_000, filedAtIso: "2026-11-16" }),
    ];

    const curValidFilingsByCik = new Map<string, ValidFilerPeriodMeta>([
      ["0000000002", { filerCik: "0000000002", latestFiledAtIso: "2026-11-10", hasAmendment: false, primaryDocUrl: "https://sec.example/seller/q3", officialTotalValue: 80_000_000 }],
      ["0000000003", { filerCik: "0000000003", latestFiledAtIso: "2026-11-12", hasAmendment: false, primaryDocUrl: "https://sec.example/0000000003/q3", officialTotalValue: 100_000_000 }],
      ["0002100119", { filerCik: "0002100119", latestFiledAtIso: "2026-11-13", hasAmendment: false, primaryDocUrl: "https://sec.example/vanguard/q3", officialTotalValue: 500_000_000 }],
      ["0000000005", { filerCik: "0000000005", latestFiledAtIso: "2026-11-14", hasAmendment: false, primaryDocUrl: "https://sec.example/0000000005/q3", officialTotalValue: 100_000_000 }],
      ["0001274173", { filerCik: "0001274173", latestFiledAtIso: "2026-11-16", hasAmendment: false, primaryDocUrl: "https://sec.example/jh/q3", officialTotalValue: 200_000_000 }],
    ]);
    // 注意：0000846222 (Greenhaven) 不在 curValidFilingsByCik；0001274173 (Janus Henderson) 不在 prevValidCiks；0000000005 在 prevValidCiks（上期申报过但未持本股）
    const prevValidCiks = new Set<string>(["0000846222", "0000000002", "0000000003", "0002100119", "0000000005"]);

    const res = reconcileStockHoldersQoQ({
      prevPeriod: "2026-06-30",
      curHoldings,
      prevHoldings,
      curValidFilingsByCik,
      prevValidCiks,
      sfPrevToCur: 1,
      sfCurToNow: 1,
      sharesOutstanding: 10_000_000,
      coverageAdequate: false,
      periodClosePrice: 120,
    });

    // 1) Greenhaven 未同步 Q3 → 被排除出 holders，计入 unfiledPrevHolderCount
    assert.equal(res.holders.find((h) => h.filerCik === "0000846222"), undefined);
    assert.equal(res.matched.unfiledPrevHolderCount, 1);

    // 2) 真清仓基金 → action="sold", sharesDeltaPct=-1, filedAt 为 Q3 真实申报日 2026-11-10
    const seller = res.holders.find((h) => h.filerCik === "0000000002")!;
    assert.equal(seller.action, "sold");
    assert.equal(seller.sharesDelta, -100_000);
    assert.equal(seller.sharesDeltaPct, -1);
    assert.equal(seller.filedAt, "2026-11-10");
    assert.equal(seller.primaryDocUrl, "https://sec.example/seller/q3");

    // 3) Janus Henderson 上期缺失 → action="reappeared", sharesDelta=null, 不计入 new
    const jh = res.holders.find((h) => h.filerCik === "0001274173")!;
    assert.equal(jh.action, "reappeared");
    assert.equal(jh.sharesDelta, null);
    assert.equal(jh.prevSharesAdjusted, null);
    assert.equal(res.matched.reappearedHolderCount, 1);

    // 4) 真实新建仓 → action="new"
    const buyer = res.holders.find((h) => h.filerCik === "0000000005")!;
    assert.equal(buyer.action, "new");
    assert.equal(buyer.sharesDelta, 80_000);

    // 5) 同机构匹配汇总（含被动：#2 -100k, #3 +50k, Vanguard +100k, #5 +80k → prev=700k, cur=830k, net=+130k）
    assert.equal(res.matched.matchedFilerCount, 4);
    assert.equal(res.matched.matchedPrevShares, 700_000);
    assert.equal(res.matched.matchedCurShares, 830_000);
    assert.equal(res.matched.matchedNetSharesDelta, 130_000);
    assert.ok(Math.abs((res.matched.matchedNetSharesDeltaPct ?? 0) - 130_000 / 700_000) < 1e-9);

    // 6) 主动机构汇总（排除 Vanguard 与 reappeared Janus Henderson：#2 -100k, #3 +50k, #5 +80k → net=+30k，2 买 vs 1 卖，净流入 +$3.6M）
    assert.equal(res.activeSummary.activeHolderCount, 3); // 当期持仓主动机构：#3, #5, Janus Henderson
    assert.equal(res.activeSummary.matchedActiveFilerCount, 3); // 匹配主动机构：#2, #3, #5
    assert.equal(res.activeSummary.buyersCount, 2); // #3 add + #5 new
    assert.equal(res.activeSummary.sellersCount, 1); // #2 sold
    assert.equal(res.activeSummary.newBuyers, 1);
    assert.equal(res.activeSummary.addBuyers, 1);
    assert.equal(res.activeSummary.soldSellers, 1);
    assert.equal(res.activeSummary.netSharesDelta, 30_000);
    assert.ok(Math.abs((res.activeSummary.netSharesDeltaPct ?? 0) - 30_000 / 200_000) < 1e-9);
    assert.equal(res.activeSummary.estimatedNetFlowUsd, 30_000 * 120);
  });
});
