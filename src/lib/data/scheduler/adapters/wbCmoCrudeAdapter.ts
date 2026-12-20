import type { FetchIncrementalResult } from "../types";
import { WB_CMO_PROVIDER, findWbCmoCrudeByCode } from "../wbCmoCrude/catalog";
import { clearWbCmoCache, fetchWbCmoWorkbook } from "../wbCmoCrude/client";
import { parseWbCmoWorkbook } from "../wbCmoCrude/parseWorkbook";

function scrapeConfig(metadata: unknown): {
  provider?: string;
  seriesId?: string;
  fixturePath?: string;
} {
  if (!metadata || typeof metadata !== "object") return {};
  const scrape = (metadata as Record<string, unknown>).scrape;
  if (!scrape || typeof scrape !== "object") return {};
  const row = scrape as Record<string, unknown>;
  return {
    provider: typeof row.provider === "string" ? row.provider : undefined,
    seriesId: typeof row.seriesId === "string" ? row.seriesId : undefined,
    fixturePath: typeof row.fixturePath === "string" ? row.fixturePath : undefined,
  };
}

export async function fetchWbCmoCrudeIncremental(
  metadata: unknown,
  instrumentCode: string,
  _obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = findWbCmoCrudeByCode(instrumentCode);
  const config = scrapeConfig(metadata);
  if (
    !series ||
    config.provider !== WB_CMO_PROVIDER ||
    config.seriesId !== series.sourceSeriesKey
  ) {
    throw new Error(`WB CMO worker 分发配置不匹配：${instrumentCode}`);
  }
  const { workbook } = await fetchWbCmoWorkbook({ fixturePath: config.fixturePath });
  const parsed = parseWbCmoWorkbook(workbook, series);
  return {
    points: parsed.points,
    sourceLatestObsDate: parsed.latestObsDate,
    skippedInvalid: parsed.skippedInvalid,
  };
}

export { clearWbCmoCache };
