import type { FetchIncrementalResult } from "../types";
import {
  EIA_PETROLEUM_MONTHLY_PROVIDER,
  findEiaPetroleumMonthlyByCode,
} from "../eiaPetroleumMonthly/catalog";
import {
  clearEiaPetroleumMonthlyCache,
  fetchEiaPetroleumMonthlyWorkbook,
} from "../eiaPetroleumMonthly/client";
import { parseEiaMonthlyWorkbook } from "../eiaPetroleumMonthly/parseWorkbook";

function scrapeConfig(metadata: unknown): {
  provider?: string;
  seriesId?: string;
  url?: string;
  fixturePath?: string;
} {
  if (!metadata || typeof metadata !== "object") return {};
  const scrape = (metadata as Record<string, unknown>).scrape;
  if (!scrape || typeof scrape !== "object") return {};
  const row = scrape as Record<string, unknown>;
  return {
    provider: typeof row.provider === "string" ? row.provider : undefined,
    seriesId: typeof row.seriesId === "string" ? row.seriesId : undefined,
    url: typeof row.url === "string" ? row.url : undefined,
    fixturePath: typeof row.fixturePath === "string" ? row.fixturePath : undefined,
  };
}

export async function fetchEiaPetroleumMonthlyIncremental(
  metadata: unknown,
  instrumentCode: string,
  _obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = findEiaPetroleumMonthlyByCode(instrumentCode);
  const config = scrapeConfig(metadata);
  if (
    !series ||
    config.provider !== EIA_PETROLEUM_MONTHLY_PROVIDER ||
    config.seriesId !== series.sourceSeriesKey
  ) {
    throw new Error(`EIA Monthly worker 分发配置不匹配：${instrumentCode}`);
  }

  const workbook = await fetchEiaPetroleumMonthlyWorkbook(series.sourceSeriesKey, {
    url: config.url,
    fixturePath: config.fixturePath,
  });
  const parsed = parseEiaMonthlyWorkbook(workbook, series);
  return {
    points: parsed.points,
    sourceLatestObsDate: parsed.latestObsDate,
    skippedInvalid: parsed.skippedInvalid,
  };
}

export { clearEiaPetroleumMonthlyCache };
