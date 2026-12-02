/** BEA NIPA 1.1.5 nominal levels and 1.1.2 real-growth contributions. */
export const US_GDP_EXPENDITURE_PACKAGE = "us.bea.gdp";
export const US_GDP_EXPENDITURE_SERIES = [
  { fredId: "PCEC", name: "个人消费支出（名义，季调折年）", component: "C", kind: "nominal", start: "1947-01-01" },
  { fredId: "GPDI", name: "私人国内投资总额（名义，季调折年）", component: "I", kind: "nominal", start: "1947-01-01" },
  { fredId: "GCE", name: "政府消费支出与总投资（名义，季调折年）", component: "G", kind: "nominal", start: "1947-01-01" },
  { fredId: "NETEXP", name: "货物与服务净出口（名义，季调折年）", component: "NX", kind: "nominal", start: "1947-01-01" },
  { fredId: "DPCERY2Q224SBEA", name: "个人消费对实际GDP增长拉动（季调折年）", component: "C", kind: "contribution", start: "1947-04-01" },
  { fredId: "A006RY2Q224SBEA", name: "私人投资对实际GDP增长拉动（季调折年）", component: "I", kind: "contribution", start: "1947-04-01" },
  { fredId: "A822RY2Q224SBEA", name: "政府支出对实际GDP增长拉动（季调折年）", component: "G", kind: "contribution", start: "1947-04-01" },
  { fredId: "A019RY2Q224SBEA", name: "净出口对实际GDP增长拉动（季调折年）", component: "NX", kind: "contribution", start: "1947-04-01" },
].map(row => ({ ...row, code: `sched_fred_${row.fredId}`, unit: row.kind === "nominal" ? "十亿美元" : "百分点",
  group: row.kind === "nominal" ? "GDP：支出法名义金额" : "GDP：实际增长拉动" }));
export const US_GDP_EXPENDITURE_IDS = US_GDP_EXPENDITURE_SERIES.map(row => row.fredId);
/** Existing totals must use the same revision vintage as the new components. */
export const US_GDP_EXPENDITURE_REFERENCES = [
  { fredId: "GDP", start: "1947-01-01" },
  { fredId: "A191RL1Q225SBEA", start: "1947-04-01" },
];

export function gdpExpenditureDefinition(row: typeof US_GDP_EXPENDITURE_SERIES[number]): string {
  const scope = row.component === "I" ? "私人投资包含非住宅固定投资、住宅固定投资及私人库存变动。"
    : row.component === "G" ? "包括联邦及州和地方政府消费与总投资；不等于财政总支出、转移支付或赤字。"
    : row.component === "NX" ? "货物与服务出口减进口，保留负值。" : "居民与为居民服务的非营利机构个人消费支出。";
  return scope + (row.kind === "nominal"
    ? "当期价格、季调折年金额；仅可与同季度同口径名义GDP计算结构占比，不使用链价金额相除。"
    : "BEA直接公布的对实际GDP环比折年增长的贡献，单位为百分点；不是分项自身增速或贡献率。不可再次同比或折年。");
}
