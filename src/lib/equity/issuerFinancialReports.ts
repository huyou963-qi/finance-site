/**
 * Periods and original currency from consolidated SEC Company Facts. The accession,
 * taxonomy and currency are kept together for every report version.
 */
import { enrichIssuerReportFacts } from "./issuerStatementFacts";
import { withStatementDerived } from "./fundamentalRatios";
import type { OverviewQuarter } from "./overviewDimensions";
import { readStatementLines } from "./statementTemplate";

export const FOREIGN_FORMS = new Set(["20-F","20-F/A","40-F","40-F/A","6-K","6-K/A","10-K","10-K/A"]);

const DOMESTIC = "us-gaap";
const IFRS = "ifrs-full";

const fields = {
  revenue: [[ "RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet" ], ["Revenue"]],
  netIncome: [["NetIncomeLoss"], ["ProfitLossAttributableToOwnersOfParent"]],
  profitLoss: [["ProfitLoss"], ["ProfitLoss"]],
  totalAssets: [["Assets"], ["Assets"]],
  totalLiabilities: [["Liabilities"], ["Liabilities"]],
  equity: [["StockholdersEquity"], ["EquityAttributableToOwnersOfParent"]],
  cash: [["CashAndCashEquivalentsAtCarryingValue"], ["CashAndCashEquivalents"]],
  ocf: [["NetCashProvidedByUsedInOperatingActivities"], ["CashFlowsFromUsedInOperatingActivities"]],
  capex: [["PaymentsToAcquirePropertyPlantAndEquipment"], ["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"]],
  grossProfit: [["GrossProfit"], ["GrossProfit"]],
  operatingIncome: [["OperatingIncomeLoss"], ["ProfitLossFromOperatingActivities"]],
  currentAssets: [["AssetsCurrent"], ["CurrentAssets"]],
  currentLiabilities: [["LiabilitiesCurrent"], ["CurrentLiabilities"]],
  inventory: [["InventoryNet"], ["Inventories"]],
  investingCashFlow: [["NetCashProvidedByUsedInInvestingActivities"], ["CashFlowsFromUsedInInvestingActivities"]],
  financingCashFlow: [["NetCashProvidedByUsedInFinancingActivities"], ["CashFlowsFromUsedInFinancingActivities"]],
} as const;
type Field = keyof typeof fields;
type Point = { val: number; end: string; start?: string; filed: string; form: string; accn: string };
type Facts = { cik?: number | string; facts?: Record<string, Record<string, { units?: Record<string, Point[]> }>> };
export type ReportFrequency = "FY" | "H" | "Q";
export type ReportFields = Record<string, number | undefined>;
export type IssuerReport = {
  cik: number; frequency: ReportFrequency; start: string; end: string; filed: string;
  accession: string; form: string; currency: string; taxonomy: typeof DOMESTIC | typeof IFRS; fields: ReportFields;
};

/** Derived values use only the facts in this accession, period and reporting currency. */
export function deriveIssuerReportMetrics(fields: ReportFields) {
  const revenue = fields.revenue != null && fields.revenue > 0 ? fields.revenue : null;
  const netIncome = fields.netIncome ?? null;
  const { fcf, netMargin } = withStatementDerived({
    revenue,
    netIncome,
    ocf: fields.ocf ?? null,
    capex: fields.capex ?? null,
  });
  const margin = (amount?: number) => amount != null && revenue != null ? amount / revenue : null;
  return { fcf, netMargin, grossMargin: margin(fields.grossProfit), opMargin: margin(fields.operatingIncome) };
}

/** Adapt disclosed periods to the shared overview formulas, keeping missing headlines null. */
export function issuerOverviewRow(
  { start, end, fields }: Pick<IssuerReport, "start" | "end" | "fields">,
  metrics = deriveIssuerReportMetrics(fields),
): OverviewQuarter {
  return {
    period: end,
    fiscalDate: end,
    periodStart: start,
    revenue: fields.revenue ?? null,
    netIncome: fields.netIncome ?? null,
    eps: fields.eps ?? null,
    ocf: fields.ocf ?? null,
    capex: fields.capex ?? null,
    dividendsPaid: fields.dividendsPaid ?? null,
    buybackPaid: fields.buybackPaid ?? null,
    totalAssets: fields.totalAssets ?? null,
    totalLiabilities: fields.totalLiabilities ?? null,
    equity: fields.equity ?? null,
    longTermDebt: fields.longTermDebt ?? null,
    cash: fields.cash ?? null,
    sharesOutstanding: fields.sharesOutstanding ?? null,
    grossMargin: metrics.grossMargin,
    opMargin: metrics.opMargin,
    lines: readStatementLines(fields),
  };
}

/**
 * Verified cash purchases on the consolidated cash-flow statement. These
 * mappings apply only to the specific accession, period and currency.
 */
const verifiedCapex = [
  // Purchases of land use rights, property and equipment, as filed.
  // https://www.sec.gov/Archives/edgar/data/1577552/000119312526231755/baba-20260331.htm
  { cik: 1577552, accession: "0001193125-26-231755", currency: "CNY", ocf: 76_213_000_000, capex: 126_063_000_000 },
  // Cash additions to fixed assets plus cash additions to equipment leased to others.
  // https://www.sec.gov/Archives/edgar/data/1094517/000119312526264811/R6.htm
  { cik: 1094517, accession: "0001193125-26-264811", currency: "JPY", ocf: 5_472_920_000_000,
    capex: 2_148_192_000_000 + 2_766_352_000_000 },
] as const;

export function withVerifiedIssuerCapex(row: IssuerReport): IssuerReport {
  if (row.fields.capex != null || row.frequency !== "FY" || row.start !== "2025-04-01" || row.end !== "2026-03-31") return row;
  const proof = verifiedCapex.find(item => item.cik === row.cik && item.accession === row.accession
    && item.currency === row.currency && item.ocf === row.fields.ocf);
  return proof ? { ...row, fields: { ...row.fields, capex: proof.capex } } : row;
}

type Values = Map<Field, { rank: number; value: number | null }>;
type Filing = {
  form: string; filed: string; accession: string; currency: string; taxonomy: IssuerReport["taxonomy"];
  flows: Map<string, Values>; balances: Map<string, Values>;
};
const flowFields = new Set<Field>(["revenue","netIncome","profitLoss","ocf","capex","grossProfit","operatingIncome","investingCashFlow","financingCashFlow"]);
const currencies = new Set(Intl.supportedValuesOf("currency"));

// The audited CNY primary statements and the USD convenience columns are tagged
// in the same filing. This rule is scoped to that verified issuer and accession.
// https://www.sec.gov/Archives/edgar/data/1577552/000119312526231755/baba-20260331.htm
const REPORTING_CURRENCY_BY_FILING: Readonly<Record<string, string>> = {
  "1577552|0001193125-26-231755": "CNY",
};
const date = /^\d{4}-\d{2}-\d{2}$/;
const accession = /^\d{10}-\d{2}-\d{6}$/;
const money = (unit: string) => currencies.has(unit) && unit !== "XXX" && unit !== "XTS";

function addValue(values: Values, field: Field, rank: number, value: number) {
  const previous = values.get(field);
  if (!previous || previous.rank > rank) values.set(field, { rank, value });
  else if (previous.rank === rank && previous.value !== value) values.set(field, { rank, value: null });
}

function frequency(form: string, start: string, end: string): ReportFrequency | null {
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (form.startsWith("6-K")) {
    if (days >= 79 && days <= 102) return "Q";
    if (days >= 169 && days <= 195) return "H";
    return null;
  }
  return days >= 350 && days <= 380 ? "FY" : null;
}

export function isReportForm(form: string, allowDomesticAnnual: boolean) {
  return FOREIGN_FORMS.has(form) && (allowDomesticAnnual || !form.startsWith("10-K"));
}

export function extractIssuerReports(
  source: unknown, opts: { asOf: string; allowDomesticAnnual?: boolean },
): IssuerReport[] {
  const facts = source as Facts | null;
  const cik = Number(facts?.cik);
  if (!Number.isSafeInteger(cik) || cik < 1 || cik > 9_999_999_999) return [];
  const groups = new Map<string, Filing>();
  for (const taxonomy of [DOMESTIC, IFRS] as const) {
    for (const field of Object.keys(fields) as Field[]) {
      const tags = fields[field][taxonomy === IFRS ? 1 : 0] as readonly string[];
      tags.forEach((tag, rank) => {
        for (const [currency, points] of Object.entries(facts?.facts?.[taxonomy]?.[tag]?.units ?? {})) {
          if (!money(currency)) continue;
          for (const p of points) {
            const confirmedCurrency = REPORTING_CURRENCY_BY_FILING[cik + "|" + p.accn];
            if ((confirmedCurrency && confirmedCurrency !== currency) ||
              !isReportForm(p.form, Boolean(opts.allowDomesticAnnual)) || !accession.test(p.accn) || !Number.isFinite(p.val) ||
              !date.test(p.end) || !date.test(p.filed) || p.end > p.filed || p.filed > opts.asOf) continue;
            const isFlow = flowFields.has(field);
            if (isFlow ? !p.start || !date.test(p.start) || !frequency(p.form, p.start, p.end) : Boolean(p.start)) continue;
            const key = [p.accn, p.filed, p.form, taxonomy, currency].join("|");
            let group = groups.get(key);
            if (!group) {
              group = { form: p.form, filed: p.filed, accession: p.accn, taxonomy, currency, flows: new Map(), balances: new Map() };
              groups.set(key, group);
            }
            const period = isFlow ? p.start + "|" + p.end : p.end;
            const periods = isFlow ? group.flows : group.balances;
            const values = periods.get(period) ?? new Map();
            addValue(values, field, rank, p.val);
            periods.set(period, values);
          }
        }
      });
    }
  }

  const candidates = new Map<string, IssuerReport[]>();
  for (const group of groups.values()) {
    for (const [period, flow] of group.flows) {
      const [start, end] = period.split("|") as [string, string];
      const f = frequency(group.form, start, end);
      const balance = group.balances.get(end);
      if (!f || !balance) continue;
      const data: ReportFields = {};
      for (const [field, point] of [...flow, ...balance]) {
        if (point.value != null) data[field] = point.value;
      }
      // A tagged balance on its own may be an announcement or a comparative. Require
      // income and cash-flow evidence from the very same filing and period as well.
      if (data.totalAssets == null || data.ocf == null ||
          (data.revenue == null && data.netIncome == null && data.profitLoss == null)) continue;
      const key = [start, end, f, group.accession].join("|");
      const versions = candidates.get(key) ?? [];
      versions.push(withVerifiedIssuerCapex({ cik, start, end, frequency: f, filed: group.filed, accession: group.accession,
        form: group.form, currency: group.currency, taxonomy: group.taxonomy, fields: data }));
      candidates.set(key, versions);
    }
  }
  // A filing with two complete incompatible reporting currencies or taxonomies
  // needs source review. Picking one because it has more filled fields can switch units.
  return enrichIssuerReportFacts(source, [...candidates.values()].flatMap(rows => rows.length === 1 ? rows : []))
    .sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed) || a.accession.localeCompare(b.accession));
}

export function hasRecentQuarterlyUsGaap(source: unknown, since: string, asOf: string) {
  const facts = source as Facts | null;
  return ["Assets","NetIncomeLoss","Revenues","RevenueFromContractWithCustomerExcludingAssessedTax"].some(tag =>
    Object.values(facts?.facts?.[DOMESTIC]?.[tag]?.units ?? {}).some(points =>
      points.some(p => /^10-Q(T)?(\/A)?$/.test(p.form) && p.end >= since && p.filed >= since && p.filed <= asOf)));
}
