/**
 * 13F 申报市值单位（$1 vs $1,000）一致性检测与归一化纯函数（入库、修复脚本与查询兜底共用）。
 *
 * 背景：
 * SEC 自 2023-01-03 起将 Form 13F 市值单位由「千元」改为「美元」，但实测仍有数百家机构
 * （如 T. Rowe Price、SG Americas、Thrivent 等）在 2023 年之后继续按「千元」填报 XML，
 * 偶发个别机构多乘 1,000 倍（如 PeakShares）。
 *
 * 校验口径：
 * - 仅使用正股（putCall === ""）、shares > 0、value > 0 且命中季末收盘价（> $0.5）的持仓行；
 * - 注意：mds.equity_daily_bar.close 为 Yahoo 拆股回溯调整价（现拆股刻度），
 *   因此须将 as-reported 股数乘以 splitFactorToNow 后再计算 impliedPrice = value / (shares * sf)，
 *   ratio = impliedPrice / close；
 * - 整份申报按中位数 ratio 判定（单票/双票集中持仓也支持，但要求全部命中行落入同一量级带）：
 *   * 千倍偏小（报了千元）：median ∈ [0.0005, 0.002] → scaleFactor = 1000；
 *   * 千倍偏大（多乘千倍）：median ∈ [500, 2000] → scaleFactor = 0.001；
 *   * 其他 → scaleFactor = 1（保持原样，不误伤偶发单行异常）。
 */

import type { PutCall } from "@/lib/quant/thirteenF";

export const SCALE_THOUSANDS_MIN = 0.0005;
export const SCALE_THOUSANDS_MAX = 0.002;
const SCALE_THOUSANDS_LOOSE_MIN = 0.0003;
const SCALE_THOUSANDS_LOOSE_MAX = 0.003;

export const SCALE_OVER_MIN = 500;
export const SCALE_OVER_MAX = 2000;
const SCALE_OVER_LOOSE_MIN = 300;
const SCALE_OVER_LOOSE_MAX = 3000;

/** 正常美元口径比值带 [0.3, 3.0]：用于拦截同一份申报混用千元与美元的异常申报（如 Banque Cantonale Vaudoise） */
export const SCALE_NORMAL_MIN = 0.3;
export const SCALE_NORMAL_MAX = 3.0;
export const MAX_MIXED_NORMAL_ROW_SHARE = 0.1;
export const MAX_MIXED_NORMAL_VALUE_SHARE = 0.1;

const MIN_REF_CLOSE = 0.5;
const MIN_MAJORITY_SHARE = 0.6;

export type ValueScaleHoldingInput = {
  symbol: string | null;
  putCall: PutCall;
  shares: number;
  value: number;
};

export type ValueScaleDetection = {
  /** 需要乘在 holding.value 上的修正系数：1 | 1000 | 0.001 */
  holdingScale: 1 | 1000 | 0.001;
  /** 需要乘在 filing.tableValueTotal 上的修正系数：1 | 1000 | 0.001 */
  summaryScale: 1 | 1000 | 0.001;
  /** 参与校验的正股条数 */
  matchedCount: number;
  /** impliedPrice / close 中位数（无校验样本时为 null） */
  medianRatio: number | null;
  /** 是否检出同一份申报混用美元与千元（此时禁止整份放大，避免将已按美元填报的重仓放大 1000 倍） */
  isMixedUnit?: boolean;
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * 判断 `tableValueTotal` 是否与原始 `holdingsValueSum` 处于同一错误量级，从而决定是否同步缩放。
 *
 * 例：T. Rowe Price 2026Q2 rawHoldingsSum = $841M, rawTableValueTotal = $999M（比值 0.84），
 * 两者均按千元填报 → holdingScale=1000, summaryScale=1000；
 * 若某机构仅 infotable 按千元填报而 summaryPage 已按美元填报（rawHoldingsSum = $841M, rawTableValueTotal = $999B，
 * 缩放后比值 0.84 远比原始比值 0.00084 更接近 1）→ holdingScale=1000, summaryScale=1。
 */
export function resolveSummaryValueScale(
  rawHoldingsSum: number,
  rawTableValueTotal: number | null | undefined,
  holdingScale: 1 | 1000 | 0.001,
): 1 | 1000 | 0.001 {
  if (holdingScale === 1) return 1;
  if (
    rawTableValueTotal == null ||
    !Number.isFinite(rawTableValueTotal) ||
    rawTableValueTotal <= 0 ||
    !Number.isFinite(rawHoldingsSum) ||
    rawHoldingsSum <= 0
  ) {
    return holdingScale;
  }
  const distSameUnit = Math.abs(Math.log10(rawHoldingsSum / rawTableValueTotal));
  const distAlreadyUsd = Math.abs(Math.log10((rawHoldingsSum * holdingScale) / rawTableValueTotal));
  return distSameUnit <= distAlreadyUsd ? holdingScale : 1;
}

/**
 * 对单份申报（accession）的持仓列表检测市值单位偏差。
 *
 * @param holdings 申报内的持仓明细
 * @param closeBySymbol 报告期末日的收盘价（mds.equity_daily_bar.close，现拆股刻度）
 * @param opts.tableValueTotal 申报头官方汇总市值（可选）
 * @param opts.splitFactorBySymbol 每个 symbol 从 periodEnd 到当前的拆股乘数（默认 1）
 */
export function detectAccessionValueScale(
  holdings: readonly ValueScaleHoldingInput[],
  closeBySymbol: ReadonlyMap<string, number>,
  opts?: {
    tableValueTotal?: number | null;
    splitFactorBySymbol?: ReadonlyMap<string, number>;
  },
): ValueScaleDetection {
  const ratios: number[] = [];
  let rawHoldingsSum = 0;
  let matchedValueSum = 0;
  let normalRowCount = 0;
  let normalValueSum = 0;

  for (const h of holdings) {
    if (Number.isFinite(h.value) && h.value > 0) rawHoldingsSum += h.value;
    if (h.putCall !== "" || !h.symbol) continue;
    if (!Number.isFinite(h.shares) || h.shares <= 0 || !Number.isFinite(h.value) || h.value <= 0) continue;
    const close = closeBySymbol.get(h.symbol.toUpperCase());
    if (close == null || !Number.isFinite(close) || close < MIN_REF_CLOSE) continue;
    const sf = opts?.splitFactorBySymbol?.get(h.symbol.toUpperCase()) ?? 1;
    const adjShares = h.shares * (Number.isFinite(sf) && sf > 0 ? sf : 1);
    if (adjShares <= 0) continue;
    const ratio = h.value / adjShares / close;
    if (Number.isFinite(ratio) && ratio > 0) {
      ratios.push(ratio);
      matchedValueSum += h.value;
      if (ratio >= SCALE_NORMAL_MIN && ratio <= SCALE_NORMAL_MAX) {
        normalRowCount += 1;
        normalValueSum += h.value;
      }
    }
  }

  if (ratios.length === 0) {
    return { holdingScale: 1, summaryScale: 1, matchedCount: 0, medianRatio: null, isMixedUnit: false };
  }

  const med = median(ratios);
  const normalRowShare = normalRowCount / ratios.length;
  const normalValShare = matchedValueSum > 0 ? normalValueSum / matchedValueSum : 0;
  const hasSubstantialNormalRows =
    normalRowShare > MAX_MIXED_NORMAL_ROW_SHARE || normalValShare > MAX_MIXED_NORMAL_VALUE_SHARE;

  let holdingScale: 1 | 1000 | 0.001 = 1;
  let isMixedUnit = false;

  if (med >= SCALE_THOUSANDS_MIN && med <= SCALE_THOUSANDS_MAX) {
    const inBand = ratios.filter((r) => r >= SCALE_THOUSANDS_LOOSE_MIN && r <= SCALE_THOUSANDS_LOOSE_MAX).length;
    const required = ratios.length <= 2 ? ratios.length : Math.ceil(ratios.length * MIN_MAJORITY_SHARE);
    if (inBand >= required) {
      if (hasSubstantialNormalRows) {
        isMixedUnit = true;
      } else {
        holdingScale = 1000;
      }
    }
  } else if (med >= SCALE_OVER_MIN && med <= SCALE_OVER_MAX) {
    const inBand = ratios.filter((r) => r >= SCALE_OVER_LOOSE_MIN && r <= SCALE_OVER_LOOSE_MAX).length;
    const required = ratios.length <= 2 ? ratios.length : Math.ceil(ratios.length * MIN_MAJORITY_SHARE);
    if (inBand >= required) {
      if (hasSubstantialNormalRows) {
        isMixedUnit = true;
      } else {
        holdingScale = 0.001;
      }
    }
  }

  const summaryScale = resolveSummaryValueScale(rawHoldingsSum, opts?.tableValueTotal, holdingScale);
  return {
    holdingScale,
    summaryScale,
    matchedCount: ratios.length,
    medianRatio: med,
    isMixedUnit,
  };
}

/**
 * 个股视图单行读时兜底归一化（当生产库尚未跑修复脚本时，立即保护个股股东表与汇总市值）。
 *
 * @param shares 报告期 as-reported 股数
 * @param value 库内持仓市值
 * @param periodClose 报告期末收盘价（现拆股刻度）
 * @param splitFactorToNow periodEnd → 现在的拆股乘数
 * @param tableValueTotal 该申报头 table_value_total（用于判断组合权重分母是否同量级）
 */
export function normalizeSingleStockHoldingValue(
  shares: number,
  value: number,
  periodClose: number | null | undefined,
  splitFactorToNow = 1,
  tableValueTotal?: number | null,
  accessionHoldingsSum?: number | null,
): { value: number; tableValueTotal: number | null; scaleApplied: 1 | 1000 | 0.001 } {
  const safeTableTotal =
    tableValueTotal != null && Number.isFinite(tableValueTotal) && tableValueTotal > 0
      ? tableValueTotal
      : null;

  if (
    !Number.isFinite(shares) ||
    shares <= 0 ||
    !Number.isFinite(value) ||
    value <= 0 ||
    periodClose == null ||
    !Number.isFinite(periodClose) ||
    periodClose < MIN_REF_CLOSE
  ) {
    return { value, tableValueTotal: safeTableTotal, scaleApplied: 1 };
  }

  const sf = Number.isFinite(splitFactorToNow) && splitFactorToNow > 0 ? splitFactorToNow : 1;
  const ratio = value / (shares * sf) / periodClose;
  let scale: 1 | 1000 | 0.001 = 1;
  if (ratio >= SCALE_THOUSANDS_MIN && ratio <= SCALE_THOUSANDS_MAX) {
    scale = 1000;
  } else if (ratio >= SCALE_OVER_MIN && ratio <= SCALE_OVER_MAX) {
    scale = 0.001;
  }

  if (scale === 1) {
    return { value, tableValueTotal: safeTableTotal, scaleApplied: 1 };
  }

  const scaledValue = value * scale;
  let scaledTableTotal = safeTableTotal;
  if (safeTableTotal != null) {
    if (accessionHoldingsSum != null && Number.isFinite(accessionHoldingsSum) && accessionHoldingsSum > 0) {
      const summaryScale = resolveSummaryValueScale(accessionHoldingsSum, safeTableTotal, scale);
      scaledTableTotal = safeTableTotal * summaryScale;
    } else {
      // 无整表合计参照时，默认 summaryPage 与 infotable 同量级（实测几乎全部千元错报均同步按千元汇总），
      // 仅在缩放后单股市值仍远小于原 table_value_total 且原占比极端微小时保持原值。
      const origWeight = value / safeTableTotal;
      const scaledOnOrigWeight = scaledValue / safeTableTotal;
      if (scale === 1000 && origWeight < 1e-6 && scaledOnOrigWeight <= 1.05) {
        scaledTableTotal = safeTableTotal;
      } else if (scale === 0.001 && origWeight > 1.05 && scaledOnOrigWeight <= 1.05) {
        scaledTableTotal = safeTableTotal;
      } else {
        scaledTableTotal = safeTableTotal * scale;
      }
    }
  }

  return {
    value: scaledValue,
    tableValueTotal: scaledTableTotal,
    scaleApplied: scale,
  };
}
