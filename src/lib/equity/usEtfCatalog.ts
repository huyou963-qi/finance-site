/**
 * 离线美股 ETF / 基金目录查询（零网络 IO，纯内存 O(1) 查找）。
 *
 * 数据来源：
 * 1. 提交进 git 的 Nasdaq Trader 官方 ETF 快照 `src/lib/equity/data/us-etf-directory.json`（ETF=Y）；
 * 2. 站内大类资产研究用到的指数基金代理（Vanguard 债券/TIPS 共同基金，无上市公司财报）。
 *
 * 供 `queryStockData(..., { dbOnly: true })`（Research MCP / 离线脚本）及冷启动兜底判定 `isFund`，
 * 避免 ETF 报表/估值/内部人列误报为 `uncovered`，也不污染 `mds.equity_security` 上市公司主表。
 */
import etfSnapshotJson from "./data/us-etf-directory.json";

export type OfflineUsEtfEntry = {
  symbol: string;
  name: string;
  exchange: string;
  fundKind: "ETF" | "MUTUAL_FUND";
};

type EtfSnapshot = {
  source: string;
  generatedAt: string;
  count: number;
  tsv: string;
};

/** 大类资产研究用到的 Vanguard 开放式基金（非 SEC 上市公司，无公司财报） */
const KNOWN_MUTUAL_FUNDS: readonly OfflineUsEtfEntry[] = [
  { symbol: "VUSTX", name: "Vanguard Long-Term Treasury Fund", exchange: "NASDAQ", fundKind: "MUTUAL_FUND" },
  { symbol: "VFISX", name: "Vanguard Short-Term Treasury Fund", exchange: "NASDAQ", fundKind: "MUTUAL_FUND" },
  { symbol: "VIPSX", name: "Vanguard Inflation-Protected Securities Fund", exchange: "NASDAQ", fundKind: "MUTUAL_FUND" },
  { symbol: "VWESX", name: "Vanguard Long-Term Investment-Grade Fund", exchange: "NASDAQ", fundKind: "MUTUAL_FUND" },
  { symbol: "VWEHX", name: "Vanguard High-Yield Corporate Fund", exchange: "NASDAQ", fundKind: "MUTUAL_FUND" },
];

let etfMap: Map<string, OfflineUsEtfEntry> | null = null;

function getEtfMap(): Map<string, OfflineUsEtfEntry> {
  if (etfMap) return etfMap;
  const map = new Map<string, OfflineUsEtfEntry>();
  const parsed = etfSnapshotJson as unknown as EtfSnapshot;
  for (const line of (parsed.tsv ?? "").split("\n")) {
    if (!line) continue;
    const [rawSym, name, exchange] = line.split("\t");
    const symbol = rawSym?.trim().toUpperCase().replace(".", "-");
    if (!symbol) continue;
    map.set(symbol, {
      symbol,
      name: name || symbol,
      exchange: exchange || "US",
      fundKind: "ETF",
    });
  }
  for (const fund of KNOWN_MUTUAL_FUNDS) {
    if (!map.has(fund.symbol)) map.set(fund.symbol, fund);
  }
  etfMap = map;
  return map;
}

function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase().replace(".", "-");
}

/** 查询离线美股 ETF / 基金条目（命中则说明该标的为 ETF 或基金，不适用公司财报） */
export function findOfflineUsEtf(symbol: string): OfflineUsEtfEntry | null {
  const key = normalizeSymbol(symbol);
  if (!key) return null;
  return getEtfMap().get(key) ?? null;
}

export function isOfflineUsFund(symbol: string): boolean {
  return findOfflineUsEtf(symbol) !== null;
}

/** 兼容显式写入 `equity_security.metadata.securityType`（ETF / FUND）的基金标的 */
export function isSecurityMetadataFund(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const raw = (metadata as Record<string, unknown>).securityType;
  if (typeof raw !== "string") return false;
  const norm = raw.trim().toUpperCase();
  return norm === "ETF" || norm === "FUND" || norm === "MUTUAL_FUND";
}

export function offlineUsEtfCount(): number {
  return getEtfMap().size;
}
