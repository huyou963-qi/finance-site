import type { FetchIncrementalResult } from "../types";
import { fetchNbsPopulationSeries } from "../nbsPopulation/client";
import { NBS_POPULATION_SERIES } from "../nbsPopulation/catalog";

function seriesFromMetadata(metadata: unknown, code: string) {
  const fromCatalog = NBS_POPULATION_SERIES.find((x) => x.code === code);
  if (fromCatalog) return fromCatalog;
  const s =
    metadata && typeof metadata === "object"
      ? (metadata as Record<string, unknown>).scrape
      : null;
  if (!s || typeof s !== "object") throw new Error("国家数据人口缺少 scrape 配置");
  const x = s as Record<string, unknown>;
  if (
    typeof x.cid !== "string" ||
    typeof x.indicatorId !== "string" ||
    typeof x.minValue !== "number" ||
    typeof x.maxValue !== "number"
  ) {
    throw new Error("国家数据人口 scrape 配置不完整");
  }
  return {
    code,
    name: code,
    group: "stock" as const,
    unit: "万人" as const,
    cid: x.cid,
    indicatorId: x.indicatorId,
    minValue: x.minValue,
    maxValue: x.maxValue,
  };
}

export async function fetchNbsPopulationIncremental(
  metadata: unknown,
  code: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = seriesFromMetadata(metadata, code);
  const start = new Date(`${obsStart}T00:00:00.000Z`);
  const points = await fetchNbsPopulationSeries(series, start.getUTCFullYear());
  const filtered = points.filter((x) => x.obsDate >= start);
  return {
    points: filtered,
    sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
    skippedInvalid: 0,
  };
}
