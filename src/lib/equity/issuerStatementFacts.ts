import { STATEMENT_LINES } from "./statementTemplate";
import { STATEMENT_LINE_TAGS } from "./statementLineTags";
import type { IssuerReport, ReportFields } from "./issuerFinancialReports";

// Exact concepts only. Combined headings such as trade AND other receivables
// do not stand in for trade receivables, and finance costs are not interest alone.
const ifrs: Record<string, readonly string[]> = {
  costOfRevenue: ["CostOfSales"],
  researchAndDevelopment: ["ResearchAndDevelopmentExpense"],
  sellingMarketing: ["SellingExpense"],
  generalAdmin: ["AdministrativeExpense"],
  impairment: ["ImpairmentLossRecognisedInProfitOrLoss"],
  equityMethodIncome: ["ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod"],
  pretaxIncome: ["ProfitLossBeforeTax"],
  incomeTax: ["IncomeTaxExpenseContinuingOperations"],
  discontinuedOperations: ["ProfitLossFromDiscontinuedOperations"],
  netIncomeNci: ["ProfitLossAttributableToNoncontrollingInterests"],
  epsBasic: ["BasicEarningsLossPerShare"],
  eps: ["DilutedEarningsLossPerShare"],
  accountsReceivable: ["CurrentTradeReceivables"],
  propertyPlantEquipment: ["PropertyPlantAndEquipment"],
  realEstateNet: ["InvestmentProperty"],
  goodwill: ["Goodwill"],
  intangibleAssets: ["IntangibleAssetsOtherThanGoodwill"],
  deferredTaxAssets: ["DeferredTaxAssets"],
  otherCurrentAssets: ["OtherCurrentAssets"],
  otherNoncurrentAssets: ["OtherNoncurrentAssets"],
  accountsPayable: ["CurrentTradePayables"],
  deferredRevenue: ["CurrentContractLiabilities"],
  currentDebt: ["CurrentBorrowings"],
  longTermDebt: ["NoncurrentBorrowings"],
  deferredTaxLiabilities: ["DeferredTaxLiabilities"],
  otherNoncurrentLiabilities: ["OtherNoncurrentLiabilities"],
  retainedEarnings: ["RetainedEarnings"],
  treasuryStock: ["TreasuryShares"],
  noncontrollingInterest: ["NoncontrollingInterests"],
  totalEquity: ["Equity"],
  liabilitiesAndEquity: ["EquityAndLiabilities"],
  depreciationAmortization: ["AdjustmentsForDepreciationAndAmortisationExpense"],
  shareBasedCompensation: ["AdjustmentsForSharebasedPayments"],
  acquisitions: ["CashFlowsUsedInObtainingControlOfSubsidiariesOrOtherBusinesses"],
  debtIssued: ["ProceedsFromBorrowings"],
  debtRepaid: ["RepaymentsOfBorrowings"],
  stockIssued: ["ProceedsFromIssuingShares"],
  buybackPaid: ["PaymentsToAcquireOrRedeemEntitysShares"],
  dividendsPaid: ["DividendsPaidClassifiedAsFinancingActivities"],
  fxEffect: ["EffectOfExchangeRateChangesOnCashAndCashEquivalents"],
  netChangeInCash: ["IncreaseDecreaseInCashAndCashEquivalents"],
};
const usHeadlines: Record<string, readonly string[]> = {
  eps: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
  longTermDebt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  sharesOutstanding: ["CommonStockSharesOutstanding"],
  dividendsPaid: ["PaymentsOfDividends"],
  buybackPaid: ["PaymentsForRepurchaseOfCommonStock"],
};
const baseFields = new Set(["revenue","netIncome","totalAssets","totalLiabilities","equity","cash","ocf","capex",
  "grossProfit","operatingIncome","currentAssets","currentLiabilities","inventory","investingCashFlow","financingCashFlow",
  "netIncomeIncludingNci"]);
type Fact = { val: number; accn: string; form: string; filed: string; start?: string; end: string };
type Source = {
  cik?: number | string;
  facts?: Record<string, Record<string, { units?: Record<string, readonly Fact[]> }>>;
};

/** Add only facts from the same issuer, accession, taxonomy, denomination and exact period. */
export function enrichIssuerReportFacts(source: unknown, reports: readonly IssuerReport[]): IssuerReport[] {
  const facts = source as Source | null;
  const cik = Number(facts?.cik);
  if (!reports.length || !facts?.facts || !Number.isSafeInteger(cik) || cik <= 0) return [...reports];
  const output = reports.map(report => ({ ...report, fields: { ...report.fields } as ReportFields }));
  for (const taxonomy of ["us-gaap","ifrs-full"] as const) {
    const tree = facts.facts[taxonomy];
    const rows = output.filter(row => row.cik === cik && row.taxonomy === taxonomy);
    if (!tree || !rows.length) continue;
    for (const line of STATEMENT_LINES) {
      if (baseFields.has(line.code) || line.kind === "ratio") continue;
      const tags = taxonomy === "ifrs-full" ? ifrs[line.code] : usHeadlines[line.code] ?? STATEMENT_LINE_TAGS[line.code];
      if (!tags?.length) continue;
      const isBalance = line.kind === "instant" || line.kind === "sharesInstant";
      const dateKey = (start: string | undefined, end: string) => [isBalance ? "" : start, end].join("|");
      const targets = new Map<string, typeof rows>();
      for (const row of rows) {
        if (row.fields[line.code] != null) continue;
        const unit = line.kind === "sharesFlow" || line.kind === "sharesInstant" ? "shares"
          : line.kind === "perShare" ? row.currency + "/shares" : row.currency;
        const id = [row.accession,row.form,row.filed,unit,dateKey(row.start,row.end)].join("|");
        const matching = targets.get(id) ?? [];
        matching.push(row); targets.set(id,matching);
      }
      for (const tag of tags) {
        const values = new Map<string, number | null>();
        for (const [unit, points] of Object.entries(tree[tag]?.units ?? {})) for (const point of points) {
          if (!Number.isFinite(point.val) || (isBalance ? !!point.start : !point.start)) continue;
          const id = [point.accn,point.form,point.filed,unit,dateKey(point.start,point.end)].join("|");
          if (!targets.has(id)) continue;
          if (!values.has(id)) values.set(id,point.val);
          else if (values.get(id) !== point.val) values.set(id,null);
        }
        for (const [id, value] of values) {
          // A conflicting higher-priority tag leaves the field absent.
          if (value != null) for (const row of targets.get(id) ?? []) row.fields[line.code] = value;
          targets.delete(id);
        }
      }
    }
  }
  return output;
}
