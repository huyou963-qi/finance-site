import type { FetchIncrementalResult } from "../types";
import { fetchNbsIndustrialEnterpriseSeries } from "../nbsIndustrialEnterprise/client";
import {
  nbsIeSeriesByCode,
  type IeFrequency,
  type IeSeries,
} from "../nbsIndustrialEnterprise/catalog";

function config(metadata: unknown, code: string): IeSeries {
  const known = nbsIeSeriesByCode(code);
  const scrape =
    metadata && typeof metadata === "object"
      ? (metadata as Record<string, unknown>).scrape
      : null;
  if (!scrape || typeof scrape !== "object") {
    if (known) return known;
    throw new Error("国家数据工业企业缺少 scrape 配置");
  }
  const x = scrape as Record<string, unknown>;
  if (
    typeof x.cid !== "string" ||
    typeof x.indicatorId !== "string" ||
    (x.frequency !== "monthly" && x.frequency !== "quarterly")
  ) {
    if (known) return known;
    throw new Error("国家数据工业企业 scrape 配置不完整");
  }
  return {
    code,
    displayName: known?.displayName ?? code,
    shortName: known?.shortName ?? code,
    frequency: x.frequency as IeFrequency,
    unit: known?.unit ?? "%",
    cid: x.cid,
    indicatorId: x.indicatorId,
    packageId: known?.packageId ?? "cn.nbs.industrial-enterprise-finance",
    min: known?.min ?? Number.NEGATIVE_INFINITY,
    max: known?.max ?? Number.POSITIVE_INFINITY,
    startYear: known?.startYear ?? 2012,
  };
}

export async function fetchNbsIndustrialEnterpriseIncremental(
  metadata: unknown,
  code: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = config(metadata, code);
  const start = new Date(`${obsStart}T00:00:00.000Z`);
  const points = await fetchNbsIndustrialEnterpriseSeries(
    series,
    Math.max(series.startYear, start.getUTCFullYear()),
  );
  const filtered = points.filter((x) => x.obsDate >= start);
  return {
    points: filtered,
    sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
    skippedInvalid: 0,
  };
}
