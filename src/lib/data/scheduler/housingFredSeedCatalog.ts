import type { DataGranularity } from "@prisma/client";
import { usMetadataCatalogCategory } from "@/lib/data/usCatalogTaxonomy";
import {
  defaultEconomicCalendarRule,
  defaultReleaseRuleForGranularity,
} from "./releaseRule";

/**
 * 美国住房与地产 — FRED 种子目录
 *
 * Spec: docs/specs/us-housing.spec.md
 * 兼含两类调度：月频 Census 系列（New Residential Construction/Sales、Existing Home Sales）
 * 有官方发布日历 → economic_calendar，挂日历型发布包；周/季频（抵押利率、自有率、拖欠率）
 * 无日历事件 → probe_interval，挂 probe 型发布包。分组依据 FRED 官方 Release 字段。
 */

/** 该序列走日历型还是探测型调度 */
export type HousingScheduleKind = "calendar" | "probe";

export type HousingFredSeedRow = {
  fredId: string;
  code: string;
  name: string;
  displayName: string;
  freqLabel: string;
  granularity: DataGranularity;
  unit: string;
  category: string;
  countryCode: "US";
  source: string;
  sourceUpdateNote: string;
  scheduleKind: HousingScheduleKind;
  /** 所属发布包（verify 断言用；发布包成员规则以 releasePackageCatalog.ts 为准） */
  releasePackageId: string;
};

function housingFredSourceMeta(fredId: string): { source: string; sourceUpdateNote: string } {
  if (fredId === "PERMIT" || fredId === "HOUST1F" || fredId === "COMPUTSA") {
    return { source: "Census/FRED", sourceUpdateNote: "新建住宅月报（New Residential Construction）" };
  }
  if (fredId === "HSN1F" || fredId === "MSACSR" || fredId === "MSPNHSUS" || fredId === "MSPUS") {
    return { source: "Census/FRED", sourceUpdateNote: "新屋销售月报/季报（New Residential Sales）" };
  }
  if (fredId === "EXHOSLUSM495S") {
    return { source: "NAR/FRED (历史补全: HUD USHMC)", sourceUpdateNote: "成屋销售月报（最新滚动期由 FRED 接续更新；2012-01 起月度长历史由美国住建部 HUD HousingDemand.xlsx 同口径补全；1968 起年度历史见 mds:hud_us_existing_home_sales_annual）" };
  }
  if (fredId === "HOSMEDUSM052N") {
    return { source: "NAR/FRED (历史补全: HUD USHMC)", sourceUpdateNote: "成屋销售月报中位价（最新滚动期由 FRED 接续更新；月度衔接由 HUD HousingDemand.xlsx ExistingPrices_Monthly 补全；年度长历史见 mds:hud_us_existing_home_price_annual）" };
  }
  if (fredId === "HOSSUPUSM673N" || fredId === "HOSINVUSM495N") {
    return { source: "NAR/FRED", sourceUpdateNote: "成屋销售月报库存与可售月数（FRED 保留近 13 个月滚动窗，随每月成屋销售日历自动追加累积）" };
  }
  if (fredId === "ACTLISCOUUS" || fredId === "MEDDAYONMARUS" || fredId === "PRIREDCOUUS") {
    return { source: "Realtor.com/FRED", sourceUpdateNote: "Realtor.com 全美活跃挂牌核心指标月报（Housing Inventory Core Metrics，2016-07 起）" };
  }
  if (fredId === "FIXHAI") {
    return { source: "NAR/FRED (历史补全: HUD USHMC)", sourceUpdateNote: "NAR 住房可负担性指数（固定利率，100=中位家庭刚好负担中位房；最新滚动期由 FRED 接续更新，历史由 HUD HousingDemand.xlsx HAI_Monthly 补全；1970 起年度长历史见 mds:hud_us_housing_affordability_annual）" };
  }
  if (fredId === "MEHOINUSA646N" || fredId === "MEHOINUSA672N") {
    return { source: "Census/FRED", sourceUpdateNote: "美国家庭收入与贫困年报（Income and Poverty in the United States，1984 起，每年 9 月发布）" };
  }
  if (fredId === "MTSDS133FMS") {
    return { source: "Treasury MTS/FRED", sourceUpdateNote: "美国财政部月度收支报告（Monthly Treasury Statement，1980-10 起，每月 8 日前后发布）" };
  }
  if (fredId === "HPIPONM226S") {
    return { source: "FHFA/FRED", sourceUpdateNote: "FHFA 购房房价指数月报（Purchase-Only，季调，1991 起）" };
  }
  if (fredId === "USSTHPI") {
    return { source: "FHFA/FRED", sourceUpdateNote: "FHFA 全交易房价指数季报（All-Transactions，1975 起）" };
  }
  if (fredId === "MORTGAGE30US" || fredId === "MORTGAGE15US") {
    return { source: "Freddie Mac/FRED", sourceUpdateNote: "PMMS 周度（每周四）" };
  }
  if (fredId === "RHORUSQ156N") {
    return { source: "Census/FRED", sourceUpdateNote: "住房空置与自有率季报" };
  }
  return { source: "Fed/FRED", sourceUpdateNote: "季度（Charge-Off and Delinquency Rates）" };
}

function housingFredRow(
  fredId: string,
  displayName: string,
  category: string,
  freqLabel: string,
  granularity: DataGranularity,
  unit: string,
  scheduleKind: HousingScheduleKind,
  releasePackageId: string,
): HousingFredSeedRow {
  const { source, sourceUpdateNote } = housingFredSourceMeta(fredId);
  return {
    fredId,
    code: `sched_fred_${fredId}`,
    name: displayName,
    displayName,
    freqLabel,
    granularity,
    unit,
    category,
    countryCode: "US",
    source,
    sourceUpdateNote,
    scheduleKind,
    releasePackageId,
  };
}

export function buildHousingInstrumentMetadata(
  row: HousingFredSeedRow,
  opts?: {
    dataLastObsDateIso?: string | null;
    existing?: Record<string, unknown> | null;
  },
): Record<string, unknown> {
  const existing = opts?.existing ?? {};
  const next: Record<string, unknown> = {
    ...existing,
    sourceTag: "housing-fred-seed",
    source: row.source,
    sourceUpdateNote: row.sourceUpdateNote,
    countryCode: row.countryCode,
    countryNameZh: "美国",
    displayName: row.displayName,
    catalogCategory: usMetadataCatalogCategory({
      code: row.code,
      fredId: row.fredId,
      label: row.displayName,
      legacyCategory: row.category,
    }),
    freqLabel: row.freqLabel,
    unit: row.unit,
    catalogKey: `fred:${row.fredId}`,
  };
  if (!next.fetchAcquisition) {
    next.fetchAcquisition = {
      status: "known",
      method: "subscription_fred",
      methodLabel: "FRED 定时订阅 API",
      officialUrl: `https://fred.stlouisfed.org/series/${row.fredId}`,
      probedAt: new Date().toISOString(),
      message: "FRED 序列 ID 已人工核实存在（seed 预标 known）",
    };
  }
  if (opts?.dataLastObsDateIso) {
    next.dataLastObsDateIso = opts.dataLastObsDateIso;
  }
  return next;
}

/** 本维度新 seed 的 21 条 FRED 序列 */
export const HOUSING_FRED_SERIES: readonly HousingFredSeedRow[] = [
  housingFredRow("PERMIT", "建筑许可", "固定资产与地产", "月", "MONTHLY", "千套(SAAR)", "calendar", "us.bls.housing_starts"),
  housingFredRow("HOUST1F", "单户新屋开工", "固定资产与地产", "月", "MONTHLY", "千套(SAAR)", "calendar", "us.bls.housing_starts"),
  housingFredRow("COMPUTSA", "住房完工", "固定资产与地产", "月", "MONTHLY", "千套(SAAR)", "calendar", "us.bls.housing_starts"),
  housingFredRow("HSN1F", "新屋销售", "固定资产与地产", "月", "MONTHLY", "千套(SAAR)", "calendar", "us.census.new_home_sales"),
  housingFredRow("MSACSR", "新屋可售月数", "固定资产与地产", "月", "MONTHLY", "月", "calendar", "us.census.new_home_sales"),
  housingFredRow("MSPNHSUS", "新屋销售中位价", "固定资产与地产", "月", "MONTHLY", "美元", "calendar", "us.census.new_home_sales"),
  housingFredRow("MSPUS", "已售房屋中位价（季度）", "固定资产与地产", "季", "QUARTERLY", "美元", "calendar", "us.census.new_home_sales"),
  housingFredRow("EXHOSLUSM495S", "成屋销售", "固定资产与地产", "月", "MONTHLY", "套(SAAR)", "calendar", "us.nar.existing_home_sales"),
  housingFredRow("HOSMEDUSM052N", "成屋销售中位价", "固定资产与地产", "月", "MONTHLY", "美元", "calendar", "us.nar.existing_home_sales"),
  housingFredRow("HOSSUPUSM673N", "成屋可售月数", "固定资产与地产", "月", "MONTHLY", "月", "calendar", "us.nar.existing_home_sales"),
  housingFredRow("HOSINVUSM495N", "成屋待售库存总量", "固定资产与地产", "月", "MONTHLY", "套", "calendar", "us.nar.existing_home_sales"),
  housingFredRow("ACTLISCOUUS", "全美活跃挂牌房源数", "固定资产与地产", "月", "MONTHLY", "套", "probe", "us.realtor.housing_inventory"),
  housingFredRow("MEDDAYONMARUS", "全美挂牌中位天数", "固定资产与地产", "月", "MONTHLY", "天", "probe", "us.realtor.housing_inventory"),
  housingFredRow("PRIREDCOUUS", "全美降价挂牌房源数", "固定资产与地产", "月", "MONTHLY", "套", "probe", "us.realtor.housing_inventory"),
  housingFredRow("FIXHAI", "NAR 住房可负担性指数（固定利率）", "固定资产与地产", "月", "MONTHLY", "指数(100=均衡)", "probe", "us.nar.housing_affordability"),
  housingFredRow("HPIPONM226S", "FHFA 购房房价指数（季调）", "固定资产与地产", "月", "MONTHLY", "指数(1991-01=100)", "calendar", "us.fhfa.hpi"),
  housingFredRow("USSTHPI", "FHFA 全交易房价指数", "固定资产与地产", "季", "QUARTERLY", "指数(1980Q1=100)", "probe", "us.fhfa.hpi"),
  housingFredRow("MORTGAGE30US", "30Y 抵押利率", "固定资产与地产", "周", "WEEKLY", "%", "probe", "us.freddiemac.pmms"),
  housingFredRow("MORTGAGE15US", "15Y 抵押利率", "固定资产与地产", "周", "WEEKLY", "%", "probe", "us.freddiemac.pmms"),
  housingFredRow("RHORUSQ156N", "自有住房率", "固定资产与地产", "季", "QUARTERLY", "%", "probe", "us.census.homeownership"),
  housingFredRow("DRSFRMACBS", "单户住宅抵押贷款拖欠率", "固定资产与地产", "季", "QUARTERLY", "%", "probe", "us.frb.chargeoff_delinquency"),
  housingFredRow("MEHOINUSA646N", "美国家庭中位收入（名义）", "国内贸易与消费", "年", "ANNUAL", "美元", "probe", "us.census.income_poverty"),
  housingFredRow("MEHOINUSA672N", "美国家庭中位收入（实际）", "国内贸易与消费", "年", "ANNUAL", "2025年美元", "probe", "us.census.income_poverty"),
  housingFredRow("MTSDS133FMS", "联邦财政月度盈余/赤字（MTS）", "财政", "月", "MONTHLY", "百万美元", "probe", "us.treasury.mts"),
] as const;

/** 已由其他 seed 入库、本维度直接复用（不重复 seed） */
export const HOUSING_FRED_REUSED: readonly {
  fredId: string;
  code: string;
  seededBy: string;
  granularity: DataGranularity;
  unitIfMissing: string;
  expectedReleasePackageId: string;
}[] = [
  {
    fredId: "CSUSHPINSA",
    code: "sched_fred_CSUSHPINSA",
    seededBy: "phase2",
    granularity: "MONTHLY",
    unitIfMissing: "指数",
    expectedReleasePackageId: "us.case_shiller",
  },
] as const;

export const HOUSING_FRED_IDS = new Set(HOUSING_FRED_SERIES.map((x) => x.fredId));

/**
 * 调度规则：月频 Census 系列走经济日历（发布包会填 calendarMatch）；
 * 周/季频走 probe_interval（周 6h 探测，避免发布前检查后空等24h；季168h）。
 */
export function releaseRuleForHousingFred(row: HousingFredSeedRow) {
  if (row.scheduleKind === "calendar") {
    return defaultEconomicCalendarRule(row.granularity);
  }
  if (row.granularity === "WEEKLY") {
    return { type: "probe_interval" as const, intervalHours: 6 };
  }
  if (row.granularity === "MONTHLY") {
    return { type: "probe_interval" as const, intervalHours: 24 };
  }
  return defaultReleaseRuleForGranularity(row.granularity);
}
