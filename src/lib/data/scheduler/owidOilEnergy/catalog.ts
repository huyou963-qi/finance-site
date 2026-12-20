/**
 * Our World in Data (OWID) / Energy Institute Statistical Review of World Energy
 * annual oil production, oil consumption, and oil share of primary energy.
 *
 * Covers World, United States, Saudi Arabia, Russia, China, India, OPEC (EI),
 * and Non-OPEC (EI) for long-term global supply/demand shift & OPEC share analysis.
 */

export const OWID_OIL_PROVIDER = "owid_oil_energy_csv";
export const OWID_OIL_PACKAGE_ID = "intl.owid.oil_prod_cons";
export const OWID_OIL_SYNC_SCRIPT = "scripts/data-worker/sync-owid-oil-energy.ts";

export const OWID_OIL_PRIMARY_CSV_URL =
  "https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv";
export const OWID_OIL_FALLBACK_CSV_URL =
  "https://owid-public.owid.io/data/energy/owid-energy-data.csv";
export const OWID_OIL_OFFICIAL_URL = "https://github.com/owid/energy-data";

export const OWID_OIL_SOURCE = {
  id: "owid-energy-ei-csv",
  agencyId: "intl-owid",
  nameZh: "世界能源统计（OWID / EI）",
  nameEn: "Our World in Data / Energy Institute",
  name: "Our World in Data / Energy Institute Statistical Review (Oil CSV)",
  baseUrl: OWID_OIL_PRIMARY_CSV_URL,
  termsUrl: "https://ourworldindata.org/faqs#how-are-our-work-and-data-licensed",
  websiteUrl: "https://ourworldindata.org/energy",
} as const;

export type OwidOilColumn = "oil_production" | "oil_consumption" | "oil_share_energy";

export type OwidOilSeries = {
  code: string;
  sourceSeriesKey: string;
  entity: string;
  column: OwidOilColumn;
  name: string;
  nameEn: string;
  displayName: string;
  unit: "TWh" | "%";
  freqLabel: "年";
  countryCode: "SRC_OWID";
  category: "国民经济";
  subgroup: "全球石油产消与能源结构";
  minValue: number;
  maxValue: number;
  minimumHistoryPoints: number;
};

function prod(
  slug: string,
  entity: string,
  zhEntity: string,
  minimumHistoryPoints: number,
): OwidOilSeries {
  return {
    code: `owid_oil_prod_${slug}`,
    sourceSeriesKey: `${entity}|oil_production`,
    entity,
    column: "oil_production",
    name: `Annual Oil Production: ${entity} (OWID / Energy Institute)`,
    nameEn: `Annual Oil Production: ${entity} (TWh, OWID / Energy Institute)`,
    displayName: `${zhEntity}年度石油产量（OWID/EI）`,
    unit: "TWh",
    freqLabel: "年",
    countryCode: "SRC_OWID",
    category: "国民经济",
    subgroup: "全球石油产消与能源结构",
    minValue: 0,
    maxValue: 100_000,
    minimumHistoryPoints,
  };
}

function cons(
  slug: string,
  entity: string,
  zhEntity: string,
  minimumHistoryPoints: number,
): OwidOilSeries {
  return {
    code: `owid_oil_cons_${slug}`,
    sourceSeriesKey: `${entity}|oil_consumption`,
    entity,
    column: "oil_consumption",
    name: `Annual Oil Consumption: ${entity} (OWID / Energy Institute)`,
    nameEn: `Annual Oil Consumption: ${entity} (TWh, OWID / Energy Institute)`,
    displayName: `${zhEntity}年度石油消费量（OWID/EI）`,
    unit: "TWh",
    freqLabel: "年",
    countryCode: "SRC_OWID",
    category: "国民经济",
    subgroup: "全球石油产消与能源结构",
    minValue: 0,
    maxValue: 100_000,
    minimumHistoryPoints,
  };
}

export const OWID_OIL_SERIES: readonly OwidOilSeries[] = [
  prod("world", "World", "全球", 100),
  prod("us", "United States", "美国", 100),
  prod("saudi", "Saudi Arabia", "沙特阿拉伯", 100),
  prod("russia", "Russia", "俄罗斯", 35),
  prod("china", "China", "中国", 100),
  prod("india", "India", "印度", 100),
  prod("opec", "OPEC (EI)", "OPEC", 55),
  prod("non_opec", "Non-OPEC (EI)", "非 OPEC", 55),
  cons("world", "World", "全球", 55),
  cons("us", "United States", "美国", 55),
  cons("saudi", "Saudi Arabia", "沙特阿拉伯", 55),
  cons("russia", "Russia", "俄罗斯", 35),
  cons("china", "China", "中国", 55),
  cons("india", "India", "印度", 55),
  {
    code: "owid_oil_share_energy_world",
    sourceSeriesKey: "World|oil_share_energy",
    entity: "World",
    column: "oil_share_energy",
    name: "Share of Primary Energy Consumption from Oil: World (OWID / Energy Institute)",
    nameEn: "Share of Primary Energy Consumption from Oil: World (%, OWID / Energy Institute)",
    displayName: "全球石油占一次能源消费比重（OWID/EI）",
    unit: "%",
    freqLabel: "年",
    countryCode: "SRC_OWID",
    category: "国民经济",
    subgroup: "全球石油产消与能源结构",
    minValue: 0,
    maxValue: 100,
    minimumHistoryPoints: 55,
  },
] as const;

export function findOwidOilSeriesByCode(code: string): OwidOilSeries | undefined {
  return OWID_OIL_SERIES.find((row) => row.code === code);
}
