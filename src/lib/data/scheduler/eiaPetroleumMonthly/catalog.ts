/**
 * EIA Petroleum Supply Monthly (PSM) official-history XLS workbooks.
 *
 * Covers long-history monthly U.S. crude oil field production (MCRFPUS2, 1920–present).
 */

export const EIA_PETROLEUM_MONTHLY_PROVIDER = "eia_petroleum_monthly_xls";
export const EIA_PETROLEUM_MONTHLY_PACKAGE_ID = "us.eia.petroleum_supply_monthly";
export const EIA_PETROLEUM_MONTHLY_SYNC_SCRIPT = "scripts/data-worker/sync-eia-petroleum-monthly.ts";

export const EIA_PETROLEUM_MONTHLY_SOURCE = {
  id: "eia-petroleum-monthly-xls",
  agencyId: "us-eia",
  nameZh: "美国能源信息署",
  nameEn: "U.S. Energy Information Administration",
  name: "EIA Petroleum Supply Monthly history workbooks",
  baseUrl: "https://www.eia.gov/dnav/pet/hist_xls/",
  termsUrl: "https://www.eia.gov/about/copyrights_reuse.php",
  websiteUrl: "https://www.eia.gov/",
} as const;

export type EiaPetroleumMonthlySeries = {
  code: string;
  sourceSeriesKey: string;
  name: string;
  displayName: string;
  unit: string;
  freqLabel: "月";
  countryCode: "US";
  category: "通胀与价格";
  subgroup: "通胀预期与能源";
  minValue: number;
  maxValue: number;
  minimumHistoryPoints: number;
};

export const EIA_PETROLEUM_MONTHLY_SERIES: readonly EiaPetroleumMonthlySeries[] = [
  {
    code: "eia_crude_prod_monthly",
    sourceSeriesKey: "MCRFPUS2",
    name: "U.S. Field Production of Crude Oil (Monthly)",
    displayName: "美国月度原油产量（1920–至今）",
    unit: "千桶/日",
    freqLabel: "月",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    minValue: 500,
    maxValue: 25_000,
    minimumHistoryPoints: 1_200,
  },
] as const;

export function eiaPetroleumMonthlyWorkbookUrl(sourceSeriesKey: string): string {
  return `${EIA_PETROLEUM_MONTHLY_SOURCE.baseUrl}${sourceSeriesKey}m.xls`;
}

export function eiaPetroleumMonthlyPageUrl(sourceSeriesKey: string): string {
  return `https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=${encodeURIComponent(sourceSeriesKey)}&f=M`;
}

export function findEiaPetroleumMonthlyByCode(code: string): EiaPetroleumMonthlySeries | undefined {
  return EIA_PETROLEUM_MONTHLY_SERIES.find((row) => row.code === code);
}

export function findEiaPetroleumMonthlyBySourceKey(
  sourceSeriesKey: string,
): EiaPetroleumMonthlySeries | undefined {
  return EIA_PETROLEUM_MONTHLY_SERIES.find((row) => row.sourceSeriesKey === sourceSeriesKey);
}
