import { rollingCoverage } from "./evaluation";
import { getNfpRelease, loadNfpConsensus, publicNfpSnapshot, releasedNfpForecasts, type NfpSnapshot } from "./releases";
/**
 * 美国非农 nowcast 服务：装载版本账本与周度申领 → 按「今天在目标月的第几天」同口径回测 →
 * 当前 nowcast、80% 区间、精度曲线、ADP 与 SPF 第三方对照。发布状态与冻结快照使用官方日历。
 *
 * 载荷分两层：公开部分（预测值、区间、回测精度、第三方对照）给可访问该页的用户；`model`
 * （特征、贡献、截距、输入时效）属于核心算法，只给管理员。页面与 API 对非管理员调用
 * `toPublicUsNfpPayload` 后再下发，且不把 `model` 传进客户端组件。
 */
import { createBoundedCache } from "@/lib/observability/boundedCache";
import { loadUsNfpNowcastInputs, type LoadedNfpInputs, type NfpFreshness } from "./inputs";
import {
  FEATURES,
  SIGNALS,
  addDays,
  addMonths,
  asOfMonthEnd,
  asOfOffset,
  asOfPreRelease,
  buildDataset,
  contributions,
  errorBand,
  errorStats,
  featuresAsOf,
  firstRelease,
  fitBefore,
  isCovid,
  minIso,
  predict,
  refWeekEnd,
  pastChangesAsOf,
  runBacktest,
  toDay,
  valueAsOf,
  verifiedNfpRelease,
  versionAsOf,
  type RevisionLedger,
  type AsOfRule,
  type BacktestPoint,
  type ErrorStats,
  type FeatureKey,
  type FeatureRow,
  type SignalKey,
} from "./model";

export type { ErrorStats };
import { SPF_PAGE_URL, loadSpfEmp, type SpfQuarter } from "./spf";

/** 回测从训练样本够用的第一个月开始（2007 年前后）；图表只画 2010 年以后 */
const BACKTEST_FROM = "2004-01-01";
const CHART_FROM = "2010-01-01";
const TEST_FROM = "2016-01-01";
/** ADP 的 ALFRED 首发版本自 2022-08 方法重建后才有；更早只有修订后历史，不作真实时点对照 */
const ADP_REALTIME_FROM = "2022-09-01";
const PAYLOAD_CACHE_TTL_MS = 30 * 60_000;
const CURVE_TTL_MS = 6 * 3_600_000;

export const FEATURE_LABELS: Record<SignalKey, { label: string; unit: string }> = {
  nfp12: { label: "过去 12 个月非农变化均值（实时版本）", unit: "千人" },
  icChg: { label: "参考周初请（4 周均）较上月变化", unit: "%" },
  ccChg: { label: "续请（4 周均）较上月变化", unit: "%" },
  icLvl: { label: "初请相对过去一年均值", unit: "%" },
};

type CurveKey = "d07" | "d14" | "d21" | "eom" | "pre";
const CURVE: Array<{ key: CurveKey; label: string; rule: AsOfRule }> = [
  { key: "d07", label: "目标月 7 日", rule: asOfOffset(6) },
  { key: "d14", label: "目标月 14 日", rule: asOfOffset(13) },
  { key: "d21", label: "目标月 21 日", rule: asOfOffset(20) },
  { key: "eom", label: "目标月结束", rule: asOfMonthEnd },
  { key: "pre", label: "非农公布前一天", rule: asOfPreRelease },
];

export type AccuracyRow = { model: ErrorStats; nfp6: ErrorStats; nfp1: ErrorStats; adp?: ErrorStats };

export type UsNfpNowcastPublicPayload = {
  generatedAt: string;
  targetMonth: string;
  latestNfpMonth: string;
  asOf: string;
  /** 今天距目标月月初的天数（历史回测按同一偏移取数） */
  offsetDays: number;
  nowcast: number | null;
  low: number | null;
  high: number | null;
  release: {
    status: "forecast" | "awaiting_actual" | "released" | "schedule_unavailable" | "model_unavailable";
    releaseAt: string | null;
    snapshot: NfpSnapshot | null;
    consensus: NfpSnapshot["consensus"];
    belowConsensusProbability: number | null;
  };
  coverage: ReturnType<typeof rollingCoverage>;
  released: Awaited<ReturnType<typeof releasedNfpForecasts>>;
  recent: Array<{ month: string; first: number; latest: number }>;
  curve: Array<{ key: string; label: string; mae: number; rmse: number; bandHalfWidth: number; current: boolean }>;
  accuracy: { test: AccuracyRow; recent: AccuracyRow; testFrom: string; recentFrom: string };
  backtest: Array<{ month: string; forecast: number; actual: number; adp: number | null; nfp6: number }>;
  adpLatest: { month: string; change: number } | null;
  spf: {
    sourceUrl: string;
    current: { quarter: string; spf: number; model: number; knownMonths: number } | null;
    rows: Array<{ quarter: string; actual: number; spf: number; model: number }>;
    stats: Record<"since2006" | "since2016" | "since2022", { n: number; spfMae: number; modelMae: number }>;
  } | null;
};

export type UsNfpModelDetails = {
  features: Array<{ key: FeatureKey; label: string; unit: string; value: number; contribution: number }>;
  /** 仅作背景展示的申领变化（不进回归） */
  context: Array<{ key: SignalKey; label: string; unit: string; value: number }>;
  baseline: number;
  mean6: number;
  coefficients: Record<FeatureKey, number> | null;
  inputVersions: Record<"payrolls" | "initialClaims" | "continuingClaims", string[]>;
  trainingSampleSize: number;
  freshness: NfpFreshness[];
};

export type UsNfpNowcastPayload = UsNfpNowcastPublicPayload & { model: UsNfpModelDetails };

/** 非管理员看到的载荷：去掉核心算法 */
export function toPublicUsNfpPayload(payload: UsNfpNowcastPayload): UsNfpNowcastPublicPayload {
  const { model: _model, ...rest } = payload;
  return rest;
}

const payloadCache = createBoundedCache<UsNfpNowcastPayload>({
  name: "forecast:us-nfp:payload",
  maxEntries: 2,
  ttlMs: PAYLOAD_CACHE_TTL_MS,
});

const curveCache = createBoundedCache<BacktestPoint[]>({
  name: "forecast:us-nfp:curve",
  maxEntries: 24,
  ttlMs: CURVE_TTL_MS,
});

export function clearUsNfpNowcastCache(): void {
  payloadCache.clear();
  curveCache.clear();
}

export async function getUsNfpNowcast(opts?: { force?: boolean }): Promise<UsNfpNowcastPayload> {
  return payloadCache.getOrCompute("latest", () => computeUsNfpNowcast(), {
    bypassCache: opts?.force,
  });
}

function backtestFor(loaded: LoadedNfpInputs, key: string, rule: AsOfRule, reuse: boolean): BacktestPoint[] {
  const cacheKey = `${loaded.latestNfpMonth}:${key}`;
  if (reuse) {
    const hit = curveCache.get(cacheKey);
    if (hit) return hit;
  }
  const rows = buildDataset(loaded, rule).filter((r) => r.month <= loaded.latestNfpMonth);
  const points = runBacktest(rows, BACKTEST_FROM);
  curveCache.set(cacheKey, points);
  return points;
}

const inTest = (p: { month: string }) => p.month >= TEST_FROM && !isCovid(p.month);

function adpFirstChange(loaded: LoadedNfpInputs, month: string, asOf?: string): number | null {
  if (month < ADP_REALTIME_FROM) return null;
  const fr = firstRelease(loaded.adp, month);
  return fr && (asOf === undefined || fr.at <= asOf) ? fr.change / 1000 : null; // FRED ADP 单位为人
}

function accuracyRow(points: BacktestPoint[], loaded: LoadedNfpInputs, withAdp: boolean): AccuracyRow {
  const pairs = withAdp ? points.flatMap((p) => {
    const adp = adpFirstChange(loaded, p.month, p.asOf);
    return adp === null ? [] : [{ point: p, adp }];
  }) : [];
  const sample = withAdp ? pairs.map(({ point }) => point) : points;
  const y = sample.map((p) => p.y);
  return {
    model: errorStats(sample.map((p) => p.forecast), y),
    nfp6: errorStats(sample.map((p) => p.nfp6), y),
    nfp1: errorStats(sample.map((p) => p.nfp1), y),
    ...(withAdp ? { adp: errorStats(pairs.map(({ adp }) => adp), y) } : {}),
  };
}

const qavg = (levels: (m: string) => number, first: string) =>
  (levels(first) + levels(addMonths(first, 1)) + levels(addMonths(first, 2))) / 3;

function spfComparison(
  loaded: LoadedNfpInputs,
  spf: SpfQuarter[],
  d14: BacktestPoint[],
  liveNowcast: number,
  today: string,
) {
  const pred14 = new Map(d14.map((p) => [p.month, p.forecast]));
  const rows: Array<{ quarter: string; actual: number; spf: number; model: number }> = [];
  let current: { quarter: string; spf: number; model: number; knownMonths: number } | null = null;
  const target = loaded.targetMonth;
  for (const q of spf) {
    if (q.year < 2006) continue;
    const m1 = `${q.year}-${String(q.quarter * 3 - 2).padStart(2, "0")}-01`;
    const m2 = addMonths(m1, 1);
    const m3 = addMonths(m1, 2);
    const spfImplied = (q.emp2 - q.emp1) / 3;
    if (m1 >= "2020-01-01" && m1 <= "2021-04-01") continue;
    // 当季尚未全部公布：用已公布首发 + 本月 nowcast 拼出本模型的当季隐含月增量
    if (target >= m1 && target <= m3) {
      const lv = (m: string) => valueAsOf(loaded.payems, m, today);
      const known = [m1, m2, m3].filter((m) => m < target).length;
      const levels = new Map<string, number>();
      let last = lv(addMonths(target, -1));
      for (let m = target; m <= m3; m = addMonths(m, 1)) {
        last += liveNowcast;
        levels.set(m, last);
      }
      const L = (m: string) => levels.get(m) ?? lv(m);
      const model = (qavg(L, m1) - qavg(L, addMonths(m1, -3))) / 3;
      current = { quarter: `${q.year}Q${q.quarter}`, spf: spfImplied, model, knownMonths: known };
      continue;
    }
    const rel3 = firstRelease(loaded.payems, m3);
    const nc = pred14.get(m2);
    if (!rel3 || nc == null) continue;
    const after = (m: string) => valueAsOf(loaded.payems, m, rel3.at);
    const actual = (qavg(after, m1) - qavg(after, addMonths(m1, -3))) / 3;
    const survey = addDays(m2, 13);
    const atSurvey = (m: string) => valueAsOf(loaded.payems, m, survey);
    const l1 = atSurvey(m1);
    if (!Number.isFinite(l1)) continue;
    const L = (m: string) => (m === m2 ? l1 + nc : m === m3 ? l1 + 2 * nc : atSurvey(m));
    const model = (qavg(L, m1) - qavg(L, addMonths(m1, -3))) / 3;
    if ([actual, model].every(Number.isFinite)) rows.push({ quarter: `${q.year}Q${q.quarter}`, actual, spf: spfImplied, model });
  }
  const stat = (from: string) => {
    const s = rows.filter((r) => r.quarter >= from);
    const mae = (f: (r: (typeof s)[number]) => number) => s.reduce((a, r) => a + Math.abs(f(r) - r.actual), 0) / s.length;
    return { n: s.length, spfMae: mae((r) => r.spf), modelMae: mae((r) => r.model) };
  };
  return {
    sourceUrl: SPF_PAGE_URL,
    current,
    rows,
    stats: { since2006: stat("2006"), since2016: stat("2016"), since2022: stat("2022") },
  };
}

function visibleVersionIds(ledger: RevisionLedger | undefined, start: string, end: string, cutoff: string) {
  if (!ledger) return [];
  return [...ledger.keys()].flatMap((period) => {
    if (period < start || period > end) return [];
    const id = versionAsOf(ledger, period, cutoff)?.id;
    return id ? [id] : [];
  });
}

export async function computeUsNfpNowcast(now = new Date(), opts: { dbOnly?: boolean } = {}): Promise<UsNfpNowcastPayload> {
  const [loaded, spf] = await Promise.all([loadUsNfpNowcastInputs(now), opts.dbOnly ? null : loadSpfEmp()]);
  const target = loaded.targetMonth;
  const cutoff = now.toISOString();
  const today = cutoff.slice(0, 10);
  const [schedule, released] = await Promise.all([getNfpRelease(target), releasedNfpForecasts(loaded.payems, now)]);
  const releaseAt = schedule?.releaseAt ?? null;
  const pending = releaseAt != null && +now >= +releaseAt;
  const snapshot = pending ? publicNfpSnapshot(schedule?.forecast) : null;
  const consensus = pending ? snapshot?.consensus ?? null : releaseAt ? await loadNfpConsensus(target, releaseAt, now) : null;
  const offsetDays = Math.max(0, Math.round((toDay(today) - toDay(target)) / 86_400_000));
  const liveRule: AsOfRule = (t, rel) => minIso(addDays(t, offsetDays), addDays(rel, -1));

  const x = featuresAsOf(loaded, target, cutoff);
  const rows = buildDataset(loaded, liveRule).filter((r) => r.month <= loaded.latestNfpMonth);
  const fit = x && FEATURES.every((k) => Number.isFinite(x[k])) ? fitBefore(rows, target, today) : null;
  const nowcast = fit && x ? predict(fit, x) : NaN;
  const lastSix = pastChangesAsOf(loaded.payems, target, cutoff, 6);
  const details = fit && x ? contributions(fit, x) : null;

  const points = runBacktest(rows, BACKTEST_FROM);
  const test = points.filter(inTest);
  const band = errorBand(test);
  const pre = backtestFor(loaded, "pre", asOfPreRelease, true);
  const coverage = rollingCoverage(pre, TEST_FROM);
  const available = releaseAt != null && [nowcast, band.lower, band.upper].every(Number.isFinite);

  const curve: UsNfpNowcastPayload["curve"] = CURVE.map((c) => {
    const pts = backtestFor(loaded, c.key, c.rule, true).filter(inTest);
    const s = errorStats(pts.map((p) => p.forecast), pts.map((p) => p.y));
    const b = errorBand(pts);
    return { key: c.key, label: c.label, mae: s.mae, rmse: s.rmse, bandHalfWidth: (b.upper - b.lower) / 2, current: false };
  });
  const cur = errorStats(test.map((p) => p.forecast), test.map((p) => p.y));
  curve.push({
    key: "now",
    label: `当前（目标月第 ${offsetDays + 1} 天）`,
    mae: cur.mae,
    rmse: cur.rmse,
    bandHalfWidth: (band.upper - band.lower) / 2,
    current: true,
  });

  const recentMonths: string[] = [];
  for (let m = loaded.latestNfpMonth, i = 0; i < 6; i++, m = addMonths(m, -1)) recentMonths.unshift(m);
  const recent = recentMonths.map((m) => ({
    month: m,
    first: verifiedNfpRelease(loaded, m)?.change ?? NaN,
    latest: valueAsOf(loaded.payems, m, today) - valueAsOf(loaded.payems, addMonths(m, -1), today),
  }));

  const d14 = backtestFor(loaded, "d14", asOfOffset(13), true);
  const adpLatestMonth = [...loaded.adp.keys()].sort().at(-1);
  const adpLatestChange = adpLatestMonth ? adpFirstChange(loaded, adpLatestMonth) : null;

  return {
    generatedAt: (snapshot ? schedule?.capturedAt : null)?.toISOString() ?? new Date().toISOString(),
    targetMonth: target,
    latestNfpMonth: loaded.latestNfpMonth,
    asOf: today,
    offsetDays,
    nowcast: pending ? snapshot?.nowcast ?? null : available ? nowcast : null,
    low: pending ? snapshot?.low ?? null : available ? nowcast + band.lower : null,
    high: pending ? snapshot?.high ?? null : available ? nowcast + band.upper : null,
    release: {
      status: pending ? (released.rows.some((row) => row.month === target && row.actual != null) ? "released" : "awaiting_actual")
        : !releaseAt ? "schedule_unavailable" : available ? "forecast" : "model_unavailable",
      releaseAt: releaseAt?.toISOString() ?? null,
      snapshot,
      consensus,
      belowConsensusProbability: pending ? snapshot?.belowConsensusProbability ?? null
        : available && consensus && test.length >= 12
          ? test.filter((point) => nowcast + point.y - point.forecast < consensus.value).length / test.length
          : null,
    },
    coverage,
    released,
    recent,
    curve,
    accuracy: {
      test: accuracyRow(pre.filter(inTest), loaded, false),
      recent: accuracyRow(
        pre.filter((p) => p.month >= ADP_REALTIME_FROM && !isCovid(p.month)),
        loaded,
        true,
      ),
      testFrom: TEST_FROM,
      recentFrom: ADP_REALTIME_FROM,
    },
    backtest: pre.filter((p) => p.month >= CHART_FROM).map((p) => ({
      month: p.month,
      forecast: p.forecast,
      actual: p.y,
      adp: adpFirstChange(loaded, p.month, p.asOf),
      nfp6: p.nfp6,
    })),
    adpLatest:
      adpLatestMonth && adpLatestChange != null ? { month: adpLatestMonth, change: adpLatestChange } : null,
    spf: spf && !pending && available ? spfComparison(loaded, spf, d14, nowcast, today) : null,
    model: {
      features: FEATURES.map((k) => ({
        key: k,
        label: FEATURE_LABELS[k].label,
        unit: FEATURE_LABELS[k].unit,
        value: x?.[k] ?? NaN,
        contribution: details?.parts[k] ?? NaN,
      })),
      context: SIGNALS.filter((s) => !(FEATURES as readonly string[]).includes(s)).map((s) => ({
        key: s,
        label: FEATURE_LABELS[s].label,
        unit: FEATURE_LABELS[s].unit,
        value: x?.[s] ?? NaN,
      })),
      baseline: details?.baseline ?? NaN,
      mean6: lastSix.reduce((sum, value) => sum + value, 0) / lastSix.length,
      coefficients: fit?.coef ?? null,
      trainingSampleSize: fit?.n ?? 0,
      inputVersions: {
        payrolls: visibleVersionIds(loaded.payems, addMonths(target, -15), addMonths(target, -1), cutoff),
        initialClaims: visibleVersionIds(loaded.claimVintages?.icsa, addDays(refWeekEnd(target), -420), refWeekEnd(target), cutoff),
        continuingClaims: visibleVersionIds(loaded.claimVintages?.ccsa, addDays(refWeekEnd(target), -420), refWeekEnd(target), cutoff),
      },
      freshness: loaded.freshness,
    },
  };
}

export type { FeatureRow };
