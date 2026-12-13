/**
 * Periods and original currency from consolidated SEC Company Facts. The accession,
 * taxonomy and currency are kept together for every report version.
 */
import { enrichIssuerReportFacts } from "./issuerStatementFacts";
import { withStatementDerived } from "./fundamentalRatios";
import type { OverviewQuarter } from "./overviewDimensions";
import { readStatementLines } from "./statementTemplate";
import { verifiedIssuerCapex } from "./issuerCapexEvidence";

export const FOREIGN_FORMS = new Set(["20-F","20-F/A","40-F","40-F/A","6-K","6-K/A","10-K","10-K/A"]);
export const DOMESTIC_INTERIM_FORMS = new Set(["10-Q", "10-Q/A"]);
export const ISSUER_DISCLOSURE_FORMS = new Set([...FOREIGN_FORMS, ...DOMESTIC_INTERIM_FORMS]);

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
  inventory: [
    [
      "InventoryNet",
      "InventoryOperativeBuilders",
      "InventoryRealEstate",
      "RealEstateInventory",
      "InventoryRealEstateHeldForSale",
    ],
    ["Inventories"],
  ],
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
  { start, end, fields, taxonomy }: Pick<IssuerReport, "start" | "end" | "fields" | "taxonomy">,
  metrics = deriveIssuerReportMetrics(fields),
): OverviewQuarter {
  return {
    period: end,
    fiscalDate: end,
    periodStart: start,
    taxonomy,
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

/** Match the verified cash-flow line to its exact filing and reporting scope. */
export function withVerifiedIssuerCapex(row: IssuerReport): IssuerReport {
  if (row.fields.capex != null || row.frequency !== "FY" || row.form !== "20-F") return row;
  const proof = verifiedIssuerCapex.find(item => item.cik === row.cik && item.accession === row.accession
    && item.filed === row.filed && item.start === row.start && item.end === row.end
    && item.taxonomy === row.taxonomy && item.currency === row.currency && item.ocf === row.fields.ocf);
  return proof ? { ...row, fields: { ...row.fields, capex: proof.capex } } : row;
}

type Values = Map<Field, { rank: number; value: number | null }>;
type Filing = {
  form: string; filed: string; accession: string; currency: string; taxonomy: IssuerReport["taxonomy"];
  flows: Map<string, Values>; balances: Map<string, Values>;
};
const flowFields = new Set<Field>(["revenue","netIncome","profitLoss","ocf","capex","grossProfit","operatingIncome","investingCashFlow","financingCashFlow"]);
const cashFlowFields = new Set<Field>(["ocf", "capex", "investingCashFlow", "financingCashFlow"]);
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

const day = 86_400_000;
const durationDays = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / day + 1;
const interimForm = (form: string) => form.startsWith("6-K") || DOMESTIC_INTERIM_FORMS.has(form);

function frequency(form: string, start: string, end: string): ReportFrequency | null {
  const days = durationDays(start, end);
  if (interimForm(form)) {
    if (days >= 79 && days <= 102) return "Q";
    if (form.startsWith("6-K") && days >= 169 && days <= 195) return "H";
    return null;
  }
  return days >= 350 && days <= 380 ? "FY" : null;
}

export function isReportForm(form: string, allowDomesticAnnual: boolean, allowDomesticQuarterly = false) {
  return (FOREIGN_FORMS.has(form) && (allowDomesticAnnual || !form.startsWith("10-K")))
    || (allowDomesticQuarterly && DOMESTIC_INTERIM_FORMS.has(form));
}

type CashObservation = { filed: string; value: number };
const cashKey = (group: Filing, period: string, field: Field, rank: number) =>
  [group.taxonomy, group.currency, period, field, rank].join("|");

function singleQuarterCash(
  group: Filing, start: string, end: string, flow: Values, cashHistory: Map<string, CashObservation[]>,
): ReportFields {
  const previousEnd = new Date(Date.parse(start) - day).toISOString().slice(0, 10);
  const output: ReportFields = {};
  for (const field of cashFlowFields) {
    // A direct (including conflicting) value takes precedence over the roll-forward.
    if (flow.has(field)) continue;
    const matches: number[] = [];
    for (const [period, values] of group.flows) {
      const [first, last] = period.split("|") as [string, string];
      const ytd = values.get(field);
      if (!ytd || ytd.value == null || last !== end || first >= start || durationDays(first, previousEnd) < 79) continue;
      const priorWindow = durationDays(first, previousEnd);
      if (priorWindow > 195 || (priorWindow > 102 && priorWindow < 169)) continue;
      const prior = cashHistory.get(cashKey(group, first + "|" + previousEnd, field, ytd.rank)) ?? [];
      const past = prior.filter(p => p.filed <= group.filed && Date.parse(group.filed) - Date.parse(p.filed) <= 180 * day);
      const latest = past.reduce((old, p) => old > p.filed ? old : p.filed, "");
      const candidates = new Set(past.filter(p => p.filed === latest).map(p => p.value));
      if (candidates.size !== 1) continue;
      const value = ytd.value - candidates.values().next().value!;
      if (field !== "capex" || value >= 0) matches.push(value);
    }
    if (matches.length === 1) output[field] = matches[0];
  }
  return output;
}

export function extractIssuerReports(
  source: unknown, opts: { asOf: string; allowDomesticAnnual?: boolean; allowDomesticQuarterly?: boolean },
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
              !isReportForm(p.form, Boolean(opts.allowDomesticAnnual), opts.allowDomesticQuarterly) || !accession.test(p.accn) || !Number.isFinite(p.val) ||
              !date.test(p.end) || !date.test(p.filed) || p.end > p.filed || p.filed > opts.asOf) continue;
            const isFlow = flowFields.has(field);
            if (isFlow) {
              if (!p.start || !date.test(p.start)) continue;
              const days = durationDays(p.start, p.end);
              const ytdCash = interimForm(p.form) && cashFlowFields.has(field) && days >= 169 && days <= 295;
              if (!frequency(p.form, p.start, p.end) && !ytdCash) continue;
            } else if (p.start) continue;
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

  const cashHistory = new Map<string, CashObservation[]>();
  for (const group of groups.values()) {
    if (!interimForm(group.form)) continue;
    for (const [period, values] of group.flows) {
      for (const field of cashFlowFields) {
        const point = values.get(field);
        if (point?.value == null) continue;
        const key = cashKey(group, period, field, point.rank);
        const observations = cashHistory.get(key) ?? [];
        observations.push({ filed: group.filed, value: point.value });
        cashHistory.set(key, observations);
      }
    }
  }

  const candidates = new Map<string, IssuerReport[]>();
  for (const group of groups.values()) {
    for (const [period, flow] of group.flows) {
      const [start, end] = period.split("|") as [string, string];
      const f = frequency(group.form, start, end);
      const balance = group.balances.get(end);
      if (!f || !balance) continue;
      const data = f === "Q" ? singleQuarterCash(group, start, end, flow, cashHistory) : {};
      for (const [field, point] of [...flow, ...balance]) {
        if (point.value != null) data[field] = point.value;
      }
      // A balance alone may be an announcement. Require period-matched income
      // and cash flow, with an explicit same-fiscal-year roll-forward for YTD cash.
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
