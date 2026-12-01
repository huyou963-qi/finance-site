import type { MacroSeriesChartType } from "@/lib/macroChartOption";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG } from "@/lib/macroChartOption";
import type {
  MacroChartTemplate,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
} from "@/lib/data/macroPresetTemplates";

export type CnConsumptionSeriesDef = {
  virtualKey: string;
  displayName: string;
  panel: number;
  axis: "left" | "right";
  chartType: MacroSeriesChartType;
  color: string;
  calc: MacroSeriesCalcConfig;
};

const NONE_KEEP: MacroSeriesCalcConfig = {
  op: "none",
  frequency: "keep",
  unit: "keep",
  resampleMethod: "end",
};

function mds(code: string): string {
  return `mds:${code}`;
}

const FOLDER_ID = "folder-builtin-cn-consumption";

/** ① 消费 · 支出结构与景气 */
export const CN_CONSUMPTION_SPENDING_SERIES: readonly CnConsumptionSeriesDef[] = [
  {
    virtualKey: mds("nbs_cn_retail_g_yoy"),
    displayName: "商品零售同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_c_yoy"),
    displayName: "餐饮收入同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_u_yoy"),
    displayName: "城镇社零同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_r_yoy"),
    displayName: "乡村社零同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_alg_yoy"),
    displayName: "限上商品零售同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_alc_yoy"),
    displayName: "限上餐饮收入同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_goods_5615be12_yoy"),
    displayName: "限上汽车类同比",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_retail_goods_4bc87791_yoy"),
    displayName: "限上家电类同比",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
];

/** ② 消费 · 支付能力与信用代理 */
export const CN_CONSUMPTION_CAPACITY_SERIES: readonly CnConsumptionSeriesDef[] = [
  {
    virtualKey: mds("pbc_cn_household_short_loan_cumulative"),
    displayName: "住户短期贷款累计增加",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("pbc_cn_household_medium_long_loan_cumulative"),
    displayName: "住户中长期贷款累计增加",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("pbc_cn_household_deposit_cumulative"),
    displayName: "住户存款累计增加",
    panel: 2,
    axis: "left",
    chartType: "bar",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_c90d590dd6f930c528"),
    displayName: "新建商品房销售额同比增长",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_2175047f5c92028793"),
    displayName: "个人按揭贷款同比增长",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
];

const SPENDING_SLOT_TITLES: Record<number, string> = {
  0: "商品 vs 餐饮",
  1: "城乡分化",
  2: "限上组织化：商品 vs 餐饮",
  3: "可选耐用品：汽车 vs 家电",
};

const CAPACITY_SLOT_TITLES: Record<number, string> = {
  0: "住户信贷结构：短期 vs 中长期",
  1: "住户存款缓冲",
  2: "地产财富渠道：销售额",
  3: "按揭脉冲",
};

const SPENDING_DESCRIPTION =
  "【第一步 · 支出结构】按商品/餐饮 → 城乡 → 限上组织化 → 汽车/家电，判断消费冷热与结构。社零总项见中国经济 Overview。";

const CAPACITY_DESCRIPTION =
  "【第二步 · 支付能力代理】用住户短/中长期贷、住户存款、商品房销售额与按揭同比观察缓冲与杠杆。这是中国口径代理，不是美国式净财富/偿债比/核销链。";

const SPENDING_INTRO: Record<string, string> = {
  "0": "商品与餐饮同比同向下探=全面走弱；餐饮明显好于商品=商品承压、服务性餐饮相对抗跌。社零总项见经济 Overview。",
  "1": "城镇弱于乡村或反之，提示区域/收入分层；单月季节因素需对照图 1。",
  "2": "限上弱于整体结构时，组织化零售更差；限上餐饮与限上商品剪刀差看企业端景气。",
  "3": "汽车/家电同比领先走弱，常标志可选耐用品收缩；不等同乘用车销量或工业产量。",
};

const CAPACITY_INTRO: Record<string, string> = {
  "0": "短贷偏消费、中长期偏房贷/经营；短贷收缩而中长期仍高，不等于消费信贷改善。累计增加是年内流量，不是余额同比。",
  "1": "住户存款累计增加抬升=预防性储蓄倾向；不是官方储蓄率。",
  "2": "销售额同比转负削弱财富/交易渠道；不是家庭净财富。",
  "3": "按揭同比回升需对照图 1 中长期贷与图 3 销售，避免把政策脉冲写成消费复苏。",
};

function buildTemplate(opts: {
  id: string;
  name: string;
  description: string;
  series: readonly CnConsumptionSeriesDef[];
  slotTitles: Record<number, string>;
  chartIntroNotes: Record<string, string>;
}): MacroChartTemplate {
  const selectedKeys = opts.series.map((row) => row.virtualKey);
  const slotAssignment: Record<string, number | null> = {};
  const seriesVisualMap: MacroChartTemplate["seriesVisualMap"] = {};
  const seriesCalcConfigMap: MacroSeriesCalcConfigMap = {};

  for (const row of opts.series) {
    slotAssignment[row.virtualKey] = row.panel - 1;
    seriesVisualMap[row.virtualKey] = {
      axis: row.axis,
      chartType: row.chartType,
      color: row.color,
      showEndLabel: true,
    };
    seriesCalcConfigMap[row.virtualKey] = row.calc;
  }

  return {
    id: opts.id,
    name: opts.name,
    description: opts.description,
    chartIntroNotes: opts.chartIntroNotes,
    selectedKeys,
    layoutMode: 4,
    slotAssignment,
    seriesVisualMap,
    seriesCalcConfigMap,
    derivedCalcs: [],
    displayConfig: {
      ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
      legendPosition: "bottom",
      xLabelRotate: 24,
      xLabelFontSize: 10,
      yLabelFontSize: 10,
      lineWidth: 1.6,
      barMaxWidth: 14,
      showSymbols: false,
      lineSmooth: false,
      slotTitles: opts.slotTitles,
    },
    createdAtIso: "2026-12-01T00:00:00.000Z",
    builtIn: true,
    folderId: FOLDER_ID,
  };
}

export const BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE = buildTemplate({
  id: "builtin-cn-consumption-spending",
  name: "消费 · 支出结构与景气",
  description: SPENDING_DESCRIPTION,
  series: CN_CONSUMPTION_SPENDING_SERIES,
  slotTitles: SPENDING_SLOT_TITLES,
  chartIntroNotes: SPENDING_INTRO,
});

export const BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE = buildTemplate({
  id: "builtin-cn-consumption-capacity",
  name: "消费 · 支付能力与信用代理",
  description: CAPACITY_DESCRIPTION,
  series: CN_CONSUMPTION_CAPACITY_SERIES,
  slotTitles: CAPACITY_SLOT_TITLES,
  chartIntroNotes: CAPACITY_INTRO,
});

export const BUILTIN_CN_CONSUMPTION_TEMPLATES: readonly MacroChartTemplate[] = [
  BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE,
];

export const BUILTIN_CN_CONSUMPTION_TEMPLATE_IDS = BUILTIN_CN_CONSUMPTION_TEMPLATES.map(
  (template) => template.id,
);

export const CN_CONSUMPTION_VIRTUAL_KEY_LABELS: ReadonlyMap<string, string> = new Map(
  [...CN_CONSUMPTION_SPENDING_SERIES, ...CN_CONSUMPTION_CAPACITY_SERIES].map((row) => [
    row.virtualKey,
    row.displayName,
  ]),
);
