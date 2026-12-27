import type { SecFactPoint as Point, SecQuarterlyFundamentals as Quarter } from "./secFundamentals";
import { SEC_PREDECESSORS } from "./secPredecessors";

export type QuarterSource = {
  issuer: number;
  cik: number;
  accession: string;
  filed: string;
  form: string;
  end: string;
};
type Facts = {
  cik?: number | string;
  facts: Record<string, Record<string, { units?: Record<string, Point[]> }>>;
  statementSupplement?: (Point & { cik?: number })[];
  rawXbrlSupplement?: (Point & { cik?: number })[];
};
type Filing = {
  cik: number;
  filed: string;
  form: string;
  end: string;
  invalid: boolean;
};
const periodic = (p: Point) => /^10-[QK]/.test(p.form ?? "");
// Confirmed identity disputes from the production review. A partial SEC download
// can hide the conflicting comparative. Release only on a verified full statement.
const pendingOriginals = new Map<number, readonly string[]>([
  [1818874, ["2020-09-30"]], // SOFI
  [1809987, ["2020-09-30", "2020-12-31"]], // MIR
  [1776661, ["2020-03-31"]], // ADV
  [1692787, ["2021-03-31", "2021-06-30"]], // KNTK
  [1811210, ["2020-09-30"]], // LCID
  [1818201, ["2020-09-30"]], // CCC
  [1801169, ["2020-03-31"]], // OPEN
  [1801661, ["2020-03-31"]], // FIRY
  [2007825, ["2025-06-30"]], // INFQ
  [1853138, ["2024-09-30"]], // KDK
  [1709682, ["2018-09-30"]], // CTOS
  [1801170, ["2020-03-31"]], // CLOV
  [1632970, ["2021-09-30"]], // AHR
  [1851961, ["2023-03-31"]], // GCTS
]);
const day = (x?: string): x is string => !!x && /^\d{4}-\d\d-\d\d$/.test(x)
  && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x);

// The accession prefix can be a filing agent. Only the requested Company Facts
// CIK and explicitly registered predecessors establish issuer identity.
export function assertCompanyFactsCik(raw: unknown, expected: string) {
  const actual = Number((raw as Facts | null)?.cik);
  if (!Number.isSafeInteger(actual) || actual <= 0 || actual !== Number(expected)) {
    throw Error(`SEC Company Facts CIK mismatch expected=${expected} actual=${actual}`);
  }
}

const primaryFilingEndTags = new Set([
  "Assets", "Liabilities", "StockholdersEquity",
  "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  "CashAndCashEquivalentsAtCarryingValue", "Revenues", "NetIncomeLoss", "ProfitLoss",
  "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenuesNetOfInterestExpense", "RegulatedAndUnregulatedOperatingRevenue",
  "OperatingIncomeLoss", "NetCashProvidedByUsedInOperatingActivities",
  "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
]);
const primaryInstantEndTags = new Set([
  "Assets", "StockholdersEquity",
  "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
]);

export function filingIndex(raw: unknown) {
  const data = raw as Facts;
  const issuer = Number(data.cik ?? 0);
  const filings = new Map<string, Filing>();
  const primaryEnds = new Map<string, string>();
  const validDates = new Map<string, boolean>();
  for (const [ns, concepts] of Object.entries(data.facts)) {
    for (const [tag, concept] of Object.entries(concepts)) for (const points of Object.values(concept.units ?? {})) {
      for (const p of points) {
        if (!p.accn || !periodic(p) || !p.filed || !p.form) continue;
        const cik = p.sourceCik ?? issuer;
        let f = filings.get(p.accn);
        if (!f) {
          f = { cik, filed: p.filed, form: p.form, end: "", invalid: !day(p.filed) };
          filings.set(p.accn, f);
        }
        if (f.cik !== cik || f.filed !== p.filed || f.form !== p.form) f.invalid = true;
        if (!p.end || p.end > p.filed || ns !== "us-gaap") continue;
        if (cik !== issuer && !SEC_PREDECESSORS.some(r =>
          r.current === issuer && r.predecessor === cik && p.end! < r.before)) f.invalid = true;
        if (!validDates.has(p.end)) validDates.set(p.end, day(p.end));
        if (!validDates.get(p.end)) continue;
        if (p.start && p.start < p.end) {
          if (p.end > f.end) f.end = p.end;
          if (primaryFilingEndTags.has(tag) && p.end > (primaryEnds.get(p.accn) ?? "")) {
            primaryEnds.set(p.accn, p.end);
          }
        } else if (!p.start && primaryInstantEndTags.has(tag) && p.end > (primaryEnds.get(p.accn) ?? "")) {
          primaryEnds.set(p.accn, p.end);
        }
      }
    }
  }
  for (const [accn, f] of filings) {
    const primary = primaryEnds.get(accn);
    if (primary) f.end = primary;
  }
  return filings;
}

type Candidate = QuarterSource & {
  native: boolean;
  flow: boolean;
  assets?: number;
  conflict: boolean;
  revenue: boolean;
  totals: Map<string, number>;
};
const totals = new Set(["Assets", "Liabilities", "StockholdersEquity",
  "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  "CashAndCashEquivalentsAtCarryingValue", "Revenues", "NetIncomeLoss",
  "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax",
  "NetCashProvidedByUsedInOperatingActivities"]);

/** Resolve a whole reporting date before tag priority, YTD differencing or any line selection. */
export function isolateQuarterFacts(raw: unknown, warn = true) {
  const data = raw as Facts;
  const issuer = Number(data.cik ?? 0);
  const filings = filingIndex(data);
  const sources = new Map<string, QuarterSource>();
  const disputed = new Set(pendingOriginals.get(issuer));
  // Some offline analytical fixtures have no accession. Never give these a write credential.
  if (!filings.size) return { data, sources, disputed, equivalenceGaap: data.facts["us-gaap"] ?? {} };
  const byEnd = new Map<string, Map<string, Candidate>>();
  for (const [tag, concept] of Object.entries(data.facts["us-gaap"] ?? {})) {
    for (const p of concept.units?.USD ?? []) {
      if (!p.end || !p.accn || !p.filed || !p.form || !periodic(p) || p.end > p.filed || !Number.isFinite(p.val)) continue;
      const filing = filings.get(p.accn);
      if (!filing || filing.invalid) continue;
      let group = byEnd.get(p.end);
      if (!group) byEnd.set(p.end, group = new Map());
      let c = group.get(p.accn);
      if (!c) {
        c = { issuer, cik: filing.cik, filed: p.filed, accession: p.accn, form: p.form,
          end: p.end, native: filing.end === p.end, flow: false, conflict: false, revenue: false, totals: new Map() };
        group.set(p.accn, c);
      }
      if (p.start && p.start < p.end) c.flow = true;
      if (!totals.has(tag)) continue;
      if (/^(Revenues|SalesRevenueNet|RevenueFromContract)/.test(tag) && p.val !== 0) c.revenue = true;
      const key = tag + (p.start ?? "");
      if (c.totals.has(key) && c.totals.get(key) !== p.val) c.conflict = true;
      c.totals.set(key, p.val!);
      if (tag === "Assets" && !p.start) c.assets = p.val;
    }
  }
  for (const [end, group] of byEnd) {
    if (!day(end)) continue;
    if (disputed.has(end)) {
      if (warn) console.warn("sec-quarter-quarantine", { issuer, end, reason: "pending-original" });
      continue;
    }
    const options = [...group.values()].filter(c => c.flow);
    if (!options.length) continue;
    // A later comparative column cannot take individual fields from the original.
    // Explicit amendments may supersede it as a whole, never as a partial overlay.
    options.sort((a, b) => Number(b.native) - Number(a.native)
      || Number(b.assets != null) - Number(a.assets != null)
      || b.filed.localeCompare(a.filed) || b.accession.localeCompare(a.accession));
    const best = options[0]!;
    const ambiguous = options.some(c => c !== best && c.native && best.native
      && !best.form.endsWith("/A") && !c.form.endsWith("/A")
      && (c.cik !== best.cik || [...c.totals].some(([k, v]) => best.totals.has(k) && best.totals.get(k) !== v)));
    // A SPAC and the operating predecessor may share the SAME registrant CIK.
    // A later operating column with no contemporaneous revenue and incompatible
    // capital/cash is a review signal, never a license to choose either entity.
    const transition = best.native && !best.revenue && options.some(c => c !== best && c.revenue
      && c.filed > best.filed && [...c.totals].some(([key, value]) => {
        if (!/^(Assets|StockholdersEquity|CashAndCashEquivalents|NetIncomeLoss)/.test(key)) return false;
        const previous = best.totals.get(key);
        if (previous != null && Math.abs(value - previous) > Math.max(1e6, Math.abs(previous) * 0.5)) return true;
        return key === "CashAndCashEquivalentsAtCarryingValue" && best.assets != null && value > best.assets * 1.05;
      }));
    if (transition || ambiguous || best.conflict || (!best.native && best.assets == null && options.length > 1)) {
      disputed.add(end);
      if (warn) console.warn("sec-quarter-quarantine", { issuer, end, reason: "ambiguous-source", accessions: options.map(c => c.accession) });
      continue;
    }
    const { cik, filed, form, accession } = best;
    sources.set(end, { issuer, end, cik, filed, form, accession });
  }
  const belongs = (p: Point) => {
    const s = p.end && sources.get(p.end);
    return !!s && s.accession === p.accn && s.filed === p.filed && s.form === p.form && (p.sourceCik ?? issuer) === s.cik;
  };
  // 封面（CP）多类股流通股数日期滞后于季末（0..120天），按唯一非争议 accession + filed + form + cik 严格归属
  const sourceByAccn = new Map<string, QuarterSource | null>();
  for (const s of sources.values()) {
    sourceByAccn.set(s.accession, sourceByAccn.has(s.accession) ? null : s);
  }
  const belongsCoverShare = (p: Point & { stmt?: string; cik?: number }) => {
    if (p.stmt !== "CP" || !p.accn || !p.end || !day(p.end)) return false;
    const s = sourceByAccn.get(p.accn);
    if (!s || s.filed !== p.filed || s.form !== p.form || (p.cik ?? issuer) !== s.cik) return false;
    const gap = (Date.parse(`${p.end}T00:00:00Z`) - Date.parse(`${s.end}T00:00:00Z`)) / 86_400_000;
    return gap >= 0 && gap <= 120;
  };
  // Same-issuer non-disputed valid filings (including comparative columns): used ONLY as a read-only
  // tag-equivalence oracle when a company switches US-GAAP tags across periods; never used as output values.
  const validForEquivalence = (p: Point) => {
    if (!p.end || disputed.has(p.end) || !p.accn || !p.filed || !p.form || !periodic(p) || p.end > p.filed) return false;
    const f = filings.get(p.accn);
    return !!f && !f.invalid && f.cik === (p.sourceCik ?? issuer);
  };
  const gaap = Object.fromEntries(Object.entries(data.facts["us-gaap"] ?? {}).map(([tag, concept]) =>
    [tag, { ...concept, units: Object.fromEntries(Object.entries(concept.units ?? {}).map(([unit, points]) =>
      [unit, points.filter(belongs)])) }]));
  const equivalenceGaap = Object.fromEntries(Object.entries(data.facts["us-gaap"] ?? {}).map(([tag, concept]) =>
    [tag, { ...concept, units: Object.fromEntries(Object.entries(concept.units ?? {}).map(([unit, points]) =>
      [unit, points.filter(validForEquivalence)])) }]));
  const statementSupplement = data.statementSupplement?.filter(p => belongs({ ...p, sourceCik: p.cik }));
  const rawXbrlSupplement = data.rawXbrlSupplement?.filter(
    p => belongs({ ...p, sourceCik: p.cik }) || belongsCoverShare(p as Point & { stmt?: string; cik?: number }),
  );
  return {
    data: { ...data, facts: { ...data.facts, "us-gaap": gaap }, statementSupplement, rawXbrlSupplement },
    sources,
    disputed,
    equivalenceGaap,
  };
}

export function quarterProblem(row: Quarter) {
  const { totalAssets: a, totalLiabilities: l, equity: e, lines, quarterSource: s } = row;
  if (s && pendingOriginals.get(s.issuer)?.includes(row.fiscalDate)) return "pending-original";
  if (s && (!day(row.firstReportedAt ?? undefined) || !day(s.filed) || !day(s.end)
    || !s.accession || s.end !== row.fiscalDate || s.filed < s.end || row.firstReportedAt! < s.filed)) return "invalid-visibility";
  if (a != null && a <= 0) return "nonpositive-assets";
  if (l != null && l < 0) return "negative-liabilities";
  if (row.sharesOutstanding != null && row.sharesOutstanding <= 0) return "nonpositive-shares";
  if (a != null && l != null && (lines?.totalEquity ?? e) != null) {
    const equity = lines?.totalEquity ?? e! + (lines?.noncontrollingInterest ?? 0);
    if (Math.abs(a - l - equity - (lines?.temporaryEquity ?? 0)) > a * 0.05) return "balance-residual";
  }
  for (const [value, limit, reason] of [
    [row.cash, a, "cash-over-assets"], [lines?.currentAssets, a, "current-over-assets"],
    [lines?.currentLiabilities, l, "current-over-liabilities"], [row.longTermDebt, l, "debt-over-liabilities"],
  ] as const) {
    if (value != null && limit != null && value > limit * 1.05 && value - limit > 1e6) return reason;
  }
  return null;
}

// Legacy snapshots have no accession column. Do not use the symbol or the fact
// that two balance sheets both balance as evidence that their issuers coincide.
const anchors = ["totalAssets", "totalLiabilities", "equity", "cash", "longTermDebt",
  "revenue", "netIncome", "ocf", "capex", "dividendsPaid", "buybackPaid"] as const;
export function replacementProblem(row: Quarter, old: Partial<Quarter>, fillMissing: boolean) {
  const amendment = row.quarterSource?.form.endsWith("/A") && !!old.firstReportedAt
    && row.quarterSource.filed > old.firstReportedAt;
  let matches = 0;
  for (const key of anchors) {
    const a = old[key], b = row[key];
    if (a == null) continue;
    if (b == null) return "missing-prior-field";
    if (a === b) { if (a !== 0) matches++; continue; }
    if (fillMissing || !amendment || (key === "totalAssets" && Math.abs(a - b) > Math.abs(a) * 0.05)) {
      return "conflicting-" + key;
    }
  }
  if (!matches) return "no-common-anchor";
  if (old.sharesOutstanding != null && row.sharesOutstanding == null) return "missing-prior-shares";
  for (const [key, value] of Object.entries(old.lines ?? {})) {
    const incoming = row.lines?.[key];
    if (incoming == null || (!amendment && value !== incoming)) return "conflicting-lines";
  }
  return null;
}
