import sanitizeHtml from "sanitize-html";
import { parseSecDailyIndex } from "./dailyDisclosurePolicy";
import { easternParts, parseSecAcceptanceTime } from "./disclosureTiming";

/** Shared EDGAR transport and submissions discovery. All SEC consumers reuse this boundary. */
const RETRYABLE_HTTP = new Set([429, 500, 502, 503, 504]);
const TRANSIENT_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ETIMEDOUT", "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);
let tail: Promise<unknown> = Promise.resolve();
let startTail: Promise<void> = Promise.resolve();
let lastRequest = 0;
let backfillActive = 0;
const backfillWaiting: (() => void)[] = [];
async function backfillSlot<T>(run: () => Promise<T>, concurrency: number): Promise<T> {
  await new Promise<void>(resolve => {
    if (backfillActive < concurrency) { backfillActive++; resolve(); }
    else backfillWaiting.push(resolve);
  });
  try { return await run(); }
  finally { const next = backfillWaiting.shift(); if (next) next(); else backfillActive--; }
}

/** 连接被重置要重试；读正文超时只再试一次。404 和其它 HTTP 错误不重试。 */
export function secTransportFailure(error: unknown): { retry: boolean; timeout: boolean; message: string } {
  if (!(error instanceof Error)) return { retry: false, timeout: false, message: String(error) };
  const code = (error as { cause?: { code?: string } }).cause?.code;
  const timeout = error.name === "TimeoutError" || /aborted due to timeout/i.test(error.message)
    || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT";
  const reset = code != null && TRANSIENT_CODES.has(code);
  const retry = timeout || reset || (error instanceof TypeError && /fetch failed/i.test(error.message));
  return { retry, timeout, message: code ? `${error.message} (${code})` : error.message };
}

export async function fetchSecText(url: string, timeoutMs = 30000, fetchImpl: typeof fetch = fetch): Promise<string> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !["www.sec.gov", "data.sec.gov"].includes(u.hostname)) throw new Error("非法 SEC 地址");
  const concurrency = Math.max(1, Math.min(3, Math.floor(Number(process.env.SEC_BACKFILL_CONCURRENCY) || 1)));
  const execute = async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      let retryAfterMs = Math.min(10_000, 1000 * 2 ** attempt);
      try {
        // Serialize actual starts, including delayed timers, while responses can overlap.
        const start = startTail.then(async () => {
          while (Date.now() < lastRequest + 250) {
            await new Promise(r => setTimeout(r, Math.max(0, lastRequest + 250 - Date.now())));
          }
          lastRequest = Date.now();
          return { response: fetchImpl(url, { headers: {
            "User-Agent": process.env.SEC_USER_AGENT?.trim() || "hblook.com ownership-research admin@hblook.com",
            Accept: "application/json, application/xml, text/html, text/plain",
          }, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" }) };
        });
        startTail = start.then(() => {}, () => {});
        const response = await (await start).response;
        if (response.ok) return response.text();
        if (!RETRYABLE_HTTP.has(response.status) || attempt === 2) throw new Error(`SEC HTTP ${response.status}`);
        const retry = Number(response.headers.get("retry-after"));
        retryAfterMs = Math.min(10_000, Math.max(1000 * 2 ** attempt, Number.isFinite(retry) ? retry * 1000 : 0));
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("SEC HTTP ")) throw error;
        const failure = secTransportFailure(error);
        // 超时已经等满 timeoutMs，再试一次；连接重置失败得快，用满 3 次。
        if (!failure.retry || attempt === 2 || (failure.timeout && attempt >= 1)) throw new Error(failure.message);
      }
      await new Promise(r => setTimeout(r, retryAfterMs));
    }
    throw new Error("SEC 重试失败");
  };
  const run = concurrency === 1 ? tail.catch(() => {}).then(execute) : backfillSlot(execute, concurrency);
  if (concurrency === 1) tail = run;
  return run;
}
export async function fetchSecJson<T>(url: string, timeoutMs?: number): Promise<T> {
  return JSON.parse(await fetchSecText(url, timeoutMs)) as T;
}
export type SecIndexRow = { accession: string; form: string; filedAt: string; primaryDocument: string | null; items: string | null; description: string | null; reportDate?: string | null; acceptanceReportedAt?: string | null };
type IndexColumns = { accessionNumber?: string[]; form?: string[]; filingDate?: string[]; primaryDocument?: string[]; items?: string[]; primaryDocDescription?: string[]; reportDate?: string[]; acceptanceDateTime?: string[] };
export function secIndexRows(data: IndexColumns): SecIndexRow[] {
  return (data.accessionNumber ?? []).flatMap((accession, i) => {
    const form = data.form?.[i], filedAt = data.filingDate?.[i];
    return form && filedAt ? [{ accession, form, filedAt, primaryDocument: data.primaryDocument?.[i] || null, items: data.items?.[i] || null, description: data.primaryDocDescription?.[i] || null, reportDate: data.reportDate?.[i] || null, acceptanceReportedAt: data.acceptanceDateTime?.[i] || null }] : [];
  });
}
export function secDocumentUrl(cik: string, accession: string, document: string | null, rawXml = false) {
  const filename = rawXml ? document?.split("/").pop() : document;
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${filename || `${accession}-index.htm`}`;
}
/** Failure of any historical page fails discovery, never marks a partial history complete. */
export async function discoverSecFilings(cik: string, since: string, history = false, opts: { maxHistoryFiles?: number } = {}): Promise<SecIndexRow[]> {
  const padded = cik.replace(/\D/g, "").padStart(10, "0");
  const data = await fetchSecJson<{ filings?: { recent?: IndexColumns; files?: { name: string; filingTo: string }[] } }>(`https://data.sec.gov/submissions/CIK${padded}.json`);
  if (!data.filings?.recent) throw new Error("SEC submissions 缺少索引");
  const rows = secIndexRows(data.filings.recent);
  const historyFiles = (data.filings.files ?? []).filter(file => file.filingTo >= since);
  if (history && opts.maxHistoryFiles != null && historyFiles.length > opts.maxHistoryFiles) throw new Error("SEC历史索引超出请求预算");
  if (history) for (const file of historyFiles) {
    if (file.filingTo < since) continue;
    if (!/^CIK\d+-submissions-\d+\.json$/.test(file.name)) throw new Error("未知 SEC 历史索引名称");
    rows.push(...secIndexRows(await fetchSecJson<IndexColumns>(`https://data.sec.gov/submissions/${file.name}`)));
  }
  return [...new Map(rows.filter(r => r.filedAt >= since).map(r => [r.accession, r])).values()].sort((a,b) => a.filedAt.localeCompare(b.filedAt) || a.accession.localeCompare(b.accession));
}

const secQuarterIndex = new Map<string, { expiresAt: number; body: Promise<string> }>();

/** Daily and quarterly indexes are both published by EDGAR. */
export async function fetchSecDailyIndex(day: string, forms?: ReadonlySet<string>) {
  const quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  const quarterPath = `${day.slice(0, 4)}/QTR${quarter}`;
  const url = `https://www.sec.gov/Archives/edgar/daily-index/${quarterPath}/master.${day.replace(/-/g, "")}.idx`;
  try {
    return parseSecDailyIndex(await fetchSecText(url, 60_000), forms);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "SEC HTTP 403") throw error;
    const now = Date.now();
    for (const [key, value] of secQuarterIndex) if (value.expiresAt <= now) secQuarterIndex.delete(key);
    let entry = secQuarterIndex.get(quarterPath);
    if (!entry) {
      const archive = `https://www.sec.gov/Archives/edgar/full-index/${quarterPath}/master.idx`;
      entry = { expiresAt: now + 5 * 60_000, body: fetchSecText(archive, 60_000) };
      secQuarterIndex.set(quarterPath, entry);
    }
    // A quarterly file can lag the official daily release. Require evidence for the day before
    // applying the caller's form filter, so an absent session still marks the batch incomplete.
    try {
      const body = await entry.body;
      const targetDate = day.replace(/-/g, "");
      const lines = body.split(/\r?\n/).filter((line) => {
        const date = line.split("|", 4)[3];
        return date === day || date === targetDate;
      });
      if (!lines.length || !/CIK\|Company Name\|Form Type\|Date Filed\|File\s*Name/i.test(body)) throw error;
      return parseSecDailyIndex(["CIK|Company Name|Form Type|Date Filed|File Name", ...lines].join("\n"), forms);
    } catch (archiveError) {
      secQuarterIndex.delete(quarterPath);
      throw archiveError;
    }
  }
}

export type SecReleaseAttachment = { filename: string; url: string; text: string };
const RELEASE_EXHIBIT_TYPE = /^EX-99(?:\.[A-Z0-9]+)?$/i;
const RELEASE_EXHIBIT_FILE = /^[\w.-]+\.(?:html?|txt)$/i;

function releaseAttachment(filename: string, url: string, body: string): SecReleaseAttachment {
  if (/\.txt$/i.test(filename)) return { filename, url, text: body.trim().slice(0, 160_000) };
  const plain = sanitizeHtml(body.replace(/<\/(?:td|th)>/gi, " | ")
    .replace(/<\/(?:p|div|tr|h[1-6])>|<br\s*\/?\s*>/gi, "\n"), {
    allowedTags: [], allowedAttributes: {},
  }).replace(/&#(x[\da-f]+|\d+);/gi, (encoded, code: string) => {
    const point = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
    return point <= 0x10ffff ? String.fromCodePoint(point) : encoded;
  }).replace(/&(nbsp|amp|lt|gt|quot|apos);/gi, (_, name: string) =>
    ({ nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()] ?? _))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim();
  return { filename, url, text: plain.slice(0, 160_000) };
}
/** Keep attachment evidence separate from standardized GAAP metrics. Never render source HTML. */
export function parseSecReleaseAttachments(source: string, cik: string, accession: string): SecReleaseAttachment[] {
  const attachments: SecReleaseAttachment[] = [];
  for (const match of source.matchAll(/<DOCUMENT>([\s\S]*?)<\/DOCUMENT>/gi)) {
    const document = match[1];
    const type = document.match(/<TYPE>\s*([^\r\n<]+)/i)?.[1]?.trim();
    const filename = document.match(/<FILENAME>\s*([^\r\n<]+)/i)?.[1]?.trim();
    if (!type || !RELEASE_EXHIBIT_TYPE.test(type) || !filename || !RELEASE_EXHIBIT_FILE.test(filename)) continue;
    const body = document.match(/<TEXT>([\s\S]*?)(?:<\/TEXT>|$)/i)?.[1] ?? "";
    attachments.push(releaseAttachment(filename, secDocumentUrl(cik, accession, filename), body));
    if (attachments.length === 5) break;
  }
  return attachments;
}

export async function fetchSecReleaseAttachments(cik: string, accession: string) {
  return (await fetchSecReleaseEvidence(cik, accession)).attachments;
}

export type ReleasePublication = { at: string | null; date: string; sourceUrl: string; evidence: string };
/** Only explicit publication metadata with a timezone/date precision is accepted. */
export function parseReleasePublication(source: string, url: string, filedAt: string): ReleasePublication | null {
  const matches: string[] = [];
  const collect = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record["@graph"]) collect(record["@graph"]);
    const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
    if (types.some(type => typeof type === "string" && /^(?:NewsArticle|Article|PressRelease|Report|FinancialReport)$/.test(type)) && typeof record.datePublished === "string") matches.push(record.datePublished);
  };
  for (const script of source.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { collect(JSON.parse(script[1].slice(0, 100_000))); } catch { /* Malformed metadata does not become a publication time. */ }
  }
  if (new Set(matches).size !== 1) return null;
  const raw = matches[0];
  const precise = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  if (!precise && !dateOnly) return null;
  const calendarDate = new Date(raw.slice(0, 10));
  if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== raw.slice(0, 10)) return null;
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return null;
  const day = precise ? easternParts(date).date : raw;
  const lag = new Date(filedAt).getTime() - new Date(day).getTime();
  if (lag < -86_400_000 || lag > 14 * 86_400_000) return null;
  return { at: precise ? date.toISOString() : null, date: day, sourceUrl: url, evidence: `datePublished: ${raw}` };
}

export function parseSecReleaseEvidence(source: string, cik: string, accession: string, filedAt: string) {
  const attachments = parseSecReleaseAttachments(source, cik, accession);
  const publications: ReleasePublication[] = [];
  for (const document of source.matchAll(/<DOCUMENT>([\s\S]*?)<\/DOCUMENT>/gi)) {
    const filename = document[1].match(/<FILENAME>\s*([^\r\n<]+)/i)?.[1]?.trim();
    const attachment = attachments.find(item => item.filename === filename);
    if (!attachment) continue;
    const publication = parseReleasePublication(document[1], attachment.url, filedAt);
    if (publication) publications.push(publication);
  }
  const unique = new Set(publications.map(publication => publication.at ?? publication.date));
  return { attachments, publication: unique.size === 1 ? publications[0] : null,
    acceptedAt: parseSecAcceptanceTime(source), acceptedAtSource: secAcceptanceUrl(cik, accession) };
}
export function secAcceptanceUrl(cik: string, accession: string) {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${accession}-index-headers.html`;
}
export async function fetchSecAcceptanceEvidence(cik: string, accession: string) {
  const sourceUrl = secAcceptanceUrl(cik, accession);
  const acceptedAt = parseSecAcceptanceTime(await fetchSecText(sourceUrl));
  if (!acceptedAt) throw new Error("SEC 接收时刻无法从 SGML 头可靠核验");
  return { acceptedAt, sourceUrl };
}

export type SecFilingHeader = SecIndexRow & { filerCiks: string[]; acceptedAt: Date | null; sourceUrl: string };
const sgmlDate = (raw?: string) => raw && /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : null;

/**
 * One filing's SGML header (a few KB) carries the same index fields as the per-company
 * submissions JSON (MBs): form, filing date, period, numeric 8-K items and the primary document.
 * Returns null when the header is not the expected filing, so callers fall back to submissions.
 */
export function parseSecFilingHeader(source: string, accession: string, sourceUrl = ""): SecFilingHeader | null {
  const text = source.replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&");
  const header = text.match(/<SEC-HEADER>([\s\S]*?)<\/SEC-HEADER>/i)?.[1];
  if (!header) return null;
  const field = (name: string) => header.match(new RegExp(`^<${name}>([^\\r\\n<]*)`, "im"))?.[1]?.trim();
  const form = field("TYPE"), filedAt = sgmlDate(field("FILING-DATE"));
  if (field("ACCESSION-NUMBER") !== accession || !form || !filedAt) return null;
  const items = [...header.matchAll(/^<ITEMS>([^\r\n<]*)/gim)].map(match => match[1].trim()).filter(Boolean);
  if (items.some(item => !/^\d{1,2}\.\d{2}$/.test(item))) return null;
  const filerCiks = [...header.matchAll(/^<CIK>(\d{1,10})/gim)].map(match => match[1].padStart(10, "0"));
  // Primary document is the SEQUENCE 1 document, matching submissions.primaryDocument.
  let primaryDocument: string | null = null, description: string | null = null;
  for (const block of text.matchAll(/<DOCUMENT>([\s\S]*?)<\/DOCUMENT>/gi)) {
    if (block[1].match(/<SEQUENCE>\s*([^\r\n<]+)/i)?.[1]?.trim() !== "1") continue;
    primaryDocument = block[1].match(/<FILENAME>\s*([^\r\n<]+)/i)?.[1]?.trim() || null;
    description = block[1].match(/<DESCRIPTION>\s*([^\r\n<]+)/i)?.[1]?.trim() || null;
    break;
  }
  return { accession, form, filedAt, primaryDocument, description, items: items.length ? items.join(",") : null,
    reportDate: sgmlDate(field("PERIOD")), acceptanceReportedAt: null, filerCiks,
    acceptedAt: parseSecAcceptanceTime(source), sourceUrl };
}

export async function fetchSecFilingHeader(cik: string, accession: string) {
  const sourceUrl = secAcceptanceUrl(cik, accession);
  return parseSecFilingHeader(await fetchSecText(sourceUrl), accession, sourceUrl);
}
export async function fetchSecReleaseEvidence(cik: string, accession: string, filedAt = new Date().toISOString().slice(0, 10)) {
  const url = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${accession}.txt`;
  return parseSecReleaseEvidence(await fetchSecText(url, 60_000), cik, accession, filedAt);
}

/** Historic earnings backfill: fetch typed exhibits instead of the full submission (often embeds large images/PDFs). */
export function releaseExhibitsFromIndex(source: string, cik: string, accession: string): { type: string; filename: string; url: string }[] {
  const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/`;
  const exhibits: { type: string; filename: string; url: string }[] = [];
  for (const row of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    const type = cells[3]?.[1].trim();
    if (!type || !RELEASE_EXHIBIT_TYPE.test(type) || /\bcharter\b/i.test(cells[1][1])) continue;
    const href = cells[2][1].match(/<a\b[^>]*href=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    // EDGAR can file exhibits under a joint filer's CIK. Trust only links from
    // the SEC index with the exact accession directory, on the same SEC origin.
    if (href.split(/[/?#]/).includes("..") || href.includes("\\") || /%/i.test(href)) continue;
    let url: URL;
    try { url = new URL(href, base); } catch { continue; }
    const path = url.pathname.match(/^\/Archives\/edgar\/data\/\d{1,10}\/(\d{18})\/([^/]+)$/);
    const filename = path?.[2];
    if (url.origin !== "https://www.sec.gov" || url.username || url.password || url.search || url.hash
      || path?.[1] !== accession.replace(/-/g, "") || !filename || !RELEASE_EXHIBIT_FILE.test(filename)) continue;
    exhibits.push({ type, filename, url: url.href });
  }
  return [...new Map(exhibits.map(e => [e.url, e])).values()].slice(0, 5);
}
export async function fetchSecReleaseEvidenceByIndex(cik: string, accession: string, filedAt: string) {
  const indexUrl = secDocumentUrl(cik, accession, `${accession}-index.html`);
  const source = await fetchSecText(indexUrl, 60_000);
  if (!/Document\s+Format\s+Files|tableFile/i.test(source)) throw new Error("SEC filing index 格式异常");
  const exhibits = releaseExhibitsFromIndex(source, cik, accession);
  const attachments: SecReleaseAttachment[] = [];
  const publications: ReleasePublication[] = [];
  for (const exhibit of exhibits) {
    const body = await fetchSecText(exhibit.url, 60_000);
    attachments.push(releaseAttachment(exhibit.filename, exhibit.url, body));
    const publication = parseReleasePublication(body, exhibit.url, filedAt);
    if (publication) publications.push(publication);
  }
  const unique = new Set(publications.map(publication => publication.at ?? publication.date));
  return { attachments, publication: unique.size === 1 ? publications[0] : null };
}

export type SecFormerName = {
  name: string;
  from: string | null;
  to: string | null;
};

export type SecBusinessAddress = {
  street1: string | null;
  street2: string | null;
  city: string | null;
  stateOrCountry: string | null;
  zipCode: string | null;
};

export type SecCompanySubmissionsMeta = {
  cik: string;
  name: string | null;
  entityType: string | null;
  sic: string | null;
  sicDescription: string | null;
  fiscalYearEnd: string | null;
  stateOfIncorporation: string | null;
  category: string | null;
  ein: string | null;
  tickers: string[];
  exchanges: string[];
  website: string | null;
  investorWebsite: string | null;
  phone: string | null;
  businessAddress: SecBusinessAddress | null;
  formerNames: SecFormerName[];
};

function cleanSecString(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s : null;
}

/** 读取 SEC EDGAR submissions 元数据（不含 filings 大数组），供公司基本信息页与同步脚本复用。 */
export async function fetchSecCompanySubmissionsMeta(
  cik: string,
  timeoutMs = 15_000,
): Promise<SecCompanySubmissionsMeta | null> {
  const digits = cik.replace(/\D/g, "");
  if (!digits) return null;
  const padded = digits.padStart(10, "0");
  const raw = await fetchSecJson<Record<string, unknown>>(
    `https://data.sec.gov/submissions/CIK${padded}.json`,
    timeoutMs,
  );
  if (!raw || typeof raw !== "object") return null;

  const addresses = raw.addresses as Record<string, Record<string, unknown> | undefined> | undefined;
  const biz = addresses?.business ?? addresses?.mailing;
  const businessAddress: SecBusinessAddress | null =
    biz && typeof biz === "object"
      ? {
          street1: cleanSecString(biz.street1),
          street2: cleanSecString(biz.street2),
          city: cleanSecString(biz.city),
          stateOrCountry:
            cleanSecString(biz.stateOrCountryDescription) ?? cleanSecString(biz.stateOrCountry),
          zipCode: cleanSecString(biz.zipCode),
        }
      : null;

  const rawFormer = Array.isArray(raw.formerNames) ? raw.formerNames : [];
  const formerNames: SecFormerName[] = [];
  for (const item of rawFormer) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = cleanSecString(row.name);
    if (!name) continue;
    formerNames.push({
      name,
      from: cleanSecString(row.from)?.slice(0, 10) ?? null,
      to: cleanSecString(row.to)?.slice(0, 10) ?? null,
    });
  }

  return {
    cik: padded,
    name: cleanSecString(raw.name),
    entityType: cleanSecString(raw.entityType),
    sic: cleanSecString(raw.sic),
    sicDescription: cleanSecString(raw.sicDescription),
    fiscalYearEnd: cleanSecString(raw.fiscalYearEnd),
    stateOfIncorporation:
      cleanSecString(raw.stateOfIncorporationDescription) ??
      cleanSecString(raw.stateOfIncorporation),
    category: cleanSecString(raw.category),
    ein: cleanSecString(raw.ein),
    tickers: Array.isArray(raw.tickers)
      ? raw.tickers.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      : [],
    exchanges: Array.isArray(raw.exchanges)
      ? raw.exchanges.filter((e): e is string => typeof e === "string" && e.trim().length > 0)
      : [],
    website: cleanSecString(raw.website),
    investorWebsite: cleanSecString(raw.investorWebsite),
    phone: cleanSecString(raw.phone),
    businessAddress,
    formerNames,
  };
}
