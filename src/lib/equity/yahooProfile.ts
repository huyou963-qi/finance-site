/**
 * Yahoo Finance quoteSummary（assetProfile + summaryDetail + price）公司资料读取器。
 * 免费、无 FMP 250 次/日限额，作为英文主营业务简介（longBusinessSummary）、CEO、
 * Beta、52 周区间、股息与员工数的主力/兜底数据源。
 */

const YAHOO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SESSION_TTL_MS = 25 * 60 * 1000;

type YahooSession = {
  cookie: string;
  crumb: string;
  fetchedAt: number;
};

let cachedSession: YahooSession | null = null;
let inflightSession: Promise<YahooSession> | null = null;

export type YahooCompanyProfile = {
  symbol: string;
  companyName?: string;
  description?: string;
  ceo?: string;
  fullTimeEmployees?: number;
  exchange?: string;
  exchangeFullName?: string;
  currency?: string;
  country?: string;
  city?: string;
  state?: string;
  address?: string;
  zip?: string;
  phone?: string;
  website?: string;
  irUrl?: string;
  beta?: number;
  lastDividend?: number;
  range?: string;
  marketCap?: number;
  sector?: string;
  industry?: string;
  isEtf?: boolean;
  isFund?: boolean;
  isAdr?: boolean;
};

function cleanStr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s : undefined;
}

function cleanLongText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return s ? s : undefined;
}

function rawNum(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (v && typeof v === "object" && "raw" in v) {
    const n = (v as { raw?: unknown }).raw;
    if (typeof n === "number" && Number.isFinite(n)) return n;
  }
  return undefined;
}

function intNum(v: unknown): number | undefined {
  const n = rawNum(v);
  if (n == null || n < 0) return undefined;
  return Math.round(n);
}

export function normalizeYahooSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\./g, "-");
}

function pickCeoName(officers: unknown): string | undefined {
  if (!Array.isArray(officers)) return undefined;
  for (const item of officers) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const title = typeof row.title === "string" ? row.title : "";
    if (/\bchief executive\b|\bceo\b/i.test(title)) {
      const name = cleanStr(row.name);
      if (name) return name;
    }
  }
  return undefined;
}

function mapExchangeShort(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const u = name.toUpperCase();
  if (u.includes("NASDAQ") || u === "NMS" || u === "NCM" || u === "NGM") return "NASDAQ";
  if (u.includes("NYSE") || u === "NYQ") return "NYSE";
  if (u.includes("AMEX") || u === "ASE") return "AMEX";
  if (u.includes("BATS") || u.includes("CBOE")) return "CBOE";
  return name;
}

export function parseYahooQuoteSummary(
  symbol: string,
  json: unknown,
): YahooCompanyProfile | null {
  if (!json || typeof json !== "object") return null;
  const qs = (json as { quoteSummary?: { result?: unknown[] } }).quoteSummary;
  const result = Array.isArray(qs?.result) ? qs.result[0] : null;
  if (!result || typeof result !== "object") return null;

  const r = result as Record<string, Record<string, unknown> | undefined>;
  const ap = r.assetProfile ?? {};
  const sd = r.summaryDetail ?? {};
  const pr = r.price ?? {};

  const description = cleanLongText(ap.longBusinessSummary);
  const companyName = cleanStr(pr.longName) ?? cleanStr(pr.shortName);
  const website = cleanStr(ap.website);
  const irUrl = cleanStr(ap.irWebsite) ?? website;
  const low52 = rawNum(sd.fiftyTwoWeekLow);
  const high52 = rawNum(sd.fiftyTwoWeekHigh);
  const range =
    low52 != null && high52 != null && low52 > 0 && high52 > 0
      ? `${low52}-${high52}`
      : undefined;

  const exchangeFullName = cleanStr(pr.exchangeName);
  const quoteType = cleanStr(pr.quoteType)?.toUpperCase();
  const isEtf = quoteType === "ETF" ? true : undefined;
  const isFund = quoteType === "MUTUALFUND" ? true : undefined;
  const isAdr =
    companyName && /\b(ADR|ADS|Depositary Shares)\b/i.test(companyName) ? true : undefined;

  const address = [cleanStr(ap.address1), cleanStr(ap.address2)].filter(Boolean).join(", ") || undefined;

  if (!description && !companyName && !website && !cleanStr(ap.sector)) return null;

  return {
    symbol: symbol.trim().toUpperCase(),
    companyName,
    description,
    ceo: pickCeoName(ap.companyOfficers),
    fullTimeEmployees: intNum(ap.fullTimeEmployees),
    exchange: mapExchangeShort(exchangeFullName),
    exchangeFullName,
    currency: cleanStr(pr.currency),
    country: cleanStr(ap.country),
    city: cleanStr(ap.city),
    state: cleanStr(ap.state),
    address,
    zip: cleanStr(ap.zip),
    phone: cleanStr(ap.phone),
    website,
    irUrl,
    beta: rawNum(sd.beta),
    lastDividend: rawNum(sd.dividendRate) ?? rawNum(sd.trailingAnnualDividendRate),
    range,
    marketCap: rawNum(pr.marketCap),
    sector: cleanStr(ap.sector),
    industry: cleanStr(ap.industry),
    isEtf,
    isFund,
    isAdr,
  };
}

async function acquireYahooSession(timeoutMs: number): Promise<YahooSession> {
  const r1 = await fetch("https://fc.yahoo.com", {
    headers: { "User-Agent": YAHOO_UA },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const setCookies =
    typeof r1.headers.getSetCookie === "function"
      ? r1.headers.getSetCookie()
      : [r1.headers.get("set-cookie") ?? ""];
  const cookie = setCookies
    .map((c) => c.split(";")[0]?.trim())
    .filter((c): c is string => Boolean(c))
    .join("; ");
  if (!cookie) throw new Error("Yahoo session cookie 缺失");

  const r2 = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", {
    headers: { "User-Agent": YAHOO_UA, Cookie: cookie },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r2.ok) throw new Error(`Yahoo crumb HTTP ${r2.status}`);
  const crumb = (await r2.text()).trim();
  if (!crumb || crumb.startsWith("<")) throw new Error("Yahoo crumb 无效");

  return { cookie, crumb, fetchedAt: Date.now() };
}

async function getYahooSession(forceRefresh = false, timeoutMs = 10_000): Promise<YahooSession> {
  if (
    !forceRefresh &&
    cachedSession &&
    Date.now() - cachedSession.fetchedAt < SESSION_TTL_MS
  ) {
    return cachedSession;
  }
  if (!forceRefresh && inflightSession) return inflightSession;
  const p = acquireYahooSession(timeoutMs)
    .then((session) => {
      cachedSession = session;
      return session;
    })
    .finally(() => {
      if (inflightSession === p) inflightSession = null;
    });
  inflightSession = p;
  return p;
}

export async function fetchYahooCompanyProfile(
  symbol: string,
  timeoutMs = 10_000,
): Promise<YahooCompanyProfile | null> {
  const yahooSym = normalizeYahooSymbol(symbol);

  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await getYahooSession(attempt > 0, timeoutMs);
    const url =
      `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(yahooSym)}` +
      `?modules=assetProfile,summaryDetail,price&crumb=${encodeURIComponent(session.crumb)}`;

    const res = await fetch(url, {
      headers: {
        "User-Agent": YAHOO_UA,
        Cookie: session.cookie,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 404) return null;
    if ((res.status === 401 || res.status === 403) && attempt === 0) {
      cachedSession = null;
      continue;
    }
    if (res.status === 429) {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
        continue;
      }
      throw new Error("Yahoo quoteSummary HTTP 429");
    }
    if (!res.ok) {
      throw new Error(`Yahoo quoteSummary HTTP ${res.status}`);
    }

    const json = (await res.json()) as unknown;
    return parseYahooQuoteSummary(symbol, json);
  }
  return null;
}
