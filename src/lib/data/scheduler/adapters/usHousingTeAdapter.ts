import type { FetchIncrementalResult } from "../types";
import { loadTradingEconomicsIndicatorHtml } from "../tradingEconomicsIndicator/client";
import { US_HOUSING_TE_BY_CODE, US_HOUSING_TE_PROVIDER } from "../usHousingTe/catalog";
import { parseTeCalendarActuals } from "../usHousingTe/parseTeCalendarTable";

export async function fetchUsHousingTeIncremental(
  metadata: unknown,
  instrumentCode: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const def = US_HOUSING_TE_BY_CODE.get(instrumentCode);
  const scrape = (metadata as { scrape?: { provider?: string; teUrl?: string } } | null)?.scrape;
  if (!def || scrape?.provider !== US_HOUSING_TE_PROVIDER) {
    throw new Error(`Invalid US Housing TE routing: ${instrumentCode}`);
  }
  const html = await loadTradingEconomicsIndicatorHtml({
    url: scrape.teUrl ?? def.teUrl,
    defaultUrl: def.teUrl,
  });
  const allPoints = parseTeCalendarActuals(html, def.referenceKind);
  const start = new Date(`${obsStart}T00:00:00Z`);
  return {
    points: allPoints.filter((p) => p.obsDate >= start),
    sourceLatestObsDate: allPoints.at(-1)?.obsDate ?? null,
    skippedInvalid: 0,
    sourceMetadata: { teUrl: def.teUrl },
  };
}
