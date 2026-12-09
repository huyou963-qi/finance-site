/**
 * 流通股本入库门禁与估值股本口径解析（纯函数，入库/估值/巡检共用唯一真相源）。
 *
 * 规则：
 * 1. 期末流通股本（sharesOutstanding）只接受真实流通股口径（GAAP Outstanding、封面 DEI、
 *    或 Issued − Treasury），禁止裸用含库存股的 CommonStockSharesIssued；
 * 2. 入库前与当季利润表加权平均股数（sharesDiluted / sharesBasic，或非推导 EPS 隐含股本）
 *    做交叉校验：比值超出 [0.65, 1.35] 即判为异常，拦截置空并落库 sharesAnomaly；
 * 3. 下游估值严格区分两类缺失：
 *    - 若存在 sharesAnomaly（含入库落库异常或读取期对历史存量脏行实时检出的异常），
 *      禁止静默回退，直接返回异常待人工核查；
 *    - 若无异常且 sharesOutstanding 天然为空（如多类股 LEN / Up-C 架构无无维度总流通股），
 *      依次回退至同季合并 sharesDiluted → sharesBasic，并透出 sharesBasis。
 */

import type { StatementLines } from "./statementTemplate";

export type SharesSource =
  | "gaap_outstanding"
  | "dei_outstanding"
  | "issued_minus_treasury"
  | "stored";

export type ValuationSharesBasis = "outstanding" | "diluted" | "basic";

export type SharesAnomalyCode =
  | "shares_reference_mismatch"
  | "shares_scale_jump_without_split";

export type SharesReferenceSource =
  | "sharesDiluted"
  | "sharesBasic"
  | "impliedFromEps"
  | "neighborQuarter";

export type SharesAnomaly = {
  code: SharesAnomalyCode;
  candidate: number;
  source: SharesSource;
  reference: number;
  referenceSource: SharesReferenceSource;
  ratio: number;
};

/** 期末流通股与当季利润表加权股数的合理容忍带 */
export const SHARES_RATIO_MIN = 0.65;
export const SHARES_RATIO_MAX = 1.35;

/** 仅用 |netIncome / eps| 做兜底校验时的门槛（避免极小 EPS 舍入误差误报） */
const IMPLIED_EPS_MIN_ABS = 0.05;
const IMPLIED_NET_INCOME_MIN_ABS = 1e6;

const VALID_ANOMALY_CODES = new Set<SharesAnomalyCode>([
  "shares_reference_mismatch",
  "shares_scale_jump_without_split",
]);

const VALID_SOURCES = new Set<SharesSource>([
  "gaap_outstanding",
  "dei_outstanding",
  "issued_minus_treasury",
  "stored",
]);

const VALID_REF_SOURCES = new Set<SharesReferenceSource>([
  "sharesDiluted",
  "sharesBasic",
  "impliedFromEps",
  "neighborQuarter",
]);

function positiveFinite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** 安全解析库内 shares_anomaly JSONB */
export function readSharesAnomaly(value: unknown): SharesAnomaly | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const code = obj.code as SharesAnomalyCode;
  const source = obj.source as SharesSource;
  const referenceSource = obj.referenceSource as SharesReferenceSource;
  const candidate = positiveFinite(obj.candidate);
  const reference = positiveFinite(obj.reference);
  const ratio = positiveFinite(obj.ratio);
  if (
    !VALID_ANOMALY_CODES.has(code) ||
    !VALID_SOURCES.has(source) ||
    !VALID_REF_SOURCES.has(referenceSource) ||
    candidate == null ||
    reference == null ||
    ratio == null
  ) {
    return null;
  }
  return { code, candidate, source, reference, referenceSource, ratio };
}

export function sharesAnomalyKey(value: SharesAnomaly | null | undefined): string {
  if (!value) return "null";
  return JSON.stringify([
    value.code,
    Math.round(value.candidate),
    value.source,
    Math.round(value.reference),
    value.referenceSource,
  ]);
}

export type SharesReferenceInput = {
  sharesDiluted?: number | null;
  sharesBasic?: number | null;
  netIncome?: number | null;
  eps?: number | null;
  /** 差分推导的 Q4 EPS 可能已被拆股重述污染，不拿它当参考 */
  epsDerived?: boolean;
};

/**
 * 将候选流通股本与当季利润表参考股数交叉校验。
 * 返回 null = 通过（或无可靠参考）；返回 SharesAnomaly = 异常，应拦截。
 */
export function checkSharesAgainstReferences(
  candidate: number | null | undefined,
  source: SharesSource,
  refs: SharesReferenceInput,
): SharesAnomaly | null {
  const c = positiveFinite(candidate);
  if (c == null) return null;

  const diluted = positiveFinite(refs.sharesDiluted);
  const basic = positiveFinite(refs.sharesBasic);
  const directRefs: { val: number; source: "sharesDiluted" | "sharesBasic" }[] = [];
  if (diluted != null) directRefs.push({ val: diluted, source: "sharesDiluted" });
  if (basic != null) directRefs.push({ val: basic, source: "sharesBasic" });

  if (directRefs.length > 0) {
    const lo = Math.min(...directRefs.map((r) => r.val));
    const hi = Math.max(...directRefs.map((r) => r.val));
    if (c >= lo * SHARES_RATIO_MIN && c <= hi * SHARES_RATIO_MAX) return null;
    // 展示最接近的或优先稀释股本作为参考
    const primary = directRefs[0]!;
    return {
      code: "shares_reference_mismatch",
      candidate: c,
      source,
      reference: primary.val,
      referenceSource: primary.source,
      ratio: Number((c / primary.val).toFixed(4)),
    };
  }

  if (
    !refs.epsDerived &&
    typeof refs.netIncome === "number" &&
    Number.isFinite(refs.netIncome) &&
    Math.abs(refs.netIncome) >= IMPLIED_NET_INCOME_MIN_ABS &&
    typeof refs.eps === "number" &&
    Number.isFinite(refs.eps) &&
    Math.abs(refs.eps) >= IMPLIED_EPS_MIN_ABS
  ) {
    const implied = Math.abs(refs.netIncome / refs.eps);
    if (Number.isFinite(implied) && implied > 0) {
      if (c >= implied * SHARES_RATIO_MIN && c <= implied * SHARES_RATIO_MAX) return null;
      return {
        code: "shares_reference_mismatch",
        candidate: c,
        source,
        reference: implied,
        referenceSource: "impliedFromEps",
        ratio: Number((c / implied).toFixed(4)),
      };
    }
  }

  return null;
}

export type QuarterSharesInput = {
  sharesOutstanding: number | null;
  sharesAnomaly?: SharesAnomaly | null;
  lines?: StatementLines;
  netIncome?: number | null;
  eps?: number | null;
};

export type ResolvedValuationShares = {
  shares: number | null;
  basis: ValuationSharesBasis | null;
  anomaly: SharesAnomaly | null;
};

/**
 * 估值层股本解析：
 * - 若有落库 sharesAnomaly 或实时交叉校验拦截 → 返回 anomaly、shares=null（绝不静默回退）；
 * - 若 sharesOutstanding 有效 → basis="outstanding"；
 * - 若 sharesOutstanding 天然为空（多类股/Up-C）→ 回退 lines.sharesDiluted → lines.sharesBasic。
 */
export function resolveValuationShares(
  quarter: QuarterSharesInput | null | undefined,
  lateSplitFactor = 1,
): ResolvedValuationShares {
  if (!quarter) return { shares: null, basis: null, anomaly: null };
  const factor = Number.isFinite(lateSplitFactor) && lateSplitFactor > 0 ? lateSplitFactor : 1;

  if (quarter.sharesAnomaly) {
    return { shares: null, basis: null, anomaly: quarter.sharesAnomaly };
  }

  const outstanding = positiveFinite(quarter.sharesOutstanding);
  if (outstanding != null) {
    const liveAnomaly = checkSharesAgainstReferences(outstanding, "stored", {
      sharesDiluted: quarter.lines?.sharesDiluted,
      sharesBasic: quarter.lines?.sharesBasic,
      netIncome: quarter.netIncome,
      eps: quarter.eps,
    });
    if (liveAnomaly) {
      return { shares: null, basis: null, anomaly: liveAnomaly };
    }
    return { shares: outstanding * factor, basis: "outstanding", anomaly: null };
  }

  const diluted = positiveFinite(quarter.lines?.sharesDiluted);
  if (diluted != null) {
    return { shares: diluted * factor, basis: "diluted", anomaly: null };
  }

  const basic = positiveFinite(quarter.lines?.sharesBasic);
  if (basic != null) {
    return { shares: basic * factor, basis: "basic", anomaly: null };
  }

  return { shares: null, basis: null, anomaly: null };
}

/**
 * 从升序季度序列末尾往回查找估值股本（最多回溯 maxLookback 季，应对 Q4 10-K 无单季加权股数的场景）。
 * 严格规则：一旦遇到任何季度的 sharesAnomaly，立即中止并透出异常，绝不跳过异常季使用旧季。
 */
export function resolveValuationSharesFromHistory(
  quarters: readonly QuarterSharesInput[],
  lateSplitFactor = 1,
  maxLookback = 4,
): ResolvedValuationShares {
  for (let i = quarters.length - 1; i >= 0 && quarters.length - i <= maxLookback; i--) {
    const resolved = resolveValuationShares(quarters[i], lateSplitFactor);
    if (resolved.anomaly) return resolved;
    if (resolved.shares != null && resolved.shares > 0) return resolved;
  }
  return { shares: null, basis: null, anomaly: null };
}

export function formatSharesAnomalySummary(anomaly: SharesAnomaly): string {
  const ratio = Number.isFinite(anomaly.ratio) ? `${anomaly.ratio.toFixed(2)}x` : "n/a";
  if (anomaly.code === "shares_scale_jump_without_split") {
    return `shares_scale_jump_without_split (ratio=${ratio} vs ${anomaly.referenceSource})`;
  }
  return `shares_reference_mismatch (ratio=${ratio} vs ${anomaly.referenceSource})`;
}
