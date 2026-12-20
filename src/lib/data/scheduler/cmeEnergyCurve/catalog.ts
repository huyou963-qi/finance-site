/**
 * CME Group official NYMEX energy futures settlements (front-month M1 & 4th-month M4).
 *
 * Replaces discontinued EIA RCLC1/RCLC4 (halted 2024-04-05) using CME's official
 * Final Settlement feed for NYMEX WTI (product 425) and NYMEX Brent Last Day Financial
 * (product 424). Both M1 and M4 come from the exact same settlement table and roll
 * schedule so M1 - M4 term-structure spreads have zero cross-vendor roll distortion.
 *
 * Note: CME's public settlements feed exposes a rolling 5-trading-day window; daily
 * scheduler runs (6h probe) accumulate official Final settlements continuously forward.
 * Spreads (M1 - M4) are computed in the chart/analysis layer, never stored as separate series.
 */

export const CME_ENERGY_CURVE_PROVIDER = "cme_energy_settlements";
export const CME_ENERGY_CURVE_PACKAGE_ID = "us.cme.energy_futures_curve";
export const CME_ENERGY_CURVE_SYNC_SCRIPT = "scripts/data-worker/sync-cme-energy-curve.ts";

export const CME_ENERGY_CURVE_SOURCE = {
  id: "cme-energy-settlements",
  agencyId: "us-cme",
  nameZh: "芝加哥商品交易所集团",
  nameEn: "CME Group",
  name: "CME Group Official Futures Settlements (NYMEX Energy)",
  baseUrl: "https://www.cmegroup.com/CmeWS/mvc/Settlements/Futures/",
  termsUrl: "https://www.cmegroup.com/terms-of-use.html",
  websiteUrl: "https://www.cmegroup.com/",
} as const;

export type CmeEnergyCurveSeries = {
  code: string;
  sourceSeriesKey: string;
  productId: number;
  productCode: "CL" | "BZ";
  contractRank: 1 | 4;
  name: string;
  nameEn: string;
  displayName: string;
  description: string;
  unit: "美元/桶";
  freqLabel: "日";
  countryCode: "US";
  category: "通胀与价格";
  subgroup: "通胀预期与能源";
  officialUrl: string;
  minValue: number;
  maxValue: number;
};

export const CME_ENERGY_CURVE_SERIES: readonly CmeEnergyCurveSeries[] = [
  {
    code: "nymex_wti_cme_m1",
    sourceSeriesKey: "CL_M1",
    productId: 425,
    productCode: "CL",
    contractRank: 1,
    name: "NYMEX WTI 原油期货近月结算价（CME M1）",
    nameEn: "NYMEX WTI Crude Oil Futures Contract 1 Final Settlement (CME CL1)",
    displayName: "WTI原油期货近月结算价（M1）",
    description:
      "CME/NYMEX WTI 原油期货第 1 顺位合约官方最终结算价（Contract 1 / CL1，美元/桶），与 M4 同源同换月口径，用于期限结构计算。",
    unit: "美元/桶",
    freqLabel: "日",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/light-sweet-crude.settlements.html",
    minValue: -100,
    maxValue: 300,
  },
  {
    code: "nymex_wti_cme_m4",
    sourceSeriesKey: "CL_M4",
    productId: 425,
    productCode: "CL",
    contractRank: 4,
    name: "NYMEX WTI 原油期货第 4 月结算价（CME M4）",
    nameEn: "NYMEX WTI Crude Oil Futures Contract 4 Final Settlement (CME CL4)",
    displayName: "WTI原油期货第4月结算价（M4）",
    description:
      "CME/NYMEX WTI 原油期货第 4 顺位合约官方最终结算价（Contract 4 / CL4，美元/桶），与 M1 配对计算 M1−M4 期限结构（Contango/Backwardation）。",
    unit: "美元/桶",
    freqLabel: "日",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/light-sweet-crude.settlements.html",
    minValue: 1,
    maxValue: 300,
  },
  {
    code: "nymex_brent_cme_m1",
    sourceSeriesKey: "BZ_M1",
    productId: 424,
    productCode: "BZ",
    contractRank: 1,
    name: "NYMEX/CME 布伦特原油期货近月结算价（CME M1）",
    nameEn: "NYMEX Brent Last Day Financial Futures Contract 1 Final Settlement (CME BZ1)",
    displayName: "Brent原油期货近月结算价（M1）",
    description:
      "CME/NYMEX Brent Last Day 金融期货第 1 顺位合约官方最终结算价（Contract 1 / BZ1，锚定 ICE Brent，美元/桶），与 M4 同源同换月口径。",
    unit: "美元/桶",
    freqLabel: "日",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/brent-crude-oil-last-day.settlements.html",
    minValue: 1,
    maxValue: 300,
  },
  {
    code: "nymex_brent_cme_m4",
    sourceSeriesKey: "BZ_M4",
    productId: 424,
    productCode: "BZ",
    contractRank: 4,
    name: "NYMEX/CME 布伦特原油期货第 4 月结算价（CME M4）",
    nameEn: "NYMEX Brent Last Day Financial Futures Contract 4 Final Settlement (CME BZ4)",
    displayName: "Brent原油期货第4月结算价（M4）",
    description:
      "CME/NYMEX Brent Last Day 金融期货第 4 顺位合约官方最终结算价（Contract 4 / BZ4，锚定 ICE Brent，美元/桶），与 M1 配对计算布伦特 M1−M4 期限结构。",
    unit: "美元/桶",
    freqLabel: "日",
    countryCode: "US",
    category: "通胀与价格",
    subgroup: "通胀预期与能源",
    officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/brent-crude-oil-last-day.settlements.html",
    minValue: 1,
    maxValue: 300,
  },
] as const;

export const CME_ENERGY_CURVE_INSTRUMENT_CODES = CME_ENERGY_CURVE_SERIES.map((row) => row.code);

export function cmeTradeDatesUrl(productId: number): string {
  return `${CME_ENERGY_CURVE_SOURCE.baseUrl}TradeDate/${productId}`;
}

export function cmeSettlementsUrl(productId: number, tradeDateUs: string): string {
  return `${CME_ENERGY_CURVE_SOURCE.baseUrl}Settlements/${productId}/FUT?strategy=DEFAULT&tradeDate=${encodeURIComponent(tradeDateUs)}&pageSize=12&isProtected`;
}

export function findCmeEnergyCurveSeriesByCode(code: string): CmeEnergyCurveSeries | undefined {
  return CME_ENERGY_CURVE_SERIES.find((row) => row.code === code);
}
