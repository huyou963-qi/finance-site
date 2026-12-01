import type { MacroSeriesChartType } from "@/lib/macroChartOption";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG } from "@/lib/macroChartOption";
import type {
  MacroChartTemplate,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
} from "@/lib/data/macroPresetTemplates";

/**
 * 中国住房与地产 — 内置双模板
 *
 * Spec: docs/specs/cn-housing.spec.md
 * 数据：全部复用 nbs-realestate（开发销售 + 70 城）；资金短键与消费/Overview 占用键互斥。
 */

export type CnHousingSeriesDef = {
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

const FOLDER_ID = "folder-builtin-cn-housing";

/** ① 住房 · 供需与景气（量端） */
export const CN_HOUSING_ACTIVITY_SERIES: readonly CnHousingSeriesDef[] = [
  {
    virtualKey: mds("nbs_cn_realestate_4dc0aeb5a790ea08ca"),
    displayName: "住宅新开工面积同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_a1ba414f7791c26d94"),
    displayName: "住宅施工面积同比",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_a4edc57797d2680480"),
    displayName: "住宅销售面积同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_9264d2cceb3056ef45"),
    displayName: "住宅销售额同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_6058afa5cc3612a07b"),
    displayName: "住宅待售面积同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_7f419caf6f9beaef30"),
    displayName: "住宅竣工面积同比",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#3e4d83",
    calc: NONE_KEEP,
  },
];

/** ② 住房 · 价格与资金（价端） */
export const CN_HOUSING_PRICE_FINANCE_SERIES: readonly CnHousingSeriesDef[] = [
  {
    virtualKey: mds("nbs_cn_realestate_b576ba2d58e8f37874"),
    displayName: "北京新建同比指数",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_c910eedcf7b84bd059"),
    displayName: "北京二手同比指数",
    panel: 1,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_04e78911a849a3da50"),
    displayName: "定金及预收款同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#ef6461",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_a45630c8784d41ee0f"),
    displayName: "国内贷款同比",
    panel: 2,
    axis: "left",
    chartType: "line",
    color: "#5f76b8",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_b7733224dd5419125b"),
    displayName: "本年到位资金同比",
    panel: 3,
    axis: "left",
    chartType: "line",
    color: "#d89b4e",
    calc: NONE_KEEP,
  },
  {
    virtualKey: mds("nbs_cn_realestate_eb2e9f0a2dee8affeb"),
    displayName: "自筹资金同比",
    panel: 4,
    axis: "left",
    chartType: "line",
    color: "#3e4d83",
    calc: NONE_KEEP,
  },
];

const ACTIVITY_SLOT_TITLES: Record<number, string> = {
  0: "L1 领先：新开工 vs 施工",
  1: "L2 销售：面积与金额",
  2: "L3 库存：待售面积",
  3: "L4 交付：竣工面积",
};

const PRICE_FINANCE_SLOT_TITLES: Record<number, string> = {
  0: "L5 房价：北京新房 vs 二手",
  1: "L6 资金：定金 vs 国内贷款",
  2: "L7 到位资金总闸",
  3: "L8 结构：自筹资金",
};

const ACTIVITY_DESCRIPTION =
  "【第一步 · 量端】按新开工/施工 → 住宅销售面积与金额 → 待售 → 竣工，判断供需周期。开发投资见经济 Overview；销售额总项与按揭见消费专题。";

const PRICE_FINANCE_DESCRIPTION =
  "【第二步 · 价与资金】北京新房/二手指数 → 定金与国内贷款 → 到位资金总闸 → 自筹。指数减 100≈涨跌幅%；LPR 见金融条件模板。";

const ACTIVITY_INTRO: Record<string, string> = {
  "0": "新开工领先销售与投资；施工仍高而开工转负=在建去化、新项目收缩。中国无建筑许可，用开工/施工对照美国许可/开工。",
  "1": "面积同比看成交量，金额同比含均价；金额好于面积=均价支撑或结构上移。总项销售额见消费专题。",
  "2": "待售同比抬升=库存压力，不是去化月数；需对照图 2 销售。",
  "3": "竣工滞后开工；竣工高位而销售弱=交付压力。",
};

const PRICE_FINANCE_INTRO: Record<string, string> = {
  "0": "北京新建 vs 二手：二手更市场化；新房受项目与政策影响。指数为上年同月=100，减 100≈同比涨跌幅，不是全国房价。",
  "1": "定金预收款回暖常领先销售改善；国内贷款回升看银行对开发贷态度——不是居民按揭利率（按揭见消费专题，LPR 见金融模板）。",
  "2": "到位资金总项是开发商现金流总闸；与图 1 价格、① 销售同向才更可信。",
  "3": "自筹同比走弱而定金仍弱=资金链更紧；交叉引用金融模板 LPR 与消费专题按揭/中长贷。",
};

function buildTemplate(opts: {
  id: string;
  name: string;
  description: string;
  series: readonly CnHousingSeriesDef[];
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

export const BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE = buildTemplate({
  id: "builtin-cn-housing-activity",
  name: "住房 · 供需与景气",
  description: ACTIVITY_DESCRIPTION,
  series: CN_HOUSING_ACTIVITY_SERIES,
  slotTitles: ACTIVITY_SLOT_TITLES,
  chartIntroNotes: ACTIVITY_INTRO,
});

export const BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE = buildTemplate({
  id: "builtin-cn-housing-price-finance",
  name: "住房 · 价格与资金",
  description: PRICE_FINANCE_DESCRIPTION,
  series: CN_HOUSING_PRICE_FINANCE_SERIES,
  slotTitles: PRICE_FINANCE_SLOT_TITLES,
  chartIntroNotes: PRICE_FINANCE_INTRO,
});

export const BUILTIN_CN_HOUSING_TEMPLATES: readonly MacroChartTemplate[] = [
  BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE,
];

export const BUILTIN_CN_HOUSING_TEMPLATE_IDS = BUILTIN_CN_HOUSING_TEMPLATES.map(
  (template) => template.id,
);

export const CN_HOUSING_VIRTUAL_KEY_LABELS: ReadonlyMap<string, string> = new Map(
  [...CN_HOUSING_ACTIVITY_SERIES, ...CN_HOUSING_PRICE_FINANCE_SERIES].map((row) => [
    row.virtualKey,
    row.displayName,
  ]),
);
