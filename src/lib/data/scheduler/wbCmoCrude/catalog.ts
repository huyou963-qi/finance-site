/**
 * World Bank Commodity Markets Outlook ("Pink Sheet") monthly crude oil prices (1960–present).
 *
 * Bridges the 1970–1985 oil shock era missing from FRED daily WTI/Brent (which begin 1986/1987).
 */

export const WB_CMO_PROVIDER = "wb_cmo_pink_sheet";
export const WB_CMO_PACKAGE_ID = "intl.worldbank.cmo_pink_sheet";
export const WB_CMO_SYNC_SCRIPT = "scripts/data-worker/sync-wb-cmo-crude.ts";

export const WB_CMO_PAGE_URL = "https://www.worldbank.org/en/research/commodity-markets";
export const WB_CMO_FALLBACK_XLSX_URL =
  "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx";

export const WB_CMO_SOURCE = {
  id: "worldbank-cmo-pink-sheet",
  agencyId: "intl-worldbank",
  nameZh: "世界银行",
  nameEn: "World Bank",
  name: "World Bank Commodity Markets (Pink Sheet Monthly)",
  baseUrl: WB_CMO_PAGE_URL,
  termsUrl: "https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets",
  websiteUrl: "https://www.worldbank.org/",
} as const;

export type WbCmoCrudeSeries = {
  code: string;
  sourceSeriesKey: string;
  columnHeader: string;
  name: string;
  nameEn: string;
  displayName: string;
  unit: "美元/桶";
  freqLabel: "月";
  countryCode: "SRC_WORLDBANK";
  category: "通胀与价格";
  subgroup: "大宗商品与能源价格";
  minValue: number;
  maxValue: number;
  minimumHistoryPoints: number;
};

export const WB_CMO_CRUDE_SERIES: readonly WbCmoCrudeSeries[] = [
  {
    code: "wb_cmo_crude_avg",
    sourceSeriesKey: "CRUDE_PETRO",
    columnHeader: "Crude oil, average",
    name: "World Bank Pink Sheet: Crude Oil, Average (Monthly)",
    nameEn: "World Bank Commodity Price Data (Pink Sheet): Crude oil, average (USD/bbl)",
    displayName: "世界银行原油月度均价（Average，1960 起）",
    unit: "美元/桶",
    freqLabel: "月",
    countryCode: "SRC_WORLDBANK",
    category: "通胀与价格",
    subgroup: "大宗商品与能源价格",
    minValue: 0.5,
    maxValue: 300,
    minimumHistoryPoints: 750,
  },
  {
    code: "wb_cmo_crude_brent",
    sourceSeriesKey: "CRUDE_BRENT",
    columnHeader: "Crude oil, Brent",
    name: "World Bank Pink Sheet: Crude Oil, Brent (Monthly)",
    nameEn: "World Bank Commodity Price Data (Pink Sheet): Crude oil, Brent (USD/bbl)",
    displayName: "世界银行布伦特原油月度均价（Brent，1960 起）",
    unit: "美元/桶",
    freqLabel: "月",
    countryCode: "SRC_WORLDBANK",
    category: "通胀与价格",
    subgroup: "大宗商品与能源价格",
    minValue: 0.5,
    maxValue: 300,
    minimumHistoryPoints: 750,
  },
  {
    code: "wb_cmo_crude_wti",
    sourceSeriesKey: "CRUDE_WTI",
    columnHeader: "Crude oil, WTI",
    name: "World Bank Pink Sheet: Crude Oil, WTI (Monthly)",
    nameEn: "World Bank Commodity Price Data (Pink Sheet): Crude oil, WTI (USD/bbl)",
    displayName: "世界银行 WTI 原油月度均价（WTI，1982 起）",
    unit: "美元/桶",
    freqLabel: "月",
    countryCode: "SRC_WORLDBANK",
    category: "通胀与价格",
    subgroup: "大宗商品与能源价格",
    minValue: 0.5,
    maxValue: 300,
    minimumHistoryPoints: 500,
  },
  {
    code: "wb_cmo_crude_dubai",
    sourceSeriesKey: "CRUDE_DUBAI",
    columnHeader: "Crude oil, Dubai",
    name: "World Bank Pink Sheet: Crude Oil, Dubai (Monthly)",
    nameEn: "World Bank Commodity Price Data (Pink Sheet): Crude oil, Dubai (USD/bbl)",
    displayName: "世界银行迪拜原油月度均价（Dubai，1960 起）",
    unit: "美元/桶",
    freqLabel: "月",
    countryCode: "SRC_WORLDBANK",
    category: "通胀与价格",
    subgroup: "大宗商品与能源价格",
    minValue: 0.5,
    maxValue: 300,
    minimumHistoryPoints: 750,
  },
] as const;

export function findWbCmoCrudeByCode(code: string): WbCmoCrudeSeries | undefined {
  return WB_CMO_CRUDE_SERIES.find((row) => row.code === code);
}
