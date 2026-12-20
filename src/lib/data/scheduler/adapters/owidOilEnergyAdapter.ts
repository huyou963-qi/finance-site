import type { FetchIncrementalResult } from "../types";
import { OWID_OIL_PROVIDER, findOwidOilSeriesByCode } from "../owidOilEnergy/catalog";
import { clearOwidOilCsvCache, fetchOwidOilCsv } from "../owidOilEnergy/client";
import { parseOwidOilCsv } from "../owidOilEnergy/parseCsv";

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

export async function fetchOwidOilEnergyIncremental(
  metadata: unknown,
  instrumentCode: string,
  _obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = findOwidOilSeriesByCode(instrumentCode);
  const config = scrapeConfig(metadata);
  if (
    !series ||
    config.provider !== OWID_OIL_PROVIDER ||
    config.seriesId !== series.sourceSeriesKey
  ) {
    throw new Error(`OWID Oil worker 分发配置不匹配：${instrumentCode}`);
  }
  const { text } = await fetchOwidOilCsv({ fixturePath: config.fixturePath });
  const parsed = parseOwidOilCsv(text, series);
  return {
    points: parsed.points,
    sourceLatestObsDate: parsed.latestObsDate,
    skippedInvalid: parsed.skippedInvalid,
  };
}

export { clearOwidOilCsvCache };
