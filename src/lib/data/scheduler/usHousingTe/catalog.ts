import type { DataGranularity } from "@prisma/client";

/**
 * 美国房地产高频/领先指标（TradingEconomics 指标页抓取）
 *
 * 1) NAR 待过户成屋销售（Pending Home Sales Index, PHSI）— 月度，领先成屋过户 1–2 个月：
 *    - te_us_pending_home_sales_mom（月环比 %）
 *    - te_us_pending_home_sales_yoy（月同比 %）
 * 2) MBA 抵押贷款申请指数（Weekly Mortgage Applications Survey）— 周度，每周三发布：
 *    - te_us_mba_purchase_index（购房申请指数，1990-03=100）
 *    - te_us_mba_refinance_index（再融资申请指数，1990-03=100）
 *    - te_us_mba_market_index（抵押贷款市场综合指数，1990-03=100）
 *    - te_us_mba_applications_wow（抵押贷款申请周环比 %）
 */

export const US_HOUSING_TE_SYNC_SCRIPT = "scripts/data-worker/sync-us-housing-te.ts";
export const US_HOUSING_TE_PROVIDER = "us_housing_te_calendar";
export const US_HOUSING_TE_SOURCE_ID = "te-us-housing-indicator";

export const NAR_PHSI_PACKAGE_ID = "us.nar.pending_home_sales";
export const MBA_APPS_PACKAGE_ID = "us.mba.mortgage_applications";

export const US_NAR_AGENCY_ID = "us-nar";
export const US_MBA_AGENCY_ID = "us-mba";

export type UsHousingTeSeriesDef = {
  code: string;
  packageId: string;
  agencyId: string;
  teUrl: string;
  name: string;
  nameEn: string;
  displayName: string;
  description: string;
  freqLabel: "月" | "周";
  granularity: DataGranularity;
  referenceKind: "monthly" | "weekly";
  unit: string;
  seasonalAdjustment: "SA" | "NSA";
  catalogCategory: "地产与建筑";
  catalogSubcategory: "开工与销售" | "抵押利率";
  sourceName: string;
  sourceUpdateNote: string;
};

export const NAR_PHSI_TE_SERIES: readonly UsHousingTeSeriesDef[] = [
  {
    code: "te_us_pending_home_sales_mom",
    packageId: NAR_PHSI_PACKAGE_ID,
    agencyId: US_NAR_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/pending-home-sales-mom",
    name: "美国：NAR 待过户成屋销售环比（PHSI MoM）",
    nameEn: "U.S. Pending Home Sales MoM (NAR PHSI)",
    displayName: "待过户成屋销售环比（PHSI MoM）",
    description: "NAR Pending Home Sales Index month-over-month percent change, SA (leads Existing Home Sales by 1-2 months)",
    freqLabel: "月",
    granularity: "MONTHLY",
    referenceKind: "monthly",
    unit: "%",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "开工与销售",
    sourceName: "NAR / TradingEconomics",
    sourceUpdateNote: "NAR 待过户成屋销售月报（每月下旬发布），按经济日历自动抓取 TE #calendar 实际值并持续累积历史。",
  },
  {
    code: "te_us_pending_home_sales_yoy",
    packageId: NAR_PHSI_PACKAGE_ID,
    agencyId: US_NAR_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/pending-home-sales",
    name: "美国：NAR 待过户成屋销售同比（PHSI YoY）",
    nameEn: "U.S. Pending Home Sales YoY (NAR PHSI)",
    displayName: "待过户成屋销售同比（PHSI YoY）",
    description: "NAR Pending Home Sales Index year-over-year percent change (leads Existing Home Sales by 1-2 months)",
    freqLabel: "月",
    granularity: "MONTHLY",
    referenceKind: "monthly",
    unit: "%",
    seasonalAdjustment: "NSA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "开工与销售",
    sourceName: "NAR / TradingEconomics",
    sourceUpdateNote: "NAR 待过户成屋销售月报同比（每月下旬发布），按经济日历自动抓取 TE #calendar 实际值并持续累积历史。",
  },
] as const;

export const MBA_APPS_TE_SERIES: readonly UsHousingTeSeriesDef[] = [
  {
    code: "te_us_mba_purchase_index",
    packageId: MBA_APPS_PACKAGE_ID,
    agencyId: US_MBA_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/mba-purchase-index",
    name: "美国：MBA 购房抵押贷款申请指数",
    nameEn: "U.S. MBA Mortgage Purchase Index",
    displayName: "MBA 购房申请指数",
    description: "Mortgage Bankers Association Weekly Purchase Applications Index (March 1990 = 100, SA)",
    freqLabel: "周",
    granularity: "WEEKLY",
    referenceKind: "weekly",
    unit: "指数(1990-03=100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    sourceName: "MBA / TradingEconomics",
    sourceUpdateNote: "MBA 每周三美东 07:00 发布周度按揭申请调查，按经济日历自动抓取 TE #calendar 实际值并持续累积历史。",
  },
  {
    code: "te_us_mba_refinance_index",
    packageId: MBA_APPS_PACKAGE_ID,
    agencyId: US_MBA_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/mba-mortgage-refinance-index",
    name: "美国：MBA 再融资抵押贷款申请指数",
    nameEn: "U.S. MBA Mortgage Refinance Index",
    displayName: "MBA 再融资申请指数",
    description: "Mortgage Bankers Association Weekly Refinance Applications Index (March 1990 = 100, SA)",
    freqLabel: "周",
    granularity: "WEEKLY",
    referenceKind: "weekly",
    unit: "指数(1990-03=100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    sourceName: "MBA / TradingEconomics",
    sourceUpdateNote: "MBA 每周三发布周度再融资申请指数（直接追踪按揭机构业务景气度），按经济日历自动抓取 TE #calendar。",
  },
  {
    code: "te_us_mba_market_index",
    packageId: MBA_APPS_PACKAGE_ID,
    agencyId: US_MBA_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/mba-mortgage-market-index",
    name: "美国：MBA 抵押贷款市场综合指数",
    nameEn: "U.S. MBA Mortgage Market Composite Index",
    displayName: "MBA 抵押贷款市场综合指数",
    description: "Mortgage Bankers Association Weekly Market Composite Index (Purchase + Refinance, March 1990 = 100, SA)",
    freqLabel: "周",
    granularity: "WEEKLY",
    referenceKind: "weekly",
    unit: "指数(1990-03=100)",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    sourceName: "MBA / TradingEconomics",
    sourceUpdateNote: "MBA 每周三发布周度综合按揭申请指数，按经济日历自动抓取 TE #calendar。",
  },
  {
    code: "te_us_mba_applications_wow",
    packageId: MBA_APPS_PACKAGE_ID,
    agencyId: US_MBA_AGENCY_ID,
    teUrl: "https://tradingeconomics.com/united-states/mortgage-applications",
    name: "美国：MBA 抵押贷款申请周环比",
    nameEn: "U.S. MBA Mortgage Applications WoW",
    displayName: "MBA 抵押贷款申请周环比",
    description: "Mortgage Bankers Association Weekly Mortgage Applications week-over-week percent change, SA",
    freqLabel: "周",
    granularity: "WEEKLY",
    referenceKind: "weekly",
    unit: "%",
    seasonalAdjustment: "SA",
    catalogCategory: "地产与建筑",
    catalogSubcategory: "抵押利率",
    sourceName: "MBA / TradingEconomics",
    sourceUpdateNote: "MBA 每周三发布周度按揭申请周环比变化，按经济日历自动抓取 TE #calendar。",
  },
] as const;

export const US_HOUSING_TE_SERIES: readonly UsHousingTeSeriesDef[] = [
  ...NAR_PHSI_TE_SERIES,
  ...MBA_APPS_TE_SERIES,
] as const;

export const US_HOUSING_TE_BY_CODE = new Map(
  US_HOUSING_TE_SERIES.map((row) => [row.code, row]),
);

export const US_HOUSING_TE_AGENCIES = [
  {
    id: US_NAR_AGENCY_ID,
    countryCode: "US",
    nameZh: "美国全国房地产经纪人协会（NAR）",
    nameEn: "National Association of Realtors (NAR)",
    websiteUrl: "https://www.nar.realtor/",
  },
  {
    id: US_MBA_AGENCY_ID,
    countryCode: "US",
    nameZh: "美国抵押贷款银行家协会（MBA）",
    nameEn: "Mortgage Bankers Association (MBA)",
    websiteUrl: "https://www.mba.org/",
  },
] as const;

export function buildUsHousingTeMetadata(
  row: UsHousingTeSeriesDef,
  opts?: {
    dataLastObsDateIso?: string | null;
    existing?: Record<string, unknown> | null;
  },
): Record<string, unknown> {
  const existing = opts?.existing ?? {};
  return {
    ...existing,
    sourceTag: "us-housing-te-seed",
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
    referencePeriod: row.granularity === "MONTHLY" ? "month" : "week",
    sourceUrl: row.teUrl,
    officialUrl: row.teUrl,
    ...(opts?.dataLastObsDateIso ? { dataLastObsDateIso: opts.dataLastObsDateIso } : {}),
    scrape: {
      provider: US_HOUSING_TE_PROVIDER,
      script: US_HOUSING_TE_SYNC_SCRIPT,
      teUrl: row.teUrl,
    },
    fetchAcquisition: {
      status: "known",
      probedAt: new Date().toISOString(),
      method: "tradingeconomics_indicator_calendar_html",
      methodLabel: US_HOUSING_TE_SYNC_SCRIPT,
      officialUrl: row.teUrl,
      fetchUrl: row.teUrl,
      message: row.sourceUpdateNote,
    },
  };
}
