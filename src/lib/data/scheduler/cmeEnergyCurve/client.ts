import {
  cmeSettlementsUrl,
  cmeTradeDatesUrl,
} from "./catalog";
import {
  parseCmeFinalTradeDates,
  type CmeSettlementPayloadRaw,
  type CmeTradeDateEntry,
} from "./parseSettlements";

const CACHE_TTL_MS = 60_000;
const UA =
  process.env.CME_USER_AGENT?.trim() ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36";

const tradeDatesCache = new Map<number, { at: number; entries: CmeTradeDateEntry[] }>();
const settlementCache = new Map<string, { at: number; payload: CmeSettlementPayloadRaw }>();

async function fetchJson(url: string, label: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`CME ${label} 抓取 HTTP ${res.status}: ${url}`);
  }
  return res.json();
}

export async function fetchCmeFinalTradeDates(productId: number): Promise<CmeTradeDateEntry[]> {
  const cached = tradeDatesCache.get(productId);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.entries;

  const raw = await fetchJson(`${cmeTradeDatesUrl(productId)}?_t=${Date.now()}`, `TradeDate/${productId}`);
  const entries = parseCmeFinalTradeDates(raw);
  tradeDatesCache.set(productId, { at: Date.now(), entries });
  return entries;
}

export async function fetchCmeSettlementPayload(
  productId: number,
  tradeDateUs: string,
): Promise<CmeSettlementPayloadRaw> {
  const key = `${productId}:${tradeDateUs}`;
  const cached = settlementCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.payload;

  const url = `${cmeSettlementsUrl(productId, tradeDateUs)}&_t=${Date.now()}`;
  const raw = (await fetchJson(url, `Settlements/${productId}/${tradeDateUs}`)) as CmeSettlementPayloadRaw;
  settlementCache.set(key, { at: Date.now(), payload: raw });
  return raw;
}

export function clearCmeEnergyCurveCache(): void {
  tradeDatesCache.clear();
  settlementCache.clear();
}
