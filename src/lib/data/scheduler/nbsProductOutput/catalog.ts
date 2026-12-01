/**
 * 国家统计局中国主要产品产量：
 * - 月度工业主要产品产量当期值（国家数据「工业 > 工业主要产品产量」）
 * - 月度能源主要产品产量当期值（国家数据「能源 > 能源主要产品产量」）
 * - 年度主要农产品产量水平值（国家数据「农业」年表；国家数据无连续月度农产品实物产量）
 *
 * 只入库官方当期/年度水平值；不推算环比，不入库官方同比副本（模板层可用指标运算）。
 */
import seriesData from "./seriesData.json";

export const NBS_PRODUCT_OUTPUT_DATA_URL =
  "https://data.stats.gov.cn/dg/website/page.html#/pc/national/monthData";
export const NBS_PRODUCT_OUTPUT_RELEASE_URL = "https://www.stats.gov.cn/sj/zxfb/";
export const NBS_PRODUCT_OUTPUT_SYNC_SCRIPT =
  "scripts/data-worker/sync-nbs-product-output.ts";

export const NBS_IPO_PACKAGE_ID = "cn.nbs.industrial-product-output";
export const NBS_EPO_PACKAGE_ID = "cn.nbs.energy-product-output";
export const NBS_APO_PACKAGE_ID = "cn.nbs.agriculture-product-output";

export const NBS_PRODUCT_OUTPUT_SOURCE = {
  id: "nbs-product-output",
  agencyId: "cn-nbs",
  name: "国家统计局中国主要产品产量",
  baseUrl: NBS_PRODUCT_OUTPUT_DATA_URL,
  termsUrl: "https://www.stats.gov.cn/english/nbs/200701/t20070104_59236.html",
} as const;

export type ProductOutputDomain = "industrial" | "energy" | "agriculture";
export type ProductOutputFrequency = "monthly" | "annual";

export type ProductOutputSeries = {
  code: string;
  domain: ProductOutputDomain;
  productKey: string;
  productName: string;
  cid: string;
  indicatorId: string;
  unit: string;
  measure: "level";
  frequency: ProductOutputFrequency;
  subgroup: string;
  minValue: number;
  maxValue: number;
  startYear: number;
};

export const NBS_PRODUCT_OUTPUT_SERIES: readonly ProductOutputSeries[] =
  seriesData as ProductOutputSeries[];

export const NBS_PRODUCT_OUTPUT_CODES = NBS_PRODUCT_OUTPUT_SERIES.map((x) => x.code);
export const NBS_PRODUCT_OUTPUT_SERIES_COUNT = NBS_PRODUCT_OUTPUT_SERIES.length;

export function packageIdForDomain(domain: ProductOutputDomain): string {
  if (domain === "industrial") return NBS_IPO_PACKAGE_ID;
  if (domain === "energy") return NBS_EPO_PACKAGE_ID;
  return NBS_APO_PACKAGE_ID;
}

export function displayNameFor(series: ProductOutputSeries): string {
  const scope =
    series.domain === "industrial"
      ? "工业产品"
      : series.domain === "energy"
        ? "能源产品"
        : "农产品";
  return `${scope}产量：${series.productName}`;
}
