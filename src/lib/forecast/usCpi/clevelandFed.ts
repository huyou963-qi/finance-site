/**
 * 克利夫兰联储 Inflation Nowcasting —— 仅作对照基准。
 *
 * 它是第三方模型输出、每个交易日改写，按宏观库约束**不入库**；服务端读取官网图表数据
 * （公开 JSON，每个目标月一个块，含逐日 nowcast），进程内缓存 6 小时，失败时页面不画该线。
 *
 * 口径：与本模型同一信息时点——取目标月内截止日（含）之前的最后一次 nowcast（`clevelandAsOf`）。
 * 数组按「非 vline」类别对齐（vline 是 CPI/PCE 发布标记，不带数据点）。
 * 环比（nowcast_month.json）与同比（nowcast_year.json）两份文件结构相同、各约 7.6MB，分别缓存；
 * 同比只用于页面头部对照，读取失败不影响环比对照与回测。
 * 来源：https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting
 */
export const CLEVELAND_NOWCAST_URL =
  "https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/nowcast_month.json";
export const CLEVELAND_NOWCAST_YOY_URL =
  "https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/nowcast_year.json";
export const CLEVELAND_NOWCAST_PAGE = "https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting";

/** mom = 季调环比 %，yoy = 同比 % */
export type ClevelandKind = "mom" | "yoy";
const CLEVELAND_URLS: Record<ClevelandKind, string> = { mom: CLEVELAND_NOWCAST_URL, yoy: CLEVELAND_NOWCAST_YOY_URL };

const CACHE_TTL_MS = 6 * 3_600_000;
const FAILURE_RETRY_MS = 10 * 60_000;

export type ClevelandPoint = { all: number; core: number; label: string; mm: number; dd: number };

export type ClevelandMonth = {
  /** 目标月 YYYY-MM-01 */
  month: string;
  /** 逐日 nowcast（环比文件为季调环比 %，同比文件为同比 %），按发布顺序 */
  points: ClevelandPoint[];
  /** 该目标月最新一次 nowcast */
  latest: ClevelandPoint | null;
};

/** 目标月内 cutoffDay 日（含）之前最后一次 nowcast；cutoffDay ≥ 31 取目标月最后一次 */
export function clevelandAsOf(m: ClevelandMonth | undefined, cutoffDay: number): ClevelandPoint | null {
  if (!m) return null;
  const [targetYear, targetMm] = m.month.split("-").map(Number) as [number, number];
  const through = Math.min(cutoffDay, new Date(Date.UTC(targetYear, targetMm, 0)).getUTCDate());
  let hit: ClevelandPoint | null = null;
  for (const p of m.points) {
    if (p.mm === targetMm && p.dd <= through && (!hit || p.dd >= hit.dd)) hit = p;
  }
  return hit;
}

type RawBlock = {
  chart?: { subcaption?: string };
  categories?: Array<{ category?: Array<{ label?: string; vline?: string }> }>;
  dataset?: Array<{ seriesname?: string; data?: Array<{ value?: string | number | null }> }>;
};

function parseForecast(value: string | number | null | undefined): number {
  return value == null || (typeof value === "string" && !value.trim()) ? NaN : Number(value);
}

export function parseClevelandNowcast(raw: unknown): Map<string, ClevelandMonth> {
  const out = new Map<string, ClevelandMonth>();
  if (!Array.isArray(raw)) throw new Error("克利夫兰联储 nowcast：根节点不是数组（源结构可能已变）");
  for (const block of raw as RawBlock[]) {
    const m = /^(\d{4})-(\d{1,2})$/.exec(block.chart?.subcaption?.trim() ?? "");
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) continue;
    const month = `${m[1]}-${m[2]!.padStart(2, "0")}-01`;
    const labels = (block.categories?.[0]?.category ?? []).filter((c) => !c.vline).map((c) => c.label ?? "");
    const series = (name: string) => block.dataset?.find((s) => s.seriesname === name)?.data ?? [];
    const cpi = series("CPI Inflation");
    const core = series("Core CPI Inflation");
    const points: ClevelandPoint[] = [];
    labels.forEach((label, i) => {
      const a = parseForecast(cpi[i]?.value);
      const c = parseForecast(core[i]?.value);
      const date = /^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?$/.exec(label.trim());
      if (!date || !Number.isFinite(a) || !Number.isFinite(c)) return;
      const mm = Number(date[1]);
      const dd = Number(date[2]);
      if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return;
      points.push({ all: a, core: c, label, mm, dd });
    });
    out.set(month, { month, points, latest: points[points.length - 1] ?? null });
  }
  return out;
}

const caches: Partial<Record<ClevelandKind, { at: number; data: Map<string, ClevelandMonth> | null }>> = {};

/** 读取并缓存；源站不可达时返回 null（页面降级为不画对照），10 分钟后再试 */
export async function loadClevelandNowcast(kind: ClevelandKind = "mom"): Promise<Map<string, ClevelandMonth> | null> {
  const cache = caches[kind];
  if (cache) {
    const ttl = cache.data ? CACHE_TTL_MS : FAILURE_RETRY_MS;
    if (Date.now() - cache.at < ttl) return cache.data;
  }
  try {
    const res = await fetch(CLEVELAND_URLS[kind], {
      headers: { "User-Agent": "finance-site/1.0", Accept: "application/json" },
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = parseClevelandNowcast(await res.json());
    caches[kind] = { at: Date.now(), data };
    return data;
  } catch (error) {
    console.warn(`[usCpiNowcast] 克利夫兰联储 ${kind} nowcast 读取失败：${error instanceof Error ? error.message : error}`);
    caches[kind] = { at: Date.now(), data: null };
    return null;
  }
}
