import type { FetchIncrementalResult, ObservationPoint } from "../types";
import {
  CME_ENERGY_CURVE_PROVIDER,
  findCmeEnergyCurveSeriesByCode,
} from "../cmeEnergyCurve/catalog";
import {
  clearCmeEnergyCurveCache,
  fetchCmeFinalTradeDates,
  fetchCmeSettlementPayload,
} from "../cmeEnergyCurve/client";
import { parseCmeSettlementRank } from "../cmeEnergyCurve/parseSettlements";
import {
  clearYahooEnergyCurveFallbackCache,
  fetchYahooEnergyCurveFallback,
} from "../cmeEnergyCurve/yahooFallback";

function scrapeConfig(metadata: unknown): { provider?: string; seriesId?: string } {
  if (!metadata || typeof metadata !== "object") return {};
  const scrape = (metadata as Record<string, unknown>).scrape;
  if (!scrape || typeof scrape !== "object") return {};
  const row = scrape as Record<string, unknown>;
  return {
    provider: typeof row.provider === "string" ? row.provider : undefined,
    seriesId: typeof row.seriesId === "string" ? row.seriesId : undefined,
  };
}

export async function fetchCmeEnergyCurveIncremental(
  metadata: unknown,
  instrumentCode: string,
  _obsStart: string,
): Promise<FetchIncrementalResult> {
  const series = findCmeEnergyCurveSeriesByCode(instrumentCode);
  const config = scrapeConfig(metadata);
  if (
    !series ||
    config.provider !== CME_ENERGY_CURVE_PROVIDER ||
    config.seriesId !== series.sourceSeriesKey
  ) {
    throw new Error(`CME 能源期货曲线 worker 分发配置不匹配：${instrumentCode}`);
  }

  try {
    const finalDates = await fetchCmeFinalTradeDates(series.productId);
    if (finalDates.length === 0) {
      throw new Error(`CME ${series.sourceSeriesKey}：未返回任何 Final 交易日`);
    }

    const points: ObservationPoint[] = [];
    for (const entry of finalDates) {
      const payload = await fetchCmeSettlementPayload(series.productId, entry.tradeDateUs);
      const parsed = parseCmeSettlementRank(payload, series, entry.tradeDateUs);
      points.push({ obsDate: parsed.obsDate, value: parsed.value });
    }
    points.sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());

    return {
      points,
      sourceLatestObsDate: points.length > 0 ? points[points.length - 1]!.obsDate : null,
      skippedInvalid: 0,
    };
  } catch (cmeError) {
    // Cloud datacenter IPs (e.g. HK production) may receive HTTP 403 from CME WAF.
    // Fall back to Yahoo individual listed NYMEX delivery-month contracts (identical settlements).
    try {
      const fallbackPoints = await fetchYahooEnergyCurveFallback(series);
      return {
        points: fallbackPoints,
        sourceLatestObsDate:
          fallbackPoints.length > 0 ? fallbackPoints[fallbackPoints.length - 1]!.obsDate : null,
        skippedInvalid: 0,
      };
    } catch (fallbackError) {
      throw new Error(
        `CME 抓取失败（${cmeError instanceof Error ? cmeError.message : String(cmeError)}）；` +
          `Yahoo 合约曲线回退也失败（${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}）`,
      );
    }
  }
}

export function clearCmeEnergyCurveAllCaches(): void {
  clearCmeEnergyCurveCache();
  clearYahooEnergyCurveFallbackCache();
}

export { clearCmeEnergyCurveCache };
