import { computeUsCpiNowcast, toPublicUsCpiPayload } from "@/lib/forecast/usCpi/service";
import { computeUsNfpNowcast, toPublicUsNfpPayload } from "@/lib/forecast/usNfp/service";
import { computeUsGdpNowcast, toPublicUsGdpPayload } from "@/lib/forecast/usGdp/service";
import { MarketError } from "@/lib/market/schema";
import { createBoundedCache } from "@/lib/observability/boundedCache";
import { createLogger } from "@/lib/observability/logger";
import { absoluteUrl } from "@/lib/seo/siteUrl";

const forecastLog = createLogger("research-mcp:forecasts");

export const forecastFeatures = {
  "us-cpi": "forecast-us-cpi",
  "us-nfp": "forecast-us-nfp",
  "us-gdp": "forecast-us-gdp",
} as const;

type Forecast = keyof typeof forecastFeatures;
const ttlMs = 30 * 60_000;
const dbOnly = { dbOnly: true };

async function computeSummary(key: Forecast) {
  const websiteUrl = absoluteUrl(`/forecast/${key}`);
  const now = new Date();
  if (key === "us-cpi") {
    const { generatedAt, targetMonth, latestCpiMonth, observedThrough, headline, core, hasFallback } =
      toPublicUsCpiPayload(await computeUsCpiNowcast(now, dbOnly));
    const read = ({ mom, low, high, yoy }: typeof headline) => ({ mom, low, high, yoy });
    return { forecast: key, generatedAt, targetMonth, latestCpiMonth, observedThrough,
      headline: read(headline), core: read(core), hasFallback, unit: "percent", websiteUrl };
  }
  if (key === "us-nfp") {
    const { generatedAt, targetMonth, latestNfpMonth, asOf, nowcast, low, high, release } =
      toPublicUsNfpPayload(await computeUsNfpNowcast(now, dbOnly));
    return { forecast: key, generatedAt, targetMonth, latestNfpMonth, asOf, nowcast, low, high, release, unit: "thousand_jobs", websiteUrl };
  }
  const { generatedAt, targetQuarter, latestQuarter, asOf, nowcast, low, high } =
    toPublicUsGdpPayload(await computeUsGdpNowcast(now, dbOnly));
  return { forecast: key, generatedAt, targetQuarter, latestQuarter, asOf, nowcast, low, high, unit: "real_percent_qoq_annualized", websiteUrl };
}

type ForecastSummaryResult = Awaited<ReturnType<typeof computeSummary>>;
const cache = createBoundedCache<ForecastSummaryResult | null>({
  name: "research-mcp:forecasts",
  maxEntries: 16,
  ttlMs,
});
const inFlight = new Map<Forecast, ReturnType<typeof computeSummary>>();

export async function getForecastSummary(key: Forecast) {
  if (key === "us-nfp") {
    try {
      return await computeSummary(key);
    } catch (error) {
      forecastLog.error("forecast unavailable", { forecast: key, error });
      throw new MarketError("FORECAST_UNAVAILABLE", "站内数据暂时无法生成预测摘要");
    }
  }
  const hit = cache.get(key);
  if (hit !== undefined) {
    if (hit) return hit;
    throw new MarketError("FORECAST_UNAVAILABLE", "站内数据暂不足以生成预测摘要");
  }
  const pending = inFlight.get(key);
  if (pending) return pending;
  const work = computeSummary(key).then(result => {
    cache.set(key, result, ttlMs);
    return result;
  }).catch(error => {
    forecastLog.error("forecast unavailable", { forecast: key, error });
    cache.set(key, null, 60_000);
    throw new MarketError("FORECAST_UNAVAILABLE", "站内数据暂时无法生成预测摘要");
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}
