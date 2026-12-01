import type { ObservationPoint } from "../types";
import { nbsFetchEsData, parseNbsMonthlyEsData } from "../nbsDataApi";
import {
  NBS_RETAIL_COMPONENTS,
  NBS_RETAIL_GOODS_LEAVES,
  NBS_RETAIL_ROOT_ID, // pragma: allowlist secret
  RETAIL_GOODS_MEASURES,
  RETAIL_MEASURES,
  retailCode,
  retailGoodsCode,
} from "./catalog";

let cache: { at: number; points: Map<string, ObservationPoint[]>; latest: Date } | null = null;

export async function fetchNbsRetailHistory() {
  if (cache && Date.now() - cache.at < 300_000) return cache;
  const points = new Map<string, ObservationPoint[]>();
  let latest = new Date(0);

  for (const component of NBS_RETAIL_COMPONENTS) {
    const ids = Object.values(component.ids);
    const payload = await nbsFetchEsData({
      cid: component.cid,
      indicatorIds: ids,
      startYear: 2000,
      period: "monthly",
      rootId: NBS_RETAIL_ROOT_ID, // pragma: allowlist secret
      context: `国家数据社零 ${component.label}`,
    });
    const measureById = new Map(RETAIL_MEASURES.map((m) => [component.ids[m.key], m.key]));
    const byId = parseNbsMonthlyEsData(payload, ids, {
      context: `国家数据社零 ${component.label}`,
    });
    for (const [id, rows] of byId) {
      const measure = measureById.get(id);
      if (!measure) continue;
      const code = retailCode(component.key, measure);
      const existing = points.get(code) ?? [];
      for (const point of rows) {
        existing.push(point);
        if (point.obsDate > latest) latest = point.obsDate;
      }
      points.set(code, existing);
    }
  }

  for (const leaf of NBS_RETAIL_GOODS_LEAVES) {
    const ids = Object.values(leaf.ids);
    const payload = await nbsFetchEsData({
      cid: leaf.cid,
      indicatorIds: ids,
      startYear: 2000,
      period: "monthly",
      rootId: NBS_RETAIL_ROOT_ID, // pragma: allowlist secret
      context: `国家数据社零品类 ${leaf.label}`,
    });
    const measureById = new Map(RETAIL_GOODS_MEASURES.map((m) => [leaf.ids[m.key], m.key]));
    const byId = parseNbsMonthlyEsData(payload, ids, {
      context: `国家数据社零品类 ${leaf.label}`,
    });
    for (const [id, rows] of byId) {
      const measure = measureById.get(id);
      if (!measure) continue;
      const code = retailGoodsCode(leaf, measure);
      const existing = points.get(code) ?? [];
      for (const point of rows) {
        existing.push(point);
        if (point.obsDate > latest) latest = point.obsDate;
      }
      points.set(code, existing);
    }
  }

  for (const [code, rows] of points) {
    points.set(
      code,
      rows.sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()),
    );
  }
  if (latest.getTime() === 0) throw new Error("国家数据社零未返回观测");
  return (cache = { at: Date.now(), points, latest });
}
