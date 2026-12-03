/**
 * 国家统计局 CPI 2025 基期权数（定基）。
 * 一手来源：城市司基期轮换专访；快照 JSON 与美国 BLS relative importance 同为手动刷新。
 * 不编造非食品 / 消费品 / 服务 / 核心的权数；不把环比权数当月频序列入库。
 */
import snapshot from "../../cpi/cn-cpi-base-weights-2025.json";

export type CnCpiBaseWeightSnapshot = {
  index: string;
  scope: string;
  asOf: string;
  weightBase: string;
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  note: string;
  weights: Record<string, { item: string; weight: number; parent?: string }>;
};

export const CN_CPI_BASE_WEIGHT_SNAPSHOT = snapshot as CnCpiBaseWeightSnapshot;
export const NBS_CPI_BASE_WEIGHT_SOURCE_ID = "nbs-cpi-base-weights";
export const NBS_CPI_BASE_WEIGHT_PACKAGE_ID = "cn.nbs.cpi-base-weights";
export const NBS_CPI_BASE_WEIGHT_SUBGROUP = "CPI：基期权数";

/** 八大类（不含总项）；用于校验权数和 = 100 */
export const CN_CPI_BASE_WEIGHT_EIGHT_CATEGORY_KEYS = [
  "food_tobacco",
  "clothing",
  "residence",
  "household",
  "transport",
  "education",
  "healthcare",
  "other",
] as const;

/** 入库的全部官方权数键（总项 + 八大类 + 专访附带食品细项） */
export const CN_CPI_BASE_WEIGHT_KEYS = Object.keys(CN_CPI_BASE_WEIGHT_SNAPSHOT.weights);

export function nbsCpiBaseWeightCode(component: string): string {
  return `nbs_cn_cpi_${component}_base_weight`;
}

export const NBS_CPI_BASE_WEIGHT_CODES = CN_CPI_BASE_WEIGHT_KEYS.map(nbsCpiBaseWeightCode);

/** 基期权数观测日：取基期年 1 月 1 日（UTC） */
export function cnCpiBaseWeightObsDate(asOf = CN_CPI_BASE_WEIGHT_SNAPSHOT.asOf): Date {
  const year = Number(asOf.slice(0, 4));
  if (!Number.isFinite(year)) throw new Error(`无效 CPI 基期年：${asOf}`);
  return new Date(Date.UTC(year, 0, 1));
}

export function cnCpiBaseWeightValue(component: string): number | null {
  const row = CN_CPI_BASE_WEIGHT_SNAPSHOT.weights[component];
  return row && Number.isFinite(row.weight) ? row.weight : null;
}
