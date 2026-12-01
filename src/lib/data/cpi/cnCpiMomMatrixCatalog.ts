/**
 * 中国 CPI 分项环比矩阵行定义（对齐美国 BLS Table A 风格表格）。
 *
 * 数据全部复用已入库的国家统计局官方序列：
 * - 环比：`nbs_cn_cpi_*_mom`（上月=100 派生的官方环比，未季调）
 * - 同比：`nbs_cn_cpi_*_yoy`
 *
 * 不做猪肉等月报细项：官方全历史可回填仅覆盖总项、核心、八大类与消费品/服务等结构项。
 * 不展示权重列：国内无与 BLS relative importance 对等的、可稳定入库的分项权重序列。
 *
 * 注意：本文件会被客户端组件导入，不得引用 scheduler / undici 等 Node-only 模块；
 * code 拼装规则与 `nbsCpi/catalog.ts` 的 `nbsCpiCode` 保持一致。
 */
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

/** 表格自取数所需的全部 mds key（mom + yoy） */
export const CN_CPI_MOM_MATRIX_SERIES_KEYS: readonly string[] = CN_CPI_MOM_MATRIX_ROWS.flatMap(
  (row) => [cnCpiMomKey(row.component), cnCpiYoyKey(row.component)],
);
