import type { ObservationPoint } from "../types";
import type { PopulationSeries } from "./catalog";

type Response = {
  data?: Array<{ code?: unknown; values?: Array<{ _id?: unknown; value?: unknown }> }>;
};

/**
 * 国家数据年度人口 esData：时期码 YYYYYY；空值代表尚未发布。
 * 观测日取当年 1 月 1 日（与项目内其他年度序列一致）。
 */
export function parseNbsPopulationResponse(
  payload: Response,
  series: readonly Pick<PopulationSeries, "indicatorId" | "minValue" | "maxValue">[],
): Map<string, ObservationPoint[]> {
  if (!Array.isArray(payload.data)) throw new Error("国家数据人口：响应缺少 data");
  const byId = new Map(series.map((item) => [item.indicatorId, item] as const));
  const out = new Map(series.map((item) => [item.indicatorId, [] as ObservationPoint[]]));
  for (const period of payload.data) {
    const m = /^(\d{4})YY$/.exec(String(period.code ?? ""));
    if (!m) continue;
    const year = Number(m[1]);
    const obsDate = new Date(Date.UTC(year, 0, 1));
    for (const row of period.values ?? []) {
      const id = typeof row._id === "string" ? row._id : "";
      const meta = byId.get(id);
      if (!meta || !out.has(id) || row.value == null || row.value === "") continue;
      const value =
        typeof row.value === "number" ? row.value : Number(String(row.value).replace(/,/g, ""));
      if (!Number.isFinite(value) || value < meta.minValue || value > meta.maxValue) {
        throw new Error(`国家数据人口：${String(period.code)} 数值异常（${id}=${String(row.value)}）`);
      }
      out.get(id)!.push({ obsDate, value });
    }
  }
  for (const [id, points] of out) {
    const deduped = new Map(points.map((point) => [point.obsDate.getTime(), point]));
    out.set(
      id,
      [...deduped.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()),
    );
  }
  return out;
}
