/**
 * 国家统计局：规模以上工业企业财务（利润/营收/产成品存货）与工业产能利用率。
 * V1 只接 headline 与产能利用率三大门类，硬编码国家数据 UUID。
 */
import {
  NBS_DATA_API_BASE,
  NBS_MONTHLY_ROOT_ID, // pragma: allowlist secret
  NBS_QUARTERLY_ROOT_ID, // pragma: allowlist secret
} from "../nbsDataApi";

export { NBS_DATA_API_BASE, NBS_MONTHLY_ROOT_ID, NBS_QUARTERLY_ROOT_ID }; // pragma: allowlist secret

export const NBS_IE_DATA_URL =
  "https://data.stats.gov.cn/dg/website/page.html#/pc/national/monthData";
export const NBS_IE_RELEASE_URL = "https://www.stats.gov.cn/sj/zxfb/";
export const NBS_IE_SYNC_SCRIPT = "scripts/data-worker/sync-nbs-industrial-enterprise.ts";

export const NBS_IE_FINANCE_PACKAGE_ID = "cn.nbs.industrial-enterprise-finance";
export const NBS_IE_CAPACITY_PACKAGE_ID = "cn.nbs.industrial-capacity-utilization";

export const NBS_IE_SOURCE = {
  id: "nbs-industrial-enterprise",
  agencyId: "cn-nbs",
  name: "国家统计局工业企业财务与产能利用率",
  baseUrl: NBS_IE_DATA_URL,
  termsUrl: "https://www.stats.gov.cn/english/nbs/200701/t20070104_59236.html",
} as const;

export const NBS_IE_FINANCE_CID = "d760d189206642ce8afad57640408e09";
export const NBS_IE_CAPACITY_CID = "56a7def4ab0749d8800eab2415f90b54";

export type IeFrequency = "monthly" | "quarterly";

export type IeSeries = {
  code: string;
  displayName: string;
  shortName: string;
  frequency: IeFrequency;
  unit: "%" | "亿元";
  cid: string;
  indicatorId: string;
  packageId: typeof NBS_IE_FINANCE_PACKAGE_ID | typeof NBS_IE_CAPACITY_PACKAGE_ID;
  /** 解析校验上下界（空值跳过；越界 throw）。 */
  min: number;
  max: number;
  startYear: number;
};

const finance = (
  code: string,
  displayName: string,
  shortName: string,
  unit: "%" | "亿元",
  indicatorId: string,
  bounds: { min: number; max: number },
): IeSeries => ({
  code,
  displayName,
  shortName,
  frequency: "monthly",
  unit,
  cid: NBS_IE_FINANCE_CID,
  indicatorId,
  packageId: NBS_IE_FINANCE_PACKAGE_ID,
  min: bounds.min,
  max: bounds.max,
  startYear: 2012,
});

const capacity = (
  code: string,
  displayName: string,
  shortName: string,
  indicatorId: string,
): IeSeries => ({
  code,
  displayName,
  shortName,
  frequency: "quarterly",
  unit: "%",
  cid: NBS_IE_CAPACITY_CID,
  indicatorId,
  packageId: NBS_IE_CAPACITY_PACKAGE_ID,
  min: 0,
  max: 100,
  startYear: 2013,
});

/** V1：5 条财务 + 3 条产能利用率。 */
export const NBS_IE_SERIES: readonly IeSeries[] = [
  finance(
    "nbs_cn_ie_profit_headline_cyoy",
    "规模以上工业企业利润总额累计同比",
    "工业利润累计同比",
    "%",
    "7f30595d047445e0a3880ab928795892",
    { min: -100, max: 300 },
  ),
  finance(
    "nbs_cn_ie_profit_headline_amount",
    "规模以上工业企业利润总额累计值",
    "工业利润累计额",
    "亿元",
    "5d98d24036dd4dbebf7f5c0a80753df6",
    { min: -1e7, max: 1e7 },
  ),
  finance(
    "nbs_cn_ie_revenue_headline_cyoy",
    "规模以上工业企业营业收入累计同比",
    "工业营收累计同比",
    "%",
    "84117bfe6f1b4a299d0db210deb5ad36",
    { min: -100, max: 300 },
  ),
  finance(
    "nbs_cn_ie_fg_inv_headline_yoy",
    "规模以上工业企业产成品存货同比",
    "产成品存货同比",
    "%",
    "e00c23ba6ffc45ae86757ce81f1c1997",
    { min: -100, max: 300 },
  ),
  finance(
    "nbs_cn_ie_fg_inv_headline_level",
    "规模以上工业企业产成品存货本月末",
    "产成品存货余额",
    "亿元",
    "f67df29d7067437f88bcc2dbce9ef677",
    { min: 0, max: 1e7 },
  ),
  capacity(
    "nbs_cn_caputil_headline_q",
    "工业产能利用率当季值",
    "工业产能利用率",
    "57ae79552303418087eee8f4f35b4368",
  ),
  capacity(
    "nbs_cn_caputil_mfg_q",
    "制造业产能利用率当季值",
    "制造业产能利用率",
    "b26d4afe7263486a8573e2d4f55b2f65",
  ),
  capacity(
    "nbs_cn_caputil_mining_q",
    "采矿业产能利用率当季值",
    "采矿业产能利用率",
    "f03e03480beb44999f818a3c4e80b946",
  ),
];

export const NBS_IE_CODES = NBS_IE_SERIES.map((x) => x.code);

export function nbsIeSeriesByCode(code: string): IeSeries | undefined {
  return NBS_IE_SERIES.find((x) => x.code === code);
}
