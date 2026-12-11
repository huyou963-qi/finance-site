/**
 * 美国 CPI 预测服务：装载输入 → 按「当月已观测天数」取高频数据 → 同口径滚动回测 → 当前 nowcast。
 *
 * 实时预测及区间用当前观测截止日；历史图和精度表固定为全月回测。
 * 每个视图的克利夫兰联储对照使用该视图的截止日。
 * 服务计算保持只读；进程内缓存 30 分钟，按截止日的回测另缓存 6 小时。运维任务在发布前一日单独存档预测。
 *
 * 载荷分两层：公开部分（预测值、区间、回测精度、分项贡献）给可访问该页的用户；`model`
 * （分项代理、权重、回测相关、输入时效）属于核心算法，只给管理员。页面与 API 对非管理员调用
 * `toPublicUsCpiPayload` 后再下发，且不把 `model` 传进客户端组件。
 */
import { createHash } from "node:crypto";
import { createBoundedCache } from "@/lib/observability/boundedCache";
import { accuracy, correlation, errorBand, runBacktest, type AccuracyStats, type BacktestRow } from "./backtest";
import { CLEVELAND_NOWCAST_PAGE, clevelandAsOf, loadClevelandNowcast } from "./clevelandFed";
import { CPI_NOWCAST_COMPONENTS, type ComponentGroup } from "./components";
import {
  FULL_MONTH_CUTOFF,
  buildModelInputs,
  loadUsCpiNowcastInputs,
  observedCutoffDay,
  type InputFreshness,
  type LoadedInputs,
} from "./inputs";
import {
  nowcastMonth,
  prepareModel,
  shelterForecast,
  toNsaYoy,
  type AggregateKey,
  type LeafKey,
  type PreparedModel,
  type ShelterDecision,
} from "./model";
import { relativeImportanceYearFor } from "./relativeImportance";

const BACKTEST_FROM = "2018-01-01";
const RECENT_FROM = "2023-01-01";
const CACHE_TTL_MS = 30 * 60_000;
const BACKTEST_CACHE_TTL_MS = 6 * 3_600_000;
/** 精度曲线展示的截止日（外加当前截止日） */
const CURVE_CUTOFFS = [7, 14, 22, FULL_MONTH_CUTOFF];

export type HeadlineForecast = {
  /** 季调环比 % */
  mom: number;
  /** 80% 区间（同一截止日回测误差的 10%–90% 分位） */
  low: number;
  high: number;
  prevMom: number;
  nsaMom: number;
  yoy: number;
  prevYoy: number;
};

export type ComponentForecast = {
  key: string;
  label: string;
  labelEn: string;
  group: ComponentGroup;
  proxy: string;
  /** 权重（占全部项目 %） */
  weight: number;
  forecast: number;
  prevActual: number;
  /** 对总体环比的贡献（百分点） */
  contribution: number;
  prevContribution: number;
  backtestMae: number;
  mean12Mae: number;
  correlation: number;
  shelterDecision?: ShelterDecision;
};

export type BenchmarkAccuracy = Record<"model" | "lastMonth" | "mean12", AccuracyStats> & {
  /** 克利夫兰联储（同一截止日口径）；源站不可达时缺省 */
  cleveland?: AccuracyStats;
};

export type CutoffAccuracy = {
  /** 截止日；31 = 全月 */
  cutoffDay: number;
  allMae: number;
  coreMae: number;
  /** 总体 80% 区间宽度（百分点） */
  allBandWidth: number;
  clevelandAllMae: number | null;
  current: boolean;
};

/** 分项对总体环比的贡献。公开层只有结果，不含代理、权重和估计细节。 */
export type CpiDriver = {
  label: string;
  group: ComponentGroup;
  contribution: number;
  prevContribution: number;
};

export type UsCpiNowcastPublicPayload = {
  generatedAt: string;
  targetMonth: string;
  latestCpiMonth: string;
  /** 本次 nowcast 用到当月第几天的高频数据；31 = 全月 */
  cutoffDay: number;
  /** 目标月高频价格的最新观测日 */
  observedThrough: string | null;
  headline: HeadlineForecast;
  core: HeadlineForecast;
  aggregates: Record<Exclude<AggregateKey, "ALL" | "CORE">, { forecast: number; prevActual: number }>;
  drivers: CpiDriver[];
  /** 有分项因数据不足退回近期均值；具体名单只在 model 里 */
  hasFallback: boolean;
  /**
   * 克利夫兰联储截至本次观测日的目标月 nowcast（对照用）；环比读取失败为 null。
   * all/core 为季调环比；allYoy/coreYoy 为同比，同比文件读取失败或尚无该月时为 null。
   */
  cleveland: {
    all: number;
    core: number;
    label: string;
    allYoy: number | null;
    coreYoy: number | null;
    yoyLabel: string | null;
    sourceUrl: string;
  } | null;
  /** 预测精度随当月观测天数的变化（2018 年以来、剔除疫情月） */
  cutoffCurve: CutoffAccuracy[];
  backtest: {
    from: string;
    to: string;
    rows: Array<{
      month: string;
      covid: boolean;
      forecastAll: number;
      actualAll: number;
      forecastCore: number;
      actualCore: number;
      clevelandAll: number | null;
      clevelandCore: number | null;
    }>;
    accuracy: Record<"exCovid" | "recent", { ALL: BenchmarkAccuracy; CORE: BenchmarkAccuracy; n: number }>;
  };
};

export type UsCpiModelDetails = {
  relativeImportanceYear: number;
  components: ComponentForecast[];
  /** 本月回归无法估计、退回 12 个月均值的分项（正常为空） */
  fallbackComponents: string[];
  freshness: InputFreshness[];
};

export type UsCpiNowcastPayload = UsCpiNowcastPublicPayload & { model: UsCpiModelDetails };

/** 非管理员看到的载荷：去掉核心算法 */
export function toPublicUsCpiPayload(payload: UsCpiNowcastPayload): UsCpiNowcastPublicPayload {
  const { model: _model, ...rest } = payload;
  return rest;
}

type CutoffRun = { model: PreparedModel; rows: BacktestRow[] };

const payloadCache = createBoundedCache<UsCpiNowcastPayload>({
  name: "forecast:us-cpi:payload",
  maxEntries: 1,
  ttlMs: CACHE_TTL_MS,
});
const runCache = createBoundedCache<CutoffRun>({
  name: "forecast:us-cpi:run",
  maxEntries: 12,
  ttlMs: BACKTEST_CACHE_TTL_MS,
});

export async function getUsCpiNowcast(opts?: { force?: boolean }): Promise<UsCpiNowcastPayload> {
  if (!opts?.force) {
    const hit = payloadCache.get("latest");
    if (hit) return hit;
  }
  const payload = await computeUsCpiNowcast();
  payloadCache.set("latest", payload);
  return payload;
}

/**
 * 某截止日下的模型与回测。历史月份的高频均值只取决于截止日，与当月新数据无关，
 * 精度曲线按全部输入内容指纹缓存，源端修订会失效；当前截止日每次随 nowcast 重算。
 */
function runForCutoff(loaded: LoadedInputs, cutoffDay: number, reuse: boolean): CutoffRun {
  const inputs = buildModelInputs(loaded, cutoffDay);
  // 月份不变时，ZORI 的整表修订也必须令精度曲线缓存失效。
  const key = createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
  if (reuse) {
    const hit = runCache.get(key);
    if (hit) return hit;
  }
  const model = prepareModel(inputs);
  const rows = runBacktest(model, BACKTEST_FROM, model.months.length - 2);
  const run = { model, rows };
  runCache.set(key, run);
  return run;
}

export async function computeUsCpiNowcast(now = new Date(), opts: { dbOnly?: boolean } = {}): Promise<UsCpiNowcastPayload> {
  const [loaded, cleveland, clevelandYoy] = await Promise.all([
    loadUsCpiNowcastInputs(opts),
    opts.dbOnly ? null : loadClevelandNowcast("mom"),
    opts.dbOnly ? null : loadClevelandNowcast("yoy"),
  ]);
  const { cutoffDay, observedThrough } = observedCutoffDay(
    loaded.targetMonth,
    loaded.hfDaily.GASRETAIL ?? new Map(),
    now,
  );

  const { model, rows: liveCutoffRows } = runForCutoff(loaded, cutoffDay, false);
  const historyRows = cutoffDay === FULL_MONTH_CUTOFF
    ? liveCutoffRows
    : runForCutoff(loaded, FULL_MONTH_CUTOFF, true).rows;
  const T = model.months.length - 1;
  const prev = T - 1;
  const fallbacks: LeafKey[] = [];
  const nowcast = nowcastMonth(model, T, fallbacks);

  const headlineFor = (key: "ALL" | "CORE"): HeadlineForecast => {
    const band = errorBand(liveCutoffRows, key);
    const conv = key === "ALL"
      ? toNsaYoy(model, "ALL", "ALLNSA", nowcast.ALL, T)
      : toNsaYoy(model, "CORE", "CORENSA", nowcast.CORE, T);
    return {
      mom: nowcast[key],
      low: nowcast[key] + band.lower,
      high: nowcast[key] + band.upper,
      prevMom: model.mom[key]![prev]!,
      nsaMom: conv.nsaMom,
      yoy: conv.yoy,
      prevYoy: conv.prevYoy,
    };
  };

  const liveExCovid = liveCutoffRows.filter((r) => !r.covid);
  const components: ComponentForecast[] = CPI_NOWCAST_COMPONENTS.map((c) => {
    const w = model.weights[c.key]![T]!;
    const wPrev = model.weights[c.key]![prev]!;
    const f = liveExCovid.map((r) => r.forecast[c.key]);
    const a = liveExCovid.map((r) => r.actual[c.key]);
    const mean12 = liveExCovid.map((r) => {
      const t = model.monthIndex.get(r.month)!;
      const xs = model.mom[c.key]!.slice(t - 12, t).filter(Number.isFinite);
      return xs.length >= 6 ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN;
    });
    const prevActual = model.mom[c.key]![prev]!;
    return {
      key: c.key,
      label: c.label,
      labelEn: c.labelEn,
      group: c.group,
      proxy: c.key === "RENT" || c.key === "OER"
        ? (() => {
          const d = shelterForecast(model, c.key, T).decision;
          return `${c.proxy}；本次${d.mode === "recent-and-lagged" ? `启用近期信号（滞后${d.recentZoriLagMonths}月）` : d.mode === "lagged" ? "保留7月传导滞后" : "退回CPI自身历史"}：${d.reason}`;
        })() : c.proxy,
      ...(c.key === "RENT" || c.key === "OER" ? { shelterDecision: shelterForecast(model, c.key, T).decision } : {}),
      weight: w,
      forecast: nowcast[c.key],
      prevActual,
      contribution: (w * nowcast[c.key]) / 100,
      prevContribution: (wPrev * prevActual) / 100,
      backtestMae: accuracy(f, a).mae,
      mean12Mae: accuracy(mean12, a).mae,
      correlation: correlation(f, a),
    };
  });

  const cfAsOf = (month: string, key: "ALL" | "CORE", cut: number) => {
    const p = clevelandAsOf(cleveland?.get(month), cut);
    return p ? (key === "ALL" ? p.all : p.core) : NaN;
  };
  const bench = (subset: BacktestRow[], key: "ALL" | "CORE"): BenchmarkAccuracy => {
    const a = subset.map((r) => r.actual[key]);
    const cf = subset.map((r) => cfAsOf(r.month, key, FULL_MONTH_CUTOFF));
    return {
      model: accuracy(subset.map((r) => r.forecast[key]), a),
      lastMonth: accuracy(subset.map((r) => r.lastMonth[key]), a),
      mean12: accuracy(subset.map((r) => r.mean12[key]), a),
      ...(cf.some(Number.isFinite) ? { cleveland: accuracy(cf, a) } : {}),
    };
  };
  const exCovid = historyRows.filter((r) => !r.covid);
  const recent = exCovid.filter((r) => r.month >= RECENT_FROM);

  const cutoffCurve: CutoffAccuracy[] = [...new Set([...CURVE_CUTOFFS, cutoffDay])]
    .sort((a, b) => a - b)
    .map((c) => {
      const curveRows = c === FULL_MONTH_CUTOFF ? historyRows
        : c === cutoffDay ? liveCutoffRows
        : runForCutoff(loaded, c, true).rows;
      const ex = curveRows.filter((r) => !r.covid);
      const actualAll = ex.map((r) => r.actual.ALL);
      const band = errorBand(curveRows, "ALL");
      const cf = ex.map((r) => cfAsOf(r.month, "ALL", c));
      return {
        cutoffDay: c,
        allMae: accuracy(ex.map((r) => r.forecast.ALL), actualAll).mae,
        coreMae: accuracy(ex.map((r) => r.forecast.CORE), ex.map((r) => r.actual.CORE)).mae,
        allBandWidth: band.upper - band.lower,
        clevelandAllMae: cf.some(Number.isFinite) ? accuracy(cf, actualAll).mae : null,
        current: c === cutoffDay,
      };
    });

  const agg = (k: Exclude<AggregateKey, "ALL" | "CORE">) => ({ forecast: nowcast[k], prevActual: model.mom[k]![prev]! });
  const cfNow = clevelandAsOf(cleveland?.get(loaded.targetMonth), cutoffDay);
  const cfYoyNow = clevelandAsOf(clevelandYoy?.get(loaded.targetMonth), cutoffDay);
  const cfOrNull = (month: string, key: "ALL" | "CORE") => {
    const v = cfAsOf(month, key, FULL_MONTH_CUTOFF);
    return Number.isFinite(v) ? v : null;
  };

  return {
    generatedAt: new Date().toISOString(),
    targetMonth: loaded.targetMonth,
    latestCpiMonth: loaded.latestCpiMonth,
    cutoffDay,
    observedThrough,
    headline: headlineFor("ALL"),
    core: headlineFor("CORE"),
    aggregates: { FOOD: agg("FOOD"), ENE: agg("ENE"), CG: agg("CG"), CS: agg("CS") },
    drivers: components.map((c) => ({
      label: c.label,
      group: c.group,
      contribution: c.contribution,
      prevContribution: c.prevContribution,
    })),
    hasFallback: fallbacks.length > 0,
    cleveland: cfNow
      ? {
        all: cfNow.all,
        core: cfNow.core,
        label: cfNow.label,
        allYoy: cfYoyNow?.all ?? null,
        coreYoy: cfYoyNow?.core ?? null,
        yoyLabel: cfYoyNow?.label ?? null,
        sourceUrl: CLEVELAND_NOWCAST_PAGE,
      }
      : null,
    cutoffCurve,
    backtest: {
      from: historyRows[0]?.month ?? BACKTEST_FROM,
      to: historyRows.at(-1)?.month ?? loaded.latestCpiMonth,
      rows: historyRows.map((r) => ({
        month: r.month,
        covid: r.covid,
        forecastAll: r.forecast.ALL,
        actualAll: r.actual.ALL,
        forecastCore: r.forecast.CORE,
        actualCore: r.actual.CORE,
        clevelandAll: cfOrNull(r.month, "ALL"),
        clevelandCore: cfOrNull(r.month, "CORE"),
      })),
      accuracy: {
        exCovid: { ALL: bench(exCovid, "ALL"), CORE: bench(exCovid, "CORE"), n: exCovid.length },
        recent: { ALL: bench(recent, "ALL"), CORE: bench(recent, "CORE"), n: recent.length },
      },
    },
    model: {
      relativeImportanceYear: relativeImportanceYearFor(Number(loaded.targetMonth.slice(0, 4))),
      components,
      fallbackComponents: fallbacks,
      freshness: loaded.freshness,
    },
  };
}
