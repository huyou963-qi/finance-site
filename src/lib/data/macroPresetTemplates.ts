import type { MacroSlotAssignment } from "@/lib/macroPartition";
import type { MacroSelectedListItem } from "@/lib/macroSelectedList";
import type {
  MacroChartDisplayConfig,
  MacroSeriesChartType,
  MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG } from "@/lib/macroChartOption";
import {
  CHINA_OVERVIEW_BY_CODE,
  CHINA_OVERVIEW_SERIES,
  chinaOverviewCodeFromMdsKey,
  chinaOverviewMdsKey,
} from "@/lib/data/chinaOverviewLayout";
import {
  JAPAN_OVERVIEW_BY_CODE,
  JAPAN_OVERVIEW_CHART_SERIES,
  japanOverviewCodeFromMdsKey,
  japanOverviewMdsKey,
} from "@/lib/data/japanOverviewLayout";
import {
  US_OVERVIEW_BY_CODE,
  US_OVERVIEW_SERIES,
  usOverviewCodeFromMdsKey,
  usOverviewMdsKey,
} from "@/lib/data/usOverviewLayout";
import {
  US_OVERVIEW_STANDARD_BY_KEY,
  US_OVERVIEW_STANDARD_DERIVED,
  US_OVERVIEW_STANDARD_SERIES,
} from "@/lib/data/usOverviewStandardSeries";
import {
  JAPAN_OVERVIEW_STANDARD_BY_KEY,
  JAPAN_OVERVIEW_STANDARD_DERIVED,
  JAPAN_OVERVIEW_STANDARD_SERIES,
} from "@/lib/data/japanOverviewStandardSeries";
import { unifiedKeyInAllowlist } from "@/lib/data/fredCatalog";
import {
  GOLD_ANALYSIS_SERIES,
  GOLD_ANALYSIS_TEMPLATE_EXTRAS,
  goldAnalysisMdsKey,
} from "@/lib/data/goldAnalysisLayout";
import {
  BUILTIN_US_CPI_DRIVERS_TEMPLATE,
  BUILTIN_US_CPI_OVERVIEW_TEMPLATE,
  BUILTIN_US_CPI_SUBITEMS_TEMPLATE,
  BUILTIN_US_CPI_TEMPLATE_IDS,
  BUILTIN_US_CPI_TEMPLATES,
} from "@/lib/data/cpiAnalysisLayout";
import {
  BUILTIN_US_LABOR_DRIVERS_TEMPLATE,
  BUILTIN_US_LABOR_OVERVIEW_TEMPLATE,
  BUILTIN_US_LABOR_TEMPLATE_IDS,
  BUILTIN_US_LABOR_TEMPLATES,
} from "@/lib/data/laborAnalysisLayout";
import {
  BUILTIN_US_FISCAL_HIGHFREQ_TEMPLATE,
  BUILTIN_US_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_US_FISCAL_STRUCTURE_TEMPLATE,
  BUILTIN_US_FISCAL_TEMPLATE_IDS,
  BUILTIN_US_FISCAL_TEMPLATES,
} from "@/lib/data/fiscalAnalysisLayout";
import {
  BUILTIN_US_ECON_DEMAND_TEMPLATE,
  BUILTIN_US_ECON_OVERVIEW_TEMPLATE,
  BUILTIN_US_ECON_TEMPLATE_IDS,
  BUILTIN_US_ECON_TEMPLATES,
} from "@/lib/data/overviewAnalysisLayout";
import {
  BUILTIN_US_MONETARY_CONDITIONS_TEMPLATE,
  BUILTIN_US_MONETARY_OVERVIEW_TEMPLATE,
  BUILTIN_US_MONETARY_TEMPLATE_IDS,
  BUILTIN_US_MONETARY_TEMPLATES,
} from "@/lib/data/monetaryAnalysisLayout";
import {
  BUILTIN_US_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_US_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_US_HOUSING_TEMPLATE_IDS,
  BUILTIN_US_HOUSING_TEMPLATES,
} from "@/lib/data/housingAnalysisLayout";
import {
  BUILTIN_US_CYCLE_RISK_SIGNALS_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_MOMENTUM_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_TEMPLATE_IDS,
  BUILTIN_US_CYCLE_RISK_TEMPLATES,
} from "@/lib/data/cycleRiskAnalysisLayout";
import {
  BUILTIN_US_REGIME_TEMPLATE,
} from "@/lib/data/regimeAnalysisLayout";
import {
  BUILTIN_US_CONSUMER_BALANCE_SPENDING_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_SHEET_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_TEMPLATE_IDS,
  BUILTIN_US_CONSUMER_BALANCE_TEMPLATES,
} from "@/lib/data/consumerBalanceAnalysisLayout";
import {
  BUILTIN_US_EXTERNAL_DOLLAR_OVERVIEW_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_BALANCE_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_TEMPLATE_IDS,
  BUILTIN_US_EXTERNAL_DOLLAR_TEMPLATES,
} from "@/lib/data/externalDollarAnalysisLayout";
import {
  BUILTIN_US_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
  BUILTIN_US_BALANCE_OF_PAYMENTS_TEMPLATE_IDS,
  BUILTIN_US_BALANCE_OF_PAYMENTS_TEMPLATES,
} from "@/lib/data/usBalanceOfPaymentsAnalysisLayout";
import {
  BUILTIN_US_INDUSTRY_INVENTORY_ORDERS_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_CYCLE_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_TEMPLATE_IDS,
  BUILTIN_US_INDUSTRY_INVENTORY_TEMPLATES,
} from "@/lib/data/industryInventoryAnalysisLayout";
import {
  BUILTIN_US_OIL_DIESEL_TEMPLATE,
  BUILTIN_US_OIL_DIESEL_TEMPLATE_IDS,
  BUILTIN_US_OIL_DIESEL_TEMPLATES,
} from "@/lib/data/oilDieselAnalysisLayout";
import {
  BUILTIN_CN_FISCAL_EXPENDITURE_TEMPLATE,
  BUILTIN_CN_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_CN_FISCAL_REVENUE_TEMPLATE,
  BUILTIN_CN_FISCAL_TEMPLATE_IDS,
  BUILTIN_CN_FISCAL_TEMPLATES,
} from "@/lib/data/cnFiscalAnalysisLayout";
import {
  BUILTIN_CN_FINANCIAL_LIQUIDITY_CREDIT_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_FUNDING_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_TEMPLATE_IDS,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_TEMPLATES,
} from "@/lib/data/cnFinancialLiquidityAnalysisLayout";
import {
  BUILTIN_CN_ECONOMY_OVERVIEW_GROWTH_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_POLICY_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_TEMPLATE_IDS,
  BUILTIN_CN_ECONOMY_OVERVIEW_TEMPLATES,
} from "@/lib/data/cnEconomyOverviewAnalysisLayout";
import {
  BUILTIN_CN_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
  BUILTIN_CN_BALANCE_OF_PAYMENTS_TEMPLATE_IDS,
  BUILTIN_CN_BALANCE_OF_PAYMENTS_TEMPLATES,
} from "@/lib/data/cnBalanceOfPaymentsAnalysisLayout";
import {
  BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE,
  BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE,
  BUILTIN_CN_INFLATION_SUBITEMS_TEMPLATE,
  BUILTIN_CN_INFLATION_TEMPLATE_IDS,
  BUILTIN_CN_INFLATION_TEMPLATES,
} from "@/lib/data/cnInflationAnalysisLayout";
import {
  BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_TEMPLATE_IDS,
  BUILTIN_CN_CONSUMPTION_TEMPLATES,
} from "@/lib/data/cnConsumptionAnalysisLayout";
import {
  BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_CN_HOUSING_TEMPLATE_IDS,
  BUILTIN_CN_HOUSING_TEMPLATES,
} from "@/lib/data/cnHousingAnalysisLayout";

export {
  BUILTIN_US_CPI_DRIVERS_TEMPLATE,
  BUILTIN_US_CPI_OVERVIEW_TEMPLATE,
  BUILTIN_US_CPI_SUBITEMS_TEMPLATE,
  BUILTIN_US_CPI_TEMPLATES,
  BUILTIN_US_ECON_DEMAND_TEMPLATE,
  BUILTIN_US_ECON_OVERVIEW_TEMPLATE,
  BUILTIN_US_ECON_TEMPLATES,
  BUILTIN_US_FISCAL_HIGHFREQ_TEMPLATE,
  BUILTIN_US_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_US_FISCAL_STRUCTURE_TEMPLATE,
  BUILTIN_US_FISCAL_TEMPLATES,
  BUILTIN_US_LABOR_DRIVERS_TEMPLATE,
  BUILTIN_US_LABOR_OVERVIEW_TEMPLATE,
  BUILTIN_US_LABOR_TEMPLATES,
  BUILTIN_US_MONETARY_CONDITIONS_TEMPLATE,
  BUILTIN_US_MONETARY_OVERVIEW_TEMPLATE,
  BUILTIN_US_MONETARY_TEMPLATES,
  BUILTIN_US_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_US_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_US_HOUSING_TEMPLATES,
  BUILTIN_US_CYCLE_RISK_SIGNALS_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_MOMENTUM_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_TEMPLATES,
  BUILTIN_US_REGIME_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_SPENDING_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_SHEET_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_TEMPLATES,
  BUILTIN_US_EXTERNAL_DOLLAR_OVERVIEW_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_BALANCE_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_TEMPLATES,
  BUILTIN_US_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
  BUILTIN_US_BALANCE_OF_PAYMENTS_TEMPLATES,
  BUILTIN_US_INDUSTRY_INVENTORY_ORDERS_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_CYCLE_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_TEMPLATES,
  BUILTIN_US_OIL_DIESEL_TEMPLATE,
  BUILTIN_US_OIL_DIESEL_TEMPLATES,
  BUILTIN_CN_FISCAL_EXPENDITURE_TEMPLATE,
  BUILTIN_CN_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_CN_FISCAL_REVENUE_TEMPLATE,
  BUILTIN_CN_FISCAL_TEMPLATES,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_CREDIT_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_FUNDING_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_TEMPLATES,
  BUILTIN_CN_ECONOMY_OVERVIEW_GROWTH_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_POLICY_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_TEMPLATES,
  BUILTIN_CN_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
  BUILTIN_CN_BALANCE_OF_PAYMENTS_TEMPLATES,
  BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE,
  BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE,
  BUILTIN_CN_INFLATION_SUBITEMS_TEMPLATE,
  BUILTIN_CN_INFLATION_TEMPLATES,
  BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_TEMPLATES,
  BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_CN_HOUSING_TEMPLATES,
};

export type MacroChartTemplate = {
  id: string;
  name: string;
  description?: string;
  /** 模板介绍正文：自由撰写「模板中各个图怎么看」，支持多段落 */
  introText?: string;
  /** 单一富文本模板介绍；旧模板回退到 description + introText。 */
  introHtml?: string;
  /** 各指标解读说明（indicatorKey → 文本） */
  indicatorIntroNotes?: Record<string, string>;
  /** 各图位解读说明（slotIndex 字符串 "0"… → 文本；与 displayConfig.slotTitles 对应） */
  chartIntroNotes?: Record<string, string>;
  selectedKeys: string[];
  /** 已选指标列表（含分割线），顺序即展示与提取顺序 */
  selectedListItems?: MacroSelectedListItem[];
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  slotAssignment: MacroSlotAssignment;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  displayConfig?: MacroChartDisplayConfig;
  seriesCalcConfigMap?: MacroSeriesCalcConfigMap;
  derivedCalcs?: MacroDerivedCalc[];
  createdAtIso: string;
  builtIn?: boolean;
  /** 用户模板所属文件夹；系统模板文件夹与归类存于 SystemMacroChartPrefs */
  folderId?: string | null;
};

export type MacroTemplateFolderScope = "builtin" | "user";

export type MacroTemplateFolder = {
  id: string;
  name: string;
  scope: MacroTemplateFolderScope;
};

export type MacroSeriesCalcOp = "none" | "pctChange" | "yoy" | "diff" | "cumsum" | "logReturn";
export type MacroFrequencyAdjust = "keep" | "month" | "quarter" | "year";
export type MacroUnitAdjust = "keep" | "x0.01" | "x100";
export type MacroResampleMethod = "avg" | "start" | "end" | "sum" | "min" | "max";
export type MacroMissingValueMethod = "none" | "forward" | "backward" | "linear";

export type MacroSeriesCalcStep =
  | {
      id: string;
      type: "resample";
      frequency: Exclude<MacroFrequencyAdjust, "keep">;
      method: MacroResampleMethod;
    }
  | {
      id: string;
      type: "transform";
      op: Exclude<MacroSeriesCalcOp, "none">;
    }
  | {
      id: string;
      type: "rollingMean";
      window: number;
      minPeriods: number;
    }
  | {
      id: string;
      type: "zScore";
      window: number;
      minPeriods: number;
      sample: boolean;
    }
  | {
      id: string;
      type: "rollingQuantile";
      window: number;
      minPeriods: number;
      /** 0–1，例如 0.5 为滚动中位数。 */
      quantile: number;
    }
  | {
      id: string;
      type: "outlier";
      /** winsorize/null 的 lower/upper 为分位数；clip 为数值阈值。 */
      method: "winsorize" | "null" | "clip";
      lower: number;
      upper: number;
    }
  | {
      id: string;
      type: "volatility";
      input: "diff" | "pctChange" | "logReturn";
      window: number;
      minPeriods: number;
      sample: boolean;
      annualize: boolean;
      periodsPerYear: number;
    }
  | {
      id: string;
      type: "fill";
      method: Exclude<MacroMissingValueMethod, "none">;
      maxGap: number;
    }
  | {
      id: string;
      type: "scale";
      factor: number;
      unitLabel?: string;
    };

export type MacroSeriesCalcConfig = {
  op: MacroSeriesCalcOp;
  frequency: MacroFrequencyAdjust;
  unit: MacroUnitAdjust;
  resampleMethod: MacroResampleMethod;
  /** 模板显示层的最终数值缩放，不写回数据库。 */
  scale?: number;
  /** 缩放后展示单位；例如千桶乘 0.001 后标为百万桶。 */
  unitLabel?: string;
  /** 原始观测点上的向后移动平均；窗口不足时输出空值。 */
  rollingWindow?: number;
  /** v2 可排序运算链；存在时按数组顺序执行，旧字段继续兼容历史模板。 */
  steps?: MacroSeriesCalcStep[];
};

export type MacroSeriesCalcConfigMap = Record<string, MacroSeriesCalcConfig>;

export type MacroDerivedCalcOp = "add" | "sub" | "mul" | "div" | "ratio" | "spread";

export type MacroFormulaInput = {
  key: string;
  alias: string;
  resampleMethod: MacroResampleMethod;
  fillMethod: MacroMissingValueMethod;
  maxGap: number;
};

export type MacroAdvancedDerivedConfig = {
  version: 2;
  kind: "formula" | "correlation" | "regression";
  inputs: MacroFormulaInput[];
  alignment: {
    frequency: MacroFrequencyAdjust;
    join: "inner" | "union" | "left";
  };
  /** 安全公式 DSL，仅允许指标别名、数字、白名单函数与算术运算。 */
  formula?: string;
  correlation?: {
    /** 旧配置无 metric 时按 correlation 处理。 */
    metric?: "correlation" | "covariance" | "beta";
    method: "pearson" | "spearman";
    input: "level" | "diff" | "pctChange" | "logReturn" | "yoy";
    window: number;
    minPeriods: number;
    lag: number;
    sample?: boolean;
  };
  regression?: {
    /** A 为因变量，B–H 为解释变量；coefficient 输出 B 的系数。 */
    output: "coefficient" | "intercept" | "rSquared" | "fitted" | "residual";
    input: "level" | "diff" | "pctChange" | "logReturn" | "yoy";
    window: number;
    minPeriods: number;
    lag: number;
    includeIntercept: boolean;
  };
};

export type MacroDerivedCalc = {
  id: string;
  leftKey: string;
  rightKey: string;
  op: MacroDerivedCalcOp;
  name: string;
  /** 二元运算前分别缩放左右输入；例如成品油美元/加仑乘 42 后再减原油美元/桶。 */
  leftScale?: number;
  rightScale?: number;
  /** 对二元运算结果做最终缩放，例如比例转百分数时使用 100。 */
  scale?: number;
  /** 对二元结果按同一日历期执行同比；缺少上年同期时保留空值。 */
  postOp?: "yoy";
  /** 仅作为后续派生的中间节点，不进入图表与已选指标列表。 */
  hidden?: boolean;
  /** 暂停计算但保留定义，依赖它的下游运算也不会产出。 */
  disabled?: boolean;
  /** 用户确认或引擎推断的输出单位，仅用于展示与公式单位检查。 */
  unitLabel?: string;
  /** 单指标运算链；输入原序列保持不变，结果以新的派生指标保存。 */
  single?: {
    inputKey: string;
    steps: MacroSeriesCalcStep[];
  };
  /** v2 多指标公式/相关性定义；旧 left/right/op 字段保留作兼容与回退。 */
  advanced?: MacroAdvancedDerivedConfig;
};

/** 代码内置系统模板文件夹（DB 无配置时合并） */
export const DEFAULT_BUILTIN_TEMPLATE_FOLDERS: MacroTemplateFolder[] = [
  { id: "folder-builtin-us-economy", name: "美国经济 Overview", scope: "builtin" },
  { id: "folder-builtin-us-cpi", name: "美国通胀分析", scope: "builtin" },
  { id: "folder-builtin-us-labor", name: "美国就业市场", scope: "builtin" },
  { id: "folder-builtin-us-fiscal", name: "美国财政分析", scope: "builtin" },
  { id: "folder-builtin-us-monetary", name: "美国货币政策与金融条件", scope: "builtin" },
  { id: "folder-builtin-us-housing", name: "美国住房与地产", scope: "builtin" },
  { id: "folder-builtin-us-cycle-risk", name: "美国增长动能与衰退风险", scope: "builtin" },
  { id: "folder-builtin-us-consumer-balance", name: "美国消费与居民资产负债", scope: "builtin" },
  { id: "folder-builtin-us-external-dollar", name: "美国对外部门与美元", scope: "builtin" },
  {
    id: "folder-builtin-us-balance-of-payments",
    name: "美国国际收支",
    scope: "builtin",
  },
  {
    id: "folder-builtin-us-industry-inventory",
    name: "美国制造业与库存周期",
    scope: "builtin",
  },
  {
    id: "folder-builtin-us-oil-diesel",
    name: "全球原油与成品油",
    scope: "builtin",
  },
  { id: "folder-builtin-cn-fiscal", name: "中国财政分析", scope: "builtin" },
  {
    id: "folder-builtin-cn-financial-liquidity",
    name: "中国金融条件与流动性",
    scope: "builtin",
  },
  {
    id: "folder-builtin-cn-economy-overview",
    name: "中国宏观经济 Overview",
    scope: "builtin",
  },
  {
    id: "folder-builtin-cn-balance-of-payments",
    name: "中国国际收支分析",
    scope: "builtin",
  },
  {
    id: "folder-builtin-cn-inflation",
    name: "中国通胀专题",
    scope: "builtin",
  },
  {
    id: "folder-builtin-cn-consumption",
    name: "中国消费专题",
    scope: "builtin",
  },
  {
    id: "folder-builtin-cn-housing",
    name: "中国住房与地产",
    scope: "builtin",
  },
];

export const DEFAULT_BUILTIN_TEMPLATE_FOLDER_IDS: Record<string, string | null> = {
  "builtin-us-econ-overview": "folder-builtin-us-economy",
  "builtin-us-econ-demand": "folder-builtin-us-economy",
  "builtin-us-cpi-overview": "folder-builtin-us-cpi",
  "builtin-us-cpi-drivers": "folder-builtin-us-cpi",
  "builtin-us-labor-overview": "folder-builtin-us-labor",
  "builtin-us-labor-drivers": "folder-builtin-us-labor",
  "builtin-us-fiscal-overview": "folder-builtin-us-fiscal",
  "builtin-us-fiscal-structure": "folder-builtin-us-fiscal",
  "builtin-us-fiscal-highfreq": "folder-builtin-us-fiscal",
  "builtin-us-monetary-overview": "folder-builtin-us-monetary",
  "builtin-us-monetary-conditions": "folder-builtin-us-monetary",
  "builtin-us-housing-activity": "folder-builtin-us-housing",
  "builtin-us-housing-price-finance": "folder-builtin-us-housing",
  "builtin-us-cycle-risk-signals": "folder-builtin-us-cycle-risk",
  "builtin-us-cycle-risk-momentum": "folder-builtin-us-cycle-risk",
  "builtin-us-macro-regime": "folder-builtin-us-cycle-risk",
  "builtin-us-consumer-balance-spending": "folder-builtin-us-consumer-balance",
  "builtin-us-consumer-balance-balance-sheet": "folder-builtin-us-consumer-balance",
  "builtin-us-external-dollar-overview": "folder-builtin-us-external-dollar",
  "builtin-us-external-dollar-balance": "folder-builtin-us-external-dollar",
  "builtin-us-balance-of-payments-overview": "folder-builtin-us-balance-of-payments",
  "builtin-us-industry-inventory-orders": "folder-builtin-us-industry-inventory",
  "builtin-us-industry-inventory-cycle": "folder-builtin-us-industry-inventory",
  "builtin-us-oil-diesel-monitor": "folder-builtin-us-oil-diesel",
  "builtin-cn-fiscal-overview": "folder-builtin-cn-fiscal",
  "builtin-cn-fiscal-revenue": "folder-builtin-cn-fiscal",
  "builtin-cn-fiscal-expenditure": "folder-builtin-cn-fiscal",
  "builtin-cn-financial-liquidity-funding": "folder-builtin-cn-financial-liquidity",
  "builtin-cn-financial-liquidity-credit": "folder-builtin-cn-financial-liquidity",
  "builtin-cn-economy-overview-growth": "folder-builtin-cn-economy-overview",
  "builtin-cn-economy-overview-policy": "folder-builtin-cn-economy-overview",
  "builtin-cn-balance-of-payments-overview": "folder-builtin-cn-balance-of-payments",
  "builtin-cn-inflation-overview": "folder-builtin-cn-inflation",
  "builtin-cn-inflation-pass-through": "folder-builtin-cn-inflation",
  "builtin-cn-inflation-subitems": "folder-builtin-cn-inflation",
  "builtin-cn-consumption-spending": "folder-builtin-cn-consumption",
  "builtin-cn-consumption-capacity": "folder-builtin-cn-consumption",
  "builtin-cn-housing-activity": "folder-builtin-cn-housing",
  "builtin-cn-housing-price-finance": "folder-builtin-cn-housing",
};

const DEBT_SELECTED_KEYS: string[] = [
  "mds:debtcap_us_leverage_household",
  "mds:debtcap_us_leverage_non_financial_corporate",
  "mds:debtcap_us_leverage_nominal_government",
  "mds:debtcap_us_debt_service_household",
  "mds:debtcap_us_debt_service_private_non_financial",
  "mds:debtcap_us_debt_service_non_financial_corporate",
  "mds:debtcap_jp_leverage_household",
  "mds:debtcap_jp_leverage_non_financial_corporate",
  "mds:debtcap_jp_leverage_nominal_government",
  "mds:debtcap_jp_debt_service_household",
  "mds:debtcap_jp_debt_service_private_non_financial",
  "mds:debtcap_jp_debt_service_non_financial_corporate",
  "mds:debtcap_cn_leverage_household",
  "mds:debtcap_cn_leverage_non_financial_corporate",
  "mds:debtcap_cn_leverage_nominal_government",
  "mds:debtcap_cn_debt_service_private_non_financial",
  "mds:debtcap_de_leverage_household",
  "mds:debtcap_de_leverage_non_financial_corporate",
  "mds:debtcap_de_leverage_nominal_government",
  "mds:debtcap_de_debt_service_household",
  "mds:debtcap_de_debt_service_private_non_financial",
  "mds:debtcap_de_debt_service_non_financial_corporate",
];

function buildDebtSlotAssignment(): MacroSlotAssignment {
  const out: MacroSlotAssignment = {};
  for (const key of DEBT_SELECTED_KEYS) {
    if (key.includes("_us_")) out[key] = 0;
    else if (key.includes("_jp_")) out[key] = 1;
    else if (key.includes("_cn_")) out[key] = 2;
    else if (key.includes("_de_")) out[key] = 3;
    else out[key] = null;
  }
  return out;
}

function buildDebtSeriesVisualMap(): MacroSeriesVisualConfigMap {
  const out: MacroSeriesVisualConfigMap = {};
  for (const key of DEBT_SELECTED_KEYS) {
    if (key.includes("_leverage_")) {
      const color = key.endsWith("_household")
        ? "#f08a8a"
        : key.endsWith("_non_financial_corporate")
          ? "#6e7fb8"
          : "#d9b15c";
      out[key] = {
        axis: "left",
        chartType: "stackBar",
        color,
        showEndLabel: true,
        stackGroup: "debtcap-leverage",
      };
    } else if (key.includes("private_non_financial")) {
      out[key] = {
        axis: "right",
        chartType: "dashedLine",
        color: "#6ccad1",
        showEndLabel: true,
      };
    } else {
      const color = key.endsWith("_household") ? "#f4b165" : "#3e4d83";
      out[key] = {
        axis: "right",
        chartType: "line",
        color,
        showEndLabel: true,
      };
    }
  }
  return out;
}

export const BUILTIN_DEBT_CAPACITY_TEMPLATE: MacroChartTemplate = {
  id: "builtin-debt-capacity-4country",
  name: "四国偿债能力（美日中德）",
  description: "与导入 Excel 对应：杠杆率堆叠柱 + 偿债率右轴折线，四图分国展示。",
  selectedKeys: DEBT_SELECTED_KEYS,
  layoutMode: 4,
  slotAssignment: buildDebtSlotAssignment(),
  seriesVisualMap: buildDebtSeriesVisualMap(),
  displayConfig: {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    legendPosition: "bottom",
    lineWidth: 1.8,
    showSymbols: false,
  },
  createdAtIso: "2026-05-27T00:00:00.000Z",
  builtIn: true,
};

/** 黄金分析模板：金价/美元、利率与通胀、管理基金持仓、COMEX 库存、ETF、全球储备 */
function buildGoldAnalysisSelectedKeys(): string[] {
  return [
    ...GOLD_ANALYSIS_SERIES.map((row) => goldAnalysisMdsKey(row.code)),
    // calc: 键由 derivedCalcs 生成，不进已选指标
    ...GOLD_ANALYSIS_TEMPLATE_EXTRAS.filter((row) => !row.derived).map((row) => row.key),
  ];
}

function buildGoldAnalysisSlotAssignment(): MacroSlotAssignment {
  const out: MacroSlotAssignment = {};
  for (const row of GOLD_ANALYSIS_SERIES) {
    out[goldAnalysisMdsKey(row.code)] = row.panel == null ? null : row.panel - 1;
  }
  for (const row of GOLD_ANALYSIS_TEMPLATE_EXTRAS) {
    out[row.key] = row.panel == null ? null : row.panel - 1;
  }
  return out;
}

function buildGoldAnalysisVisualMap(): MacroSeriesVisualConfigMap {
  const out: MacroSeriesVisualConfigMap = {};
  for (const row of GOLD_ANALYSIS_SERIES) {
    out[goldAnalysisMdsKey(row.code)] = {
      axis: row.axis,
      chartType: row.chartType,
      color: row.color,
      showEndLabel: true,
      ...(row.stackGroup ? { stackGroup: row.stackGroup } : {}),
    };
  }
  for (const row of GOLD_ANALYSIS_TEMPLATE_EXTRAS) {
    out[row.key] = { axis: row.axis, chartType: row.chartType, color: row.color, showEndLabel: true };
  }
  return out;
}

function buildGoldAnalysisCalcConfigMap(): MacroSeriesCalcConfigMap {
  const out: MacroSeriesCalcConfigMap = {};
  for (const row of GOLD_ANALYSIS_TEMPLATE_EXTRAS) {
    if (row.calc) out[row.key] = row.calc;
  }
  return out;
}

export const BUILTIN_GOLD_ANALYSIS_TEMPLATE: MacroChartTemplate = {
  id: "builtin-gold-analysis",
  name: "黄金分析",
  description:
    "由 黄金期货头寸.xlsx 导入的 28 项黄金市场指标：金价/美元、利率与通胀、管理基金持仓、COMEX 库存、黄金 ETF 与全球储备。",
  selectedKeys: buildGoldAnalysisSelectedKeys(),
  layoutMode: 6,
  slotAssignment: buildGoldAnalysisSlotAssignment(),
  seriesVisualMap: buildGoldAnalysisVisualMap(),
  seriesCalcConfigMap: buildGoldAnalysisCalcConfigMap(),
  derivedCalcs: GOLD_ANALYSIS_TEMPLATE_EXTRAS.flatMap((row) => (row.derived ? [row.derived] : [])),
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
    areaOpacity: 0.25,
  },
  createdAtIso: "2026-06-06T00:00:00.000Z",
  builtIn: true,
};

/** 全球 · 期货持仓报告：CFTC 管理基金持仓表（槽位自拉 /api/tools/cot-report，无需指标） */
export const BUILTIN_COT_REPORT_TEMPLATE: MacroChartTemplate = {
  id: "builtin-cftc-cot-report",
  name: "期货持仓报告",
  description:
    "CFTC Disaggregated（期货+期权合并）管理基金持仓：能源/金属/谷物/软商品/畜牧各品种多空、净仓及周变化、净仓走势与一年持仓极值。",
  chartIntroNotes: {
    "0": "净仓 = 管理基金多头 − 空头；Relative to max 为当前净仓在一年区间中的位置，≥85% 偏拥挤做多、≤25% 偏拥挤做空。",
  },
  selectedKeys: [],
  layoutMode: 1,
  slotAssignment: {},
  seriesVisualMap: {},
  displayConfig: {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    slotModes: { 0: "cotReport" },
    slotTitles: { 0: "CFTC 管理基金持仓（Managed Money）" },
    slotShowTitles: { 0: true },
  },
  createdAtIso: "2026-09-22T00:00:00.000Z",
  builtIn: true,
};

export const BUILTIN_US_OVERVIEW_TEMPLATE: MacroChartTemplate = {
  id: "builtin-us-overview",
  name: "US_Overview",
  description:
    "由 US_Overview.xlsx 导入的美国总览图组。点击后自动从数据库读取并按预置样式绘制。",
  selectedKeys: [],
  layoutMode: 6,
  slotAssignment: {},
  seriesVisualMap: {},
  displayConfig: {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    legendPosition: "bottom",
    xLabelRotate: 24,
    xLabelFontSize: 10,
    yLabelFontSize: 10,
    lineWidth: 1.8,
    barMaxWidth: 16,
    showSymbols: false,
    lineSmooth: true,
    areaOpacity: 0.2,
  },
  createdAtIso: "2026-05-27T00:00:00.000Z",
  builtIn: true,
};

export const BUILTIN_CHINA_OVERVIEW_TEMPLATE: MacroChartTemplate = {
  id: "builtin-china-overview",
  name: "China_Overview",
  description:
    "由 China_Overview.xlsx 导入的中国总览图组。点击后自动从数据库读取并按预置样式绘制。",
  selectedKeys: [],
  layoutMode: 6,
  slotAssignment: {},
  seriesVisualMap: {},
  displayConfig: {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    legendPosition: "bottom",
    xLabelRotate: 24,
    xLabelFontSize: 10,
    yLabelFontSize: 10,
    lineWidth: 1.8,
    barMaxWidth: 16,
    showSymbols: false,
    lineSmooth: true,
    areaOpacity: 0.2,
  },
  createdAtIso: "2026-05-31T00:00:00.000Z",
  builtIn: true,
};

export const BUILTIN_JAPAN_OVERVIEW_TEMPLATE: MacroChartTemplate = {
  id: "builtin-japan-overview",
  name: "Japan_Overview",
  description:
    "由 Japan_Overview.xlsx 导入的日本总览图组。点击后自动从数据库读取并按预置样式绘制。",
  selectedKeys: [],
  layoutMode: 6,
  slotAssignment: {},
  seriesVisualMap: {},
  displayConfig: {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    legendPosition: "bottom",
    xLabelRotate: 24,
    xLabelFontSize: 10,
    yLabelFontSize: 10,
    lineWidth: 1.8,
    barMaxWidth: 16,
    showSymbols: false,
    lineSmooth: true,
    areaOpacity: 0.2,
  },
  createdAtIso: "2026-05-31T00:00:00.000Z",
  builtIn: true,
};

function usOverviewDefForKey(key: string) {
  const code = usOverviewCodeFromMdsKey(key);
  return US_OVERVIEW_STANDARD_BY_KEY.get(key) ?? (code ? US_OVERVIEW_BY_CODE.get(code) : undefined);
}

/** 输入序列都在模板内时才启用的指标运算（SPX/GLD、Fed 净流动性、2年-EFFR） */
function usOverviewDerivedFor(keys: string[]) {
  const set = new Set(keys);
  return US_OVERVIEW_STANDARD_DERIVED.filter((d) => set.has(d.calc.leftKey) && set.has(d.calc.rightKey));
}

function buildUsOverviewSlotAssignment(keys: string[]): MacroSlotAssignment {
  const out: MacroSlotAssignment = {};
  for (const key of keys) {
    out[key] = (usOverviewDefForKey(key)?.panel ?? 1) - 1;
  }
  for (const d of usOverviewDerivedFor(keys)) {
    out[`calc:${d.calc.id}`] = d.panel - 1;
  }
  return out;
}

function buildUsOverviewVisualMap(keys: string[]): MacroSeriesVisualConfigMap {
  const out: MacroSeriesVisualConfigMap = {};
  for (const key of keys) {
    const def = usOverviewDefForKey(key);
    if (!def) continue;
    out[key] = {
      axis: def.axis,
      chartType: def.chartType,
      color: def.color,
      showEndLabel: true,
    };
  }
  for (const d of usOverviewDerivedFor(keys)) {
    out[`calc:${d.calc.id}`] = { axis: d.axis, chartType: d.chartType, color: d.color, showEndLabel: true };
  }
  return out;
}

/** 标准指标（fred:X::yoy 等虚拟键）的图表侧计算配置 */
function buildUsOverviewCalcConfigMap(keys: string[]): MacroSeriesCalcConfigMap {
  const out: MacroSeriesCalcConfigMap = {};
  for (const key of keys) {
    const def = US_OVERVIEW_STANDARD_BY_KEY.get(key);
    if (def) out[key] = def.calc;
  }
  return out;
}

function buildChinaOverviewSlotAssignment(keys: string[]): MacroSlotAssignment {
  const out: MacroSlotAssignment = {};
  for (const key of keys) {
    const code = chinaOverviewCodeFromMdsKey(key);
    const panel = code ? (CHINA_OVERVIEW_BY_CODE.get(code)?.panel ?? 1) : 1;
    out[key] = panel - 1;
  }
  return out;
}

function buildChinaOverviewVisualMap(keys: string[]): MacroSeriesVisualConfigMap {
  const out: MacroSeriesVisualConfigMap = {};
  for (const key of keys) {
    const code = chinaOverviewCodeFromMdsKey(key);
    const def = code ? CHINA_OVERVIEW_BY_CODE.get(code) : undefined;
    if (!def) continue;
    out[key] = {
      axis: def.axis,
      chartType: def.chartType,
      color: def.color,
      showEndLabel: true,
    };
  }
  return out;
}

function japanOverviewDefForKey(key: string) {
  const code = japanOverviewCodeFromMdsKey(key);
  return JAPAN_OVERVIEW_STANDARD_BY_KEY.get(key) ?? (code ? JAPAN_OVERVIEW_BY_CODE.get(code) : undefined);
}

/** 输入序列都在模板内时才启用的指标运算（国债 10年-2年） */
function japanOverviewDerivedFor(keys: string[]) {
  const set = new Set(keys);
  return JAPAN_OVERVIEW_STANDARD_DERIVED.filter((d) => set.has(d.calc.leftKey) && set.has(d.calc.rightKey));
}

function buildJapanOverviewSlotAssignment(keys: string[]): MacroSlotAssignment {
  const out: MacroSlotAssignment = {};
  for (const key of keys) {
    out[key] = (japanOverviewDefForKey(key)?.panel ?? 1) - 1;
  }
  for (const d of japanOverviewDerivedFor(keys)) {
    out[`calc:${d.calc.id}`] = d.panel - 1;
  }
  return out;
}

function buildJapanOverviewVisualMap(keys: string[]): MacroSeriesVisualConfigMap {
  const out: MacroSeriesVisualConfigMap = {};
  for (const key of keys) {
    const def = japanOverviewDefForKey(key);
    if (!def) continue;
    out[key] = {
      axis: def.axis,
      chartType: def.chartType,
      color: def.color,
      showEndLabel: true,
    };
  }
  for (const d of japanOverviewDerivedFor(keys)) {
    out[`calc:${d.calc.id}`] = { axis: d.axis, chartType: d.chartType, color: d.color, showEndLabel: true };
  }
  return out;
}

/** 标准指标（mds:X::yoy 等虚拟键）的图表侧计算配置 */
function buildJapanOverviewCalcConfigMap(keys: string[]): MacroSeriesCalcConfigMap {
  const out: MacroSeriesCalcConfigMap = {};
  for (const key of keys) {
    const def = JAPAN_OVERVIEW_STANDARD_BY_KEY.get(key);
    if (def) out[key] = def.calc;
  }
  return out;
}

const BUILTIN_OVERVIEW_TEMPLATE_IDS = new Set([
  BUILTIN_US_OVERVIEW_TEMPLATE.id,
  BUILTIN_CHINA_OVERVIEW_TEMPLATE.id,
  BUILTIN_JAPAN_OVERVIEW_TEMPLATE.id,
]);

/** 代码内置的系统模板有序列表（唯一事实源；管理员覆盖配置存于 SystemMacroChartPrefs） */
export const HARDCODED_BUILTIN_TEMPLATES: readonly MacroChartTemplate[] = [
  BUILTIN_DEBT_CAPACITY_TEMPLATE,
  BUILTIN_US_OVERVIEW_TEMPLATE,
  BUILTIN_CHINA_OVERVIEW_TEMPLATE,
  BUILTIN_JAPAN_OVERVIEW_TEMPLATE,
  BUILTIN_GOLD_ANALYSIS_TEMPLATE,
  BUILTIN_COT_REPORT_TEMPLATE,
  BUILTIN_US_ECON_OVERVIEW_TEMPLATE,
  BUILTIN_US_ECON_DEMAND_TEMPLATE,
  BUILTIN_US_CPI_OVERVIEW_TEMPLATE,
  BUILTIN_US_CPI_DRIVERS_TEMPLATE,
  BUILTIN_US_CPI_SUBITEMS_TEMPLATE,
  BUILTIN_US_LABOR_OVERVIEW_TEMPLATE,
  BUILTIN_US_LABOR_DRIVERS_TEMPLATE,
  BUILTIN_US_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_US_FISCAL_STRUCTURE_TEMPLATE,
  BUILTIN_US_FISCAL_HIGHFREQ_TEMPLATE,
  BUILTIN_US_MONETARY_OVERVIEW_TEMPLATE,
  BUILTIN_US_MONETARY_CONDITIONS_TEMPLATE,
  BUILTIN_US_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_US_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_SIGNALS_TEMPLATE,
  BUILTIN_US_CYCLE_RISK_MOMENTUM_TEMPLATE,
  BUILTIN_US_REGIME_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_SPENDING_TEMPLATE,
  BUILTIN_US_CONSUMER_BALANCE_SHEET_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_OVERVIEW_TEMPLATE,
  BUILTIN_US_EXTERNAL_DOLLAR_BALANCE_TEMPLATE,
  BUILTIN_US_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_ORDERS_TEMPLATE,
  BUILTIN_US_INDUSTRY_INVENTORY_CYCLE_TEMPLATE,
  BUILTIN_US_OIL_DIESEL_TEMPLATE,
  BUILTIN_CN_FISCAL_OVERVIEW_TEMPLATE,
  BUILTIN_CN_FISCAL_REVENUE_TEMPLATE,
  BUILTIN_CN_FISCAL_EXPENDITURE_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_FUNDING_TEMPLATE,
  BUILTIN_CN_FINANCIAL_LIQUIDITY_CREDIT_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_GROWTH_TEMPLATE,
  BUILTIN_CN_ECONOMY_OVERVIEW_POLICY_TEMPLATE,
  BUILTIN_CN_BALANCE_OF_PAYMENTS_OVERVIEW_TEMPLATE,
];

/** 代码内置的系统模板 id（管理员覆盖配置存于 SystemMacroChartPrefs） */
export const HARDCODED_BUILTIN_TEMPLATE_IDS = new Set([
  ...HARDCODED_BUILTIN_TEMPLATES.map((tpl) => tpl.id),
  ...BUILTIN_US_CPI_TEMPLATE_IDS,
  ...BUILTIN_US_LABOR_TEMPLATE_IDS,
  ...BUILTIN_US_ECON_TEMPLATE_IDS,
  ...BUILTIN_US_FISCAL_TEMPLATE_IDS,
  ...BUILTIN_US_MONETARY_TEMPLATE_IDS,
  ...BUILTIN_US_HOUSING_TEMPLATE_IDS,
  ...BUILTIN_US_CYCLE_RISK_TEMPLATE_IDS,
  ...BUILTIN_US_CONSUMER_BALANCE_TEMPLATE_IDS,
  ...BUILTIN_US_EXTERNAL_DOLLAR_TEMPLATE_IDS,
  ...BUILTIN_US_BALANCE_OF_PAYMENTS_TEMPLATE_IDS,
  ...BUILTIN_US_INDUSTRY_INVENTORY_TEMPLATE_IDS,
  ...BUILTIN_US_OIL_DIESEL_TEMPLATE_IDS,
  ...BUILTIN_CN_FISCAL_TEMPLATE_IDS,
  ...BUILTIN_CN_FINANCIAL_LIQUIDITY_TEMPLATE_IDS,
  ...BUILTIN_CN_ECONOMY_OVERVIEW_TEMPLATE_IDS,
  ...BUILTIN_CN_BALANCE_OF_PAYMENTS_TEMPLATE_IDS,
  ...BUILTIN_CN_INFLATION_TEMPLATE_IDS,
  ...BUILTIN_CN_CONSUMPTION_TEMPLATE_IDS,
  ...BUILTIN_CN_HOUSING_TEMPLATE_IDS,
]);

export function resolveBuiltinTemplate(
  tpl: MacroChartTemplate,
  catalogAllowlist: Set<string> | null,
  labelByKey: Map<string, string>,
): MacroChartTemplate {
  if (!BUILTIN_OVERVIEW_TEMPLATE_IDS.has(tpl.id)) {
    return tpl;
  }

  if (tpl.selectedKeys.length > 0 && Object.keys(tpl.slotAssignment).length > 0) {
    // fred:X::yoy 等虚拟键按基础键判断是否在目录内
    const keys =
      catalogAllowlist && catalogAllowlist.size > 0
        ? tpl.selectedKeys.filter((k) => unifiedKeyInAllowlist(k, catalogAllowlist))
        : tpl.selectedKeys;
    return {
      ...tpl,
      selectedKeys: keys,
      displayConfig: tpl.displayConfig ?? DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    };
  }

  const keysRaw =
    catalogAllowlist && catalogAllowlist.size > 0
      ? [...catalogAllowlist].filter((k) => {
          if (tpl.id === BUILTIN_US_OVERVIEW_TEMPLATE.id) return k.startsWith("mds:usov_");
          if (tpl.id === BUILTIN_CHINA_OVERVIEW_TEMPLATE.id) return k.startsWith("mds:chov_");
          return k.startsWith("mds:jpov_");
        })
      : [];
  const keys =
    tpl.id === BUILTIN_CHINA_OVERVIEW_TEMPLATE.id
      ? CHINA_OVERVIEW_SERIES.map((row) => chinaOverviewMdsKey(row.code)).filter((k) =>
          keysRaw.includes(k),
        )
      : tpl.id === BUILTIN_US_OVERVIEW_TEMPLATE.id
        ? [
            ...US_OVERVIEW_SERIES.map((row) => usOverviewMdsKey(row.code)).filter((k) =>
              keysRaw.includes(k),
            ),
            // 退役 xlsx 列的标准替代（sched_fred_* 虚拟键 / multpl 抓取）
            ...US_OVERVIEW_STANDARD_SERIES.map((row) => row.key).filter(
              (k) => catalogAllowlist && catalogAllowlist.size > 0 && unifiedKeyInAllowlist(k, catalogAllowlist),
            ),
          ]
        : [
            ...JAPAN_OVERVIEW_CHART_SERIES.map((row) => japanOverviewMdsKey(row.code)).filter((k) =>
              keysRaw.includes(k),
            ),
            // 被取代 xlsx 列的日本官方标准序列（mds:X / mds:X::yoy 虚拟键）
            ...JAPAN_OVERVIEW_STANDARD_SERIES.map((row) => row.key).filter(
              (k) => catalogAllowlist && catalogAllowlist.size > 0 && unifiedKeyInAllowlist(k, catalogAllowlist),
            ),
          ];

  return {
    ...tpl,
    selectedKeys: keys,
    ...(tpl.id === BUILTIN_US_OVERVIEW_TEMPLATE.id
      ? {
          seriesCalcConfigMap: {
            ...(tpl.seriesCalcConfigMap ?? {}),
            ...buildUsOverviewCalcConfigMap(keys),
          },
          derivedCalcs: [...(tpl.derivedCalcs ?? []), ...usOverviewDerivedFor(keys).map((d) => d.calc)],
        }
      : tpl.id === BUILTIN_JAPAN_OVERVIEW_TEMPLATE.id
        ? {
            seriesCalcConfigMap: {
              ...(tpl.seriesCalcConfigMap ?? {}),
              ...buildJapanOverviewCalcConfigMap(keys),
            },
            derivedCalcs: [...(tpl.derivedCalcs ?? []), ...japanOverviewDerivedFor(keys).map((d) => d.calc)],
          }
        : {}),
    layoutMode: 6,
    slotAssignment:
      tpl.id === BUILTIN_US_OVERVIEW_TEMPLATE.id
        ? buildUsOverviewSlotAssignment(keys)
        : tpl.id === BUILTIN_CHINA_OVERVIEW_TEMPLATE.id
          ? buildChinaOverviewSlotAssignment(keys)
          : buildJapanOverviewSlotAssignment(keys),
    seriesVisualMap:
      tpl.id === BUILTIN_US_OVERVIEW_TEMPLATE.id
        ? buildUsOverviewVisualMap(keys)
        : tpl.id === BUILTIN_CHINA_OVERVIEW_TEMPLATE.id
          ? buildChinaOverviewVisualMap(keys)
          : buildJapanOverviewVisualMap(keys),
    displayConfig: tpl.displayConfig ?? DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
  };
}

