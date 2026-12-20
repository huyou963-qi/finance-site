import type { FetchIncrementalResult } from "../types";
import {
  FHFA_NMDB_PROVIDER,
  HUD_EHS_PROVIDER,
  NAHB_HMI_PROVIDER,
  US_HOUSING_OFFICIAL_BY_CODE,
} from "../usHousingOfficial/catalog";
import { fetchFhfaNmdbOutstandingSeries } from "../usHousingOfficial/fhfaNmdb";
import { fetchHudExistingHomeSales } from "../usHousingOfficial/hudExistingHomeSales";
import { fetchNahbHmiBundle, type NahbHmiSeriesKey } from "../usHousingOfficial/nahbHmi";

function filterFrom(
  points: { obsDate: Date; value: number }[],
  obsStart: string,
): FetchIncrementalResult {
  const start = new Date(`${obsStart}T00:00:00Z`);
  return {
    points: points.filter((p) => p.obsDate >= start),
    sourceLatestObsDate: points.at(-1)?.obsDate ?? null,
    skippedInvalid: 0,
  };
}

export async function fetchNahbHmiIncremental(
  metadata: unknown,
  instrumentCode: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const def = US_HOUSING_OFFICIAL_BY_CODE.get(instrumentCode);
  const scrape = (metadata as { scrape?: { provider?: string } } | null)?.scrape;
  if (!def || def.provider !== NAHB_HMI_PROVIDER || scrape?.provider !== NAHB_HMI_PROVIDER) {
    throw new Error(`Invalid NAHB HMI routing: ${instrumentCode}`);
  }
  const bundle = await fetchNahbHmiBundle();
  const points = bundle.series[def.sourceSeriesKey as NahbHmiSeriesKey];
  if (!points?.length) throw new Error(`NAHB HMI series missing: ${def.sourceSeriesKey}`);
  return {
    ...filterFrom(points, obsStart),
    sourceMetadata: {
      t2Url: bundle.t2Url,
      t3Url: bundle.t3Url,
    },
  };
}

export async function fetchFhfaNmdbIncremental(
  metadata: unknown,
  instrumentCode: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const def = US_HOUSING_OFFICIAL_BY_CODE.get(instrumentCode);
  const scrape = (metadata as { scrape?: { provider?: string } } | null)?.scrape;
  if (!def || def.provider !== FHFA_NMDB_PROVIDER || scrape?.provider !== FHFA_NMDB_PROVIDER) {
    throw new Error(`Invalid FHFA NMDB routing: ${instrumentCode}`);
  }
  const allSeries = await fetchFhfaNmdbOutstandingSeries();
  const points = allSeries.get(def.sourceSeriesKey);
  if (!points?.length) throw new Error(`FHFA NMDB series missing: ${def.sourceSeriesKey}`);
  return filterFrom(points, obsStart);
}

export async function fetchHudExistingHomeSalesIncremental(
  metadata: unknown,
  instrumentCode: string,
  obsStart: string,
): Promise<FetchIncrementalResult> {
  const def = US_HOUSING_OFFICIAL_BY_CODE.get(instrumentCode);
  const scrape = (metadata as { scrape?: { provider?: string } } | null)?.scrape;
  if (!def || def.provider !== HUD_EHS_PROVIDER || scrape?.provider !== HUD_EHS_PROVIDER) {
    throw new Error(`Invalid HUD Existing Home Sales routing: ${instrumentCode}`);
  }
  const data = await fetchHudExistingHomeSales();
  if (def.sourceSeriesKey === "Sales_Annual|ExSold_US") {
    return filterFrom(data.annualUnits, obsStart);
  }
  if (def.sourceSeriesKey === "Prices_Annual|ExPrice_US") {
    return filterFrom(data.existingPriceAnnual, obsStart);
  }
  if (def.sourceSeriesKey === "HAI_Annual|FIXED_US") {
    return filterFrom(data.haiAnnual, obsStart);
  }
  throw new Error(`Unsupported HUD Existing Home Sales series key: ${def.sourceSeriesKey}`);
}
