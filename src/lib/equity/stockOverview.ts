/**
 * 个股「基本信息」核心业务层：
 * - Db-First 读取 mds.equity_security.metadata.companyProfile + GICS 分类 + 标普500成分 + 同业速览 + 报表口径
 * - 缓存缺失或超过 30 天时按需懒回补（FMP /stable/profile + SEC EDGAR submissions + 东方财富美股 F10 + 兜底翻译）
 * - 单标的并发去重（inflight 锁）+ 失败短冷却，供页面 API、同步脚本与 Research MCP 复用
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getLatestClosesDbOnly } from "@/lib/equity/equityPriceStore";
import { fetchFmpProfile, type FmpProfile } from "@/lib/equity/fmpEquity";
import { normalizeGicsSector } from "@/lib/equity/gicsCatalog";
import { getIndustryStyle, type IndustryStyleTag } from "@/lib/equity/gicsIndustryCatalog";
import {
  fetchSecCompanySubmissionsMeta,
  type SecCompanySubmissionsMeta,
  type SecFormerName,
} from "@/lib/equity/secEdgar";
import {
  fetchEastmoneyUsProfile,
  translateEnToZh,
  type EastmoneyUsProfile,
} from "@/lib/equity/eastmoneyProfile";
import {
  fetchYahooCompanyProfile,
  type YahooCompanyProfile,
} from "@/lib/equity/yahooProfile";
import {
  detectStatementProfile,
  readStatementLines,
  STATEMENT_PROFILE_NAMES,
  type StatementProfile,
} from "@/lib/equity/statementTemplate";
import type { StockContext } from "@/lib/equity/stockDetail";
import { SP500_INDEX_CODE } from "@/lib/equity/equitySecurities";

export const COMPANY_PROFILE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FAILED_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_OVERVIEW_PEERS = 8;

export type CachedCompanyProfile = {
  version: 1;
  fetchedAt: string;
  fmpFetchedAt?: string | null;
  yahooFetchedAt?: string | null;
  secFetchedAt?: string | null;
  eastmoneyFetchedAt?: string | null;
  legalNameEn?: string | null;
  nameZh?: string | null;
  shortNameZh?: string | null;
  descriptionEn?: string | null;
  descriptionZh?: string | null;
  descriptionZhSource?: "eastmoney" | "translate" | null;
  ceo?: string | null;
  chairman?: string | null;
  fullTimeEmployees?: number | null;
  ipoDate?: string | null;
  foundedDate?: string | null;
  exchange?: string | null;
  exchangeFullName?: string | null;
  currency?: string | null;
  country?: string | null;
  city?: string | null;
  state?: string | null;
  address?: string | null;
  zip?: string | null;
  headquarters?: string | null;
  incorporatedZh?: string | null;
  phone?: string | null;
  website?: string | null;
  irUrl?: string | null;
  isin?: string | null;
  cusip?: string | null;
  ein?: string | null;
  beta?: number | null;
  lastDividend?: number | null;
  range52w?: string | null;
  isAdr?: boolean | null;
  isEtf?: boolean | null;
  isFund?: boolean | null;
  isActivelyTrading?: boolean | null;
  fmpSector?: string | null;
  fmpIndustry?: string | null;
  eastmoneyIndustryZh?: string | null;
  sic?: string | null;
  sicDescription?: string | null;
  fiscalYearEnd?: string | null;
  stateOfIncorporation?: string | null;
  filerCategory?: string | null;
  formerNames?: SecFormerName[];
};

export type StockOverviewPeerItem = {
  symbol: string;
  name: string;
  shortNameZh: string | null;
  marketCap: number | null;
};

export type StockOverviewPayload = {
  identity: {
    symbol: string;
    name: string;
    legalNameEn: string | null;
    nameZh: string | null;
    shortNameZh: string | null;
    formerNames: SecFormerName[];
    exchange: string | null;
    exchangeFullName: string | null;
    currency: string | null;
    securityKind: "common" | "adr" | "etf" | "fund";
    isSp500: boolean;
    isActivelyTrading: boolean | null;
  };
  classification: {
    gics: {
      sector: string;
      sectorNameZh: string;
      sectorSlug: string;
      sectorEtf: string;
      industryGroup: string | null;
      industry: string | null;
      industrySlug: string | null;
      industryCode: string | null;
      industryStyle: IndustryStyleTag | null;
      subIndustry: string | null;
    } | null;
    sic: {
      code: string;
      description: string | null;
    } | null;
    fmpFallback: {
      sector: string | null;
      industry: string | null;
    } | null;
    eastmoneyIndustryZh: string | null;
    statementProfile: {
      code: StatementProfile;
      nameZh: string;
    } | null;
  };
  business: {
    descriptionEn: string | null;
    descriptionZh: string | null;
    descriptionZhSource: "eastmoney" | "translate" | null;
    sec10kUrl: string | null;
    sec10kFiledAt: string | null;
  };
  snapshot: {
    price: number | null;
    marketCap: number | null;
    marketCapSource: "computed" | "cached" | null;
    range52w: { low: number; high: number } | null;
    beta: number | null;
    lastDividend: number | null;
    dividendYield: number | null;
    fullTimeEmployees: number | null;
    ipoDate: string | null;
    foundedDate: string | null;
  };
  corporate: {
    ceo: string | null;
    chairman: string | null;
    headquarters: string | null;
    country: string | null;
    stateOfIncorporation: string | null;
    incorporatedZh: string | null;
    fiscalYearEnd: string | null;
    filerCategory: string | null;
    phone: string | null;
    website: string | null;
    irUrl: string | null;
    secBrowseUrl: string | null;
    cik: string | null;
    cusip: string | null;
    isin: string | null;
    ein: string | null;
  };
  peers: {
    scope: "sub-industry" | "industry" | null;
    scopeLabel: string | null;
    totalCount: number;
    items: StockOverviewPeerItem[];
  };
  meta: {
    cachedAt: string | null;
    sources: string[];
  };
};

// 进程内并发去重与短冷却，避免同一标的并发击穿 FMP / SEC / 东方财富
const inflightRefresh = new Map<string, Promise<CachedCompanyProfile | null>>();
const failedCooldown = new Map<string, number>();

/** 仅放行安全的 http/https 链接；缺协议的裸域名自动补 https:// */
export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "--" || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function parseRange52w(raw: string | null | undefined): { low: number; high: number } | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  return a <= b ? { low: a, high: b } : { low: b, high: a };
}

/** SEC fiscalYearEnd 为 MMDD（如 "1231"）或东方财富 "12-31" → 统一 "MM-DD" */
export function formatFiscalYearEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d{4}$/.test(s)) return `${s.slice(0, 2)}-${s.slice(2, 4)}`;
  if (/^\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

export function readCachedCompanyProfile(metadata: unknown): CachedCompanyProfile | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>).companyProfile;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.fetchedAt !== "string") return null;
  return rec as unknown as CachedCompanyProfile;
}

export function isProfileFresh(
  profile: CachedCompanyProfile | null,
  nowMs = Date.now(),
  ttlMs = COMPANY_PROFILE_TTL_MS,
): boolean {
  if (!profile?.fetchedAt) return false;
  const t = Date.parse(profile.fetchedAt);
  if (!Number.isFinite(t)) return false;
  if (nowMs - t > ttlMs) return false;
  // 至少具备核心英文或中文业务简介/SEC 元数据才算完整命中，否则允许补抓
  return Boolean(profile.descriptionEn || profile.descriptionZh || profile.sic);
}

function isNonEmpty<T>(v: T | null | undefined): v is T {
  return v !== null && v !== undefined && (typeof v !== "string" || v.trim().length > 0);
}

function pickFirst<T>(...vals: Array<T | null | undefined>): T | null {
  for (const v of vals) {
    if (isNonEmpty(v)) return v;
  }
  return null;
}

export function buildHeadquarters(
  fmp: FmpProfile | null,
  sec: SecCompanySubmissionsMeta | null,
  em: EastmoneyUsProfile | null,
  yahoo: YahooCompanyProfile | null = null,
): string | null {
  const fmpParts = [fmp?.address, fmp?.city, fmp?.state, fmp?.country].filter(isNonEmpty);
  if (fmpParts.length >= 2) return fmpParts.join(", ");
  const yahooParts = [yahoo?.address, yahoo?.city, yahoo?.state, yahoo?.country].filter(isNonEmpty);
  if (yahooParts.length >= 2) return yahooParts.join(", ");
  if (sec?.businessAddress) {
    const b = sec.businessAddress;
    const secParts = [b.street1, b.city, b.stateOrCountry, b.zipCode].filter(isNonEmpty);
    if (secParts.length >= 2) return secParts.join(", ");
  }
  if (em?.officeAddress) return em.officeAddress;
  return fmpParts[0] ?? yahooParts[0] ?? null;
}

export function mergeCompanyProfile(
  existing: CachedCompanyProfile | null,
  inputs: {
    fmp: FmpProfile | null;
    yahoo?: YahooCompanyProfile | null;
    sec: SecCompanySubmissionsMeta | null;
    eastmoney: EastmoneyUsProfile | null;
    translatedDescriptionZh?: string | null;
    nowIso?: string;
  },
): CachedCompanyProfile {
  const nowIso = inputs.nowIso ?? new Date().toISOString();
  const { fmp, sec, eastmoney, translatedDescriptionZh } = inputs;
  const yahoo = inputs.yahoo ?? null;

  const descriptionEn = pickFirst(fmp?.description, yahoo?.description, existing?.descriptionEn);
  const emDescZh = eastmoney?.descriptionZh ?? null;
  let descriptionZh = existing?.descriptionZh ?? null;
  let descriptionZhSource = existing?.descriptionZhSource ?? null;
  if (emDescZh) {
    descriptionZh = emDescZh;
    descriptionZhSource = "eastmoney";
  } else if (translatedDescriptionZh) {
    descriptionZh = translatedDescriptionZh;
    descriptionZhSource = "translate";
  }

  const website = pickFirst(
    sanitizeHttpUrl(fmp?.website),
    sanitizeHttpUrl(yahoo?.website),
    sanitizeHttpUrl(sec?.website),
    sanitizeHttpUrl(eastmoney?.website),
    sanitizeHttpUrl(existing?.website),
  );
  const irUrl = pickFirst(
    sanitizeHttpUrl(sec?.investorWebsite),
    sanitizeHttpUrl(fmp?.irUrl),
    sanitizeHttpUrl(yahoo?.irUrl),
    sanitizeHttpUrl(existing?.irUrl),
    website,
  );

  const formerNames =
    sec?.formerNames && sec.formerNames.length > 0
      ? sec.formerNames
      : (existing?.formerNames ?? []);

  return {
    version: 1,
    fetchedAt: nowIso,
    fmpFetchedAt: fmp ? nowIso : (existing?.fmpFetchedAt ?? null),
    yahooFetchedAt: yahoo ? nowIso : (existing?.yahooFetchedAt ?? null),
    secFetchedAt: sec ? nowIso : (existing?.secFetchedAt ?? null),
    eastmoneyFetchedAt: eastmoney ? nowIso : (existing?.eastmoneyFetchedAt ?? null),
    legalNameEn: pickFirst(
      fmp?.companyName,
      sec?.name,
      yahoo?.companyName,
      eastmoney?.nameEn,
      existing?.legalNameEn,
    ),
    nameZh: pickFirst(eastmoney?.nameZh, existing?.nameZh),
    shortNameZh: pickFirst(eastmoney?.shortNameZh, existing?.shortNameZh),
    descriptionEn,
    descriptionZh,
    descriptionZhSource,
    ceo: pickFirst(fmp?.ceo, yahoo?.ceo, existing?.ceo),
    chairman: pickFirst(eastmoney?.chairman, existing?.chairman),
    fullTimeEmployees: pickFirst(
      fmp?.fullTimeEmployees,
      yahoo?.fullTimeEmployees,
      eastmoney?.employees,
      existing?.fullTimeEmployees,
    ),
    ipoDate: pickFirst(fmp?.ipoDate, eastmoney?.listedDate, existing?.ipoDate),
    foundedDate: pickFirst(eastmoney?.foundedDate, existing?.foundedDate),
    exchange: pickFirst(fmp?.exchange, yahoo?.exchange, sec?.exchanges?.[0], existing?.exchange),
    exchangeFullName: pickFirst(
      fmp?.exchangeFullName,
      yahoo?.exchangeFullName,
      existing?.exchangeFullName,
    ),
    currency: pickFirst(fmp?.currency, yahoo?.currency, existing?.currency),
    country: pickFirst(fmp?.country, yahoo?.country, existing?.country),
    city: pickFirst(fmp?.city, yahoo?.city, sec?.businessAddress?.city, existing?.city),
    state: pickFirst(
      fmp?.state,
      yahoo?.state,
      sec?.businessAddress?.stateOrCountry,
      existing?.state,
    ),
    address: pickFirst(
      fmp?.address,
      yahoo?.address,
      sec?.businessAddress?.street1,
      existing?.address,
    ),
    zip: pickFirst(fmp?.zip, yahoo?.zip, sec?.businessAddress?.zipCode, existing?.zip),
    headquarters: pickFirst(
      buildHeadquarters(fmp, sec, eastmoney, yahoo),
      existing?.headquarters,
    ),
    incorporatedZh: pickFirst(eastmoney?.incorporatedZh, existing?.incorporatedZh),
    phone: pickFirst(fmp?.phone, yahoo?.phone, sec?.phone, eastmoney?.phone, existing?.phone),
    website,
    irUrl,
    isin: pickFirst(fmp?.isin, eastmoney?.isin, existing?.isin),
    cusip: pickFirst(fmp?.cusip, existing?.cusip),
    ein: pickFirst(sec?.ein, existing?.ein),
    beta: pickFirst(fmp?.beta, yahoo?.beta, existing?.beta),
    lastDividend: pickFirst(fmp?.lastDividend, yahoo?.lastDividend, existing?.lastDividend),
    range52w: pickFirst(fmp?.range, yahoo?.range, existing?.range52w),
    isAdr: fmp?.isAdr ?? yahoo?.isAdr ?? existing?.isAdr ?? null,
    isEtf: fmp?.isEtf ?? yahoo?.isEtf ?? existing?.isEtf ?? null,
    isFund: fmp?.isFund ?? yahoo?.isFund ?? existing?.isFund ?? null,
    isActivelyTrading: fmp?.isActivelyTrading ?? existing?.isActivelyTrading ?? null,
    fmpSector: pickFirst(fmp?.sector, yahoo?.sector, existing?.fmpSector),
    fmpIndustry: pickFirst(fmp?.industry, yahoo?.industry, existing?.fmpIndustry),
    eastmoneyIndustryZh: pickFirst(eastmoney?.industryZh, existing?.eastmoneyIndustryZh),
    sic: pickFirst(sec?.sic, existing?.sic),
    sicDescription: pickFirst(sec?.sicDescription, existing?.sicDescription),
    fiscalYearEnd: pickFirst(
      formatFiscalYearEnd(sec?.fiscalYearEnd),
      formatFiscalYearEnd(eastmoney?.fiscalDate),
      existing?.fiscalYearEnd,
    ),
    stateOfIncorporation: pickFirst(sec?.stateOfIncorporation, existing?.stateOfIncorporation),
    filerCategory: pickFirst(sec?.category, existing?.filerCategory),
    formerNames,
  };
}

export type ProfileRefreshDiagnostics = {
  fmpOk: boolean;
  fmpError?: string;
  yahooOk: boolean;
  yahooError?: string;
  secOk: boolean;
  eastmoneyOk: boolean;
  translatedOk: boolean;
};

/**
 * 主动拉取 FMP / Yahoo Finance + SEC + 东方财富（+ 必要时兜底翻译）并合并落库到 mds.equity_security。
 * 供页面按需懒回补与 scripts/equity/sync-profiles.ts 批量预热共用。
 */
export async function refreshAndPersistCompanyProfile(
  symbol: string,
  options: {
    existingCik?: string | null;
    existingMetadata?: unknown;
    existingSector?: string | null;
    force?: boolean;
    skipFmp?: boolean;
    skipYahoo?: boolean;
    skipSec?: boolean;
    skipEastmoney?: boolean;
    skipTranslate?: boolean;
    onDiagnostics?: (diag: ProfileRefreshDiagnostics) => void;
  } = {},
): Promise<CachedCompanyProfile | null> {
  const sym = symbol.trim().toUpperCase();
  const existingProfile = readCachedCompanyProfile(options.existingMetadata);

  const run = async (): Promise<CachedCompanyProfile | null> => {
    let fmpError: string | undefined;
    let yahooError: string | undefined;

    const fmpTask = options.skipFmp
      ? Promise.resolve(null)
      : fetchFmpProfile(sym).catch((e) => {
          fmpError = e instanceof Error ? e.message : String(e);
          return null;
        });
    const secTask =
      options.skipSec || !options.existingCik
        ? Promise.resolve(null)
        : fetchSecCompanySubmissionsMeta(options.existingCik).catch(() => null);

    const [fmp, secInitial] = await Promise.all([fmpTask, secTask]);
    // 若库里原本无 CIK 但 FMP 返回了 CIK，再补一次 SEC 元数据
    const sec =
      secInitial ??
      (!options.skipSec && fmp?.cik
        ? await fetchSecCompanySubmissionsMeta(fmp.cik).catch(() => null)
        : null);

    // FMP 缺失或未返回英文简介时，自动用 Yahoo Finance quoteSummary 补齐英文简介/CEO/Beta/52周区间
    const needYahoo = !options.skipYahoo && (!fmp || !fmp.description);
    const yahoo = needYahoo
      ? await fetchYahooCompanyProfile(sym).catch((e) => {
          yahooError = e instanceof Error ? e.message : String(e);
          return null;
        })
      : null;

    const exchangeHint =
      fmp?.exchange ?? yahoo?.exchange ?? sec?.exchanges?.[0] ?? existingProfile?.exchange ?? null;
    const eastmoney = options.skipEastmoney
      ? null
      : await fetchEastmoneyUsProfile(sym, exchangeHint).catch(() => null);

    // 仅在东方财富无中文简介、已有缓存也无有效中文简介、且拿到了英文简介时触发兜底翻译
    let translatedDescriptionZh: string | null = null;
    const candidateEn = fmp?.description ?? yahoo?.description ?? existingProfile?.descriptionEn ?? null;
    if (
      !options.skipTranslate &&
      !eastmoney?.descriptionZh &&
      !existingProfile?.descriptionZh &&
      candidateEn
    ) {
      translatedDescriptionZh = await translateEnToZh(candidateEn).catch(() => null);
    }

    options.onDiagnostics?.({
      fmpOk: Boolean(fmp),
      fmpError,
      yahooOk: Boolean(yahoo),
      yahooError,
      secOk: Boolean(sec),
      eastmoneyOk: Boolean(eastmoney),
      translatedOk: Boolean(translatedDescriptionZh),
    });

    if (!fmp && !yahoo && !sec && !eastmoney && !translatedDescriptionZh) {
      failedCooldown.set(sym, Date.now());
      return existingProfile;
    }

    const merged = mergeCompanyProfile(existingProfile, {
      fmp,
      yahoo,
      sec,
      eastmoney,
      translatedDescriptionZh,
    });

    const baseMeta =
      options.existingMetadata &&
      typeof options.existingMetadata === "object" &&
      !Array.isArray(options.existingMetadata)
        ? (options.existingMetadata as Record<string, unknown>)
        : {};
    const nextMeta = { ...baseMeta, companyProfile: merged } as unknown as Prisma.InputJsonValue;

    const asOf = new Date();
    asOf.setUTCHours(0, 0, 0, 0);
    const paddedCik = (fmp?.cik ?? sec?.cik)?.replace(/\D/g, "").padStart(10, "0") ?? undefined;
    // 只在原本没有 GICS sector 时才回写 FMP/Yahoo 归一 sector，绝不覆盖标普 500 官方 GICS
    const fallbackSector = !options.existingSector
      ? normalizeGicsSector(fmp?.sector ?? yahoo?.sector)
      : null;
    const freshMarketCap = fmp?.marketCap ?? yahoo?.marketCap;

    await prisma.equitySecurity.update({
      where: { symbol: sym },
      data: {
        metadata: nextMeta,
        ...(paddedCik && !options.existingCik ? { cik: paddedCik } : {}),
        ...(merged.cusip ? { cusip: merged.cusip } : {}),
        ...(merged.website ? { website: merged.website } : {}),
        ...(merged.irUrl ? { irUrl: merged.irUrl } : {}),
        ...(freshMarketCap != null
          ? { marketCap: freshMarketCap, marketCapAsOf: asOf }
          : {}),
        ...(fallbackSector ? { gicsSector: fallbackSector } : {}),
      },
    });

    failedCooldown.delete(sym);
    return merged;
  };

  if (!options.force) {
    const lastFail = failedCooldown.get(sym);
    if (lastFail && Date.now() - lastFail < FAILED_COOLDOWN_MS) {
      return existingProfile;
    }
    const ongoing = inflightRefresh.get(sym);
    if (ongoing) return ongoing;
  }

  const p = run().finally(() => {
    if (inflightRefresh.get(sym) === p) inflightRefresh.delete(sym);
  });
  inflightRefresh.set(sym, p);
  return p;
}

function resolveSecurityKind(profile: CachedCompanyProfile | null): "common" | "adr" | "etf" | "fund" {
  if (profile?.isEtf) return "etf";
  if (profile?.isFund) return "fund";
  if (profile?.isAdr) return "adr";
  return "common";
}

function secBrowseUrlForCik(cik: string | null | undefined): string | null {
  if (!cik) return null;
  const digits = cik.replace(/\D/g, "");
  if (!digits) return null;
  return `https://www.sec.gov/edgar/browse/?CIK=${digits.padStart(10, "0")}`;
}

export async function loadStockOverview(
  stock: StockContext,
  options: { dbOnly?: boolean } = {},
): Promise<StockOverviewPayload> {
  const peerScope: "sub-industry" | "industry" | null =
    stock.subIndustryPeerSymbols.length > 1
      ? "sub-industry"
      : stock.peerSymbols.length > 1
        ? "industry"
        : null;
  const peerCandidates = (
    peerScope === "sub-industry" ? stock.subIndustryPeerSymbols : stock.peerSymbols
  )
    .filter((s) => s !== stock.symbol)
    .slice(0, MAX_OVERVIEW_PEERS);

  const [secRow, sp500Row, latest10k, recentQuarters, latestCloseMap, peerRows] = await Promise.all([
    prisma.equitySecurity.findUnique({
      where: { symbol: stock.symbol },
      select: {
        cik: true,
        cusip: true,
        gicsIndustryGroup: true,
        gicsIndustry: true,
        gicsSubIndustry: true,
        marketCap: true,
        website: true,
        irUrl: true,
        metadata: true,
      },
    }),
    prisma.indexConstituent.findFirst({
      where: { indexCode: SP500_INDEX_CODE, symbol: stock.symbol },
      select: { symbol: true },
    }),
    prisma.secFiling.findFirst({
      where: { symbol: stock.symbol, form: { in: ["10-K", "20-F", "40-F"] } },
      orderBy: { filedAt: "desc" },
      select: { url: true, filedAt: true },
    }),
    prisma.equityFundamentalSnapshot.findMany({
      where: { symbol: stock.symbol, periodType: "Q" },
      orderBy: { asOf: "desc" },
      take: 8,
      select: { sharesOutstanding: true, lines: true },
    }),
    getLatestClosesDbOnly([stock.symbol]),
    peerCandidates.length > 0
      ? prisma.equitySecurity.findMany({
          where: { symbol: { in: peerCandidates } },
          select: { symbol: true, name: true, marketCap: true, metadata: true },
        })
      : Promise.resolve([]),
  ]);

  let profile = readCachedCompanyProfile(secRow?.metadata);
  if (!options.dbOnly && !isProfileFresh(profile)) {
    profile = await refreshAndPersistCompanyProfile(stock.symbol, {
      existingCik: secRow?.cik ?? stock.cik,
      existingMetadata: secRow?.metadata,
      existingSector: stock.sector,
    });
  }

  // 计算最新价格与市值（优先本地最新收盘 × 最新季股本，缺失回退主档/缓存市值）
  const latestPrice = latestCloseMap.get(stock.symbol) ?? null;
  const latestShares = recentQuarters.find(
    (q) => typeof q.sharesOutstanding === "number" && q.sharesOutstanding > 0,
  )?.sharesOutstanding ?? null;
  let marketCap: number | null = null;
  let marketCapSource: "computed" | "cached" | null = null;
  if (latestPrice != null && latestShares != null) {
    marketCap = latestPrice * latestShares;
    marketCapSource = "computed";
  } else {
    const refreshedRowCap =
      secRow?.marketCap ??
      stock.marketCap ??
      (await prisma.equitySecurity
        .findUnique({ where: { symbol: stock.symbol }, select: { marketCap: true } })
        .then((r) => r?.marketCap ?? null));
    if (refreshedRowCap != null && refreshedRowCap > 0) {
      marketCap = refreshedRowCap;
      marketCapSource = "cached";
    }
  }

  // 52 周区间：优先 FMP range，缺失时从本地日线计算
  let range52w = parseRange52w(profile?.range52w);
  if (!range52w) {
    const bars52w = await prisma.equityDailyBar.findMany({
      where: {
        symbol: stock.symbol,
        date: { gte: new Date(Date.now() - 366 * 86_400_000) },
      },
      select: { high: true, low: true, close: true },
    });
    if (bars52w.length >= 20) {
      let low = Infinity;
      let high = -Infinity;
      for (const b of bars52w) {
        const lo = b.low ?? b.close;
        const hi = b.high ?? b.close;
        if (lo > 0 && lo < low) low = lo;
        if (hi > high) high = hi;
      }
      if (Number.isFinite(low) && Number.isFinite(high) && low <= high) {
        range52w = { low, high };
      }
    }
  }

  const lastDividend = profile?.lastDividend ?? null;
  const dividendYield =
    lastDividend != null && lastDividend > 0 && latestPrice != null && latestPrice > 0
      ? lastDividend / latestPrice
      : null;

  // 报表口径识别（有本地季报数据时展示）
  const statementProfile =
    recentQuarters.length > 0
      ? (() => {
          const code = detectStatementProfile(
            [...recentQuarters].reverse().map((q) => ({ lines: readStatementLines(q.lines) })),
          );
          return { code, nameZh: STATEMENT_PROFILE_NAMES[code] };
        })()
      : null;

  const cik = secRow?.cik ?? stock.cik ?? null;
  const secBrowseUrl = secBrowseUrlForCik(cik);
  const sec10kUrl =
    latest10k?.url && latest10k.url.startsWith("https://www.sec.gov/")
      ? latest10k.url
      : secBrowseUrl;

  const peerMap = new Map(peerRows.map((p) => [p.symbol, p]));
  const peerItems: StockOverviewPeerItem[] = peerCandidates
    .map((sym) => {
      const row = peerMap.get(sym);
      if (!row) return null;
      const peerProfile = readCachedCompanyProfile(row.metadata);
      return {
        symbol: row.symbol,
        name: row.name,
        shortNameZh: peerProfile?.shortNameZh ?? null,
        marketCap: row.marketCap,
      };
    })
    .filter((x): x is StockOverviewPeerItem => x !== null);

  const sources: string[] = [];
  if (profile?.fmpFetchedAt) sources.push("FMP");
  if (profile?.yahooFetchedAt) sources.push("Yahoo Finance");
  if (profile?.secFetchedAt || cik) sources.push("SEC EDGAR");
  if (profile?.eastmoneyFetchedAt) sources.push("Eastmoney");

  return {
    identity: {
      symbol: stock.symbol,
      name: stock.name,
      legalNameEn: profile?.legalNameEn ?? stock.name,
      nameZh: profile?.nameZh ?? null,
      shortNameZh: profile?.shortNameZh ?? null,
      formerNames: profile?.formerNames ?? [],
      exchange: profile?.exchange ?? null,
      exchangeFullName: profile?.exchangeFullName ?? null,
      currency: profile?.currency ?? "USD",
      securityKind: resolveSecurityKind(profile),
      isSp500: Boolean(sp500Row),
      isActivelyTrading: profile?.isActivelyTrading ?? null,
    },
    classification: {
      gics: stock.sectorDef
        ? {
            sector: stock.sectorDef.sector,
            sectorNameZh: stock.sectorDef.nameZh,
            sectorSlug: stock.sectorSlug!,
            sectorEtf: stock.sectorDef.etf,
            industryGroup: secRow?.gicsIndustryGroup ?? stock.industry?.industryGroup ?? null,
            industry: stock.industry?.nameEn ?? secRow?.gicsIndustry ?? null,
            industrySlug: stock.industrySlug,
            industryCode: stock.industry?.code ?? null,
            industryStyle: stock.industry ? getIndustryStyle(stock.industry.code) : null,
            subIndustry: stock.gicsSubIndustry ?? secRow?.gicsSubIndustry ?? null,
          }
        : null,
      sic: profile?.sic
        ? {
            code: profile.sic,
            description: profile.sicDescription ?? null,
          }
        : null,
      fmpFallback:
        profile?.fmpSector || profile?.fmpIndustry
          ? {
              sector: profile?.fmpSector ?? null,
              industry: profile?.fmpIndustry ?? null,
            }
          : null,
      eastmoneyIndustryZh: profile?.eastmoneyIndustryZh ?? null,
      statementProfile,
    },
    business: {
      descriptionEn: profile?.descriptionEn ?? null,
      descriptionZh: profile?.descriptionZh ?? null,
      descriptionZhSource: profile?.descriptionZhSource ?? null,
      sec10kUrl,
      sec10kFiledAt: latest10k?.filedAt ? latest10k.filedAt.toISOString().slice(0, 10) : null,
    },
    snapshot: {
      price: latestPrice,
      marketCap,
      marketCapSource,
      range52w,
      beta: profile?.beta ?? null,
      lastDividend,
      dividendYield,
      fullTimeEmployees: profile?.fullTimeEmployees ?? null,
      ipoDate: profile?.ipoDate ?? null,
      foundedDate: profile?.foundedDate ?? null,
    },
    corporate: {
      ceo: profile?.ceo ?? null,
      chairman: profile?.chairman ?? null,
      headquarters: profile?.headquarters ?? null,
      country: profile?.country ?? null,
      stateOfIncorporation: profile?.stateOfIncorporation ?? null,
      incorporatedZh: profile?.incorporatedZh ?? null,
      fiscalYearEnd: profile?.fiscalYearEnd ?? null,
      filerCategory: profile?.filerCategory ?? null,
      phone: profile?.phone ?? null,
      website: sanitizeHttpUrl(profile?.website ?? secRow?.website ?? stock.website),
      irUrl: sanitizeHttpUrl(profile?.irUrl ?? secRow?.irUrl),
      secBrowseUrl,
      cik,
      cusip: profile?.cusip ?? secRow?.cusip ?? null,
      isin: profile?.isin ?? null,
      ein: profile?.ein ?? null,
    },
    peers: {
      scope: peerScope,
      scopeLabel:
        peerScope === "sub-industry"
          ? stock.gicsSubIndustry
          : peerScope === "industry"
            ? (stock.industry?.nameEn ?? null)
            : null,
      totalCount:
        peerScope === "sub-industry"
          ? Math.max(0, stock.subIndustryPeerSymbols.length - 1)
          : peerScope === "industry"
            ? Math.max(0, stock.peerSymbols.length - 1)
            : 0,
      items: peerItems,
    },
    meta: {
      cachedAt: profile?.fetchedAt ?? null,
      sources,
    },
  };
}
