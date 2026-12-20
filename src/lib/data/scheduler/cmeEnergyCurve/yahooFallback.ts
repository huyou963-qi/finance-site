import { fetchYahooChart } from "../../../equity/yahooChart";
import type { ObservationPoint } from "../types";
import type { CmeEnergyCurveSeries } from "./catalog";

const MONTH_CODES = "FGHJKMNQUVXZ";
const CACHE_TTL_MS = 60_000;

type ActiveContract = {
  symbol: string;
  deliveryMonth: string;
  barsByDate: Map<string, number>;
  latestDate: string;
};

const activeCurveCache = new Map<string, { at: number; contracts: ActiveContract[] }>();

export function nymexContractSymbol(productCode: "CL" | "BZ", year: number, month1To12: number): string {
  const code = MONTH_CODES[month1To12 - 1]!;
  return `${productCode}${code}${String(year % 100).padStart(2, "0")}.NYM`;
}

/**
 * Fallback when CME Group's public JSON returns HTTP 403 from cloud datacenter IPs:
 * probes currently listed NYMEX individual delivery-month contracts on Yahoo
 * (e.g. CLF27.NYM..CLJ27.NYM / BZG27.NYM..BZK27.NYM), selects the first 4 active
 * contracts sharing the latest completed trading date, and returns the requested rank
 * (M1 or M4) over the last ~10 trading days.
 */
async function loadActiveYahooContracts(
  productCode: "CL" | "BZ",
  now: Date = new Date(),
): Promise<ActiveContract[]> {
  const cached = activeCurveCache.get(productCode);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.contracts;

  const found: ActiveContract[] = [];
  const period2 = Math.floor(now.getTime() / 1000) + 86_400;
  const period1 = period2 - 18 * 86_400;

  for (let offset = 0; offset < 10 && found.length < 6; offset++) {
    const idx = now.getUTCMonth() + offset;
    const year = now.getUTCFullYear() + Math.floor(idx / 12);
    const month = (idx % 12) + 1;
    const symbol = nymexContractSymbol(productCode, year, month);
    try {
      const { bars, currentSession } = await fetchYahooChart(symbol, {
        period1,
        period2,
        interval: "1d",
      });
      if (!bars.length) continue;
      const completedBefore =
        currentSession && Number.isFinite(currentSession.start) && Number.isFinite(currentSession.end)
          ? now.getTime() / 1000 >= currentSession.end + 15 * 60
            ? currentSession.end
            : currentSession.start
          : Infinity;
      const barsByDate = new Map<string, number>();
      let latestDate = "";
      for (const bar of bars) {
        if (bar.time >= completedBefore) continue;
        if (!Number.isFinite(bar.close) || bar.close <= 0) continue;
        const iso = new Date(bar.time * 1000).toISOString().slice(0, 10);
        barsByDate.set(iso, Math.round(bar.close * 100) / 100);
        if (iso > latestDate) latestDate = iso;
      }
      if (!latestDate || barsByDate.size === 0) continue;
      found.push({
        symbol,
        deliveryMonth: `${year}-${String(month).padStart(2, "0")}`,
        barsByDate,
        latestDate,
      });
    } catch {
      // Unlisted / expired contract month; continue probing forward.
    }
  }

  if (found.length === 0) {
    throw new Error(`Yahoo NYMEX 曲线回退未探测到任何挂牌合约（${productCode}）`);
  }
  const freshestDate = found.reduce((max, c) => (c.latestDate > max ? c.latestDate : max), "");
  // Keep only actively trading contracts whose latest completed bar matches the freshest market date.
  const active = found.filter((c) => c.latestDate === freshestDate);
  activeCurveCache.set(productCode, { at: Date.now(), contracts: active });
  return active;
}

export async function fetchYahooEnergyCurveFallback(
  series: CmeEnergyCurveSeries,
): Promise<ObservationPoint[]> {
  const active = await loadActiveYahooContracts(series.productCode);
  if (active.length < series.contractRank) {
    throw new Error(
      `Yahoo NYMEX 曲线回退（${series.code}）：活跃合约仅 ${active.length} 个，不足第 ${series.contractRank} 顺位`,
    );
  }
  const target = active[series.contractRank - 1]!;
  const points: ObservationPoint[] = [];
  for (const [iso, value] of [...target.barsByDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (value < series.minValue || value > series.maxValue) continue;
    points.push({ obsDate: new Date(`${iso}T00:00:00.000Z`), value });
  }
  if (points.length === 0) {
    throw new Error(`Yahoo NYMEX 曲线回退（${series.code}/${target.symbol}）：无有效日线点`);
  }
  return points;
}

export function clearYahooEnergyCurveFallbackCache(): void {
  activeCurveCache.clear();
}
