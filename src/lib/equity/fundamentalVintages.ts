import { prisma } from "@/lib/prisma";
import {
  extractQuarterlyFundamentals,
  type SecFactPoint,
  type SecQuarterlyFundamentals,
} from "./secFundamentals";
import { filingIndex, isolateQuarterFacts, quarterProblem, replacementProblem } from "./secQuarterIntegrity";

export type SecPeriodicFiling = {
  accession: string;
  form: string;
  filedAt: string;
};

export type SecFundamentalVintage = SecQuarterlyFundamentals &
  SecPeriodicFiling & {
    checkpoint: boolean;
  };

type SecConceptShape = { units?: Record<string, SecFactPoint[]> };
type CompanyFactsShape = {
  facts?: Record<string, Record<string, SecConceptShape>>;
  [key: string]: unknown;
};

const SNAPSHOT_FIELDS: readonly (keyof SecQuarterlyFundamentals)[] = [
  "period",
  "fiscalDate",
  "fiscalQuarter",
  "revenue",
  "revenueYoY",
  "grossMargin",
  "opMargin",
  "netIncome",
  "eps",
  "epsYoY",
  "ocf",
  "capex",
  "dividendsPaid",
  "buybackPaid",
  "totalAssets",
  "totalLiabilities",
  "equity",
  "longTermDebt",
  "cash",
  "sharesOutstanding",
  "firstReportedAt",
];

function periodicForm(form: string | undefined): boolean {
  return Boolean(form && (form.startsWith("10-Q") || form.startsWith("10-K")));
}

function companyFactsShape(value: unknown): CompanyFactsShape | null {
  if (!value || typeof value !== "object") return null;
  const shape = value as CompanyFactsShape;
  return shape.facts && typeof shape.facts === "object" ? shape : null;
}

/** Company Facts 中 accn 是严格版本主键；缺 accn/filed 的点不会被偷偷纳入。 */
export function listSecPeriodicFilings(facts: unknown): SecPeriodicFiling[] {
  const shape = companyFactsShape(facts);
  if (!shape) return [];
  return [...filingIndex(shape)].filter(([, f]) => !f.invalid)
    .map(([accession, f]) => ({ accession, form: f.form, filedAt: f.filed })).sort(
    (left, right) =>
      left.filedAt.localeCompare(right.filedAt) || left.accession.localeCompare(right.accession),
  );
}

function sameSnapshot(
  left: SecQuarterlyFundamentals | undefined,
  right: SecQuarterlyFundamentals,
): boolean {
  if (!left || left.quarterSource?.accession !== right.quarterSource?.accession) return false;
  return SNAPSHOT_FIELDS.every((field) => Object.is(left[field], right[field]));
}

/**
 * 逐 accession 回放 Company Facts，再调用与生产快照完全相同的标准化器。
 * emitLastFilings 只控制落库窗口；窗口第一份 filing 会写完整 checkpoint，后续只写变化季度。
 */
export function buildSecFundamentalVintages(
  facts: unknown,
  opts: { maxQuarters?: number; emitLastFilings?: number; symbol?: string } = {},
): SecFundamentalVintage[] {
  const shape = companyFactsShape(facts);
  if (!shape) return [];
  const filings = listSecPeriodicFilings(facts);
  if (!filings.length) return [];
  // Later evidence can quarantine an ambiguous identity, never supply earlier values.
  const { disputed } = isolateQuarterFacts(facts, false);

  const supplement = Array.isArray(shape.statementSupplement) ? shape.statementSupplement : null;
  const visibleSupplement: unknown[] = [];
  const supplementByAccession = new Map<string, Array<{ filed: string; fact: unknown }>>();
  for (const fact of supplement ?? []) {
    const point = fact as { accn?: unknown; filed?: unknown } | null;
    if (typeof point?.accn !== "string" || typeof point.filed !== "string") continue;
    const points = supplementByAccession.get(point.accn) ?? [];
    points.push({ filed: point.filed, fact });
    supplementByAccession.set(point.accn, points);
  }
  const rawXbrl = Array.isArray(shape.rawXbrlSupplement) ? shape.rawXbrlSupplement : null;
  const visibleRawXbrl: unknown[] = [];
  const rawXbrlByAccession = new Map<string, Array<{ filed: string; fact: unknown }>>();
  for (const fact of rawXbrl ?? []) {
    const point = fact as { accn?: unknown; filed?: unknown } | null;
    if (typeof point?.accn !== "string" || typeof point.filed !== "string") continue;
    const points = rawXbrlByAccession.get(point.accn) ?? [];
    points.push({ filed: point.filed, fact });
    rawXbrlByAccession.set(point.accn, points);
  }
  const progressive: CompanyFactsShape = {
    ...shape,
    facts: {},
    statementSupplement: supplement ? visibleSupplement : shape.statementSupplement,
    rawXbrlSupplement: rawXbrl ? visibleRawXbrl : shape.rawXbrlSupplement,
  };
  const pointsByAccession = new Map<string, Array<{ target: SecFactPoint[]; point: SecFactPoint }>>();
  for (const [namespaceName, namespace] of Object.entries(shape.facts ?? {})) {
    const targetNamespace: Record<string, SecConceptShape> = {};
    progressive.facts![namespaceName] = targetNamespace;
    for (const [conceptName, concept] of Object.entries(namespace ?? {})) {
      const targetConcept: SecConceptShape = { units: {} };
      targetNamespace[conceptName] = targetConcept;
      for (const [unit, points] of Object.entries(concept.units ?? {})) {
        const target: SecFactPoint[] = [];
        targetConcept.units![unit] = target;
        for (const point of points ?? []) {
          if (!point.accn || !point.filed || !periodicForm(point.form) || (point.end && disputed.has(point.end))) continue;
          const list = pointsByAccession.get(point.accn) ?? [];
          list.push({ target, point });
          pointsByAccession.set(point.accn, list);
        }
      }
    }
  }

  const emitCount = Math.max(1, opts.emitLastFilings ?? filings.length);
  const emitFrom = Math.max(0, filings.length - emitCount);
  let previous = new Map<string, SecQuarterlyFundamentals>();
  const vintages: SecFundamentalVintage[] = [];

  filings.forEach((filing, filingIndex) => {
    for (const item of pointsByAccession.get(filing.accession) ?? []) {
      if (item.point.filed === filing.filedAt && item.point.form === filing.form) item.target.push(item.point);
    }
    for (const point of supplementByAccession.get(filing.accession) ?? []) {
      if (point.filed === filing.filedAt) visibleSupplement.push(point.fact);
    }
    for (const point of rawXbrlByAccession.get(filing.accession) ?? []) {
      if (point.filed === filing.filedAt) visibleRawXbrl.push(point.fact);
    }
    if (filingIndex < emitFrom) return;
    const rows = extractQuarterlyFundamentals(progressive, {
      replay: true,
      maxQuarters: opts.maxQuarters ?? 80,
      ...(opts.symbol ? { symbol: opts.symbol } : {}),
    }).filter((row) => row.quarterSource && row.firstReportedAt && row.firstReportedAt <= filing.filedAt && !quarterProblem(row));
    const current = new Map(rows.map((row) => [row.period, row]));
    const checkpoint = filingIndex === emitFrom;
    for (const row of rows) {
      if (!checkpoint && sameSnapshot(previous.get(row.period), row)) continue;
      vintages.push({ ...row, ...filing, checkpoint });
    }
    previous = current;
  });
  return vintages;
}

function date(value: string | null): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

export async function upsertFundamentalVintages(
  symbolRaw: string,
  rows: readonly SecFundamentalVintage[],
): Promise<number> {
  const symbol = symbolRaw.trim().toUpperCase();
  if (!rows.length) return 0;
  return prisma.$transaction(async tx => {
    const security = await tx.equitySecurity.findUnique({ where: { symbol }, select: { cik: true } });
    if (!security?.cik || rows.some(r => !r.quarterSource || r.quarterSource.issuer !== Number(security.cik)
      || quarterProblem(r) || !r.firstReportedAt || r.firstReportedAt > r.filedAt)) {
      throw Error(`SEC版本主体或披露日期冲突 ${symbol}`);
    }
    // The replay checkpoint is a computational baseline. Re-keying its older
    // quarters under this accession would supersede real historical filings.
    const disclosed = rows.filter(r => r.accession === r.quarterSource!.accession
      && r.filedAt === r.quarterSource!.filed && r.form === r.quarterSource!.form);
    if (!disclosed.length) return 0;
    const existing = await tx.equityFundamentalSnapshot.findMany({
      where: { symbol, periodType: "Q", period: { in: [...new Set(disclosed.map(r => r.period))] } },
    });
    const byPeriod = new Map(existing.map(r => [r.period, r]));
    const accepted = disclosed.filter(row => {
      const old = byPeriod.get(row.period);
      if (!old) return true;
      // Historical originals can legitimately predate the current restatement.
      if (row.filedAt < (old.firstReportedAt?.toISOString().slice(0, 10) ?? "")
        && row.fiscalDate === old.fiscalDate?.toISOString().slice(0, 10)) return true;
      const reason = old.fiscalDate?.toISOString().slice(0, 10) !== row.fiscalDate ? "date-conflict"
        : replacementProblem(row, { ...old, lines: undefined, fiscalDate: row.fiscalDate,
          firstReportedAt: old.firstReportedAt?.toISOString().slice(0, 10), sharesAnomaly: undefined }, false);
      if (reason) console.warn("sec-vintage-quarantine", symbol, row.period, row.accession, reason);
      return !reason;
    });
    if (!accepted.length) return 0;
    const result = await tx.equityFundamentalVintage.createMany({
      skipDuplicates: true,
      data: accepted.map(row => vintageData(symbol, row)),
    });
    return result.count;
  }, { isolationLevel: "Serializable", timeout: 30000 });
}

function vintageData(symbol: string, row: SecFundamentalVintage) {
    const data = {
      symbol, period: row.period, accession: row.accession,
      periodType: "Q",
      form: row.form,
      filedAt: date(row.filedAt)!,
      isAmendment: row.form.endsWith("/A"),
      fiscalDate: date(row.fiscalDate),
      fiscalQuarter: row.fiscalQuarter,
      revenue: row.revenue,
      revenueYoY: row.revenueYoY,
      eps: row.eps,
      epsYoY: row.epsYoY,
      grossMargin: row.grossMargin,
      opMargin: row.opMargin,
      netIncome: row.netIncome,
      ocf: row.ocf,
      capex: row.capex,
      totalAssets: row.totalAssets,
      totalLiabilities: row.totalLiabilities,
      equity: row.equity,
      longTermDebt: row.longTermDebt,
      cash: row.cash,
      sharesOutstanding: row.sharesOutstanding,
      dividendsPaid: row.dividendsPaid,
      buybackPaid: row.buybackPaid,
      firstReportedAt: date(row.firstReportedAt),
      source: "sec-companyfacts",
      metadata: { checkpoint: row.checkpoint, extractor: "quarterly-v3", quarterSource: { ...row.quarterSource! } },
    };
    return data;
}
