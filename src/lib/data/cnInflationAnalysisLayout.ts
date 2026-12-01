import type { MacroSeriesChartType } from "@/lib/macroChartOption";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG } from "@/lib/macroChartOption";
import type {
  MacroChartTemplate,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
} from "@/lib/data/macroPresetTemplates";

export type CnInflationSeriesDef = {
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

const FOLDER_ID = "folder-builtin-cn-inflation";

export const CN_INFLATION_OVERVIEW_SERIES: readonly CnInflationSeriesDef[] = [
  {
    virtualKey: mds("nbs_cn_cpi_food_tobacco_yoy"),
    displayName: "食品烟酒及在外餐饮同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_core_yoy"),
    displayName: "不包括食品和能源同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_food_tobacco_mom"),
    displayName: "食品烟酒及在外餐饮环比",
    panel: 2,
    axis: "left",
    chartType: "bar",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_transport_yoy"),
    displayName: "交通通信同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#6ccad1",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_ppi_petroleum_coal_yoy"),
    displayName: "石油、煤炭及其他燃料加工业同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#3e4d83",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_consumer_goods_yoy"),
    displayName: "消费品同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_services_yoy"),
    displayName: "服务同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_residence_yoy"),
    displayName: "居住同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_core_mom"),
    displayName: "不包括食品和能源环比",
    panel: 4,
    axis: "left",
    chartType: "bar",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_cpi_non_food_mom"),
    displayName: "非食品环比",
    panel: 4,
    axis: "left",
    chartType: "bar",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
];

export const CN_INFLATION_PASS_THROUGH_SERIES: readonly CnInflationSeriesDef[] = [
  {
    virtualKey: mds("nbs_cn_ppi_production_materials_yoy"),
    displayName: "生产资料同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_ppi_consumer_materials_yoy"),
    displayName: "生活资料同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_mfg_input_prices"),
    displayName: "制造业PMI：主要原材料购进价格",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_mfg_output_prices"),
    displayName: "制造业PMI：出厂价格",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#6ccad1",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_ppi_oil_gas_mining_yoy"),
    displayName: "石油和天然气开采业同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_ppi_power_heat_yoy"),
    displayName: "电力、热力生产和供应业同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_non_mfg_input_prices"),
    displayName: "非制造业PMI：投入品价格",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_non_mfg_sales_prices"),
    displayName: "非制造业PMI：销售价格",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#6ccad1",
    calc: NONE_KEEP,
  },
];

const OVERVIEW_SLOT_TITLES: Record<number, string> = {
  0: "食品 vs 核心：冲击还是粘性",
  1: "边缘冲击：食品环比与能源代理",
  2: "结构：消费品 / 服务 / 居住",
  3: "发布月动能：核心与非食品环比",
};

const PASS_THROUGH_SLOT_TITLES: Record<number, string> = {
  0: "PPI 结构：生产资料 vs 生活资料",
  1: "景气价格领先：制造业 PMI",
  2: "能源上游：开采与公用事业",
  3: "非制造端价格确认",
};

const OVERVIEW_DESCRIPTION =
  "【第一步 · 通胀诊断】从食品 vs 核心剪刀差进入边缘冲击与商品/服务/居住结构，再用核心与非食品环比确认发布月动能。总水平 CPI/PPI 同比见中国经济 Overview；交通通信是能源代理而非官方「CPI 能源」。";

const PASS_THROUGH_DESCRIPTION =
  "【第二步 · 上游传导】从 PPI 生产资料/生活资料进入制造业 PMI 价格，再交叉验证能源上游与非制造端价格是否同向。PMI 价格是扩散指数（50 荣枯），不是同比。";

const OVERVIEW_INTRO: Record<string, string> = {
  "0": "食品烟酒同比明显高于核心，说明 Headline 波动多由食品主导；两者同向上/下才更接近广泛价格压力。总项同比见经济 Overview。食品烟酒含在外餐饮与烟酒，不是纯食品篮子。",
  "1": "食品环比单月脉冲后回落，冲击偏短暂；若交通通信与石油煤炭加工同比同向上，能源侧在强化边缘压力——交通通信含通信，不能写成 CPI 能源。",
  "2": "消费品、服务与居住同比分化时，粘性落在偏强的一段；居住是 CPI 居住类，不是 OER，也不是 70 城房价。",
  "3": "核心与非食品环比连续偏弱，确认下行动能；单月反弹需结合图 1–2，避免把基数或季节因素写成趋势反转。",
};

const PASS_THROUGH_INTRO: Record<string, string> = {
  "0": "生产资料深负而生活资料企稳，上游通缩尚未充分传到生活侧；两者同向下探才更接近广泛工业通缩。",
  "1": "投入价格领先出厂价格；两者持续低于 50，预示出厂与中游价格仍承压。扩散指数不是同比增速。",
  "2": "油气开采与电力热力同比同向，支持能源链上游压力；与总览图 2 的炼化/交通通信对照，判断是否传到居民端。",
  "3": "非制造投入与销售价格同步回升，服务/建筑端价格改善；若制造端回升而非制造仍弱，传导偏局部。",
};

function buildTemplate(opts: {
  id: string;
  name: string;
  description: string;
  series: readonly CnInflationSeriesDef[];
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

export const BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE = buildTemplate({
  id: "builtin-cn-inflation-overview",
  name: "通胀诊断 · 总览",
  description: OVERVIEW_DESCRIPTION,
  series: CN_INFLATION_OVERVIEW_SERIES,
  slotTitles: OVERVIEW_SLOT_TITLES,
  chartIntroNotes: OVERVIEW_INTRO,
});

export const BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE = buildTemplate({
  id: "builtin-cn-inflation-pass-through",
  name: "通胀传导 · 上游与景气价格",
  description: PASS_THROUGH_DESCRIPTION,
  series: CN_INFLATION_PASS_THROUGH_SERIES,
  slotTitles: PASS_THROUGH_SLOT_TITLES,
  chartIntroNotes: PASS_THROUGH_INTRO,
});

const SUBITEMS_DESCRIPTION =
  "【第三步 · 分项环比矩阵】按总项、八大类、非食品/消费品/服务与核心，展示近月官方环比、结束月同比与 2025 基期定基权数，用于快速定位当月驱动。环比未季调；结构项无官方权数处留空。";

const SUBITEMS_INTRO: Record<string, string> = {
  "0": "红涨绿跌的官方环比矩阵 + 结束月同比 + 基期权数。对照总览模板判断是食品烟酒、交通通信还是核心/服务在推升或拖累。猪肉等更细项暂无全历史价格序列，不在本表展开。",
};

/** 模板 ③：中国 CPI 分项 · 环比矩阵（自取数表格，selectedKeys 为空） */
export const BUILTIN_CN_INFLATION_SUBITEMS_TEMPLATE: MacroChartTemplate = {
  id: "builtin-cn-inflation-subitems",
  name: "CPI 分项 · 环比矩阵",
  description: SUBITEMS_DESCRIPTION,
  chartIntroNotes: SUBITEMS_INTRO,
  selectedKeys: [],
  layoutMode: 1,
  slotAssignment: {},
  seriesVisualMap: {},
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
    slotModes: { 0: "cnCpiMomMatrix" },
    slotTitles: { 0: "中国 CPI 分项环比" },
    slotShowTitles: { 0: true },
  },
  createdAtIso: "2026-12-01T00:00:00.000Z",
  builtIn: true,
  folderId: FOLDER_ID,
};

export const BUILTIN_CN_INFLATION_TEMPLATES: readonly MacroChartTemplate[] = [
  BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE,
  BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE,
  BUILTIN_CN_INFLATION_SUBITEMS_TEMPLATE,
];

export const BUILTIN_CN_INFLATION_TEMPLATE_IDS = BUILTIN_CN_INFLATION_TEMPLATES.map(
  (template) => template.id,
);

export const CN_INFLATION_VIRTUAL_KEY_LABELS: ReadonlyMap<string, string> = new Map(
  [...CN_INFLATION_OVERVIEW_SERIES, ...CN_INFLATION_PASS_THROUGH_SERIES].map((row) => [
    row.virtualKey,
    row.displayName,
  ]),
);
