/**
 * EIA Weekly Petroleum Status Report (WPSR) official-history workbooks.
 *
 * These are source-published levels only. Weekly changes, four-week averages,
 * year-over-year changes and seasonal deviations belong in chart calculations.
 */

export const EIA_WPSR_PROVIDER = "eia_wpsr_xls";
export const EIA_WPSR_PACKAGE_ID = "us.eia.weekly_petroleum_status";
export const EIA_WPSR_SYNC_SCRIPT = "scripts/data-worker/sync-eia-wpsr.ts";

export const EIA_WPSR_SOURCE = {
  id: "eia-wpsr-xls",
  agencyId: "us-eia",
  nameZh: "美国能源信息署",
  nameEn: "U.S. Energy Information Administration",
  name: "EIA Weekly Petroleum Status Report history workbooks",
  baseUrl: "https://www.eia.gov/dnav/pet/hist_xls/",
  termsUrl: "https://www.eia.gov/about/copyrights_reuse.php",
  websiteUrl: "https://www.eia.gov/",
} as const;

export type EiaWpsrSeries = {
  code: string;
  sourceSeriesKey: string;
  name: string;
  displayName: string;
  unit: string;
  freqLabel: "周";
  countryCode: "US";
  category: "通胀与价格";
  subgroup: "通胀预期与能源";
  minValue: number;
  maxValue: number;
  minimumHistoryPoints: number;
};

export const EIA_WPSR_SERIES: readonly EiaWpsrSeries[] = [
  {
    code: "eia_wpsr_wdistus1",
    sourceSeriesKey: "WDISTUS1",
    name: "Weekly U.S. Ending Stocks of Distillate Fuel Oil",
    displayName: "美国馏分油周末库存",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 500_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wd0st_nus_1",
    sourceSeriesKey: "WD0ST_NUS_1",
    name: "Weekly U.S. Ending Stocks of Distillate Fuel Oil, 0 to 15 ppm Sulfur",
    displayName: "美国超低硫馏分油周末库存（0–15 ppm）",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 300_000,
    minimumHistoryPoints: 1_000,
  },
  {
    code: "eia_wpsr_wdiupus2",
    sourceSeriesKey: "WDIUPUS2",
    name: "Weekly U.S. Product Supplied of Distillate Fuel Oil",
    displayName: "美国馏分油周度表观需求（Product Supplied）",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 10_000,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wpuleus3",
    sourceSeriesKey: "WPULEUS3",
    name: "Weekly U.S. Percent Utilization of Refinery Operable Capacity",
    displayName: "美国炼厂可运营产能利用率",
    unit: "%",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 120,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wcsstus1",
    sourceSeriesKey: "WCSSTUS1",
    name: "Weekly U.S. Ending Stocks of Crude Oil in the Strategic Petroleum Reserve",
    displayName: "美国战略石油储备（SPR）周末库存",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 1_000_000,
    minimumHistoryPoints: 2_000,
  },
  // P0 原油分析核心补齐（纯商业库存、总原油库存、库欣库存、产量、炼厂加工量、汽油库存、汽油表观需求）
  {
    code: "eia_wpsr_wcestus1",
    sourceSeriesKey: "WCESTUS1",
    name: "Weekly U.S. Ending Stocks excluding SPR of Crude Oil",
    displayName: "美国商业原油周末库存（不含 SPR）",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 1_000_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wcrstus1",
    sourceSeriesKey: "WCRSTUS1",
    name: "Weekly U.S. Ending Stocks of Crude Oil",
    displayName: "美国总原油周末库存（含 SPR）",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 1_500_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_cushing_stocks",
    sourceSeriesKey: "W_EPC0_SAX_YCUOK_MBBL",
    name: "Weekly Cushing, OK Ending Stocks excluding SPR of Crude Oil",
    displayName: "库欣（Cushing）商业原油周末库存",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 200_000,
    minimumHistoryPoints: 1_000,
  },
  {
    code: "eia_wpsr_wcrfpus2",
    sourceSeriesKey: "WCRFPUS2",
    name: "Weekly U.S. Field Production of Crude Oil",
    displayName: "美国原油周度产量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 25_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wcrrius2",
    sourceSeriesKey: "WCRRIUS2",
    name: "Weekly U.S. Refiner Net Input of Crude Oil",
    displayName: "美国炼厂原油周度净投入/加工量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 30_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wgtstus1",
    sourceSeriesKey: "WGTSTUS1",
    name: "Weekly U.S. Ending Stocks of Total Gasoline",
    displayName: "美国总汽油商业周末库存",
    unit: "千桶",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 500_000,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wgfupus2",
    sourceSeriesKey: "WGFUPUS2",
    name: "Weekly U.S. Product Supplied of Finished Motor Gasoline",
    displayName: "美国成品汽油周度表观需求（Product Supplied）",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 20_000,
    minimumHistoryPoints: 1_700,
  },
  // P1 产业链供需平衡表与炼厂结构（蒸馏产能、原油/汽油/柴油产销与进出口全链路）
  {
    code: "eia_wpsr_wocleus2",
    sourceSeriesKey: "WOCLEUS2",
    name: "Weekly U.S. Operable Crude Oil Distillation Capacity",
    displayName: "美国炼厂有效蒸馏产能",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 30_000,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wcrimus2",
    sourceSeriesKey: "WCRIMUS2",
    name: "Weekly U.S. Imports of Crude Oil",
    displayName: "美国原油周度进口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 20_000,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wcrexus2",
    sourceSeriesKey: "WCREXUS2",
    name: "Weekly U.S. Exports of Crude Oil",
    displayName: "美国原油周度出口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 15_000,
    minimumHistoryPoints: 1_700,
  },
  {
    code: "eia_wpsr_wgfrpus2",
    sourceSeriesKey: "WGFRPUS2",
    name: "Weekly U.S. Refiner and Blender Adjusted Net Production of Finished Motor Gasoline",
    displayName: "美国成品汽油周度产量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 20_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wgtimus2",
    sourceSeriesKey: "WGTIMUS2",
    name: "Weekly U.S. Imports of Total Gasoline",
    displayName: "美国汽油周度进口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 5_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wgfexus2",
    sourceSeriesKey: "W_EPM0F_EEX_NUS-Z00_MBBLD",
    name: "Weekly U.S. Exports of Total Motor Gasoline",
    displayName: "美国成品汽油周度出口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 5_000,
    minimumHistoryPoints: 800,
  },
  {
    code: "eia_wpsr_wdirpus2",
    sourceSeriesKey: "WDIRPUS2",
    name: "Weekly U.S. Refiner and Blender Net Production of Distillate Fuel Oil",
    displayName: "美国馏分油/柴油周度产量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 15_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wdiimus2",
    sourceSeriesKey: "WDIIMUS2",
    name: "Weekly U.S. Imports of Distillate Fuel Oil",
    displayName: "美国馏分油/柴油周度进口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 5_000,
    minimumHistoryPoints: 2_000,
  },
  {
    code: "eia_wpsr_wdiexus2",
    sourceSeriesKey: "WDIEXUS2",
    name: "Weekly U.S. Exports of Total Distillate",
    displayName: "美国馏分油/柴油周度出口量",
    unit: "千桶/日",
    freqLabel: "周",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 0,
    maxValue: 5_000,
    minimumHistoryPoints: 800,
  },
] as const;

export const EIA_WPSR_INSTRUMENT_CODES = EIA_WPSR_SERIES.map((row) => row.code);

export function eiaWpsrWorkbookUrl(sourceSeriesKey: string): string {
  return `${EIA_WPSR_SOURCE.baseUrl}${sourceSeriesKey}w.xls`;
}

export function eiaWpsrPageUrl(sourceSeriesKey: string): string {
  return `https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=${encodeURIComponent(sourceSeriesKey)}&f=W`;
}

export function findEiaWpsrSeriesByCode(code: string): EiaWpsrSeries | undefined {
  return EIA_WPSR_SERIES.find((row) => row.code === code);
}

export function findEiaWpsrSeriesBySourceKey(sourceSeriesKey: string): EiaWpsrSeries | undefined {
  return EIA_WPSR_SERIES.find((row) => row.sourceSeriesKey === sourceSeriesKey);
}
