import { CPI_VIRTUAL_KEY_LABELS } from "@/lib/data/cpiAnalysisLayout";
import { FISCAL_VIRTUAL_KEY_LABELS } from "@/lib/data/fiscalAnalysisLayout";
import { LABOR_VIRTUAL_KEY_LABELS } from "@/lib/data/laborAnalysisLayout";
import { OVERVIEW_VIRTUAL_KEY_LABELS } from "@/lib/data/overviewAnalysisLayout";
import { MONETARY_VIRTUAL_KEY_LABELS } from "@/lib/data/monetaryAnalysisLayout";
import { HOUSING_VIRTUAL_KEY_LABELS } from "@/lib/data/housingAnalysisLayout";
import { CYCLE_RISK_VIRTUAL_KEY_LABELS } from "@/lib/data/cycleRiskAnalysisLayout";
import { REGIME_VIRTUAL_KEY_LABELS } from "@/lib/data/regimeAnalysisLayout";
import { CONSUMER_BALANCE_VIRTUAL_KEY_LABELS } from "@/lib/data/consumerBalanceAnalysisLayout";
import { EXTERNAL_DOLLAR_VIRTUAL_KEY_LABELS } from "@/lib/data/externalDollarAnalysisLayout";
import { US_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS } from "@/lib/data/usBalanceOfPaymentsAnalysisLayout";
import { INDUSTRY_INVENTORY_VIRTUAL_KEY_LABELS } from "@/lib/data/industryInventoryAnalysisLayout";
import { OIL_DIESEL_VIRTUAL_KEY_LABELS } from "@/lib/data/oilDieselAnalysisLayout";
import { CN_FISCAL_VIRTUAL_KEY_LABELS } from "@/lib/data/cnFiscalAnalysisLayout";
import { CN_FINANCIAL_LIQUIDITY_VIRTUAL_KEY_LABELS } from "@/lib/data/cnFinancialLiquidityAnalysisLayout";
import { CN_ECONOMY_OVERVIEW_VIRTUAL_KEY_LABELS } from "@/lib/data/cnEconomyOverviewAnalysisLayout";
import { CN_BALANCE_OF_PAYMENTS_VIRTUAL_KEY_LABELS } from "@/lib/data/cnBalanceOfPaymentsAnalysisLayout";
import { CN_INFLATION_VIRTUAL_KEY_LABELS } from "@/lib/data/cnInflationAnalysisLayout";
import { CN_CONSUMPTION_VIRTUAL_KEY_LABELS } from "@/lib/data/cnConsumptionAnalysisLayout";
import { CN_HOUSING_VIRTUAL_KEY_LABELS } from "@/lib/data/cnHousingAnalysisLayout";

/** 各分析域虚拟键中文标签的合并表；MacroSection 只应从此处读取。 */
export const MACRO_VIRTUAL_KEY_LABELS: ReadonlyMap<string, string> = new Map([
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
  ...CN_INFLATION_VIRTUAL_KEY_LABELS,
  ...CN_CONSUMPTION_VIRTUAL_KEY_LABELS,
  ...CN_HOUSING_VIRTUAL_KEY_LABELS,
]);
