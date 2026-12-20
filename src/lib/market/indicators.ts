import type { Instrument, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { inferInstrumentCountryCode } from "@/lib/data/instrumentCountry";
import { MarketError, searchIndicatorsAdminSchema, searchIndicatorsSchema } from "./schema";

// Verified identities supplement (never replace) the database's own metadata.
export const ENERGY_IDENTITIES: Record<string, { aliases: string[]; instrumentType: string; location: string; unit: string; currency: string; provider: string }> = {
  DCOILWTICO: { aliases: ["WTI", "WTI Cushing", "库欣原油", "WTI现货", "原油", "oil", "energy"], instrumentType: "spot", location: "Cushing, Oklahoma", unit: "USD/bbl", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DCOILBRENTEU: { aliases: ["Brent", "Dated Brent", "布伦特", "布伦特现货", "原油", "oil", "energy"], instrumentType: "spot", location: "Europe / Brent", unit: "USD/bbl", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DDFUELNYH: { aliases: ["ULSD", "柴油", "超低硫柴油", "纽约港", "纽约港柴油", "energy"], instrumentType: "spot", location: "New York Harbor", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DGASNYH: { aliases: ["NYH gasoline", "conventional gasoline", "EER_EPMRU_PF4_Y35NY_DPG", "纽约港汽油", "纽约港常规汽油", "汽油现货", "裂解价差", "3-2-1", "gasoline", "energy"], instrumentType: "spot", location: "New York Harbor", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DGASUSGULF: { aliases: ["USGC gasoline", "Gulf Coast gasoline", "EER_EPMRU_PF4_RGC_DPG", "美湾汽油", "美湾常规汽油", "墨西哥湾汽油现货", "裂解价差", "3-2-1", "gasoline", "energy"], instrumentType: "spot", location: "U.S. Gulf Coast", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DJFUELUSGULF: { aliases: ["jet fuel", "USGC jet", "EER_EPJK_PF4_RGC_DPG", "航空煤油", "航煤现货", "美湾航煤", "energy"], instrumentType: "spot", location: "U.S. Gulf Coast", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  DHOILNYH: { aliases: ["heating oil", "取暖油", "2号取暖油", "纽约港取暖油", "energy"], instrumentType: "spot", location: "New York Harbor", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  GASREGW: { aliases: ["retail gasoline", "零售汽油", "汽油零售价", "gasoline", "energy"], instrumentType: "retail", location: "United States", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  GASALLW: { aliases: ["all grades retail gasoline", "EMM_EPM0_PTE_NUS_DPG", "全标号零售汽油", "美国零售汽油均价", "汽油零售价", "gasoline", "energy"], instrumentType: "retail", location: "United States", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  GASDESLSW: { aliases: ["retail diesel", "零售柴油", "超低硫柴油零售价", "ULSD", "diesel", "energy"], instrumentType: "retail", location: "United States", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
  GASDESW: { aliases: ["No 2 diesel retail", "EMD_EPD2D_PTE_NUS_DPG", "2号柴油零售均价", "零售柴油长历史", "diesel", "energy"], instrumentType: "retail", location: "United States", unit: "USD/gal", currency: "USD", provider: "U.S. Energy Information Administration (via FRED)" },
};
const WPSR_ALIASES: Record<string, string[]> = {
  eia_wpsr_wdistus1: ["馏分油", "馏分油库存", "Distillate stocks", "WDISTUS1", "energy"],
  eia_wpsr_wd0st_nus_1: ["ULSD", "柴油", "超低硫柴油", "超低硫库存", "WD0ST_NUS_1", "energy"],
  eia_wpsr_wdiupus2: ["Distillate Product Supplied", "馏分油表观需求", "柴油需求", "WDIUPUS2", "energy"],
  eia_wpsr_wpuleus3: ["炼厂利用率", "炼厂产能利用率", "refinery utilization", "WPULEUS3", "energy"],
  eia_wpsr_wcsstus1: ["SPR", "战略石油储备", "石油库存", "WCSSTUS1", "energy"],
  eia_wpsr_wcestus1: ["商业原油库存", "纯商业原油库存", "不含SPR", "commercial crude stocks", "WCESTUS1", "原油库存", "energy"],
  eia_wpsr_wcrstus1: ["总原油库存", "含SPR原油库存", "total crude stocks", "WCRSTUS1", "原油库存", "energy"],
  eia_wpsr_cushing_stocks: ["库欣", "库欣库存", "库欣原油库存", "Cushing", "Cushing stocks", "W_EPC0_SAX_YCUOK_MBBL", "energy"],
  eia_wpsr_wcrfpus2: ["原油产量", "美国原油产量", "页岩油产量", "crude oil production", "WCRFPUS2", "energy"],
  eia_wpsr_wcrrius2: ["炼厂加工量", "炼厂原油投入", "refiner net input", "WCRRIUS2", "energy"],
  eia_wpsr_wgtstus1: ["汽油库存", "商业汽油库存", "total gasoline stocks", "WGTSTUS1", "gasoline", "energy"],
  eia_wpsr_wgfupus2: ["汽油需求", "汽油表观需求", "gasoline product supplied", "WGFUPUS2", "gasoline", "energy"],
  eia_wpsr_wocleus2: ["炼厂蒸馏产能", "有效蒸馏产能", "operable distillation capacity", "WOCLEUS2", "refinery", "energy"],
  eia_wpsr_wcrimus2: ["原油进口", "美国原油进口量", "crude oil imports", "WCRIMUS2", "energy"],
  eia_wpsr_wcrexus2: ["原油出口", "美国原油出口量", "crude oil exports", "WCREXUS2", "energy"],
  eia_wpsr_wgfrpus2: ["汽油产量", "成品汽油产量", "gasoline production", "WGFRPUS2", "gasoline", "energy"],
  eia_wpsr_wgtimus2: ["汽油进口", "汽油进口量", "gasoline imports", "WGTIMUS2", "gasoline", "energy"],
  eia_wpsr_wgfexus2: ["汽油出口", "成品汽油出口量", "gasoline exports", "W_EPM0F_EEX_NUS-Z00_MBBLD", "gasoline", "energy"],
  eia_wpsr_wdirpus2: ["馏分油产量", "柴油产量", "distillate production", "WDIRPUS2", "diesel", "energy"],
  eia_wpsr_wdiimus2: ["馏分油进口", "柴油进口量", "distillate imports", "WDIIMUS2", "diesel", "energy"],
  eia_wpsr_wdiexus2: ["馏分油出口", "柴油出口量", "海运柴油出口", "distillate exports", "WDIEXUS2", "diesel", "energy"],
  ice_brent_futures: ["Brent", "ICE Brent", "布伦特", "布伦特原油期货", "BZ=F", "原油期货", "energy"],
  nymex_rbob_futures: ["RBOB", "RBOB汽油", "汽油期货", "NYMEX RBOB", "RB=F", "3-2-1", "gasoline", "energy"],
  nymex_ulsd_futures: ["ULSD", "取暖油期货", "柴油期货", "NYMEX HO", "HO=F", "3-2-1", "diesel", "energy"],
  nymex_wti_cme_m1: ["WTI M1", "CL1", "WTI近月", "CME WTI", "期限结构", "contango", "backwardation", "energy"],
  nymex_wti_cme_m4: ["WTI M4", "CL4", "WTI第4月", "CME WTI", "期限结构", "contango", "backwardation", "energy"],
  nymex_brent_cme_m1: ["Brent M1", "BZ1", "布伦特近月", "CME Brent", "期限结构", "contango", "backwardation", "energy"],
  nymex_brent_cme_m4: ["Brent M4", "BZ4", "布伦特第4月", "CME Brent", "期限结构", "contango", "backwardation", "energy"],
  eia_crude_prod_monthly: ["美国月度原油产量", "原油月度产量", "MCRFPUS2", "1920原油产量", "crude oil production monthly", "energy"],
  wb_cmo_crude_avg: ["Pink Sheet", "世界银行原油均价", "World Bank crude average", "石油危机历史油价", "原油长历史", "energy"],
  wb_cmo_crude_brent: ["Pink Sheet", "世界银行布伦特原油", "World Bank Brent", "1960布伦特", "energy"],
  wb_cmo_crude_wti: ["Pink Sheet", "世界银行WTI原油", "World Bank WTI", "energy"],
  wb_cmo_crude_dubai: ["Pink Sheet", "世界银行迪拜原油", "World Bank Dubai", "energy"],
  owid_oil_prod_world: ["OWID", "Energy Institute", "全球石油产量", "world oil production", "energy"],
  owid_oil_prod_us: ["OWID", "美国石油产量", "US oil production", "energy"],
  owid_oil_prod_saudi: ["OWID", "沙特石油产量", "Saudi oil production", "energy"],
  owid_oil_prod_russia: ["OWID", "俄罗斯石油产量", "Russia oil production", "energy"],
  owid_oil_prod_china: ["OWID", "中国石油产量", "China oil production", "energy"],
  owid_oil_prod_india: ["OWID", "印度石油产量", "India oil production", "energy"],
  owid_oil_prod_opec: ["OWID", "OPEC石油产量", "OPEC份额", "OPEC oil production", "energy"],
  owid_oil_prod_non_opec: ["OWID", "非OPEC石油产量", "Non-OPEC oil production", "energy"],
  owid_oil_cons_world: ["OWID", "全球石油消费", "world oil consumption", "energy"],
  owid_oil_cons_us: ["OWID", "美国石油消费", "US oil consumption", "energy"],
  owid_oil_cons_saudi: ["OWID", "沙特石油消费", "Saudi oil consumption", "energy"],
  owid_oil_cons_russia: ["OWID", "俄罗斯石油消费", "Russia oil consumption", "energy"],
  owid_oil_cons_china: ["OWID", "中国石油消费", "China oil consumption", "energy"],
  owid_oil_cons_india: ["OWID", "印度石油消费", "India oil consumption", "energy"],
  owid_oil_share_energy_world: ["OWID", "石油一次能源占比", "能源转型占比", "oil share primary energy", "energy"],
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
  const isYahooEnergyFutures =
    row.code === "nymex_wti_futures" ||
    row.code === "ice_brent_futures" ||
    row.code === "nymex_rbob_futures" ||
    row.code === "nymex_ulsd_futures";
  const isCmeEnergyCurve =
    row.code.startsWith("nymex_wti_cme_") || row.code.startsWith("nymex_brent_cme_");
  const instrumentType = known?.instrumentType ?? (isYahooEnergyFutures || isCmeEnergyCurve || /期货|futures/i.test(text) ? "futures" : /库存|stocks/i.test(text) ? "inventory" : /指数|index/i.test(text) ? "index" : "unknown");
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
    continuousContractRule: instrumentType === "futures"
      ? (row.code === "nymex_wti_futures"
        ? "Yahoo CL=F 连续合约；供应商未公开可核实的逐日换月表，不视为固定月份合约"
        : isYahooEnergyFutures
          ? `Yahoo ${String(scrape.symbol ?? "")} 连续合约；供应商未公开可核实的逐日换月表，不视为固定月份合约`
          : isCmeEnergyCurve
            ? `CME 官方结算表第 ${String(scrape.contractRank ?? "")} 顺位活跃交割月合约（Final Settlement），与同产品 M1/M4 共享交易所换月日程`
            : "未知，不自动推断换月或复权规则")
      : null,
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
      ? !/oil|eia|brent|wti|dubai|gasoline|rbob|jet|refinery|cushing|ulsd|opec|owid|pink sheet|柴油|原油|馏分油|汽油|航煤|炼厂|库欣|布伦特|迪拜|燃料|石油|能源/i.test(`${searchable.join(" ")} ${indicator.provider ?? ""}`)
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
