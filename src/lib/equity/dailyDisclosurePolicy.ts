import { equitySession } from "./disclosureTiming";

/** Pure date/index parsing shared by the daily SEC adapter and offline verification. */
export const DAILY_DISCLOSURE_FORMS = new Set(["8-K", "8-K/A", "10-Q", "10-Q/A", "10-K", "10-K/A"]);

export function disclosureDays(now = new Date(), days = 7, through?: string): string[] {
  if (!Number.isInteger(days) || days < 1 || days > 31) throw new Error("days 必须为 1–31");
  const eastern = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const end = new Date(`${through ?? eastern}T00:00:00Z`);
  if (!Number.isFinite(end.getTime()) || (through && end.toISOString().slice(0, 10) !== through)) {
    throw new Error("through 必须为有效的 YYYY-MM-DD");
  }
  if (!through) end.setUTCDate(end.getUTCDate() - 1);
  if (end.toISOString().slice(0, 10) >= eastern) throw new Error("只能同步已结束的美东日期");
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(end);
    date.setUTCDate(date.getUTCDate() - days + i + 1);
    return date.toISOString().slice(0, 10);
  });
}

export type SecDailyIndexEntry = { cik: string; accession: string; form: string; filedAt: string };
export function parseSecDailyIndex(text: string, forms: ReadonlySet<string> = DAILY_DISCLOSURE_FORMS): SecDailyIndexEntry[] {
  if (!/CIK\|Company Name\|Form Type\|Date Filed\|File\s*Name/i.test(text)) throw new Error("SEC 日索引格式异常");
  const entries: SecDailyIndexEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [cik, , form, rawDate, filename] = line.split("|");
    if (!forms.has(form)) continue;
    const filedAt = /^\d{8}$/.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
    const accession = filename?.match(/\/(\d{10}-\d{2}-\d{6})\.txt$/)?.[1];
    if (!/^\d{1,10}$/.test(cik) || !/^\d{4}-\d{2}-\d{2}$/.test(filedAt) || !accession) {
      throw new Error("SEC 日索引公告行异常");
    }
    entries.push({ cik: cik.padStart(10, "0"), form, filedAt, accession });
  }
  return entries;
}

/** Accession number embeds the CIK that received the accession assignment (filer or filing agent). */
export function accessionFilingCik(accession: string): string {
  const match = /^(\d{10})-\d{2}-\d{6}$/.exec(accession);
  if (!match) throw new Error(`accession 格式异常：${accession}`);
  return match[1]!;
}

/**
 * Company Facts / Archives subject for a filing row.
 * Prefer the equity-security CIK (issuer); if that differs from the accession prefix
 * (preferred-share co-registrants vs filing-agent submissions), also try the accession CIK.
 */
export function companyFactsCikCandidates(rowCik: string, accession: string): string[] {
  const owner = accessionFilingCik(accession);
  return rowCik === owner ? [rowCik] : [rowCik, owner];
}

export function financialVersionReady(accession: string, vintages: readonly {
  accession: string; revenue: number | null; eps: number | null; netIncome?: number | null; fiscalDate?: string;
}[], reportDate?: string | null): boolean {
  // Operating issuers usually expose revenue or EPS. SPACs / BDCs / LPs may only land netIncome
  // (no Revenues / EarningsPerShare* tags); NI alone is enough to acknowledge the filing version.
  return vintages.some(row => row.accession === accession && (!reportDate || row.fiscalDate === reportDate) &&
    (row.revenue != null || row.eps != null || row.netIncome != null));
}

/**
 * SEC EDGAR returns HTTP 403 (AccessDenied on missing S3/CloudFront key) or 404 when a daily index
 * does not exist (e.g. federal holidays or Christmas Eve EDGAR closures). Treat 403 as a missing
 * holiday index only when the day is a non-full NYSE session or another weekday index succeeded in
 * the same batch; a site-wide 403 block still counts as a failure.
 */
export function isSecMissingIndexError(error: unknown, day: string, hasAnySuccessfulIndex: boolean): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message === "SEC HTTP 404") return true;
  if (error.message !== "SEC HTTP 403") return false;
  const session = equitySession(day);
  if (session && (!session.open || session.closeMinute < 16 * 60)) return true;
  return hasAnySuccessfulIndex;
}

/**
 * Pure non-financial 10-K/A or 10-Q/A (e.g. Part III governance, cover, or exhibit-only amendment):
 * confirmed present in SEC companyfacts (dei) or parsed instance XML, yet contains zero us-gaap
 * monetary/EPS facts for this accession. Safe to mark `notes_only` instead of retrying forever.
 */
export function isNonFinancialAmendment(facts: unknown, accession: string, form: string): boolean {
  if (form !== "10-K/A" && form !== "10-Q/A") return false;
  if (!facts || typeof facts !== "object") return false;
  const root = facts as {
    facts?: Record<string, Record<string, { units?: Record<string, Array<{ accn?: string }>> }>>;
    secFilingInstanceSources?: Record<string, unknown>;
  };
  let hasDeiOrInstance = Boolean(root.secFilingInstanceSources && accession in root.secFilingInstanceSources);
  if (!hasDeiOrInstance) {
    outerDei: for (const concept of Object.values(root.facts?.dei ?? {})) {
      for (const points of Object.values(concept?.units ?? {})) {
        if (points.some((p) => p.accn === accession)) {
          hasDeiOrInstance = true;
          break outerDei;
        }
      }
    }
  }
  if (!hasDeiOrInstance) return false;
  for (const concept of Object.values(root.facts?.["us-gaap"] ?? {})) {
    for (const [unit, points] of Object.entries(concept?.units ?? {})) {
      if (unit !== "USD" && unit !== "USD/shares") continue;
      if (points.some((p) => p.accn === accession)) return false;
    }
  }
  return true;
}
