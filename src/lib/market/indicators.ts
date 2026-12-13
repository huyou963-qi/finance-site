import type { Instrument, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { inferInstrumentCountryCode } from "@/lib/data/instrumentCountry";
import { MarketError, searchIndicatorsAdminSchema, searchIndicatorsSchema } from "./schema";

// Verified identities supplement (never replace) the database's own metadata.
export const ENERGY_IDENTITIES: Record<string, { aliases: string[]; instrumentType: string; location: string; unit: string; currency: string; provider: string }> = {
  DCOILWTICO: { aliases: ["WTI", "WTI Cushing", "库欣原油", "WTI现货", "原油", "oil", "energy"], instrumentType: "spot", location: "Cushing, Oklahoma", unit: "USD/bbl", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DCOILBRENTEU: { aliases: ["Brent", "Dated Brent", "布伦特", "布伦特现货", "原油", "oil", "energy"], instrumentType: "spot", location: "Europe / Brent", unit: "USD/bbl", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DDFUELNYH: { aliases: ["ULSD", "柴油", "超低硫柴油", "纽约港", "energy"], instrumentType: "spot", location: "New York Harbor", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
};
const WPSR_ALIASES: Record<string, string[]> = {
  eia_wpsr_wdistus1: ["馏分油", "馏分油库存", "Distillate stocks", "energy"],
  eia_wpsr_wd0st_nus_1: ["ULSD", "柴油", "超低硫柴油", "超低硫库存", "energy"],
  eia_wpsr_wdiupus2: ["Distillate Product Supplied", "馏分油表观需求", "柴油需求", "energy"],
  eia_wpsr_wpuleus3: ["炼厂利用率", "refinery utilization", "energy"],
  eia_wpsr_wcsstus1: ["SPR", "战略石油储备", "石油库存", "energy"],
};
const CPI_BASIS: Record<string, { scope: "headline" | "core"; seasonalAdjustment: "adjusted" | "unadjusted" }> = {
  CPIAUCSL: { scope: "headline", seasonalAdjustment: "adjusted" },
  CPIAUCNS: { scope: "headline", seasonalAdjustment: "unadjusted" },
  CPILFESL: { scope: "core", seasonalAdjustment: "adjusted" },
  CPILFENS: { scope: "core", seasonalAdjustment: "unadjusted" },
};
const HOUSING_ACTIVITY = [
  { id: "PERMIT", measure: "permits", scope: "total", label: "住宅建筑许可总量", aliases: ["建筑许可", "住宅建筑许可总量", "住房建筑许可总量", "building permits", "total building permits"] },
  { id: "PERMIT1F", measure: "permits", scope: "single_family", label: "单户住宅建筑许可", aliases: ["单户住宅建筑许可", "单户建筑许可", "单户许可", "single-family building permits", "single-family permits"] },
  { id: "HOUST", measure: "starts", scope: "total", label: "新屋开工总量", aliases: ["新屋开工总量", "住宅开工总量", "total housing starts"] },
  { id: "HOUST1F", measure: "starts", scope: "single_family", label: "单户新屋开工", aliases: ["单户新屋开工", "单户住宅开工", "单户开工", "single-family housing starts"] },
] as const;

const HOUSING_PRICE_ALIASES: Record<string, readonly string[]> = {
  HPIPONM226S: ["FHFA", "FHFA房价", "FHFA房价指数", "美国FHFA房价", "FHFA House Price Index", "Purchase-Only HPI"],
  USSTHPI: ["FHFA", "FHFA房价", "FHFA全交易房价", "美国FHFA房价", "FHFA All-Transactions House Price Index"],
};

const US_HOUSING_OFFICIAL_ALIASES: Record<string, readonly string[]> = {
  nahb_us_hmi_sa: ["NAHB", "NAHB HMI", "NAHB建筑商信心", "NAHB建筑商信心指数", "美国NAHB建筑商信心", "建筑商信心", "建筑商信心指数", "住宅建筑商信心指数", "住宅建筑商指数", "homebuilder confidence", "home builder confidence", "housing market index"],
  nahb_us_hmi_present_sa: ["NAHB", "NAHB当前销售", "建筑商当前销售", "HMI present sales"],
  nahb_us_hmi_future_6m_sa: ["NAHB", "NAHB销售预期", "建筑商销售预期", "HMI future sales"],
  nahb_us_hmi_traffic_sa: ["NAHB", "NAHB买家客流", "建筑商客流", "HMI buyer traffic"],
  fhfa_nmdb_us_effective_mortgage_rate_upb: ["存量房贷利率", "存量房贷加权平均利率", "加权平均房贷利率", "有效房贷利率", "effective mortgage rate", "NMDB", "FHFA NMDB", "outstanding mortgage rate"],
  fhfa_nmdb_us_effective_mortgage_rate_count: ["存量房贷平均利率", "存量房贷利率", "effective mortgage rate", "NMDB"],
  fhfa_nmdb_us_mortgage_share_lt_3: ["存量房贷利率分布", "低息房贷占比", "锁息效应", "lock-in effect", "NMDB"],
  fhfa_nmdb_us_mortgage_share_3_4: ["存量房贷利率分布", "锁息效应", "NMDB"],
  fhfa_nmdb_us_mortgage_share_4_5: ["存量房贷利率分布", "锁息效应", "NMDB"],
  fhfa_nmdb_us_mortgage_share_5_6: ["存量房贷利率分布", "锁息效应", "NMDB"],
  fhfa_nmdb_us_mortgage_share_ge_6: ["存量房贷利率分布", "高息房贷占比", "锁息效应", "NMDB"],
  hud_us_existing_home_sales_annual: ["成屋销售", "成屋销售长历史", "成屋销售年度", "existing home sales", "HUD existing home sales"],
};

const INDICATOR_HISTORY_NOTES: Record<string, string> = {
  EXHOSLUSM495S: "最新滚动月度期由 FRED 接续更新；2012-01 起月度长历史由美国住建部 HUD HousingDemand.xlsx 同口径补全（重叠期与 FRED 逐月一致）；1968 起年度成屋销售可查 mds:hud_us_existing_home_sales_annual。",
};

const NAHB_QUERY_PATTERN = /\bnahb\b|建筑商信心|住宅建筑商指数|home\s*builder\s*confidence|housing\s*market\s*index/i;

export function housingIndicatorBasis(key: string) {
  const seriesId = key.replace(/^fred:/i, "").toUpperCase();
  const item = HOUSING_ACTIVITY.find(series => series.id === seriesId);
  return item ? { type: "housing_activity" as const, measure: item.measure, scope: item.scope, label: item.label } : null;
}

function requestedHousingBasis(subject: string) {
  const identified = housingIndicatorBasis(subject);
  if (identified) return identified;
  const compact = subject.replace(/[\s-]+/g, "");
  const scope = /单户|singlefamily/.test(compact) ? "single_family" : /总量|^total/.test(compact) ? "total" : null;
  const measure = /许可|permits?/.test(compact) ? "permits" : /开工|(?:housing|home)starts/.test(compact) ? "starts" : null;
  const requested = HOUSING_ACTIVITY.find(item => item.scope === scope && item.measure === measure);
  return requested ? housingIndicatorBasis(requested.id) : null;
}

const COUNTRY_PREFIXES: [string, RegExp][] = [
  ["US", /^(?:美国|(?:united states|usa|us)(?=\s|\p{Script=Han}|$))/u],
  ["CN", /^(?:中国|(?:china|cn)(?=\s|\p{Script=Han}|$))/u],
  ["JP", /^(?:日本|(?:japan|jp)(?=\s|\p{Script=Han}|$))/u],
  ["DE", /^(?:德国|(?:germany|de)(?=\s|\p{Script=Han}|$))/u],
  ["EA", /^(?:欧元区|(?:euro area|eurozone|ea)(?=\s|\p{Script=Han}|$))/u],
];
const SEARCH_QUALIFIERS: Record<string, string[]> = {
  现货: ["现货", "spot"],
  期货: ["期货", "futures"],
  持仓: ["持仓", "position", "positions", "positioning", "cot"],
  核心: ["核心", "core", "less food and energy"],
  总项: ["总项", "headline", "all items", "全部城市消费者"],
  未季调: ["未季调", "unadjusted", "not seasonally adjusted", "nsa"],
  季调: ["季调", "seasonally adjusted"],
};
const QUALIFIER_PATTERN = new RegExp(
  `(?<![a-z0-9])(?:${Object.values(SEARCH_QUALIFIERS).flat().filter(term => /^[a-z]/.test(term)).sort((a, b) => b.length - a.length).join("|")})(?![a-z0-9])|未季调|季调|现货|期货|持仓|核心|总项`,
  "gu",
);
const QUALIFIER_BY_ALIAS = new Map(Object.entries(SEARCH_QUALIFIERS).flatMap(([key, aliases]) => aliases.map(alias => [alias, key])));
const CPI_LABELS = ["消费者物价指数", "消费者价格指数", "consumer price index"];
const CPI_LABEL_PATTERN = new RegExp(CPI_LABELS.join("|"), "g");
function normalizeSearch(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}
export function objectMetadata(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function safeSourceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) ? url.href : null; } catch { return null; }
}
export function nativeFrequency(value: string | null): string {
  const s = (value ?? "").toLowerCase();
  if (/daily|^d$|日/.test(s)) return "daily";
  if (/weekly|^w$|周/.test(s)) return "weekly";
  if (/monthly|^m$|月/.test(s)) return "monthly";
  if (/quarter|^q$|季/.test(s)) return "quarterly";
  if (/annual|year|^a$|年/.test(s)) return "annual";
  return "unknown";
}
export function describeIndicator(row: Instrument) {
  const m = objectMetadata(row.metadata), known = ENERGY_IDENTITIES[row.fredSeriesId ?? ""];
  const source = objectMetadata(m.source), scrape = objectMetadata(m.scrape);
  const text = `${row.name} ${row.description ?? ""}`;
  const instrumentType = known?.instrumentType ?? (row.code === "nymex_wti_futures" || /期货|futures/i.test(text) ? "futures" : /库存|stocks/i.test(text) ? "inventory" : /指数|index/i.test(text) ? "index" : "unknown");
  const cpiBasis = CPI_BASIS[row.fredSeriesId ?? ""];
  const housing = HOUSING_ACTIVITY.find(item => item.id === row.fredSeriesId);
  const basis = cpiBasis ? { type: "price_index" as const, ...cpiBasis }
    : row.code.startsWith("cot_") ? { type: "positioning" as const } : housingIndicatorBasis(row.fredSeriesId ?? "");
  return {
    indicatorId: row.id, catalogKey: row.fredSeriesId ? `fred:${row.fredSeriesId}` : `mds:${row.code}`, code: row.code,
    name: String(m.displayName ?? row.shortName ?? row.name), nameEn: row.nameEn, description: row.description,
    symbol: row.tickerSymbol ?? row.fredSeriesId, provider: known?.provider ?? (typeof m.source === "string" ? m.source : source.name ?? null),
    sourceUrl: safeSourceUrl(m.officialUrl) ?? safeSourceUrl(m.sourceUrl) ?? safeSourceUrl(source.url) ?? (row.fredSeriesId ? `https://fred.stlouisfed.org/series/${encodeURIComponent(row.fredSeriesId)}` : null),
    originalIndicatorId: row.fredSeriesId ?? scrape.seriesId ?? source.seriesKey ?? row.code,
    frequency: nativeFrequency(row.freqLabel), nativeFrequencyLabel: row.freqLabel,
    unit: known?.unit ?? row.unit, nativeUnit: row.unit, currency: known?.currency ?? m.currency ?? null,
    market: inferInstrumentCountryCode(row), location: known?.location ?? m.location ?? m.countryNameZh ?? null,
    instrumentType, basis,
    aliases: known?.aliases ?? WPSR_ALIASES[row.code] ?? US_HOUSING_OFFICIAL_ALIASES[row.code] ?? housing?.aliases ?? HOUSING_PRICE_ALIASES[row.fredSeriesId ?? ""] ?? [],
    historyNote: INDICATOR_HISTORY_NOTES[row.fredSeriesId ?? ""] ?? null,
    contractMonth: null,
    continuousContractRule: instrumentType === "futures" ? (row.code === "nymex_wti_futures" ? "Yahoo CL=F 连续合约；供应商未公开可核实的逐日换月表，不视为固定月份合约" : "未知，不自动推断换月或复权规则") : null,
    metadataUpdatedAt: row.updatedAt.toISOString(), lastUpdatedAt: typeof m.dataLastSyncedAtIso === "string" ? m.dataLastSyncedAtIso : null,
  };
}
export async function resolveIndicator(id: string) {
  const row = await prisma.instrument.findFirst({ where: { kind: "MACRO_SERIES", OR: [...(/^[0-9a-f-]{36}$/i.test(id) ? [{ id }] : []), { code: id.startsWith("mds:") ? id.slice(4) : id }, ...(id.startsWith("fred:") ? [{ fredSeriesId: id.slice(5) }] : [])] } });
  if (!row) throw new MarketError("NOT_FOUND", `未找到宏观指标 ${id}；请先搜索，不能自动替换指标`);
  return row;
}
export async function indicatorCoverage(id: string) {
  const r = await prisma.macroObservation.aggregate({ where: { instrumentId: id }, _min: { obsDate: true }, _max: { obsDate: true }, _count: true });
  return { availableFrom: r._min.obsDate?.toISOString().slice(0, 10) ?? null, availableTo: r._max.obsDate?.toISOString().slice(0, 10) ?? null, observations: r._count };
}
export async function searchMarketIndicators(raw: unknown, options?: { unrestricted?: boolean }) {
  const p = options?.unrestricted ? searchIndicatorsAdminSchema.parse(raw) : searchIndicatorsSchema.parse(raw);
  const query = normalizeSearch(p.query).replace(/^u\.s\.(?=\s|\p{Script=Han}|$)/u, "us");
  const country = COUNTRY_PREFIXES.find(([, prefix]) => prefix.test(query));
  const subject = normalizeSearch(country ? query.replace(country[1], "") : query);
  const housingRequest = !country || country[0] === "US" ? requestedHousingBasis(subject) : null;
  const tokens = [...new Set(subject
    .replace(CPI_LABEL_PATTERN, " cpi ")
    .replace(QUALIFIER_PATTERN, alias => ` ${QUALIFIER_BY_ALIAS.get(alias)} `)
    .split(/[\s,]+/).filter(Boolean))];
  const qualifiers = tokens.filter(token => Object.hasOwn(SEARCH_QUALIFIERS, token));
  const keywords = tokens.filter(token => !qualifiers.includes(token));
  const keywordMatchers = keywords.map(keyword => {
    // Latin prefixes support partial codes such as CPIAUC without matching inside GSCPI.
    if (/^[a-z0-9]+$/.test(keyword)) {
      const prefix = new RegExp(`(?:^|[^a-z0-9])${keyword}`);
      return (value: string) => prefix.test(value);
    }
    return (value: string) => value.includes(keyword);
  });
  const matchesAlias = (aliases: string[]) => aliases.some(alias => {
    const normalized = normalizeSearch(alias);
    return normalized === subject || tokens.some(token => normalized.includes(token));
  });
  const ids = Object.entries(ENERGY_IDENTITIES).filter(([, x]) => matchesAlias(x.aliases)).map(([id]) => id);
  const codes = [
    ...Object.entries(WPSR_ALIASES).filter(([, aliases]) => matchesAlias(aliases)).map(([code]) => code),
    ...Object.entries(US_HOUSING_OFFICIAL_ALIASES).filter(([, aliases]) => matchesAlias([...aliases])).map(([code]) => code),
  ];
  if (tokens.includes("cpi")) ids.push(...Object.keys(CPI_BASIS));
  ids.push(...HOUSING_ACTIVITY.filter(item => item.measure === housingRequest?.measure || matchesAlias([...item.aliases])).map(item => item.id));
  ids.push(...Object.entries(HOUSING_PRICE_ALIASES).filter(([, aliases]) => matchesAlias([...aliases])).map(([id]) => id));
  const lookupTerms = keywords.length ? keywords.flatMap(term => term === "cpi" ? [term, ...CPI_LABELS] : [term])
    : qualifiers.flatMap(term => SEARCH_QUALIFIERS[term]!);
  const alternatives: Prisma.InstrumentWhereInput[] = [...new Set([subject, ...lookupTerms])]
    .filter(Boolean)
    .map(term => term.replace(/[%_\\]/g, "\\$&"))
    .flatMap(term => [
      ...["name", "nameEn", "shortName", "description", "code", "fredSeriesId", "tickerSymbol"]
        .map(key => ({ [key]: { contains: term, mode: "insensitive" as const } })),
      { metadata: { path: ["displayName"], string_contains: term } },
    ]);
  alternatives.push({ fredSeriesId: { in: ids } }, { code: { in: codes } });
  if (/^(fred|mds):.+$/.test(subject)) {
    alternatives.push(subject.startsWith("fred:")
      ? { fredSeriesId: { equals: subject.slice(5), mode: "insensitive" } }
      : { code: { equals: subject.slice(4), mode: "insensitive" } });
  }
  const rows = await prisma.instrument.findMany({
    where: {
      kind: "MACRO_SERIES",
      OR: alternatives,
    },
    orderBy: { code: "asc" },
  });
  const ranked = rows.flatMap(row => {
    const indicator = describeIndicator(row);
    if (country && indicator.market !== country[0]) return [];
    const identifiers = [row.code, row.fredSeriesId, row.tickerSymbol, indicator.catalogKey].filter((value): value is string => !!value).map(normalizeSearch);
    const names = [row.name, row.nameEn, row.shortName, indicator.name, ...indicator.aliases]
      .filter((value): value is string => !!value).map(normalizeSearch);
    const searchable = [...identifiers, ...names, normalizeSearch(row.description ?? "")].map(value => value.replace(CPI_LABEL_PATTERN, " cpi "));
    if (p.category && (p.category === "energy"
      ? !/oil|eia|brent|wti|柴油|原油|馏分油|能源/i.test(`${searchable.join(" ")} ${indicator.provider ?? ""}`)
      : !JSON.stringify(objectMetadata(row.metadata).catalogCategory ?? "").includes(p.category))) return [];
    const exactId = identifiers.includes(subject);
    const exactName = names.includes(subject);
    const exactHousing = !!housingRequest && indicator.basis?.type === "housing_activity"
      && indicator.basis.measure === housingRequest.measure && indicator.basis.scope === housingRequest.scope;
    if (housingRequest && !exactId && !exactHousing) return [];
    const cpiBasis = indicator.basis?.type === "price_index" ? indicator.basis : null;
    const qualifies = qualifiers.every(term => {
      if (term === "现货") return indicator.instrumentType === "spot" || names.some(name => /现货|\bspot\b/.test(name));
      if (term === "期货") return indicator.instrumentType === "futures";
      if (term === "持仓" && indicator.basis?.type === "positioning") return true;
      if (cpiBasis && term === "核心") return cpiBasis.scope === "core";
      if (cpiBasis && term === "总项") return cpiBasis.scope === "headline";
      if (cpiBasis && (term === "季调" || term === "未季调")) return cpiBasis.seasonalAdjustment === (term === "季调" ? "adjusted" : "unadjusted");
      return names.some(name => Array.from(name.matchAll(QUALIFIER_PATTERN)).some(([alias]) => QUALIFIER_BY_ALIAS.get(alias) === term));
    });
    const matched = keywordMatchers.filter(matches => searchable.some(matches)).length;
    if (!exactId && (!qualifies || (!exactHousing && !exactName && (keywords.length ? matched === 0 : !qualifiers.length)))) return [];
    const complete = exactId || exactName || exactHousing || matched === keywords.length;
    if (!complete && (country || qualifiers.length)) return [];
    const preferredCpi = country?.[0] === "US" && keywords.length === 1 && keywords[0] === "cpi"
      && cpiBasis?.scope === (qualifiers.includes("核心") ? "core" : "headline")
      && cpiBasis.seasonalAdjustment === (qualifiers.includes("未季调") ? "unadjusted" : "adjusted");
    const score = exactId ? 4 : preferredCpi || exactHousing ? 3 : exactName ? 2 : complete ? 1 : 0;
    return [{ indicator, score, matched }];
  }).sort((a, b) => b.score - a.score || b.matched - a.matched);
  const alternative = housingRequest && !ranked.length
    ? HOUSING_ACTIVITY.find(item => item.measure === housingRequest.measure && item.scope !== housingRequest.scope &&
      rows.some(row => row.fredSeriesId === item.id)) : null;
  const nahbNote = !ranked.length && NAHB_QUERY_PATTERN.test(p.query)
    ? "当前数据库尚未落库 NAHB HMI（mds:nahb_us_hmi_sa，请运行 npm run data:seed-us-housing-official）；临时可使用公开替代指标：建筑许可（fred:PERMIT）、单户新屋开工（fred:HOUST1F）、新屋销售（fred:HSN1F）、30Y 房贷利率（fred:MORTGAGE30US）、FHFA 房价指数（fred:HPIPONM226S）与 Case-Shiller 房价（fred:CSUSHPINSA）。"
    : undefined;
  return {
    ...(housingRequest && !ranked.length && {
      scopeNote: `站内未找到符合「${housingRequest.label}」口径的指标。${alternative
        ? `可另查 ${alternative.id}（${alternative.label}）作为不同口径的参考，结果中须说明差异。`
        : ""}`,
    }),
    ...(!housingRequest && nahbNote && { scopeNote: nahbNote }),
    indicators: await Promise.all(ranked.slice(0, p.limit).map(async ({ indicator }) => ({ ...indicator, ...await indicatorCoverage(indicator.indicatorId) }))),
    truncated: ranked.length > p.limit,
    note: "只返回数据库已登记的宏观序列；不将现货替换为期货。未知字段为 null。",
  };
}
