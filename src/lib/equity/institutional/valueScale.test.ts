import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectAccessionValueScale,
  normalizeSingleStockHoldingValue,
  resolveSummaryValueScale,
} from "./valueScale";

describe("detectAccessionValueScale（SEC XML $1 vs $1,000 千倍单位归一化）", () => {
  it("检出 2023 年后仍按千元填报的机构（如 T. Rowe Price / SG Americas），同步修正 holdings 与 tableValueTotal", () => {
    const closeBySymbol = new Map<string, number>([
      ["AAPL", 289.36],
      ["MSFT", 373.02],
      ["NVDA", 200.09],
      ["TOL", 164.75],
      ["RKT", 15.75],
    ]);
    const holdings = [
      { symbol: "AAPL", putCall: "" as const, shares: 159_811_362, value: 46_243_017 },
      { symbol: "MSFT", putCall: "" as const, shares: 87_287_163, value: 32_559_858 },
      { symbol: "NVDA", putCall: "" as const, shares: 369_829_781, value: 73_999_242 },
      { symbol: "TOL", putCall: "" as const, shares: 1_894_554, value: 312_129 },
      { symbol: "RKT", putCall: "" as const, shares: 55_269_619, value: 870_498 },
      // 期权行不参与股价比例校验
      { symbol: "AAPL", putCall: "CALL" as const, shares: 100_000, value: 500 },
    ];
    const det = detectAccessionValueScale(holdings, closeBySymbol, {
      tableValueTotal: 200_000_000, // 同为千元口径（hSum ≈ 154M）
    });
    assert.equal(det.holdingScale, 1000);
    assert.equal(det.summaryScale, 1000);
    assert.equal(det.matchedCount, 5);
    assert.ok(det.medianRatio != null && Math.abs(det.medianRatio - 0.001) < 1e-4);
  });

  it("若仅 infotable 按千元填报而 summaryPage 已按美元填报，则只修正 holdingScale、不重复放大 summaryScale", () => {
    const closeBySymbol = new Map<string, number>([
      ["AAPL", 200],
      ["MSFT", 400],
      ["NVDA", 100],
    ]);
    const holdings = [
      { symbol: "AAPL", putCall: "" as const, shares: 1_000_000, value: 200_000 },
      { symbol: "MSFT", putCall: "" as const, shares: 500_000, value: 200_000 },
      { symbol: "NVDA", putCall: "" as const, shares: 1_000_000, value: 100_000 },
    ];
    const det = detectAccessionValueScale(holdings, closeBySymbol, {
      tableValueTotal: 550_000_000, // summaryPage 已是真实美元（$550M vs 原始 sum $500K）
    });
    assert.equal(det.holdingScale, 1000);
    assert.equal(det.summaryScale, 1);
  });

  it("检出多乘 1,000 倍的申报（如 PeakShares med=1000）并按 0.001 归一", () => {
    const closeBySymbol = new Map<string, number>([
      ["AAPL", 200],
      ["MSFT", 400],
      ["NVDA", 100],
    ]);
    const holdings = [
      { symbol: "AAPL", putCall: "" as const, shares: 10_000, value: 2_000_000_000 },
      { symbol: "MSFT", putCall: "" as const, shares: 5_000, value: 2_000_000_000 },
      { symbol: "NVDA", putCall: "" as const, shares: 10_000, value: 1_000_000_000 },
    ];
    const det = detectAccessionValueScale(holdings, closeBySymbol, {
      tableValueTotal: 5_500_000_000,
    });
    assert.equal(det.holdingScale, 0.001);
    assert.equal(det.summaryScale, 0.001);
  });

  it("拆股前历史季（NVDA 10:1 拆股前）按 splitFactorToNow 对齐收盘价，不误伤正常美元申报且准确识别千元错报", () => {
    // 2024-03-31：NVDA 拆股调整后收盘价 $90，拆股前原始价 $900，sf=10
    const closeBySymbol = new Map<string, number>([["NVDA", 90]]);
    const splitFactorBySymbol = new Map<string, number>([["NVDA", 10]]);

    // 正常美元申报：1,000 股 × $900 = $900,000 → ratio = 900,000 / (1,000*10) / 90 = 1.0
    const normal = detectAccessionValueScale(
      [{ symbol: "NVDA", putCall: "", shares: 1_000, value: 900_000 }],
      closeBySymbol,
      { splitFactorBySymbol },
    );
    assert.equal(normal.holdingScale, 1);

    // 千元错报：1,000 股报成 $900 → ratio = 900 / (1,000*10) / 90 = 0.001 → ×1000
    const scaled = detectAccessionValueScale(
      [{ symbol: "NVDA", putCall: "", shares: 1_000, value: 900 }],
      closeBySymbol,
      { splitFactorBySymbol },
    );
    assert.equal(scaled.holdingScale, 1000);
  });

  it("normalizeSingleStockHoldingValue 读时修正 T. Rowe Price 持仓 TOL 且保持组合权重不变", () => {
    // T. Rowe Price 持 1,894,554 股 TOL，库内原值 $312,129（千元错报），tableValueTotal=$999,124,702（同为千元）
    const res = normalizeSingleStockHoldingValue(1_894_554, 312_129, 164.75, 1, 999_124_702);
    assert.equal(res.scaleApplied, 1000);
    assert.equal(res.value, 312_129_000);
    assert.equal(res.tableValueTotal, 999_124_702_000);
    // 权重维持真实 0.03124%
    const w = res.value / res.tableValueTotal!;
    assert.ok(Math.abs(w - 312_129 / 999_124_702) < 1e-12);
  });

  it("同一份申报混用美元（大仓位）与千元（小仓位，如 Banque Cantonale Vaudoise）时，禁止整份 ×1000 误伤重仓", () => {
    const closeBySymbol = new Map<string, number>([
      ["ALC", 67.1],
      ["GOOGL", 357.37],
      ["AVGO", 377.75],
      ["AAA", 50],
      ["BBB", 40],
      ["CCC", 30],
      ["DDD", 20],
      ["EEE", 10],
    ]);
    // 3 只大仓位按真实美元（合计 $230M，ratio=1.0），5 只小仓位按千元（合计 $15K，ratio=0.001）
    const holdings = [
      { symbol: "ALC", putCall: "" as const, shares: 1_158_270, value: 78_402_000 },
      { symbol: "GOOGL", putCall: "" as const, shares: 215_931, value: 77_166_000 },
      { symbol: "AVGO", putCall: "" as const, shares: 195_945, value: 74_018_000 },
      { symbol: "AAA", putCall: "" as const, shares: 100_000, value: 5_000 },
      { symbol: "BBB", putCall: "" as const, shares: 100_000, value: 4_000 },
      { symbol: "CCC", putCall: "" as const, shares: 100_000, value: 3_000 },
      { symbol: "DDD", putCall: "" as const, shares: 100_000, value: 2_000 },
      { symbol: "EEE", putCall: "" as const, shares: 100_000, value: 1_000 },
    ];
    const det = detectAccessionValueScale(holdings, closeBySymbol, {
      tableValueTotal: 230_000_000,
    });
    assert.equal(det.holdingScale, 1);
    assert.equal(det.summaryScale, 1);
    assert.equal(det.isMixedUnit, true);
  });

  it("resolveSummaryValueScale 对正常申报保持 1", () => {
    assert.equal(resolveSummaryValueScale(100_000_000, 120_000_000, 1), 1);
  });
});
