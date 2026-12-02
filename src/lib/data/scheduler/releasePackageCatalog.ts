import { H6_MONEY_IDS, H8_CORE_IDS } from "./usMoneyCreditCatalog";
import { CP_FRED_SERIES, CP_WEEKLY_PACKAGE, FINANCING_PROBE_HOURS } from "./usFinancing/catalog";
import type { DataGranularity } from "@prisma/client";
import { BOJ_SERIES } from "./boj/catalog";
import { JGB_SERIES } from "./japanMofJgb/catalog";
import { JP_ESRI_CONSUMER_CONFIDENCE_SERIES } from "./jpEsriConsumerConfidence/catalog";
import { JP_BOJ_BOP_PACKAGE_ID, JP_BOJ_BOP_SERIES } from "./bojExternal/catalog";
import {
  JP_BOJ_ACCOUNTS_PACKAGE_ID,
  JP_BOJ_CALL_RATE_PACKAGE_ID,
  JP_BOJ_CORE_SERIES,
  JP_BOJ_FLOW_OF_FUNDS_PACKAGE_ID,
  JP_BOJ_FX_PACKAGE_ID,
} from "./bojCore/catalog";
import { JP_CAO_WATCHERS_RELEASE_PACKAGE_ID, JP_CAO_WATCHERS_SERIES } from "./jpCabinetEconomyWatchers/catalog";
import { JP_METI_RETAIL_PACKAGE_ID, JP_METI_RETAIL_SERIES } from "./jpMetiRetail/catalog";
import { JP_ESRI_MACHINERY_ORDERS_PACKAGE_ID, JP_ESRI_MACHINERY_ORDERS_SERIES } from "./jpEsriMachineryOrders/catalog";
import { JP_MOF_RESERVES_PACKAGE_ID, JP_MOF_RESERVES_SERIES } from "./jpMofReserves/catalog";
import { JP_JNTO_VISITOR_ARRIVALS_PACKAGE_ID, JP_JNTO_VISITOR_ARRIVALS_SERIES } from "./jpJntoVisitorArrivals/catalog";
import { JP_CUSTOMS_TRADE_PACKAGE_ID, JP_CUSTOMS_TRADE_SERIES } from "./jpCustomsTrade/catalog";
import { JP_MOF_EXTERNAL_POSITION_PACKAGE_ID, JP_MOF_EXTERNAL_POSITION_SERIES } from "./jpMofExternalPosition/catalog";
import { JP_MOF_SECURITIES_PACKAGE_ID, JP_MOF_SECURITIES_SERIES } from "./jpMofSecuritiesTransactions/catalog";
import { JP_MOF_CORPORATE_FISCAL_SERIES, JP_MOF_CORPORATE_PACKAGE_ID, JP_MOF_DEBT_PACKAGE_ID, JP_MOF_FISCAL_PACKAGE_ID } from "./jpMofCorporateFiscal/catalog";
import { JP_CYCLE_LABOR_PACKAGE_ID, JP_CYCLE_LABOR_SERIES } from "./jpCycleLabor/catalog";
import { JP_TOURISM_CORE_SERIES } from "./jpTourismCore/catalog";
import { JP_HOUSING_POPULATION_ESTAT_SERIES, JP_MLIT_PROPERTY_PRICE_SERIES } from "./jpHousingPopulation/catalog";
import { CPI_FRED_SERIES } from "./cpiFredSeedCatalog";
import { PPI_FRED_IDS } from "./ppiFredSeedCatalog";
import { LABOR_FRED_SERIES } from "./laborFredSeedCatalog";
import { defaultEconomicCalendarRule } from "./releaseRule";
import { PHASE2_DEBTCAP_BIS_CODES } from "./phase2SeedCatalog";
import type { ReleasePackageDef, ReleasePackageMemberRule } from "./releasePackageTypes";
import type { CalendarMatchSpec } from "./teEventMap";
import { mergedUsovFredMap } from "./usovFredMap";
import { NBS_CPI_INSTRUMENT_CODES } from "./nbsCpi/catalog";
import { US_BOP_INTERNATIONAL_TRANSACTIONS_FRED_IDS } from "./usBalanceOfPaymentsFredSeedCatalog";
import { CAIXIN_PMI_INSTRUMENT_CODE } from "./tradingEconomicsIndicator/caixinPmiCatalog";
import { CAIXIN_SERVICES_PMI_INSTRUMENT_CODE } from "./tradingEconomicsIndicator/caixinServicesPmiCatalog";
import { CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE } from "./tradingEconomicsIndicator/caixinCompositePmiCatalog";
import { EURO_COMPOSITE_PMI_INSTRUMENT_CODE } from "./tradingEconomicsIndicator/euroCompositePmiCatalog";
import { ECB_CORE_SERIES, ECB_KEY_RATE_PROBE_HOURS, EUROSTAT_CORE_SERIES, EUROSTAT_FAST_PROBE_HOURS, EUROSTAT_REVISION_PROBE_HOURS } from "./europeCore/catalog";
import { MANHEIM_MUVVI_CODE, MANHEIM_MUVVI_PACKAGE_ID } from "./manheimMuvvi/catalog";
import { EIA_WPSR_PACKAGE_ID, EIA_WPSR_SERIES } from "./eiaWpsr/catalog";
import { ZILLOW_ZORI_PROBE_HOURS } from "./zillowZori/catalog";
import { FISCAL_NATIVE_TREASURY, FISCAL_HOLDER_FRED } from "./usFiscalFoundation/catalog";

function ecRule(granularity: DataGranularity) {
  return defaultEconomicCalendarRule(granularity);
}

function fredIdsFromLabor(filter: (fredId: string) => boolean): string[] {
  return LABOR_FRED_SERIES.map((r) => r.fredId).filter(filter);
}

function usovCodesForFred(...fredIds: string[]): string[] {
  const want = new Set(fredIds);
  return Object.entries(mergedUsovFredMap())
    .filter(([, fred]) => want.has(fred))
    .map(([code]) => code);
}

/** debtcap 按 BIS 数据流分组：leverage* → WS_TC，debt_service → WS_DSR */
const DEBTCAP_LEVERAGE_CODES: string[] = PHASE2_DEBTCAP_BIS_CODES.filter((c) =>
  c.includes("_leverage"),
);

const DEBTCAP_DSR_CODES: string[] = PHASE2_DEBTCAP_BIS_CODES.filter((c) =>
  c.includes("_debt_service"),
);

function pkg(
  id: string,
  labelZh: string,
  opts: {
    labelEn?: string;
    countryCode?: string;
    agencyId?: string;
    granularity: DataGranularity;
    calendar: CalendarMatchSpec;
    sortOrder?: number;
    members: ReleasePackageMemberRule;
  },
): ReleasePackageDef {
  const release = ecRule(opts.granularity);
  if (opts.agencyId === "cn-nbs") release.calendarProvider = "nbs_official";
  return {
    id,
    labelZh,
    labelEn: opts.labelEn,
    countryCode: opts.countryCode ?? "US",
    agencyId: opts.agencyId,
    granularity: opts.granularity,
    calendar: opts.calendar,
    release,
    sortOrder: opts.sortOrder ?? 0,
    members: opts.members,
  };
}

/**
 * 无固定发布日历的同源同频指标分组（probe_interval 型发布包）。
 *
 * 用于没有官方"某日宣布"式发布事件的日/周/季频市场数据（国债收益率、信用利差、
 * SLOOS 等）——按 FRED 官方 `Release:` 字段分组（同一份官方数据发布批次），
 * 仅用于管理端分组显示 + 「立即同步发布包」一键批量拉取；每个成员仍按自己的
 * `probe_interval` 规则独立调度（`parsePackageReleaseTemplate` 故意不识别此类
 * 模板，详见该函数注释），不会互相覆盖或改变现有拉取行为。
 */
function probePkg(
  id: string,
  labelZh: string,
  opts: {
    labelEn?: string;
    countryCode?: string;
    agencyId?: string;
    granularity: DataGranularity;
    intervalHours: number;
    sortOrder?: number;
    members: ReleasePackageMemberRule;
  },
): ReleasePackageDef {
  return {
    id,
    labelZh,
    labelEn: opts.labelEn,
    countryCode: opts.countryCode ?? "US",
    agencyId: opts.agencyId,
    granularity: opts.granularity,
    calendar: { countryCodes: [opts.countryCode ?? "US"], keywords: [] },
    release: { type: "probe_interval", intervalHours: opts.intervalHours },
    sortOrder: opts.sortOrder ?? 0,
    members: opts.members,
  };
}

/**
 * BLS CPI 月报里的全部序列（季调 CUSR 前缀、未季调 CUUR 前缀与 CPILFENS、各聚合）。
 * 按 seed 行的发布来源判定而非 ID 前缀：前缀白名单曾两次漏掉非 CUSR 开头的
 * ID（CPIUFDSL、CPIAPPSL），导致新序列「日历未匹配」。
 */
const CPI_COMPONENT_FRED_IDS = CPI_FRED_SERIES.filter(
  (r) => r.sourceUpdateNote === "BLS CPI 月报",
).map((r) => r.fredId);

const EMPLOYMENT_FRED_IDS = fredIdsFromLabor(
  (id) =>
    id === "UNRATE" ||
    id === "U6RATE" ||
    id === "PAYEMS" ||
    id === "CIVPART" ||
    id === "LNS11300060" ||
    id === "CES0500000003" ||
    id === "UEMPMEAN" ||
    id === "AWHNONAG" ||
    id === "EMRATIO" ||
    id === "UNEMPLOY" ||
    id === "USPRIV" ||
    id === "USGOVT" ||
    id === "MANEMP" ||
    id === "AHETPI",
);

const JOLTS_FRED_IDS = ["JTSJOR", "JTSQUR", "JTSHIR", "JTSJOL"];

/** 内置美国发布包目录（seed → mds.release_package）
 *
 * **新指标日历**：只在本文件对应包的 `calendar` 字段维护关键词；
 * 勿在 `teEventMap.ts` 的 `TE_CALENDAR_BY_FRED` 新增项。
 */
export const RELEASE_PACKAGE_CATALOG: readonly ReleasePackageDef[] = [
  probePkg("eu.eurostat.gdp", "欧洲季度GDP", {
    labelEn: "Eurostat Quarterly GDP",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "QUARTERLY", sortOrder: 40,
    intervalHours: EUROSTAT_REVISION_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.gdp").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.hicp", "欧洲HICP通胀", {
    labelEn: "Eurostat HICP Inflation",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 41,
    intervalHours: EUROSTAT_FAST_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.hicp").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.unemployment", "欧洲月度失业率", {
    labelEn: "Eurostat Monthly Unemployment",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 42,
    intervalHours: EUROSTAT_FAST_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.unemployment").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.industrial_production", "欧洲工业生产", {
    labelEn: "Eurostat Industrial Production",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 43,
    intervalHours: EUROSTAT_REVISION_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.industrial_production").map((series) => series.instrumentCode) },
  }),
  pkg("eu.eurostat.retail_trade", "欧洲零售销售量", {
    labelEn: "Eurostat Retail Trade Volume",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 44,
    calendar: { countryCodes: ["EU"], keywords: ["retail sales", "retail trade"] },
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.retail_trade").map((series) => series.instrumentCode) },
  }),
  pkg("eu.eurostat.government_debt", "欧洲季度政府债务", {
    labelEn: "Eurostat Quarterly Government Debt",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "QUARTERLY", sortOrder: 45,
    calendar: { countryCodes: ["EU"], keywords: ["government debt", "government debt to gdp"] },
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.government_debt").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.ecb.key_rates", "ECB关键政策利率", {
    labelEn: "ECB Key Interest Rates",
    countryCode: "EU", agencyId: "eu-ecb", granularity: "DAILY", sortOrder: 46,
    intervalHours: ECB_KEY_RATE_PROBE_HOURS,
    members: { instrumentCodes: ECB_CORE_SERIES.filter((series) => series.packageId === "eu.ecb.key_rates").map((series) => series.instrumentCode) },
  }),
  pkg("eu.ecb.monetary_aggregates", "ECB货币总量", {
    labelEn: "ECB Monetary Aggregates",
    countryCode: "EU", agencyId: "eu-ecb", granularity: "MONTHLY", sortOrder: 47,
    calendar: { countryCodes: ["EU"], keywords: ["money supply m3", "m3 money supply"] },
    members: { instrumentCodes: ECB_CORE_SERIES.filter((series) => series.packageId === "eu.ecb.monetary_aggregates").map((series) => series.instrumentCode) },
  }),
  probePkg("jp.housing_population", "日本住房与人口核心", {
    countryCode: "JP", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: [...JP_HOUSING_POPULATION_ESTAT_SERIES.map((series) => series.instrumentCode), JP_MLIT_PROPERTY_PRICE_SERIES.instrumentCode] },
  }),
  probePkg(JP_CYCLE_LABOR_PACKAGE_ID, "日本景气循环与劳动力核心", {
    countryCode: "JP", agencyId: "jp-esri", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_CYCLE_LABOR_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg("jp.jta.inbound_consumption", "日本访日外国人旅行消费额", {
    countryCode: "JP", agencyId: "jp-jta", granularity: "QUARTERLY", intervalHours: 24,
    members: { instrumentCodes: JP_TOURISM_CORE_SERIES.filter((series) => series.packageId === "jp.jta.inbound_consumption").map((series) => series.instrumentCode) },
  }),
  probePkg("jp.jta.accommodation_statistics", "日本外国人延泊数", {
    countryCode: "JP", agencyId: "jp-jta", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_TOURISM_CORE_SERIES.filter((series) => series.packageId === "jp.jta.accommodation_statistics").map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_CORPORATE_PACKAGE_ID, "日本法人企业统计调查", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "QUARTERLY", intervalHours: 168,
    members: { instrumentCodes: JP_MOF_CORPORATE_FISCAL_SERIES.filter((series) => series.packageId === JP_MOF_CORPORATE_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_FISCAL_PACKAGE_ID, "日本中央政府财政决算", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "ANNUAL", intervalHours: 168,
    members: { instrumentCodes: JP_MOF_CORPORATE_FISCAL_SERIES.filter((series) => series.packageId === JP_MOF_FISCAL_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_DEBT_PACKAGE_ID, "日本普通国债余额", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "QUARTERLY", intervalHours: 168,
    members: { instrumentCodes: JP_MOF_CORPORATE_FISCAL_SERIES.filter((series) => series.packageId === JP_MOF_DEBT_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_CUSTOMS_TRADE_PACKAGE_ID, "日本海关货物贸易总额", {
    countryCode: "JP", agencyId: "jp-customs", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_CUSTOMS_TRADE_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_EXTERNAL_POSITION_PACKAGE_ID, "日本国际投资头寸与对外债务", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "QUARTERLY", intervalHours: 72,
    members: { instrumentCodes: JP_MOF_EXTERNAL_POSITION_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_SECURITIES_PACKAGE_ID, "日本跨境证券投资", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_MOF_SECURITIES_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg("jp.mhlw.monthly_labour", "日本每月勤劳统计", {
    countryCode: "JP", agencyId: "jp-mhlw", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodePatterns: ["mhlw_jp_mls_*"] },
  }),
  probePkg("jp.esri.consumer_confidence", "日本消费者信心调查", {
    countryCode: "JP", agencyId: "jp-esri", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_ESRI_CONSUMER_CONFIDENCE_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_BOJ_BOP_PACKAGE_ID, "日本国际收支", {
    countryCode: "JP", agencyId: "jp-boj", granularity: "MONTHLY", intervalHours: 72,
    members: { instrumentCodes: JP_BOJ_BOP_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_BOJ_FLOW_OF_FUNDS_PACKAGE_ID, "日本银行资金循环（核心部门）", {
    countryCode: "JP", agencyId: "jp-boj", granularity: "QUARTERLY", intervalHours: 168,
    members: { instrumentCodes: JP_BOJ_CORE_SERIES.filter((series) => series.db === "FF").map((series) => series.instrumentCode) },
  }),
  probePkg(JP_BOJ_CALL_RATE_PACKAGE_ID, "日本银行无担保隔夜拆借利率（月均）", {
    countryCode: "JP", agencyId: "jp-boj", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_BOJ_CORE_SERIES.filter((series) => series.releasePackageId === JP_BOJ_CALL_RATE_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_BOJ_FX_PACKAGE_ID, "日本银行美元兑日元汇率（月均）", {
    countryCode: "JP", agencyId: "jp-boj", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_BOJ_CORE_SERIES.filter((series) => series.releasePackageId === JP_BOJ_FX_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_BOJ_ACCOUNTS_PACKAGE_ID, "日本银行勘定（月末资产）", {
    countryCode: "JP", agencyId: "jp-boj", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_BOJ_CORE_SERIES.filter((series) => series.releasePackageId === JP_BOJ_ACCOUNTS_PACKAGE_ID).map((series) => series.instrumentCode) },
  }),
  probePkg(JP_CAO_WATCHERS_RELEASE_PACKAGE_ID, "日本景气观察者调查", {
    countryCode: "JP", agencyId: "jp-cao", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_CAO_WATCHERS_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_METI_RETAIL_PACKAGE_ID, "日本商业动态统计（零售销售）", {
    countryCode: "JP", agencyId: "jp-meti", granularity: "MONTHLY", intervalHours: 72,
    members: { instrumentCodes: JP_METI_RETAIL_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_ESRI_MACHINERY_ORDERS_PACKAGE_ID, "日本机械订单", {
    countryCode: "JP", agencyId: "jp-esri", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_ESRI_MACHINERY_ORDERS_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_MOF_RESERVES_PACKAGE_ID, "日本外汇储备", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_MOF_RESERVES_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg(JP_JNTO_VISITOR_ARRIVALS_PACKAGE_ID, "日本访日外客人数", {
    countryCode: "JP", agencyId: "jp-jnto", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodes: JP_JNTO_VISITOR_ARRIVALS_SERIES.map((series) => series.instrumentCode) },
  }),
  probePkg("jp.sbj.household_survey", "日本家计调查", {
    countryCode: "JP", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodePatterns: ["jp_estat_household_*"] },
  }),
  probePkg("jp.stat.labor_force", "日本劳动力调查", {
    countryCode: "JP", granularity: "MONTHLY", intervalHours: 24,
    members: { instrumentCodePatterns: ["jp_estat_lfs_*"] },
  }),
  probePkg("jp.sbj.cpi", "日本全国CPI", {
    countryCode: "JP", granularity: "MONTHLY", intervalHours: 72,
    members: { instrumentCodePatterns: ["jp_estat_cpi_2025_national_*"] },
  }),
  probePkg("jp.meti.iip", "日本工业生产、出货与库存", {
    countryCode: "JP", granularity: "MONTHLY", intervalHours: 72,
    members: { instrumentCodePatterns: ["meti_jp_iip_*"] },
  }),
  probePkg("jp.esri.gdp", "日本季度GDP", {
    countryCode: "JP", granularity: "QUARTERLY", intervalHours: 168,
    members: { instrumentCodePatterns: ["esri_jp_gdp_*"] },
  }),
  probePkg("jp.mof.jgb_yields", "日本国债固定期限收益率", {
    countryCode: "JP", agencyId: "jp-mof", granularity: "DAILY", intervalHours: 24,
    members: { instrumentCodes: JGB_SERIES.map((row) => row.code) },
  }),
  ...[...new Set(BOJ_SERIES.map((row) => row.releasePackageId))].map((id) => {
    const rows = BOJ_SERIES.filter((row) => row.releasePackageId === id);
    return probePkg(id, `日本银行：${rows[0]!.subgroup}`, {
      countryCode: "JP", agencyId: "jp-boj", granularity: rows[0]!.frequency,
      intervalHours: rows[0]!.frequency === "QUARTERLY" ? 168 : 72,
      members: { instrumentCodes: rows.map((row) => row.instrumentCode) },
    });
  }),
  pkg("us.bls.cpi", "美国 CPI", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 10,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "consumer price index",
        "cpi m/m",
        "cpi (mom)",
        "cpi (mm)",
        "cpi s.a",
        "cpi",
      ],
      excludeKeywords: ["core", "y/y", "yoy", "ppi", "wage"],
    },
    members: {
      fredSeriesIds: CPI_COMPONENT_FRED_IDS,
      instrumentCodes: usovCodesForFred("CPIAUCSL", "CPILFESL"),
    },
  }),
  pkg("us.bls.employment_situation", "美国就业形势报告", {
    labelEn: "Employment Situation",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 20,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "nonfarm payrolls",
        "non-farm payrolls",
        "non farm payrolls",
        "employment situation",
        "nfp",
      ],
      excludeKeywords: ["adp", "private payrolls only"],
    },
    members: {
      fredSeriesIds: EMPLOYMENT_FRED_IDS,
      instrumentCodes: usovCodesForFred("UNRATE", "PAYEMS"),
    },
  }),
  // ADP 全国就业报告：非农前两天（周三）发布；FRED release 194，日历由 FRED 发布日程驱动
  pkg("us.adp.ner", "ADP 全国就业报告", {
    labelEn: "ADP National Employment Report",
    granularity: "MONTHLY",
    sortOrder: 21,
    calendar: {
      countryCodes: ["US"],
      keywords: ["adp nonfarm employment change", "adp employment change", "adp national employment"],
      excludeKeywords: ["weekly", "4-week"],
    },
    members: { fredSeriesIds: ["ADPMNUSNERSA"] },
  }),
  pkg("us.bls.jolts", "美国 JOLTS", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 30,
    calendar: {
      countryCodes: ["US"],
      keywords: ["jolts", "job openings"],
      excludeKeywords: ["y/y", "yoy"],
    },
    members: {
      fredSeriesIds: JOLTS_FRED_IDS,
      instrumentCodePatterns: ["sched_fred_JTS"],
    },
  }),
  pkg("us.dol.weekly_claims", "美国周度初请失业金", {
    granularity: "WEEKLY",
    sortOrder: 40,
    calendar: {
      countryCodes: ["US"],
      keywords: ["initial jobless claims", "jobless claims"],
      excludeKeywords: ["continuing"],
    },
    members: {
      fredSeriesIds: ["ICSA"],
    },
  }),
  pkg("us.dol.continuing_claims", "美国续请失业金", {
    granularity: "WEEKLY",
    sortOrder: 41,
    calendar: {
      countryCodes: ["US"],
      keywords: ["continuing jobless claims", "jobless claims"],
      excludeKeywords: ["initial"],
    },
    members: {
      fredSeriesIds: ["CCSA"],
    },
  }),
  pkg("us.bea.pce", "美国 PCE", {
    granularity: "MONTHLY",
    sortOrder: 50,
    calendar: {
      countryCodes: ["US"],
      keywords: ["pce price index", "personal consumption expenditure"],
      excludeKeywords: ["core", "income", "spending"],
    },
    members: {
      fredSeriesIds: ["PCEPI", "PCEPILFE"],
      instrumentCodes: usovCodesForFred("PCEPI", "PCEPILFE"),
    },
  }),
  pkg("us.bls.ppi", "美国 PPI", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 60,
    calendar: {
      countryCodes: ["US"],
      keywords: ["ppi", "producer price index"],
      excludeKeywords: ["y/y", "yoy"],
    },
    members: {
      fredSeriesIds: PPI_FRED_IDS,
    },
  }),
  pkg("us.bea.gdp", "美国 GDP", {
    granularity: "QUARTERLY",
    sortOrder: 70,
    calendar: {
      countryCodes: ["US"],
      keywords: ["gdp", "gross domestic product", "advance gdp"],
      excludeKeywords: ["prelim", "final", "q/q", "annualized"],
    },
    members: {
      // GDP 季报同时发布实际最终销售（FINSLC1）、贸易条件指数与 NIPA 表 1.1.6 的固定投资分项
      fredSeriesIds: [
        "GDP",
        "GDPC1",
        "A191RL1Q225SBEA",
        "FINSLC1",
        "W369RG3Q066SBEA",
        "PRFIC1",
      ],
      instrumentCodes: usovCodesForFred("A191RL1Q225SBEA"),
    },
  }),
  pkg("us.bls.industrial_production", "美国工业生产", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 80,
    calendar: {
      countryCodes: ["US"],
      keywords: ["industrial production"],
      excludeKeywords: ["capacity"],
    },
    members: {
      // G.17 同日发布：总量 INDPRO + 制造业 NAICS IPMAN
      fredSeriesIds: ["INDPRO", "IPMAN"],
    },
  }),
  pkg("us.bls.retail_sales", "美国零售销售", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 90,
    calendar: {
      countryCodes: ["US"],
      keywords: ["retail sales"],
      excludeKeywords: ["core", "control"],
    },
    members: {
      // RSAFS=含餐饮总额；RSXFS=零售贸易（消费域，口径互补）；
      // 其余为 Census Advance MRTS by kind of business 分项 + 排除口径加总，同一份 Advance 报告同刻发布
      fredSeriesIds: [
        "RSAFS",
        "RSXFS",
        "RSFSXMV",
        "MARTSSM44Z72USS",
        "MARTSSM44W72USS",
        "RSMVPD",
        "RSAOMV",
        "RSFHFS",
        "RSEAS",
        "RSBMGESD",
        "RSDBS",
        "RSGCS",
        "RSHPCS",
        "RSGASS",
        "RSCCAS",
        "RSSGHBMS",
        "RSGMS",
        "RSMSR",
        "RSNSR",
        "RSFSDP",
      ],
    },
  }),
  pkg("us.bls.housing_starts", "美国新屋开工", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 100,
    calendar: {
      countryCodes: ["US"],
      keywords: ["housing starts", "building permits"],
      excludeKeywords: ["existing"],
    },
    members: {
      // Census「New Residential Construction」一次发布：开工/许可/完工同日历事件
      fredSeriesIds: ["HOUST", "PERMIT", "HOUST1F", "COMPUTSA"],
    },
  }),
  pkg("us.census.new_home_sales", "美国新屋销售", {
    labelEn: "New Residential Sales",
    granularity: "MONTHLY",
    sortOrder: 101,
    calendar: {
      countryCodes: ["US"],
      keywords: ["new home sales"],
      excludeKeywords: ["existing", "pending"],
    },
    // Census 新屋销售报告同时发布可售月数（MSACSR）
    members: { fredSeriesIds: ["HSN1F", "MSACSR"] },
  }),
  pkg("us.nar.existing_home_sales", "美国成屋销售", {
    labelEn: "Existing Home Sales",
    granularity: "MONTHLY",
    sortOrder: 102,
    calendar: {
      countryCodes: ["US"],
      keywords: ["existing home sales"],
      excludeKeywords: ["new", "pending"],
    },
    members: { fredSeriesIds: ["EXHOSLUSM495S"] },
  }),
  pkg("us.census.international_trade", "美国商品与服务国际贸易", {
    labelEn: "U.S. International Trade in Goods and Services",
    granularity: "MONTHLY",
    sortOrder: 103,
    calendar: {
      countryCodes: ["US"],
      // TE/Investing 常见标题含 balance of trade / trade balance；exclude goods 避开 Advance Goods
      keywords: ["balance of trade", "trade balance"],
      excludeKeywords: ["goods"],
    },
    members: { fredSeriesIds: ["BOPGSTB", "BOPTEXP", "BOPTIMP"], instrumentCodePatterns: ["census_us_trade_*"] },
  }),
  pkg("us.bls.import_export_prices", "美国进出口价格指数", {
    labelEn: "U.S. Import and Export Price Indexes",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 104,
    calendar: {
      countryCodes: ["US"],
      keywords: ["import prices", "export prices"],
      excludeKeywords: [],
    },
    members: { fredSeriesIds: ["IQ", "IR"] },
  }),
  pkg("us.fed.fomc", "美联储利率决议", {
    granularity: "MONTHLY",
    sortOrder: 110,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "fed interest rate",
        "fomc",
        "federal funds rate",
        "interest rate decision",
      ],
      excludeKeywords: ["minute", "speech", "testimony"],
    },
    members: {
      fredSeriesIds: ["FEDFUNDS", "DFEDTARU"],
      // EFFR 的 usov 列不放这里：FOMC 日历按美东 8:30 探测，而 EFFR 9:00 才发布，每天扑空晚一天
      instrumentCodes: usovCodesForFred("DFEDTARU"),
    },
  }),
  pkg("us.fed.h41", "美联储 H.4.1 资产负债表", {
    granularity: "WEEKLY",
    sortOrder: 120,
    calendar: {
      countryCodes: ["US"],
      keywords: ["fed balance sheet", "fed's balance sheet", "fed total assets"],
    },
    members: {
      fredSeriesIds: ["WALCL", "TREAST", "WRESBAL", "WLRRAL", "WTREGEN"],
      instrumentCodes: usovCodesForFred("WALCL", "TREAST"),
    },
  }),
  pkg("us.ism.manufacturing", "美国 ISM 制造业 PMI", {
    granularity: "MONTHLY",
    sortOrder: 130,
    calendar: {
      countryCodes: ["US"],
      keywords: ["ism manufacturing pmi", "ism manufacturing index"],
      excludeKeywords: [
        "services",
        "non-manufacturing",
        "composite",
        "flash",
        "s&p",
        "global",
      ],
    },
    members: {
      fredSeriesIds: ["NAPM"],
      instrumentCodes: usovCodesForFred("NAPM"),
      instrumentCodePatterns: ["ism_us_ism_*"],
    },
  }),
  pkg("us.ism.services", "美国 ISM 服务业 PMI", {
    granularity: "MONTHLY",
    sortOrder: 131,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "ism services pmi",
        "non-manufacturing pmi",
        "non manufacturing pmi",
        "ism non manufacturing",
      ],
      excludeKeywords: ["ism manufacturing", "manufacturing index"],
    },
    members: {
      instrumentCodePatterns: ["ism_svc_us_svc_*"],
    },
  }),
  pkg("cn.nbs.pmi", "中国采购经理指数", {
    labelEn: "China Purchasing Managers Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 132,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china manufacturing pmi",
        "chinese manufacturing pmi",
        "nbs manufacturing pmi",
      ],
      excludeKeywords: ["caixin", "s&p global", "flash"],
    },
    members: {
      instrumentCodes: [
        "chov_c05_mfg_pmi",
        "chov_c06_nm_pmi",
      ],
      instrumentCodePatterns: ["nbs_cn_mfg_*", "nbs_cn_non_mfg_*"],
    },
  }),
  pkg("cn.spglobal.manufacturing-pmi", "中国制造业PMI（民间口径）", {
    labelEn: "China Manufacturing PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog manufacturing pmi",
        "ratingdog china manufacturing pmi",
        "caixin manufacturing pmi",
        "caixin china manufacturing pmi",
      ],
      excludeKeywords: ["composite", "services", "non-manufacturing", "flash"],
    },
    members: {
      instrumentCodes: [CAIXIN_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.spglobal.services-pmi", "中国服务业PMI（民间口径）", {
    labelEn: "China General Services PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog services pmi",
        "ratingdog china services pmi",
        "ratingdog general services pmi",
        "caixin services pmi",
        "china general services pmi",
      ],
      excludeKeywords: ["composite", "manufacturing", "flash"],
    },
    members: {
      instrumentCodes: [CAIXIN_SERVICES_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.spglobal.composite-pmi", "中国综合PMI（民间口径）", {
    labelEn: "China General Composite PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog composite pmi",
        "ratingdog china composite pmi",
        "ratingdog general composite pmi",
        "caixin composite pmi",
        "china general composite pmi",
      ],
      excludeKeywords: ["services", "manufacturing", "flash", "euro"],
    },
    members: {
      instrumentCodes: [CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("eu.spglobal.composite-pmi", "欧元区综合PMI", {
    labelEn: "Eurozone Composite PMI (S&P Global)",
    countryCode: "EU",
    granularity: "MONTHLY",
    sortOrder: 256,
    calendar: {
      countryCodes: ["EU"],
      keywords: [
        "s&p global composite pmi final",
        "eurozone composite pmi final",
        "s&p global composite pmi",
        "eurozone composite pmi",
      ],
      excludeKeywords: ["flash", "manufacturing", "services", "construction"],
    },
    members: {
      instrumentCodes: [EURO_COMPOSITE_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.nbs.cpi", "中国居民消费价格", {
    labelEn: "China Consumer Price Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 133,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china cpi", "chinese cpi", "china consumer price index"],
      // 日历常把中国 headline 写作 "CPI (YoY)"，不能排除 y/y 或 yoy。
      excludeKeywords: ["ppi", "core"],
    },
    members: { instrumentCodes: NBS_CPI_INSTRUMENT_CODES },
  }),
  pkg("cn.nbs.retail-sales", "中国社会消费品零售总额", {
    labelEn: "China Retail Sales",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 134,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china retail sales", "chinese retail sales", "retail sales"],
      excludeKeywords: ["u.s.", "us retail", "japan"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_retail_*"] },
  }),
  pkg("cn.nbs.ppi", "中国工业生产者出厂价格", {
    labelEn: "China Producer Price Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 135,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china ppi", "chinese ppi", "china producer price index"],
      excludeKeywords: ["cpi", "core"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ppi_*"] },
  }),
  pkg("cn.nbs.industrial-production", "中国规模以上工业增加值", {
    labelEn: "China Industrial Production",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: { countryCodes: ["CN"], keywords: ["china industrial production", "chinese industrial production"], excludeKeywords: ["pmi", "ppi"] },
    members: { instrumentCodePatterns: ["nbs_cn_industrial_*"] },
  }),
  // 工业主要产品实物产量与工业增加值同属「规模以上工业生产」月报附件产品段；日历对齐该报告。
  pkg("cn.nbs.industrial-product-output", "中国工业主要产品产量", {
    labelEn: "China Major Industrial Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china industrial production", "chinese industrial production"],
      excludeKeywords: ["pmi", "ppi", "profits"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ipo_*"] },
  }),
  pkg("cn.nbs.energy-product-output", "中国能源主要产品产量", {
    labelEn: "China Major Energy Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china energy production", "chinese energy production"],
      excludeKeywords: ["pmi", "cpi"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_epo_*"] },
  }),
  // 国家数据农业产量为年频；无稳定 TE 预告，168h probe 捕获年报与修订。
  probePkg("cn.nbs.agriculture-product-output", "中国主要农产品产量", {
    labelEn: "China Major Agricultural Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 136,
    members: { instrumentCodePatterns: ["nbs_cn_apo_*"] },
  }),
  pkg("cn.nbs.industrial-enterprise-finance", "中国规模以上工业企业利润与存货", {
    labelEn: "China Industrial Enterprise Profits and Inventories",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china industrial profits",
        "chinese industrial profits",
        "china industrial enterprise profits",
      ],
      excludeKeywords: ["pmi", "capacity"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ie_*"] },
  }),
  pkg("cn.nbs.industrial-capacity-utilization", "中国工业产能利用率", {
    labelEn: "China Industrial Capacity Utilization",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "QUARTERLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china capacity utilization",
        "chinese capacity utilization",
        "china industrial capacity utilization",
      ],
      excludeKeywords: ["pmi", "profits"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_caputil_*"] },
  }),
  pkg("cn.nbs.gdp", "中国国内生产总值", {
    labelEn: "China Gross Domestic Product",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "QUARTERLY",
    sortOrder: 137,
    calendar: { countryCodes: ["CN"], keywords: ["china gdp", "chinese gdp", "china gross domestic product"], excludeKeywords: ["pmi", "ppi"] },
    members: { instrumentCodePatterns: ["nbs_cn_gdp_*"] },
  }),
  // 年度人口随统计公报/国民经济运行情况发布，无稳定 TE 预告；168h probe 捕获年更与修订。
  probePkg("cn.nbs.population", "中国人口", {
    labelEn: "China Population",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 137,
    members: { instrumentCodePatterns: ["nbs_cn_pop_*"] },
  }),
  pkg("cn.nbs.fixed-asset-investment", "中国固定资产投资", {
    labelEn: "China Fixed Asset Investment",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 138,
    calendar: { countryCodes: ["CN"], keywords: ["china fixed asset investment", "chinese fixed asset investment", "china fixed investment"], excludeKeywords: ["real estate price"] },
    members: { instrumentCodePatterns: ["nbs_cn_fai_*"] },
  }),
  // 开发投资随国民经济运行稿；70城房价另有价格指数月报。混合包要等两份同月
  // 都出齐才推进，且任一成员失败会污染整包数百序列——拆成两个发布包。
  pkg("cn.nbs.real-estate-property", "中国房地产开发与销售", {
    labelEn: "China Real Estate Development and Sales",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 139,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["China Property Investment", "China Real Estate Investment"],
    },
    members: {
      instrumentCodePatterns: ["nbs_cn_realestate_*"],
      sourceSeriesKeyPrefixes: ["property|"],
    },
  }),
  pkg("cn.nbs.real-estate-prices", "中国70城住房价格", {
    labelEn: "China 70-City Residential Prices",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 139,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["China House Price Index", "China Residential Property Prices"],
    },
    members: {
      instrumentCodePatterns: ["nbs_cn_realestate_*"],
      sourceSeriesKeyPrefixes: ["price|"],
    },
  }),
  // 外贸/海关商品原先挂 TE「中国贸易差额」日历：空跑后会跳到下一次 TE 事件，
  // 期间商务部已出数却不再探测。改 24h probe（同财政月报），不再依赖 TE。
  probePkg("cn.mofcom.trade", "中国货物贸易", {
    labelEn: "China Merchandise Trade",
    countryCode: "CN",
    agencyId: "cn-mofcom",
    granularity: "MONTHLY",
    sortOrder: 140,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["mofcom_cn_trade_*"] },
  }),
  // 英文海关月报常落后商务部数周；独立 24h probe，避免与 TE/外贸日历耦合。
  probePkg("cn.gacc.commodity", "中国海关主要商品量值", {
    labelEn: "China Customs Major Commodities in Quantity and Value",
    countryCode: "CN",
    agencyId: "cn-gacc",
    granularity: "MONTHLY",
    sortOrder: 141,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["gacc_cn_*"] },
  }),
  // 财政月报没有可靠的预告日历；按官方归档每日探测，避免 TE 无匹配时停更。
  probePkg("cn.mof.fiscal", "中国财政收支", {
    labelEn: "China Fiscal Revenue and Expenditure",
    countryCode: "CN",
    agencyId: "cn-mof",
    granularity: "MONTHLY",
    sortOrder: 139,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["mof_cn_fiscal_*"] },
  }),
  probePkg("cn.mof.budget_accounts_final", "中国国资与社保基金年度决算", {
    labelEn: "China State Capital and Social Insurance Final Accounts",
    countryCode: "CN",
    agencyId: "cn-mof",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 140,
    members: { instrumentCodePatterns: ["mof_cn_budget_*"] },
  }),
  probePkg("us.umich.sentiment", "密歇根消费者信心（官方CSV）", {
    granularity: "MONTHLY",
    sortOrder: 140,
    intervalHours: 1,
    members: {
      fredSeriesIds: ["UMCSENT"],
    },
  }),
  pkg("us.case_shiller", "Case-Shiller 房价指数", {
    granularity: "MONTHLY",
    sortOrder: 150,
    calendar: {
      countryCodes: ["US"],
      keywords: ["case-shiller", "s&p/case-shiller", "home price"],
    },
    members: {
      fredSeriesIds: ["CSUSHPINSA"],
    },
  }),
  pkg("us.fed.m2", "美国 H.6 货币供应量与准备金", {
    granularity: "MONTHLY",
    sortOrder: 160,
    calendar: {
      countryCodes: ["US"],
      keywords: ["m2 money supply"],
    },
    members: {
      fredSeriesIds: H6_MONEY_IDS,
    },
  }),

  // --- 以下为 probe_interval 型分组（无官方发布日历，按 FRED Release: 字段分组） ---
  probePkg("us.frb.h15_rates", "美国 H.15 精选利率", {
    labelEn: "H.15 Selected Interest Rates",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 200,
    members: { fredSeriesIds: ["DGS2", "DFII10", "DGS10"] },
  }),
  probePkg("us.frb.interest_rate_spreads", "美国利差（FRED 计算）", {
    labelEn: "Interest Rate Spreads",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 201,
    members: { fredSeriesIds: ["T5YIE", "T10YIE", "T5YIFR", "T10Y3M"] },
  }),
  // 行情接口（Yahoo）日频收盘价：COMEX 黄金期货标准序列
  probePkg("us.yahoo.comex_gold", "COMEX 黄金期货收盘价（行情接口）", {
    labelEn: "COMEX Gold Futures (Yahoo GC=F)",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 204,
    members: { instrumentCodes: ["comex_gold_futures"] },
  }),
  // 行情接口（Yahoo CL=F）：WTI 原油期货标准序列（高频判断输入，替代周更的 FRED DCOILWTICO）
  probePkg("us.yahoo.nymex_wti", "NYMEX WTI 原油期货收盘价（行情接口）", {
    labelEn: "NYMEX WTI Crude Oil Futures (Yahoo CL=F)",
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 205,
    members: { instrumentCodes: ["nymex_wti_futures"] },
  }),
  // 世界黄金协会 LBMA 金价：黄金现货标准序列
  probePkg("intl.wgc.gold_price", "黄金现货（世界黄金协会 LBMA 金价）", {
    labelEn: "LBMA Gold Price (World Gold Council)",
    countryCode: "GB",
    agencyId: "intl-wgc",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 205,
    members: { instrumentCodes: ["wgc_gold_price_usd"] },
  }),
  // multpl.com 月度估值表（同站同表结构）：Shiller CAPE + 标普500 TTM 市盈率
  probePkg("us.multpl.valuation", "multpl 标普500 估值（CAPE / 市盈率）", {
    labelEn: "multpl S&P 500 Valuation",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 203,
    members: { instrumentCodes: ["us_shiller_cape", "us_sp500_pe"] },
  }),
  probePkg("us.cboe.market_statistics", "CBOE 市场波动率", {
    labelEn: "CBOE Market Statistics",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["VIXCLS", "VXVCLS"] },
  }),
  probePkg("us.eia.spot_prices", "EIA 现货价格", {
    labelEn: "Spot Prices",
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 202,
    // 同一 FRED release 212「Spot Prices」：原油 + 汽柴油 + 航空煤油（eiaEnergyPricesFredSeedCatalog.ts）
    members: {
      fredSeriesIds: [
        "DCOILWTICO",
        "DCOILBRENTEU",
        "DGASNYH",
        "DDFUELNYH",
        "DJFUELUSGULF",
        "DHOILNYH",
      ],
    },
  }),
  probePkg("us.eia.natural_gas_spot", "EIA 天然气现货（亨利港）", {
    labelEn: "Natural Gas Spot and Futures Prices (NYMEX)",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["DHHNGSP"] },
  }),
  probePkg("us.eia.gasoline_diesel", "EIA 汽油与柴油零售价（周度）", {
    labelEn: "Gasoline and Diesel Fuel Update",
    granularity: "WEEKLY",
    intervalHours: 12,
    sortOrder: 202,
    members: { fredSeriesIds: ["GASREGW", "GASDESLSW"] },
  }),
  probePkg(EIA_WPSR_PACKAGE_ID, "EIA 周度石油状况报告（WPSR）", {
    labelEn: "EIA Weekly Petroleum Status Report",
    agencyId: "us-eia",
    granularity: "WEEKLY",
    intervalHours: 12,
    sortOrder: 202,
    members: { instrumentCodes: EIA_WPSR_SERIES.map((row) => row.code) },
  }),
  probePkg("us.ice.bofa_indices", "ICE BofA 债券利差指数", {
    labelEn: "ICE BofA Indices",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["BAMLH0A0HYM2", "BAMLC0A0CM"] },
  }),
  probePkg("us.frb.chargeoff_delinquency", "美国银行核销与拖欠率", {
    labelEn: "Charge-Off and Delinquency Rates on Loans and Leases at Commercial Banks",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 203,
    // DRSFRMACBS（单户抵押拖欠）/ CORCCACBS（信用卡核销，消费域）同属 Fed 同一发布
    members: { fredSeriesIds: ["DRCCLACBS", "DRBLACBS", "DRSFRMACBS", "CORCCACBS"] },
  }),
  probePkg("us.nyfed.effr", "纽约联储：有效联邦基金利率", {
    labelEn: "Federal Funds Data",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 204,
    members: { fredSeriesIds: ["EFFR"], instrumentCodes: usovCodesForFred("EFFR") },
  }),
  probePkg("us.nyfed.rrp", "纽约联储：临时公开市场操作（回购/逆回购）", {
    labelEn: "Temporary Open Market Operations",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 205,
    members: {
      fredSeriesIds: [
        "RRPONTSYD",
        "RRPONTSYAWARD",
        "SRFTSYD",
        "RPONTTLD",
        "RPONTSYD",
        "RPONAGYD",
        "RPONMBSD",
        "RPONTSYSAD",
      ],
    },
  }),
  probePkg("us.nyfed.sofr", "纽约联储：SOFR", {
    labelEn: "Secured Overnight Financing Rate Data",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 212,
    members: { fredSeriesIds: ["SOFR"] },
  }),
  probePkg("us.fed.iorb", "美联储：准备金利率（IORB）", {
    labelEn: "Interest Rate on Reserve Balances",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 213,
    members: { fredSeriesIds: ["IORB"] },
  }),
  probePkg("us.chicagofed.nfci", "芝加哥联储金融条件指数", {
    labelEn: "Chicago Fed National Financial Conditions Index",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 206,
    members: { fredSeriesIds: ["NFCI", "ANFCI"] },
  }),
  probePkg("us.fred.weekly_economic_index", "周度经济指数", {
    labelEn: "Weekly Economic Index (Lewis-Mertens-Stock)",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 206,
    members: { fredSeriesIds: ["WEI"] },
  }),
  probePkg("us.stlouisfed.financial_stress_index", "圣路易斯联储金融压力指数", {
    labelEn: "St. Louis Fed Financial Stress Index",
    granularity: "WEEKLY",
    intervalHours: 6,
    sortOrder: 207,
    members: { fredSeriesIds: ["STLFSI4"] },
  }),
  probePkg("us.frb.sloos", "美联储高级信贷官意见调查（SLOOS）", {
    labelEn: "Senior Loan Officer Opinion Survey on Bank Lending Practices",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 207,
    members: { fredSeriesIds: ["DRTSCILM"] },
  }),
  probePkg("us.frb.h8_bank_assets", "美国 H.8 商业银行资产负债", {
    labelEn: "H.8 Assets and Liabilities of Commercial Banks in the United States",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 208,
    members: { fredSeriesIds: ["BUSLOANS", ...H8_CORE_IDS] },
  }),
  probePkg("us.freddiemac.pmms", "Freddie Mac 抵押利率（PMMS）", {
    labelEn: "Primary Mortgage Market Survey",
    granularity: "WEEKLY",
    intervalHours: 6,
    sortOrder: 210,
    members: { fredSeriesIds: ["MORTGAGE30US", "MORTGAGE15US"] },
  }),
  probePkg("us.census.homeownership", "美国自有住房率", {
    labelEn: "Housing Vacancies and Homeownership",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 211,
    members: { fredSeriesIds: ["RHORUSQ156N"] },
  }),
  probePkg("us.treasury.mts", "美国财政部 MTS 月报", {
    labelEn: "Monthly Treasury Statement",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 214,
    members: {
      instrumentCodes: [
        ...FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.mts").map(r => r.code),
        "treasury_mts_m01_receipts",
        "treasury_mts_m01_outlays",
        "treasury_mts_m01_deficit",
        "treasury_mts_m01_receipts_fytd",
        "treasury_mts_m01_outlays_fytd",
        "treasury_mts_m01_deficit_fytd",
        "treasury_mts_m09_rcpt_individual",
        "treasury_mts_m09_rcpt_corporate",
        "treasury_mts_m09_rcpt_payroll",
        "treasury_mts_m09_rcpt_excise",
        "treasury_mts_m09_outlay_interest",
        "treasury_mts_m09_outlay_defense",
        "treasury_mts_m09_outlay_social_security",
        "treasury_mts_m09_outlay_medicare",
        "treasury_mts_m09_mandatory_proxy",
        "treasury_mts_m09_discretionary_proxy",
      ],
    },
  }),
  probePkg(CP_WEEKLY_PACKAGE, "美国商业票据余额（周）", {
    agencyId: "us-frb", granularity: "WEEKLY", intervalHours: FINANCING_PROBE_HOURS, sortOrder: 214,
    members: { fredSeriesIds: CP_FRED_SERIES.map((row) => row.fredId) },
  }),
  probePkg("us.treasury.dts", "美国财政部 DTS 日频现金", {
    labelEn: "Daily Treasury Statement",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 215,
    members: {
      instrumentCodes: FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.dts").map(r => r.code),
    },
  }),
  probePkg("us.treasury.debt", "美国公共债务（Debt to the Penny）", {
    labelEn: "Debt to the Penny",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 216,
    members: { instrumentCodes: ["treasury_debt_penny_net_weekly"] },
  }),
  probePkg("us.treasury.debt_daily", "美国每日公共债务存量（Debt to the Penny）", {
    labelEn: "Debt to the Penny — Daily Debt Levels",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 218,
    members: {
      instrumentCodes: ["treasury_debt_penny_total_daily", "treasury_debt_penny_held_public_daily"],
    },
  }),
  probePkg("us.treasury.debt_levels", "美国联邦债务存量（季）", {
    labelEn: "Treasury Bulletin Debt",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 217,
    members: { fredSeriesIds: ["GFDEBTN", "FYGFDPUN", "GFDEGDQ188S", "FYGFGDQ188S"] },
  }),
  probePkg("us.treasury.holders", "美国国债持有人（Treasury Bulletin）", {
    agencyId: "us-treasury", granularity: "QUARTERLY", intervalHours: 168, sortOrder: 219,
    members: { fredSeriesIds: FISCAL_HOLDER_FRED.map(r => r.fredId) },
  }),
  probePkg("us.treasury.mspd", "美国月度公共债务及逐券明细", {
    agencyId: "us-treasury", granularity: "MONTHLY", intervalHours: 24, sortOrder: 219,
    members: { instrumentCodes: [...FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.mspd").map(r => r.code), "treasury_raw_mspd"] },
  }),
  probePkg("us.treasury.interest_rates", "美国存量国债平均利率", {
    agencyId: "us-treasury", granularity: "MONTHLY", intervalHours: 24, sortOrder: 219,
    members: { instrumentCodes: FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.interest_rates").map(r => r.code) },
  }),
  probePkg("us.treasury.auctions", "美国国债官方拍卖记录", {
    agencyId: "us-treasury", granularity: "DAILY", intervalHours: 6, sortOrder: 219,
    members: { instrumentCodes: ["treasury_raw_auctions"] },
  }),
  probePkg("us.omb.fiscal_ratios", "美国 OMB 财政/GDP 比率", {
    labelEn: "Debt to Gross Domestic Product Ratios",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 218,
    members: {
      fredSeriesIds: [
        "FYFSGDA188S",
        "FYOIGDA188S",
        "GFDGDPA188S",
        "FYFRGDA188S",
        "FYONGDA188S",
      ],
    },
  }),
  pkg("us.bea.personal_income", "美国个人收入与支出", {
    labelEn: "Personal Income and Outlays",
    granularity: "MONTHLY",
    sortOrder: 220,
    calendar: {
      countryCodes: ["US"],
      keywords: ["personal income"],
      excludeKeywords: ["spending only"],
    },
    // 消费域追加：实际 PCE 耐用品/服务 + 储蓄率（同 BEA 月报）
    members: {
      fredSeriesIds: ["W875RX1", "DSPIC96", "PCEC96", "PCEDGC96", "PCESC96", "PSAVERT", "PCE", "PCEDG", "PCEND", "PCES"],
    },
  }),
  probePkg("us.frb.g19_consumer_credit", "美国 G.19 消费信贷", {
    labelEn: "G.19 Consumer Credit",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 226,
    members: { fredSeriesIds: ["TOTALSL", "REVOLSL"] },
  }),
  probePkg("us.frb.z1_household", "美国 Z.1 居民部门资产负债", {
    labelEn: "Z.1 Financial Accounts — Households",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 227,
    members: { fredSeriesIds: ["TNWBSHNO", "BOGZ1FL193020005Q", "BOGZ1FL193030205Q", "BOGZ1FL193034005Q"] },
  }),
  probePkg("us.philadelphiafed.consumer_credit", "美国大型银行信用卡额度使用率", {
    labelEn: "Philadelphia Fed Large Bank Consumer Credit",
    granularity: "QUARTERLY", intervalHours: 168, sortOrder: 227,
    members: { fredSeriesIds: ["RCCCBACTIVEUTILPCT50", "RCCCBACTIVEUTILPCT75", "RCCCBACTIVEUTILPCT90"] },
  }),
  probePkg("us.nyfed.household_credit", "美国居民债务与信贷（纽约联储）", {
    labelEn: "NY Fed Household Debt and Credit", agencyId: "us-nyfed",
    granularity: "QUARTERLY", intervalHours: 168, sortOrder: 227,
    members: { instrumentCodePatterns: ["nyfed_hhdc_*"] },
  }),
  probePkg("us.frb.household_dsr", "美国家庭偿债比率", {
    labelEn: "Household Debt Service Ratios",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 228,
    members: { fredSeriesIds: ["TDSP"] },
  }),
  probePkg("us.frb.z1_corporate_bonds", "美国 Z.1 非金融企业公司债", {
    labelEn: "Z.1 Financial Accounts — Nonfinancial Corporate Bonds",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 257,
    members: { fredSeriesIds: ["CBLBSNNCB", "NCBCBLQ027S"] },
  }),
  probePkg(MANHEIM_MUVVI_PACKAGE_ID, "美国 Manheim 二手车批发价格指数", {
    labelEn: "Manheim Used Vehicle Value Index (Cox official XLSX)",
    agencyId: "us-cox-automotive",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 257,
    members: { instrumentCodes: [MANHEIM_MUVVI_CODE] },
  }),
  probePkg("us.finra.margin_statistics", "美国 FINRA 客户融资余额统计", {
    labelEn: "FINRA Customer Margin Statistics",
    agencyId: "us-finra",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 258,
    members: { instrumentCodePatterns: ["finra_us_margin_*"] },
  }),
  probePkg("us.french.daily_style_factors", "美国日频风格因子（French）", {
    agencyId: "us-ken-french", granularity: "DAILY", intervalHours: 24, sortOrder: 260,
    members: { instrumentCodePatterns: ["ff_us_*"] },
  }),
  probePkg("us.gekkotech.daily_market_breadth", "美国日频市场广度（公开成分重建）", {
    agencyId: "us-gekkotech-market-research", granularity: "DAILY", intervalHours: 6, sortOrder: 261,
    members: { instrumentCodePatterns: ["breadth_us_sp500_*"] },
  }),
  probePkg("us.gekkotech.daily_style_proxies", "美国日更风格代理（ETF收益差）", {
    agencyId: "us-gekkotech-market-research", granularity: "DAILY", intervalHours: 6, sortOrder: 262,
    members: { instrumentCodePatterns: ["style_proxy_us_*"] },
  }),
  // 年度更新的研究数据集，探测间隔取 168h（周）——比月频源更稀疏即可
  probePkg("us.ritter.ipo_statistics", "美国 IPO 月度统计（Ritter）", {
    labelEn: "US IPO Monthly Statistics (Ritter)",
    agencyId: "us-uf-ritter",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 259,
    members: { instrumentCodePatterns: ["ritter_us_ipo_*"] },
  }),
  probePkg("us.stlouisfed.recession_prob", "美国平滑衰退概率", {
    labelEn: "Smoothed U.S. Recession Probabilities",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 221,
    members: { fredSeriesIds: ["RECPROUSM156N"] },
  }),
  probePkg("us.stlouisfed.sahm", "美国 Sahm 规则", {
    labelEn: "Sahm Rule Recession Indicator (Real-time)",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 222,
    members: { fredSeriesIds: ["SAHMREALTIME"] },
  }),
  probePkg("us.census.mfg_trade_sales", "美国实际制造与贸易销售", {
    labelEn: "Real Manufacturing and Trade Industries Sales",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 223,
    members: { fredSeriesIds: ["CMRMTSPL"] },
  }),
  probePkg("us.chicagofed.cfnai", "芝加哥联储全国活动指数", {
    labelEn: "Chicago Fed National Activity Index",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 224,
    members: { fredSeriesIds: ["CFNAI"] },
  }),
  probePkg("us.nber.recession", "NBER 衰退标记", {
    labelEn: "NBER Recession Indicators",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 225,
    members: { fredSeriesIds: ["USREC"] },
  }),
  probePkg("us.nyfed.empire_state", "纽约联储：帝国州制造业指数", {
    labelEn: "Empire State Manufacturing Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 226,
    members: { fredSeriesIds: ["GACDISA066MSFRBNY"] },
  }),
  probePkg("us.philadelphiafed.mbos", "费城联储：制造业展望调查", {
    labelEn: "Manufacturing Business Outlook Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 227,
    members: { fredSeriesIds: ["GACDFSA066MSFRBPHI"] },
  }),
  probePkg("us.dallasfed.tmos", "达拉斯联储：得州制造业展望调查", {
    labelEn: "Texas Manufacturing Outlook Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 228,
    members: { fredSeriesIds: ["BACTSAMFRBDAL"] },
  }),
  pkg("us.census.m3", "美国制造商订单与库存（M3）", {
    labelEn: "Manufacturer's Shipments, Inventories, and Orders (M3)",
    granularity: "MONTHLY",
    sortOrder: 229,
    calendar: {
      countryCodes: ["US"],
      keywords: ["durable goods", "factory orders"],
      excludeKeywords: ["wholesale", "retail", "inventories to sales"],
    },
    members: {
      fredSeriesIds: ["DGORDER", "ADXTNO", "NEWORDER", "AMDMUO", "AMTMTI"],
    },
  }),
  pkg("us.census.mtis", "美国制造与贸易库存销售（MTIS）", {
    labelEn: "Manufacturing and Trade Inventories and Sales",
    granularity: "MONTHLY",
    sortOrder: 230,
    calendar: {
      countryCodes: ["US"],
      keywords: ["business inventories", "inventory sales"],
      excludeKeywords: ["durable goods", "factory orders"],
    },
    members: {
      fredSeriesIds: ["BUSINV", "ISRATIO", "MNFCTRIRSA"],
    },
  }),
  pkg("us.frb.g17_capacity", "美国产能利用率（G.17）", {
    labelEn: "G.17 Capacity Utilization",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 231,
    calendar: {
      countryCodes: ["US"],
      keywords: ["capacity utilization"],
      excludeKeywords: ["industrial production"],
    },
    members: { fredSeriesIds: ["MCUMFN"] },
  }),
  probePkg("us.frb.h10_fx", "美国 H.10 外汇汇率", {
    labelEn: "H.10 Foreign Exchange Rates",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 232,
    members: {
      fredSeriesIds: ["DTWEXBGS", "DTWEXAFEGS", "DTWEXEMEGS", "DEXUSEU"],
    },
  }),
  pkg("us.bea.international_transactions", "美国国际交易账户", {
    labelEn: "U.S. International Transactions",
    granularity: "QUARTERLY",
    sortOrder: 233,
    calendar: {
      countryCodes: ["US"],
      keywords: ["current account", "international transactions"],
      excludeKeywords: ["goods trade balance", "trade balance"],
    },
    members: {
      fredSeriesIds: [...US_BOP_INTERNATIONAL_TRANSACTIONS_FRED_IDS],
    },
  }),
  probePkg("us.bea.iip", "美国国际投资头寸", {
    labelEn: "U.S. International Investment Position",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 234,
    members: {
      fredSeriesIds: ["IIPUSNETIQ", "IIPDIRELMVQ", "IIPPORTLQ", "IIPOTHELQ"],
    },
  }),
  probePkg("us.bea.corporate_profits", "美国企业利润（NIPA）", {
    labelEn: "BEA National Income: Corporate Profits",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 235,
    members: { fredSeriesIds: ["CP", "A053RC1Q027SBEA"] },
  }),
  probePkg("us.cass.freight_index", "Cass 货运指数", {
    labelEn: "Cass Freight Index Report",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 236,
    members: { fredSeriesIds: ["FRGSHPUSM649NCIS", "FRGEXPUSM649NCIS"] },
  }),
  // Zillow Research 每月中旬整表重发 ZORI（无固定日历，修订全部历史）
  probePkg("us.zillow.zori", "Zillow 观测租金指数（ZORI）", {
    labelEn: "Zillow Observed Rent Index",
    agencyId: "us-zillow",
    granularity: "MONTHLY",
    intervalHours: ZILLOW_ZORI_PROBE_HOURS,
    sortOrder: 238,
    members: { instrumentCodes: ["zillow_us_zori_sa"] },
  }),
  // BTS 运输服务指数：货运 TSI、卡车及两条铁路货运序列（月度、滞后约 2 个月）
  probePkg("us.bts.rail_freight", "美国运输服务指数（BTS）", {
    labelEn: "BTS Transportation Services Index and Seasonally-Adjusted Transportation Data",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 237,
    members: {
      fredSeriesIds: [
        "RAILFRTCARLOADSD11",
        "RAILFRTINTERMODALD11",
        "TSIFRGHT",
        "TRUCKD11",
      ],
    },
  }),
  // BIS 无「某日宣布」式日历，按官方数据流（= 官方发布批次）分两组
  probePkg("intl.bis.total_credit", "BIS 总信贷（杠杆率 / %GDP）", {
    labelEn: "BIS Total Credit Statistics",
    countryCode: "CH",
    agencyId: "intl-bis",
    granularity: "QUARTERLY",
    intervalHours: 72,
    sortOrder: 240,
    members: { instrumentCodes: DEBTCAP_LEVERAGE_CODES },
  }),
  probePkg("intl.bis.dsr", "BIS 偿债率", {
    labelEn: "BIS Debt Service Ratios",
    countryCode: "CH",
    agencyId: "intl-bis",
    granularity: "QUARTERLY",
    intervalHours: 72,
    sortOrder: 241,
    members: { instrumentCodes: DEBTCAP_DSR_CODES },
  }),
  probePkg("intl.cftc.disaggregated_combined", "CFTC 分项持仓（期货与期权合并）", {
    labelEn: "CFTC Disaggregated Futures-and-Options Combined",
    agencyId: "us-cftc",
    granularity: "WEEKLY",
    intervalHours: 168,
    sortOrder: 242,
    members: { instrumentCodes: ["goldov_c06_mm_net"] },
  }),
  probePkg("intl.imf.international_liquidity_gold", "IMF 国际流动性：全球官方黄金储备", {
    labelEn: "IMF International Liquidity: World Gold Reserves Volume",
    countryCode: "IM",
    agencyId: "intl-imf",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 243,
    members: {
      instrumentCodes: ["goldov_c24_global_reserve_tons"],
    },
  }),
  probePkg("cn.pbc.monetary-credit", "中国人民银行货币与信用", {
    labelEn: "PBC Monetary, Credit and Total Social Financing",
    countryCode: "CN",
    agencyId: "cn-pbc",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 250,
    members: { instrumentCodePatterns: ["pbc_cn_*"] },
  }),
  probePkg("cn.nfra.bank-assets-monthly", "中国银行业资产负债（月度，境内口径）", {
    labelEn: "China Banking Sector Assets and Liabilities (Domestic Scope)",
    countryCode: "CN",
    agencyId: "cn-nfra",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 511,
    members: {
      instrumentCodes: [
        "nfra_cn_banking_total_assets",
        "nfra_cn_banking_total_assets_yoy",
        "nfra_cn_banking_total_liabilities",
        "nfra_cn_banking_total_liabilities_yoy",
      ],
    },
  }),
  probePkg("cn.nfra.bank-supervision-quarterly", "中国商业银行主要监管指标（季度）", {
    labelEn: "China Commercial Bank Key Regulatory Indicators",
    countryCode: "CN",
    agencyId: "cn-nfra",
    granularity: "QUARTERLY",
    intervalHours: 24,
    sortOrder: 512,
    members: { instrumentCodePatterns: ["nfra_cn_commercial_bank_*"] },
  }),
  probePkg("cn.safe.external", "中国外汇与国际收支", {
    labelEn: "SAFE Monthly Foreign Exchange and Cross-border Flows",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 251,
    members: { instrumentCodePatterns: ["safe_cn_reserve_*", "safe_cn_settlement_*", "safe_cn_payments_*"] },
  }),
  probePkg("cn.safe.bop-quarterly", "中国国际收支平衡表", {
    labelEn: "SAFE Balance of Payments",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 252,
    members: { instrumentCodePatterns: ["safe_cn_bop_*"] },
  }),
  probePkg("cn.safe.iip-quarterly", "中国国际投资头寸表", {
    labelEn: "SAFE International Investment Position",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 253,
    members: { instrumentCodePatterns: ["safe_cn_iip_*"] },
  }),
  probePkg("cn.safe.external-debt-quarterly", "中国全口径外债", {
    labelEn: "SAFE External Debt",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 254,
    members: { instrumentCodePatterns: ["safe_cn_debt_*"] },
  }),
] as const;

/** 已合并且必须由 seed 从数据库删除的旧发布包。 */
export const RETIRED_RELEASE_PACKAGE_IDS = [
  "us.bea.core_pce",
  "cn.nbs.real-estate",
] as const;

export function instrumentMatchesPackageMember(
  inst: { code: string; fredSeriesId: string | null; sourceSeriesKey?: string | null },
  rule: ReleasePackageMemberRule,
): boolean {
  const fred = inst.fredSeriesId?.toUpperCase() ?? "";
  let codeMatched = false;
  if (rule.fredSeriesIds?.some((id) => id.toUpperCase() === fred)) codeMatched = true;
  if (rule.instrumentCodes?.includes(inst.code)) codeMatched = true;
  for (const pat of rule.instrumentCodePatterns ?? []) {
    if (pat.endsWith("*")) {
      if (inst.code.startsWith(pat.slice(0, -1))) codeMatched = true;
    } else if (inst.code === pat || inst.code.startsWith(`${pat}_`)) {
      codeMatched = true;
    }
  }
  if (!codeMatched && (rule.fredSeriesIds || rule.instrumentCodes || rule.instrumentCodePatterns)) {
    return false;
  }
  if (rule.sourceSeriesKeyPrefixes?.length) {
    const key = inst.sourceSeriesKey ?? "";
    if (!rule.sourceSeriesKeyPrefixes.some((prefix) => key.startsWith(prefix))) return false;
  }
  return codeMatched || Boolean(rule.sourceSeriesKeyPrefixes?.length && inst.sourceSeriesKey);
}

export function findPackageForInstrument(
  inst: { code: string; fredSeriesId: string | null; sourceSeriesKey?: string | null },
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): ReleasePackageDef | null {
  for (const def of catalog) {
    if (instrumentMatchesPackageMember(inst, def.members)) return def;
  }
  return null;
}

/** 从发布包目录生成 FRED series_id → 日历规则（包级配置优先于 teEventMap 遗留表） */
export function buildFredCalendarMapFromPackages(
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): Record<string, CalendarMatchSpec> {
  const map: Record<string, CalendarMatchSpec> = {};
  for (const def of catalog) {
    for (const fredId of def.members.fredSeriesIds ?? []) {
      map[fredId.toUpperCase()] = def.calendar;
    }
  }
  return map;
}

/** 按仪器代码 / FRED ID 解析发布包日历（新指标应只维护 releasePackageCatalog） */
export function calendarSpecForInstrument(
  inst: { code: string; fredSeriesId: string | null },
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): CalendarMatchSpec | null {
  return findPackageForInstrument(inst, catalog)?.calendar ?? null;
}
