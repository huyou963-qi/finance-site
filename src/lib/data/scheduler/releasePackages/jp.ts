import type { ReleasePackageDef } from "../releasePackageTypes";
import { BOJ_SERIES } from "../boj/catalog";
import { JGB_SERIES } from "../japanMofJgb/catalog";
import { JP_ESRI_CONSUMER_CONFIDENCE_SERIES } from "../jpEsriConsumerConfidence/catalog";
import { JP_BOJ_BOP_PACKAGE_ID, JP_BOJ_BOP_SERIES } from "../bojExternal/catalog";
import {
  JP_BOJ_ACCOUNTS_PACKAGE_ID,
  JP_BOJ_CALL_RATE_PACKAGE_ID,
  JP_BOJ_CORE_SERIES,
  JP_BOJ_FLOW_OF_FUNDS_PACKAGE_ID,
  JP_BOJ_FX_PACKAGE_ID,
} from "../bojCore/catalog";
import { JP_CAO_WATCHERS_RELEASE_PACKAGE_ID, JP_CAO_WATCHERS_SERIES } from "../jpCabinetEconomyWatchers/catalog";
import { JP_METI_RETAIL_PACKAGE_ID, JP_METI_RETAIL_SERIES } from "../jpMetiRetail/catalog";
import { JP_ESRI_MACHINERY_ORDERS_PACKAGE_ID, JP_ESRI_MACHINERY_ORDERS_SERIES } from "../jpEsriMachineryOrders/catalog";
import { JP_MOF_RESERVES_PACKAGE_ID, JP_MOF_RESERVES_SERIES } from "../jpMofReserves/catalog";
import { JP_JNTO_VISITOR_ARRIVALS_PACKAGE_ID, JP_JNTO_VISITOR_ARRIVALS_SERIES } from "../jpJntoVisitorArrivals/catalog";
import { JP_CUSTOMS_TRADE_PACKAGE_ID, JP_CUSTOMS_TRADE_SERIES } from "../jpCustomsTrade/catalog";
import { JP_MOF_EXTERNAL_POSITION_PACKAGE_ID, JP_MOF_EXTERNAL_POSITION_SERIES } from "../jpMofExternalPosition/catalog";
import { JP_MOF_SECURITIES_PACKAGE_ID, JP_MOF_SECURITIES_SERIES } from "../jpMofSecuritiesTransactions/catalog";
import {
  JP_MOF_CORPORATE_FISCAL_SERIES,
  JP_MOF_CORPORATE_PACKAGE_ID,
  JP_MOF_DEBT_PACKAGE_ID,
  JP_MOF_FISCAL_PACKAGE_ID,
} from "../jpMofCorporateFiscal/catalog";
import { JP_CYCLE_LABOR_PACKAGE_ID, JP_CYCLE_LABOR_SERIES } from "../jpCycleLabor/catalog";
import { JP_TOURISM_CORE_SERIES } from "../jpTourismCore/catalog";
import { JP_HOUSING_POPULATION_ESTAT_SERIES, JP_MLIT_PROPERTY_PRICE_SERIES } from "../jpHousingPopulation/catalog";
import { probePkg } from "./helpers";

export const JP_RELEASE_PACKAGES: readonly ReleasePackageDef[] = [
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
];
