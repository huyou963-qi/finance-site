import { CPI_VIRTUAL_KEY_LABELS } from "./cpiAnalysisLayout";
import { FISCAL_VIRTUAL_KEY_LABELS } from "./fiscalAnalysisLayout";
import { LABOR_VIRTUAL_KEY_LABELS } from "./laborAnalysisLayout";
import { OVERVIEW_VIRTUAL_KEY_LABELS } from "./overviewAnalysisLayout";
import { MONETARY_VIRTUAL_KEY_LABELS } from "./monetaryAnalysisLayout";
import { HOUSING_VIRTUAL_KEY_LABELS } from "./housingAnalysisLayout";
import { CYCLE_RISK_VIRTUAL_KEY_LABELS } from "./cycleRiskAnalysisLayout";
import { REGIME_VIRTUAL_KEY_LABELS } from "./regimeAnalysisLayout";
import { CONSUMER_BALANCE_VIRTUAL_KEY_LABELS } from "./consumerBalanceAnalysisLayout";
import { EXTERNAL_DOLLAR_VIRTUAL_KEY_LABELS } from "./externalDollarAnalysisLayout";
import { US_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS } from "./usBalanceOfPaymentsAnalysisLayout";
import { INDUSTRY_INVENTORY_VIRTUAL_KEY_LABELS } from "./industryInventoryAnalysisLayout";
import { OIL_DIESEL_VIRTUAL_KEY_LABELS } from "./oilDieselAnalysisLayout";
import { CN_FISCAL_VIRTUAL_KEY_LABELS } from "./cnFiscalAnalysisLayout";
import { CN_FINANCIAL_LIQUIDITY_VIRTUAL_KEY_LABELS } from "./cnFinancialLiquidityAnalysisLayout";
import { CN_ECONOMY_OVERVIEW_VIRTUAL_KEY_LABELS } from "./cnEconomyOverviewAnalysisLayout";
import { CN_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS } from "./cnBalanceOfPaymentsAnalysisLayout";

/**
 * 宏观分析模板使用的全部虚拟键标签统一汇总入口（单一事实源）。
 * 新增分析域时只需在此追加一次，无需改动 MacroSection.tsx。
 */
export const ALL_MACRO_VIRTUAL_KEY_LABELS: ReadonlyArray<readonly [string, string]> = [
  ...CPI_VIRTUAL_KEY_LABELS,
  ...FISCAL_VIRTUAL_KEY_LABELS,
  ...LABOR_VIRTUAL_KEY_LABELS,
  ...OVERVIEW_VIRTUAL_KEY_LABELS,
  ...MONETARY_VIRTUAL_KEY_LABELS,
  ...HOUSING_VIRTUAL_KEY_LABELS,
  ...CYCLE_RISK_VIRTUAL_KEY_LABELS,
  ...REGIME_VIRTUAL_KEY_LABELS,
  ...CONSUMER_BALANCE_VIRTUAL_KEY_LABELS,
  ...EXTERNAL_DOLLAR_VIRTUAL_KEY_LABELS,
  ...US_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS,
  ...INDUSTRY_INVENTORY_VIRTUAL_KEY_LABELS,
  ...OIL_DIESEL_VIRTUAL_KEY_LABELS,
  ...CN_FISCAL_VIRTUAL_KEY_LABELS,
  ...CN_FINANCIAL_LIQUIDITY_VIRTUAL_KEY_LABELS,
  ...CN_ECONOMY_OVERVIEW_VIRTUAL_KEY_LABELS,
  ...CN_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS,
];
