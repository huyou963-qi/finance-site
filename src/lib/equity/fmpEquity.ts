/**
 * FMP equity helpers（profile / sector performance / statements）。
 * 密钥仅服务端使用。
 */

const FMP_BASE = "https://financialmodelingprep.com/stable";

function fmpKey(): string {
  const key = process.env.FMP_API_KEY?.trim();
  if (!key) throw new Error("未配置 FMP_API_KEY");
  return key;
}

export function fmpQuarterlyLimit(): number {
  const raw = Number(process.env.FMP_QUARTERLY_LIMIT ?? 5);
  if (!Number.isFinite(raw) || raw < 1) return 5;
  return Math.min(5, Math.floor(raw));
}

async function fmpGetJson(endpoint: string, label: string): Promise<unknown> {
  const sep = endpoint.includes("?") ? "&" : "?";
  const url = `${FMP_BASE}${endpoint}${sep}apikey=${fmpKey()}`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new Error(`FMP ${label} 失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`FMP ${label} 返回非 JSON：${text.slice(0, 120)}`);
  }
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function cleanStr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s ? s : undefined;
}

function intNum(v: unknown): number | undefined {
  const n = num(v);
  if (n == null || n < 0) return undefined;
  return Math.round(n);
}

export type FmpProfile = {
  symbol: string;
  companyName?: string;
  cik?: string;
  isin?: string;
  cusip?: string;
  sector?: string;
  industry?: string;
  marketCap?: number;
  website?: string;
  irUrl?: string;
  description?: string;
  ceo?: string;
  fullTimeEmployees?: number;
  ipoDate?: string;
  exchange?: string;
  exchangeFullName?: string;
  currency?: string;
  country?: string;
  city?: string;
  state?: string;
  address?: string;
  zip?: string;
  phone?: string;
  beta?: number;
  lastDividend?: number;
  range?: string;
  isAdr?: boolean;
  isEtf?: boolean;
  isFund?: boolean;
  isActivelyTrading?: boolean;
};

export async function fetchFmpProfile(symbol: string): Promise<FmpProfile | null> {
  const json = await fmpGetJson(`/profile?symbol=${encodeURIComponent(symbol)}`, "profile");
  const row = Array.isArray(json) ? json[0] : json;
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const sym = typeof r.symbol === "string" ? r.symbol.trim().toUpperCase() : symbol;
  return {
    symbol: sym,
    companyName: cleanStr(r.companyName),
    cik: typeof r.cik === "string" ? r.cik.replace(/^0+/, "") || r.cik : undefined,
    isin: cleanStr(r.isin),
    cusip: cleanStr(r.cusip),
    sector: cleanStr(r.sector),
    industry: cleanStr(r.industry),
    marketCap: num(r.marketCap) ?? undefined,
    website: cleanStr(r.website),
    irUrl: cleanStr(r.investorRelationsPage) ?? cleanStr(r.website),
    description: cleanStr(r.description),
    ceo: cleanStr(r.ceo),
    fullTimeEmployees: intNum(r.fullTimeEmployees),
    ipoDate: cleanStr(r.ipoDate),
    exchange: cleanStr(r.exchange),
    exchangeFullName: cleanStr(r.exchangeFullName),
    currency: cleanStr(r.currency),
    country: cleanStr(r.country),
    city: cleanStr(r.city),
    state: cleanStr(r.state),
    address: cleanStr(r.address),
    zip: cleanStr(r.zip),
    phone: cleanStr(r.phone),
    beta: num(r.beta) ?? undefined,
    lastDividend: num(r.lastDividend) ?? undefined,
    range: cleanStr(r.range),
    isAdr: typeof r.isAdr === "boolean" ? r.isAdr : undefined,
    isEtf: typeof r.isEtf === "boolean" ? r.isEtf : undefined,
    isFund: typeof r.isFund === "boolean" ? r.isFund : undefined,
    isActivelyTrading: typeof r.isActivelyTrading === "boolean" ? r.isActivelyTrading : undefined,
  };
}

/** Float SHARES, never freeFloat (percentage) or outstandingShares. Date is the vendor observation date. */
export async function fetchFmpSharesFloat(symbol: string): Promise<{ shares: number; date: string; source: string } | null> {
  const json = await fmpGetJson(`/shares-float?symbol=${encodeURIComponent(symbol)}`, "shares-float");
  const row = Array.isArray(json) ? json.find(r=>r?.symbol===symbol) : null;
  if (!row || typeof row.floatShares !== "number" || !Number.isFinite(row.floatShares) || row.floatShares<=0 || typeof row.date!=="string") return null;
  const date = row.date.slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) return null;
  return { shares:row.floatShares,date,source:`https://financialmodelingprep.com/stable/shares-float?symbol=${encodeURIComponent(symbol)}` };
}

export type FmpSectorPerfPoint = {
  date: string;
  sector: string;
  averageChange: number;
};

export async function fetchFmpSectorPerformance(opts: {
  sector: string;
  from?: string;
  to?: string;
}): Promise<FmpSectorPerfPoint[]> {
  const q = new URLSearchParams();
  q.set("sector", opts.sector);
  if (opts.from) q.set("from", opts.from);
  if (opts.to) q.set("to", opts.to);
  const json = await fmpGetJson(
    `/historical-sector-performance?${q.toString()}`,
    "historical-sector-performance",
  );
  if (!Array.isArray(json)) return [];
  const out: FmpSectorPerfPoint[] = [];
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const date = typeof r.date === "string" ? r.date.slice(0, 10) : "";
    const sector = typeof r.sector === "string" ? r.sector : opts.sector;
    const averageChange = num(r.averageChange);
    if (!date || averageChange == null) continue;
    out.push({ date, sector, averageChange });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type FmpIncomeRow = {
  date: string;
  revenue: number | null;
  eps: number | null;
  grossProfitRatio: number | null;
  operatingIncomeRatio: number | null;
};

export async function fetchFmpIncomeStatement(
  symbol: string,
  limit = fmpQuarterlyLimit(),
): Promise<FmpIncomeRow[]> {
  const json = await fmpGetJson(
    `/income-statement?symbol=${encodeURIComponent(symbol)}&period=quarter&limit=${limit}`,
    "income-statement",
  );
  if (!Array.isArray(json)) return [];
  const out: FmpIncomeRow[] = [];
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const dateRaw = r.date ?? r.fillingDate;
    if (typeof dateRaw !== "string") continue;
    const date = dateRaw.slice(0, 10);
    out.push({
      date,
      revenue: num(r.revenue),
      eps: num(r.epsdiluted) ?? num(r.eps),
      grossProfitRatio: num(r.grossProfitRatio),
      operatingIncomeRatio: num(r.operatingIncomeRatio),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type FmpRatioRow = {
  date: string;
  pe: number | null;
};

export async function fetchFmpRatios(
  symbol: string,
  limit = fmpQuarterlyLimit(),
): Promise<FmpRatioRow[]> {
  const json = await fmpGetJson(
    `/ratios?symbol=${encodeURIComponent(symbol)}&period=quarter&limit=${limit}`,
    "ratios",
  );
  if (!Array.isArray(json)) return [];
  const out: FmpRatioRow[] = [];
  for (const row of json) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const dateRaw = r.date;
    if (typeof dateRaw !== "string") continue;
    out.push({
      date: dateRaw.slice(0, 10),
      pe:
        num(r.priceToEarningsRatio) ??
        num(r.peRatio) ??
        num(r.priceEarningsRatio),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 从季度日期推 period 标签，如 2024Q3 */
export function periodLabelFromDate(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (!Number.isFinite(y) || !Number.isFinite(m)) return date.slice(0, 7);
  const q = Math.ceil(m / 3);
  return `${y}Q${q}`;
}
