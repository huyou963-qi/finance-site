/**
 * 中国 CPI 分项环比矩阵行定义（对齐美国 BLS Table A 风格表格）。
 *
 * 数据：
 * - 环比 / 同比：已入库的 `nbs_cn_cpi_*_mom` / `*_yoy`（官方未季调）
 * - 权重：国家统计局 2025 基期权数快照（定基），见 `cn-cpi-base-weights-2025.json`；
 *   同步以 `nbs_cn_cpi_*_base_weight` 写入 MDS（五年一轮，seed 幂等刷新）
 *
 * 不做猪肉等月报细项价格全历史；非食品/消费品/服务/核心官方未公布基期权数，权重列显示 —。
 *
 * 注意：本文件会被客户端组件导入，不得引用 scheduler / undici 等 Node-only 模块。
 */
import baseWeightSnapshot from "./cn-cpi-base-weights-2025.json";

export type CnCpiMomMatrixRow = {
  /** 国家统计局 CPI 组件 key（catalog） */
  component: string;
  labelZh: string;
  indent: 0 | 1 | 2;
  emphasize?: boolean;
};

export const CN_CPI_MOM_MATRIX_ROWS: readonly CnCpiMomMatrixRow[] = [
  { component: "headline", labelZh: "居民消费价格（总项）", indent: 0, emphasize: true },
  { component: "food_tobacco", labelZh: "食品烟酒及在外餐饮", indent: 1, emphasize: true },
  { component: "clothing", labelZh: "衣着", indent: 1 },
  { component: "residence", labelZh: "居住", indent: 1 },
  { component: "household", labelZh: "生活用品及服务", indent: 1 },
  { component: "transport", labelZh: "交通通信", indent: 1 },
  { component: "education", labelZh: "教育文化娱乐", indent: 1 },
  { component: "healthcare", labelZh: "医疗保健", indent: 1 },
  { component: "other", labelZh: "其他用品及服务", indent: 1 },
  { component: "non_food", labelZh: "非食品", indent: 1, emphasize: true },
  { component: "consumer_goods", labelZh: "消费品", indent: 2 },
  { component: "services", labelZh: "服务", indent: 2 },
  { component: "core", labelZh: "不包括食品和能源", indent: 1, emphasize: true },
] as const;

function cnCpiInstrumentCode(component: string, measure: "mom" | "yoy"): string {
  return `nbs_cn_cpi_${component}_${measure}`;
}

export function cnCpiMomKey(component: string): string {
  return `mds:${cnCpiInstrumentCode(component, "mom")}`;
}

export function cnCpiYoyKey(component: string): string {
  return `mds:${cnCpiInstrumentCode(component, "yoy")}`;
}

/** 表格自取数所需的全部 mds key（mom + yoy）；权重走本地官方快照，不另请求 */
export const CN_CPI_MOM_MATRIX_SERIES_KEYS: readonly string[] = CN_CPI_MOM_MATRIX_ROWS.flatMap(
  (row) => [cnCpiMomKey(row.component), cnCpiYoyKey(row.component)],
);

type CnCpiBaseWeightSnapshot = {
  asOf: string;
  weightBase: string;
  source: string;
  sourceUrl: string;
  weights: Record<string, { item: string; weight: number; parent?: string }>;
};

export const CN_CPI_BASE_WEIGHTS = baseWeightSnapshot as CnCpiBaseWeightSnapshot;

/** 取矩阵行对应的官方定基基期权数（%）；无官方公布则 null */
export function cnCpiBaseWeightForComponent(component: string): number | null {
  const row = CN_CPI_BASE_WEIGHTS.weights[component];
  return row && Number.isFinite(row.weight) ? row.weight : null;
}

export const CN_CPI_WEIGHT_META = {
  asOf: CN_CPI_BASE_WEIGHTS.asOf,
  weightBase: CN_CPI_BASE_WEIGHTS.weightBase,
  source: CN_CPI_BASE_WEIGHTS.source,
  sourceUrl: CN_CPI_BASE_WEIGHTS.sourceUrl,
} as const;
