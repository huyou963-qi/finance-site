import type { FetchIncrementalResult } from "../types";
import { fetchNbsProductOutputSeries } from "../nbsProductOutput/client";
import { NBS_PRODUCT_OUTPUT_SERIES } from "../nbsProductOutput/catalog";

export async function fetchNbsProductOutputIncremental(
  metadata: unknown,
  code: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const fromCatalog = NBS_PRODUCT_OUTPUT_SERIES.find((x) => x.code === code);
  if (!fromCatalog) {
    const s =
      metadata && typeof metadata === "object"
        ? (metadata as Record<string, unknown>).scrape
        : null;
    if (!s || typeof s !== "object") throw new Error("国家数据产品产量缺少 scrape 配置");
    throw new Error(`国家数据产品产量未知序列 ${code}`);
  }
  const start = new Date(`${obsStart}T00:00:00.000Z`);
  const points = await fetchNbsProductOutputSeries(
    fromCatalog,
    start.getUTCFullYear(),
  );
  const filtered = points.filter((x) => x.obsDate >= start);
  return {
    points: filtered,
    sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
    skippedInvalid: 0,
  };
}
