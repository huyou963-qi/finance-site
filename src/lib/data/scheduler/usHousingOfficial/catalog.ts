import type { DataGranularity } from "@prisma/client";

/**
 * 美国房地产官方扩展数据源（非 FRED 或 FRED 历史截断的官方源补全）
 *
 * 1) NAHB/Wells Fargo Housing Market Index (HMI) — NAHB 官网月度 XLS（1985-01 起）
 * 2) FHFA National Mortgage Database (NMDB) — FHFA 官网季度 ZIP/CSV（2013Q1 起）：
 *    存量房贷加权平均利率（余额加权 VALUE2 / 笔数加权 VALUE1）及利率分布占比
 * 3) HUD User U.S. Housing Market Conditions (USHMC) HousingDemand.xlsx：
 *    - 月度成屋销售（Sales_Monthly.ExSold_US × 1000，2012-01 起，与 FRED EXHOSLUSM495S
 *      重叠期逐月精确一致）用于补全 sched_fred_EXHOSLUSM495S 的长历史；
 *    - 年度成屋销售（Sales_Annual.ExSold_US × 1000，1968 起）提供 58 年长周期基准。
 */

export const US_HOUSING_OFFICIAL_SYNC_SCRIPT = "scripts/data-worker/sync-us-housing-official.ts";

export const NAHB_HMI_PACKAGE_ID = "us.nahb.hmi";
export const NAHB_HMI_SOURCE_ID = "nahb-hmi-official";
export const NAHB_HMI_AGENCY_ID = "us-nahb";
export const NAHB_HMI_PROVIDER = "us_nahb_hmi";
export const NAHB_HMI_PROBE_HOURS = 24;
export const NAHB_HMI_PAGE_URL =
  "https://www.nahb.org/news-and-economics/housing-economics/indices/housing-market-index";

export const FHFA_NMDB_PACKAGE_ID = "us.fhfa.nmdb_outstanding";
export const FHFA_NMDB_SOURCE_ID = "fhfa-nmdb-official";
export const FHFA_NMDB_AGENCY_ID = "us-fhfa";
export const FHFA_NMDB_PROVIDER = "us_fhfa_nmdb_outstanding";
export const FHFA_NMDB_PROBE_HOURS = 168;
export const FHFA_NMDB_PAGE_URL = "https://www.fhfa.gov/data/nmdb";
export const FHFA_NMDB_OUTSTANDING_ZIP_URL =
  "https://www.fhfa.gov/document/d/nmdb/nmdb-outstanding-mortgage-statistics-national-census-areas-quarterly.zip";

export const HUD_EHS_PACKAGE_ID = "us.hud.existing_home_sales_history";
export const HUD_EHS_SOURCE_ID = "hud-ushmc-official";
export const HUD_EHS_AGENCY_ID = "us-hud";
export const HUD_EHS_PROVIDER = "us_hud_existing_home_sales";
export const HUD_EHS_PROBE_HOURS = 168;
export const HUD_USHMC_PAGE_URL = "https://www.huduser.gov/portal/ushmc/hd_home_sales.html";
export const HUD_HOUSING_DEMAND_XLSX_URL =
  "https://www.huduser.gov/portal/sites/default/files/periodicals/ushmc/charts/HousingDemand.xlsx";

export const EXHOS_FRED_INSTRUMENT_CODE = "sched_fred_EXHOSLUSM495S";
export const HOSMED_FRED_INSTRUMENT_CODE = "sched_fred_HOSMEDUSM052N";
export const FIXHAI_FRED_INSTRUMENT_CODE = "sched_fred_FIXHAI";

export type UsHousingOfficialProvider =
  | typeof NAHB_HMI_PROVIDER
  | typeof FHFA_NMDB_PROVIDER
  | typeof HUD_EHS_PROVIDER;

export type UsHousingOfficialSeriesDef = {
  code: string;
  provider: UsHousingOfficialProvider;
  sourceId: string;
  agencyId: string;
  packageId: string;
  sourceSeriesKey: string;
  name: string;
  nameEn: string;
  displayName: string;
  description: string;
  freqLabel: string;
  granularity: DataGranularity;
  unit: string;
  seasonalAdjustment: "SA" | "NSA";
  catalogCategory: "地产与建筑";
  catalogSubcategory: "建筑商景气" | "抵押利率" | "开工与销售" | "房价与可负担性";
  expectedMaxFirstYear: number;
  probeHours: number;
  revisionLookback: number;
  officialUrl: string;
  sourceName: string;
  sourceUpdateNote: string;
};

export const NAHB_HMI_SERIES: readonly UsHousingOfficialSeriesDef[] = [
  {
    code: "nahb_us_hmi_sa",
    provider: NAHB_HMI_PROVIDER,
    sourceId: NAHB_HMI_SOURCE_ID,
    agencyId: NAHB_HMI_AGENCY_ID,
    packageId: NAHB_HMI_PACKAGE_ID,
    sourceSeriesKey: "hmi_composite",
    name: "美国：NAHB/富国银行住宅建筑商信心指数（HMI，季调）",
    nameEn: "NAHB/Wells Fargo Housing Market Index (HMI), Seasonally Adjusted",
    displayName: "NAHB 建筑商信心指数（HMI）",
    description: "NAHB/Wells Fargo National Housing Market Index, SA (0-100 diffusion index, 50=neutral, since Jan 1985)",
    freqLabel: "月",
    granularity: "MONTHLY",
    unit: "指数(0-100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "建筑商景气",
    expectedMaxFirstYear: 1985,
    probeHours: NAHB_HMI_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: NAHB_HMI_PAGE_URL,
    sourceName: "NAHB/Wells Fargo",
    sourceUpdateNote: "NAHB 官网月度发布（每月中下旬），worker 每 24 小时探测最新 Table 2 XLS 并回读修订（1985-01 起）。",
  },
  {
    code: "nahb_us_hmi_present_sa",
    provider: NAHB_HMI_PROVIDER,
    sourceId: NAHB_HMI_SOURCE_ID,
    agencyId: NAHB_HMI_AGENCY_ID,
    packageId: NAHB_HMI_PACKAGE_ID,
    sourceSeriesKey: "hmi_present",
    name: "美国：NAHB 建筑商信心指数：单户当前销售（季调）",
    nameEn: "NAHB/Wells Fargo HMI Component: Single-Family Present Sales, SA",
    displayName: "NAHB HMI：当前单户销售",
    description: "NAHB/Wells Fargo HMI component: current single-family home sales conditions, SA (0-100, since Jan 1985)",
    freqLabel: "月",
    granularity: "MONTHLY",
    unit: "指数(0-100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "建筑商景气",
    expectedMaxFirstYear: 1985,
    probeHours: NAHB_HMI_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: NAHB_HMI_PAGE_URL,
    sourceName: "NAHB/Wells Fargo",
    sourceUpdateNote: "NAHB 官网 Table 3 组件历史 XLS（1985-01 起），每 24 小时探测更新。",
  },
  {
    code: "nahb_us_hmi_future_6m_sa",
    provider: NAHB_HMI_PROVIDER,
    sourceId: NAHB_HMI_SOURCE_ID,
    agencyId: NAHB_HMI_AGENCY_ID,
    packageId: NAHB_HMI_PACKAGE_ID,
    sourceSeriesKey: "hmi_future_6m",
    name: "美国：NAHB 建筑商信心指数：未来6个月销售预期（季调）",
    nameEn: "NAHB/Wells Fargo HMI Component: Single-Family Sales Next 6 Months, SA",
    displayName: "NAHB HMI：未来6个月销售预期",
    description: "NAHB/Wells Fargo HMI component: expected single-family home sales over the next six months, SA (0-100, since Jan 1985)",
    freqLabel: "月",
    granularity: "MONTHLY",
    unit: "指数(0-100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "建筑商景气",
    expectedMaxFirstYear: 1985,
    probeHours: NAHB_HMI_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: NAHB_HMI_PAGE_URL,
    sourceName: "NAHB/Wells Fargo",
    sourceUpdateNote: "NAHB 官网 Table 3 组件历史 XLS（1985-01 起），每 24 小时探测更新。",
  },
  {
    code: "nahb_us_hmi_traffic_sa",
    provider: NAHB_HMI_PROVIDER,
    sourceId: NAHB_HMI_SOURCE_ID,
    agencyId: NAHB_HMI_AGENCY_ID,
    packageId: NAHB_HMI_PACKAGE_ID,
    sourceSeriesKey: "hmi_traffic",
    name: "美国：NAHB 建筑商信心指数：潜在买家客流（季调）",
    nameEn: "NAHB/Wells Fargo HMI Component: Traffic of Prospective Buyers, SA",
    displayName: "NAHB HMI：潜在买家客流",
    description: "NAHB/Wells Fargo HMI component: traffic of prospective home buyers, SA (0-100, since Jan 1985)",
    freqLabel: "月",
    granularity: "MONTHLY",
    unit: "指数(0-100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "建筑商景气",
    expectedMaxFirstYear: 1985,
    probeHours: NAHB_HMI_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: NAHB_HMI_PAGE_URL,
    sourceName: "NAHB/Wells Fargo",
    sourceUpdateNote: "NAHB 官网 Table 3 组件历史 XLS（1985-01 起），每 24 小时探测更新。",
  },
] as const;

export const FHFA_NMDB_SERIES: readonly UsHousingOfficialSeriesDef[] = [
  {
    code: "fhfa_nmdb_us_effective_mortgage_rate_upb",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "AVE_INTRATE|VALUE2",
    name: "美国：存量房贷加权平均利率（余额加权，FHFA NMDB）",
    nameEn: "U.S. Effective Interest Rate on Outstanding Residential Mortgages (UPB-Weighted, FHFA NMDB)",
    displayName: "存量房贷加权平均利率（余额加权）",
    description: "FHFA NMDB National All Mortgages active quarter-end contract interest rate weighted by unpaid principal balance (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（全美全部存量一押住房按揭，余额加权 VALUE2，2013Q1 起）；每 168 小时探测并全量回读修订。",
  },
  {
    code: "fhfa_nmdb_us_effective_mortgage_rate_count",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "AVE_INTRATE|VALUE1",
    name: "美国：存量房贷平均利率（笔数加权，FHFA NMDB）",
    nameEn: "U.S. Average Interest Rate on Outstanding Residential Mortgages (Loan-Count-Weighted, FHFA NMDB)",
    displayName: "存量房贷平均利率（笔数加权）",
    description: "FHFA NMDB National All Mortgages active quarter-end contract interest rate weighted by number of loans (VALUE1, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（笔数加权 VALUE1，2013Q1 起）；每 168 小时探测并全量回读修订。",
  },
  {
    code: "fhfa_nmdb_us_mortgage_share_lt_3",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "PCT_INTRATE_LT_3|VALUE2",
    name: "美国：存量房贷利率 <3% 余额占比（FHFA NMDB）",
    nameEn: "U.S. Share of Outstanding Mortgage UPB with Interest Rate Below 3% (FHFA NMDB)",
    displayName: "存量房贷利率 <3% 余额占比",
    description: "FHFA NMDB share of active residential mortgage UPB with contract rate below 3% (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（锁定效应核心分桶，余额加权 VALUE2，2013Q1 起）。",
  },
  {
    code: "fhfa_nmdb_us_mortgage_share_3_4",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "PCT_INTRATE_3_4|VALUE2",
    name: "美国：存量房贷利率 3%–4% 余额占比（FHFA NMDB）",
    nameEn: "U.S. Share of Outstanding Mortgage UPB with Interest Rate 3.00%–3.99% (FHFA NMDB)",
    displayName: "存量房贷利率 3%–4% 余额占比",
    description: "FHFA NMDB share of active residential mortgage UPB with contract rate 3.00%–3.99% (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（锁定效应核心分桶，余额加权 VALUE2，2013Q1 起）。",
  },
  {
    code: "fhfa_nmdb_us_mortgage_share_4_5",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "PCT_INTRATE_4_5|VALUE2",
    name: "美国：存量房贷利率 4%–5% 余额占比（FHFA NMDB）",
    nameEn: "U.S. Share of Outstanding Mortgage UPB with Interest Rate 4.00%–4.99% (FHFA NMDB)",
    displayName: "存量房贷利率 4%–5% 余额占比",
    description: "FHFA NMDB share of active residential mortgage UPB with contract rate 4.00%–4.99% (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（锁定效应核心分桶，余额加权 VALUE2，2013Q1 起）。",
  },
  {
    code: "fhfa_nmdb_us_mortgage_share_5_6",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "PCT_INTRATE_5_6|VALUE2",
    name: "美国：存量房贷利率 5%–6% 余额占比（FHFA NMDB）",
    nameEn: "U.S. Share of Outstanding Mortgage UPB with Interest Rate 5.00%–5.99% (FHFA NMDB)",
    displayName: "存量房贷利率 5%–6% 余额占比",
    description: "FHFA NMDB share of active residential mortgage UPB with contract rate 5.00%–5.99% (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（锁定效应核心分桶，余额加权 VALUE2，2013Q1 起）。",
  },
  {
    code: "fhfa_nmdb_us_mortgage_share_ge_6",
    provider: FHFA_NMDB_PROVIDER,
    sourceId: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    packageId: FHFA_NMDB_PACKAGE_ID,
    sourceSeriesKey: "PCT_INTRATE_GE_6|VALUE2",
    name: "美国：存量房贷利率 ≥6% 余额占比（FHFA NMDB）",
    nameEn: "U.S. Share of Outstanding Mortgage UPB with Interest Rate 6% and Above (FHFA NMDB)",
    displayName: "存量房贷利率 ≥6% 余额占比",
    description: "FHFA NMDB share of active residential mortgage UPB with contract rate >= 6% (VALUE2, %, since 2013Q1)",
    freqLabel: "季",
    granularity: "QUARTERLY",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    expectedMaxFirstYear: 2013,
    probeHours: FHFA_NMDB_PROBE_HOURS,
    revisionLookback: 120,
    officialUrl: FHFA_NMDB_PAGE_URL,
    sourceName: "FHFA NMDB",
    sourceUpdateNote: "FHFA NMDB 季度公开 ZIP/CSV（锁定效应核心分桶，余额加权 VALUE2，2013Q1 起）。",
  },
] as const;

export const HUD_EHS_SERIES: readonly UsHousingOfficialSeriesDef[] = [
  {
    code: "hud_us_existing_home_sales_annual",
    provider: HUD_EHS_PROVIDER,
    sourceId: HUD_EHS_SOURCE_ID,
    agencyId: HUD_EHS_AGENCY_ID,
    packageId: HUD_EHS_PACKAGE_ID,
    sourceSeriesKey: "Sales_Annual|ExSold_US",
    name: "美国：成屋销售（年度长历史，HUD/NAR）",
    nameEn: "U.S. Existing Home Sales, Annual Total (HUD USHMC / NAR, since 1968)",
    displayName: "成屋销售（年度长历史）",
    description: "HUD User USHMC HousingDemand.xlsx Sales_Annual.ExSold_US × 1000 (NAR Existing Homes Sold in US, units/year, since 1968)",
    freqLabel: "年",
    granularity: "ANNUAL",
    unit: "套",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "开工与销售",
    expectedMaxFirstYear: 1968,
    probeHours: HUD_EHS_PROBE_HOURS,
    revisionLookback: 80,
    officialUrl: HUD_USHMC_PAGE_URL,
    sourceName: "HUD USHMC / NAR",
    sourceUpdateNote: "美国住建部 HUD User 官方 HousingDemand.xlsx（NAR 成屋销售年频 1968 起；同期月频 2012-01 起用于补全 fred:EXHOSLUSM495S 长历史）。",
  },
  {
    code: "hud_us_existing_home_price_annual",
    provider: HUD_EHS_PROVIDER,
    sourceId: HUD_EHS_SOURCE_ID,
    agencyId: HUD_EHS_AGENCY_ID,
    packageId: HUD_EHS_PACKAGE_ID,
    sourceSeriesKey: "Prices_Annual|ExPrice_US",
    name: "美国：成屋销售中位价（年度长历史，HUD/NAR）",
    nameEn: "U.S. Existing Home Median Sales Price, Annual (HUD USHMC / NAR, since 1968)",
    displayName: "成屋销售中位价（年度长历史）",
    description: "HUD User USHMC HousingDemand.xlsx Prices_Annual.ExPrice_US (NAR Existing Homes Median Sales Price in US, USD, since 1968)",
    freqLabel: "年",
    granularity: "ANNUAL",
    unit: "美元",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "房价与可负担性",
    expectedMaxFirstYear: 1968,
    probeHours: HUD_EHS_PROBE_HOURS,
    revisionLookback: 80,
    officialUrl: HUD_USHMC_PAGE_URL,
    sourceName: "HUD USHMC / NAR",
    sourceUpdateNote: "美国住建部 HUD User 官方 HousingDemand.xlsx（NAR 成屋中位价年频 1968 起；同期 ExistingPrices_Monthly 用于补全 fred:HOSMEDUSM052N 月度历史）。",
  },
  {
    code: "hud_us_housing_affordability_annual",
    provider: HUD_EHS_PROVIDER,
    sourceId: HUD_EHS_SOURCE_ID,
    agencyId: HUD_EHS_AGENCY_ID,
    packageId: HUD_EHS_PACKAGE_ID,
    sourceSeriesKey: "HAI_Annual|FIXED_US",
    name: "美国：NAR 住房可负担性指数（年度长历史，HUD/NAR）",
    nameEn: "U.S. NAR Housing Affordability Index (Fixed), Annual (HUD USHMC / NAR, since 1970)",
    displayName: "NAR 住房可负担性指数（年度长历史）",
    description: "HUD User USHMC HousingDemand.xlsx HAI_Annual.FIXED_US (NAR Housing Affordability Index Fixed Rate, 100=median family qualifies for median home, since 1970)",
    freqLabel: "年",
    granularity: "ANNUAL",
    unit: "指数(100=均衡)",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "房价与可负担性",
    expectedMaxFirstYear: 1970,
    probeHours: HUD_EHS_PROBE_HOURS,
    revisionLookback: 80,
    officialUrl: HUD_USHMC_PAGE_URL,
    sourceName: "HUD USHMC / NAR",
    sourceUpdateNote: "美国住建部 HUD User 官方 HousingDemand.xlsx（NAR 住房可负担性指数年频 1970 起；同期 HAI_Monthly 用于补全 fred:FIXHAI 月度历史）。",
  },
] as const;

export const US_HOUSING_OFFICIAL_SERIES: readonly UsHousingOfficialSeriesDef[] = [
  ...NAHB_HMI_SERIES,
  ...FHFA_NMDB_SERIES,
  ...HUD_EHS_SERIES,
] as const;

export const US_HOUSING_OFFICIAL_BY_CODE = new Map(
  US_HOUSING_OFFICIAL_SERIES.map((row) => [row.code, row]),
);

export const US_HOUSING_OFFICIAL_AGENCIES = [
  {
    id: NAHB_HMI_AGENCY_ID,
    countryCode: "US",
    nameZh: "美国全国住宅建筑商协会（NAHB）",
    nameEn: "National Association of Home Builders (NAHB)",
    websiteUrl: "https://www.nahb.org/",
  },
  {
    id: FHFA_NMDB_AGENCY_ID,
    countryCode: "US",
    nameZh: "美国联邦住房金融局（FHFA）",
    nameEn: "Federal Housing Finance Agency (FHFA)",
    websiteUrl: "https://www.fhfa.gov/",
  },
  {
    id: HUD_EHS_AGENCY_ID,
    countryCode: "US",
    nameZh: "美国住房与城市发展部（HUD）",
    nameEn: "U.S. Department of Housing and Urban Development (HUD)",
    websiteUrl: "https://www.huduser.gov/",
  },
] as const;

export const US_HOUSING_OFFICIAL_SOURCES = [
  {
    id: NAHB_HMI_SOURCE_ID,
    agencyId: NAHB_HMI_AGENCY_ID,
    name: "NAHB/富国银行住宅建筑商信心指数（官方月度 XLS）",
    baseUrl: NAHB_HMI_PAGE_URL,
    termsUrl: NAHB_HMI_PAGE_URL,
    fetchUrl: NAHB_HMI_PAGE_URL,
    acquisitionMethod: "official_monthly_xls",
  },
  {
    id: FHFA_NMDB_SOURCE_ID,
    agencyId: FHFA_NMDB_AGENCY_ID,
    name: "FHFA 国家按揭数据库（NMDB 存量房贷官方季度 ZIP/CSV）",
    baseUrl: FHFA_NMDB_PAGE_URL,
    termsUrl: FHFA_NMDB_PAGE_URL,
    fetchUrl: FHFA_NMDB_OUTSTANDING_ZIP_URL,
    acquisitionMethod: "official_quarterly_zip_csv",
  },
  {
    id: HUD_EHS_SOURCE_ID,
    agencyId: HUD_EHS_AGENCY_ID,
    name: "美国住建部 HUD USHMC 住房需求历史表（官方 XLSX）",
    baseUrl: HUD_USHMC_PAGE_URL,
    termsUrl: HUD_USHMC_PAGE_URL,
    fetchUrl: HUD_HOUSING_DEMAND_XLSX_URL,
    acquisitionMethod: "official_quarterly_xlsx",
  },
] as const;

export function buildUsHousingOfficialMetadata(
  row: UsHousingOfficialSeriesDef,
  opts?: {
    dataLastObsDateIso?: string | null;
    fetchUrl?: string | null;
    existing?: Record<string, unknown> | null;
  },
): Record<string, unknown> {
  const existing = opts?.existing ?? {};
  const src = US_HOUSING_OFFICIAL_SOURCES.find((s) => s.id === row.sourceId);
  return {
    ...existing,
    sourceTag: "us-housing-official-seed",
    bootstrapOnly: false,
    source: row.sourceName,
    sourceUpdateNote: row.sourceUpdateNote,
    countryCode: "US",
    countryNameZh: "美国",
    geography: "美国",
    catalogKey: `mds:${row.code}`,
    catalogCategory: row.catalogCategory,
    catalogSubcategory: row.catalogSubcategory,
    displayName: row.displayName,
    freqLabel: row.freqLabel,
    unit: row.unit,
    seasonalAdjustment: row.seasonalAdjustment,
    referencePeriod:
      row.granularity === "MONTHLY" ? "month" : row.granularity === "QUARTERLY" ? "quarter" : "year",
    sourceUrl: row.officialUrl,
    officialUrl: row.officialUrl,
    ...(opts?.dataLastObsDateIso ? { dataLastObsDateIso: opts.dataLastObsDateIso } : {}),
    scrape: {
      provider: row.provider,
      script: US_HOUSING_OFFICIAL_SYNC_SCRIPT,
    },
    fetchAcquisition: {
      status: "known",
      probedAt: new Date().toISOString(),
      method: src?.acquisitionMethod ?? "official_bulk_file",
      methodLabel: US_HOUSING_OFFICIAL_SYNC_SCRIPT,
      officialUrl: row.officialUrl,
      fetchUrl: opts?.fetchUrl ?? src?.fetchUrl ?? row.officialUrl,
      message: row.sourceUpdateNote,
    },
  };
}
