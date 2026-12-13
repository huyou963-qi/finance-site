import * as XLSX from "xlsx";
import type { ObservationPoint } from "../types";
import { NAHB_HMI_PAGE_URL } from "./catalog";

const NAHB_ORIGIN = "https://www.nahb.org";
const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export type NahbHmiSeriesKey =
  | "hmi_composite"
  | "hmi_present"
  | "hmi_future_6m"
  | "hmi_traffic";

export type NahbHmiBundle = {
  t2Url: string;
  t3Url: string;
  series: Record<NahbHmiSeriesKey, ObservationPoint[]>;
};

function decodeHtmlAttr(raw: string): string {
  return raw.replace(/&amp;/g, "&").trim();
}

function normalizeMonthCell(raw: unknown): number | null {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .slice(0, 3);
  return MONTH_INDEX[s] ?? null;
}

function parseFiniteIndex(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Number(n.toFixed(4));
}

function sortAndValidateMonthly(points: ObservationPoint[], label: string): ObservationPoint[] {
  const byTime = new Map<number, ObservationPoint>();
  for (const pt of points) {
    byTime.set(pt.obsDate.getTime(), pt);
  }
  const sorted = [...byTime.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
  if (sorted.length < 400 || sorted[0]!.obsDate.getUTCFullYear() > 1985) {
    throw new Error(`NAHB ${label} history unexpectedly short: ${sorted.length} rows`);
  }
  return sorted;
}

/** Discover official Table 2 (National HMI) and Table 3 (Components) XLS download URLs from NAHB landing page. */
export function discoverNahbHmiUrls(html: string): { t2Url: string; t3Url: string } {
  const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => decodeHtmlAttr(m[1]!));
  const findBest = (pattern: RegExp, label: string): string => {
    const candidates = hrefs
      .filter((h) => pattern.test(h))
      .map((h) => {
        const url = new URL(h, NAHB_ORIGIN);
        if (url.origin !== NAHB_ORIGIN) return null;
        const ym = url.pathname.match(/(20\d{2})[-_/]?(\d{2})/) ?? url.pathname.match(/(\d{6})/);
        const sortKey = ym ? (ym[2] ? `${ym[1]}${ym[2]}` : ym[1]!) : "000000";
        return { href: url.href, sortKey };
      })
      .filter((x): x is { href: string; sortKey: string } => x !== null)
      .sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    if (!candidates[0]) throw new Error(`NAHB HMI landing page missing ${label} workbook link`);
    return candidates[0].href;
  };
  return {
    t2Url: findBest(/t2[-_][^"']*national[-_]?hmi[-_]?history[^"']*\.xlsx?/i, "Table 2 (National HMI History)"),
    t3Url: findBest(
      /t3[-_][^"']*national[-_]?hmi[-_]?components[-_]?history[^"']*\.xlsx?/i,
      "Table 3 (National HMI Components History)",
    ),
  };
}

/**
 * Parse NAHB Table 2 (`Table2 HMI(History)`):
 * Row header has ["", "Jan", "Feb", ..., "Dec"], subsequent rows are [year, janVal, ..., decVal].
 */
export function parseNahbTable2Composite(buffer: Buffer): ObservationPoint[] {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = wb.SheetNames.find((n) => /hmi/i.test(n)) ?? wb.SheetNames[0];
  if (!sheetName) throw new Error("NAHB Table 2 workbook has no sheets");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName]!, { header: 1, defval: "" });

  let monthCols: { col: number; month: number }[] | null = null;
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i] ?? [];
    const mapped: { col: number; month: number }[] = [];
    for (let c = 0; c < r.length; c++) {
      const m = normalizeMonthCell(r[c]);
      if (m != null) mapped.push({ col: c, month: m });
    }
    if (mapped.length === 12) {
      monthCols = mapped;
      headerRowIdx = i;
      break;
    }
  }
  if (!monthCols || headerRowIdx < 0) {
    throw new Error("NAHB Table 2 missing Jan–Dec column header row");
  }

  const points: ObservationPoint[] = [];
  for (const row of rows.slice(headerRowIdx + 1)) {
    const yearNum = Number(String(row[0] ?? "").trim());
    if (!Number.isInteger(yearNum) || yearNum < 1985 || yearNum > 2100) continue;
    for (const { col, month } of monthCols) {
      const val = parseFiniteIndex(row[col]);
      if (val == null) continue;
      points.push({ obsDate: new Date(Date.UTC(yearNum, month - 1, 1)), value: val });
    }
  }
  return sortAndValidateMonthly(points, "Table 2 composite");
}

/**
 * Parse NAHB Table 3 (`Table3 HMIComponents(History)`):
 * Contains three blocks stacked vertically:
 *   1. "Single-Family: Present"
 *   2. "Single-Family: Next Six Months"
 *   3. "Traffic of Prospective Buyers"
 * Each block has a year header row ["", 1985, 1986, ...] followed by 12 month rows ("Jan.".."Dec.").
 */
export function parseNahbTable3Components(
  buffer: Buffer,
): Record<Exclude<NahbHmiSeriesKey, "hmi_composite">, ObservationPoint[]> {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = wb.SheetNames.find((n) => /component|hmi/i.test(n)) ?? wb.SheetNames[0];
  if (!sheetName) throw new Error("NAHB Table 3 workbook has no sheets");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName]!, { header: 1, defval: "" });

  const buckets: Record<Exclude<NahbHmiSeriesKey, "hmi_composite">, ObservationPoint[]> = {
    hmi_present: [],
    hmi_future_6m: [],
    hmi_traffic: [],
  };

  let activeKey: Exclude<NahbHmiSeriesKey, "hmi_composite"> | null = null;
  let yearCols: { col: number; year: number }[] = [];

  for (const row of rows) {
    const first = String(row[0] ?? "").trim();
    if (/single[-\s]*family\s*:\s*present/i.test(first)) {
      activeKey = "hmi_present";
      yearCols = [];
      continue;
    }
    if (/single[-\s]*family\s*:\s*next\s*six\s*months/i.test(first)) {
      activeKey = "hmi_future_6m";
      yearCols = [];
      continue;
    }
    if (/traffic\s+of\s+prospective\s+buyers/i.test(first)) {
      activeKey = "hmi_traffic";
      yearCols = [];
      continue;
    }
    if (!activeKey) continue;

    // Detect year header row (at least 10 valid integer years >= 1985)
    const detectedYears: { col: number; year: number }[] = [];
    for (let c = 1; c < row.length; c++) {
      const y = Number(String(row[c] ?? "").trim());
      if (Number.isInteger(y) && y >= 1985 && y <= 2100) {
        detectedYears.push({ col: c, year: y });
      }
    }
    if (detectedYears.length >= 10) {
      yearCols = detectedYears;
      continue;
    }

    const month = normalizeMonthCell(first);
    if (month == null || !yearCols.length) continue;
    for (const { col, year } of yearCols) {
      const val = parseFiniteIndex(row[col]);
      if (val == null) continue;
      buckets[activeKey].push({ obsDate: new Date(Date.UTC(year, month - 1, 1)), value: val });
    }
  }

  return {
    hmi_present: sortAndValidateMonthly(buckets.hmi_present, "Table 3 present"),
    hmi_future_6m: sortAndValidateMonthly(buckets.hmi_future_6m, "Table 3 future 6m"),
    hmi_traffic: sortAndValidateMonthly(buckets.hmi_traffic, "Table 3 traffic"),
  };
}

let cachedBundle: { at: number; bundle: NahbHmiBundle } | null = null;
const CACHE_TTL_MS = 60_000;

async function fetchBinary(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": process.env.NAHB_USER_AGENT?.trim() || "Mozilla/5.0 (compatible; finance-site-scheduler/1.0)",
      Accept: "*/*",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`NAHB HMI HTTP ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 10_000_000) throw new Error(`NAHB HMI workbook unexpectedly large: ${buf.length}`);
  return buf;
}

export async function fetchNahbHmiBundle(): Promise<NahbHmiBundle> {
  if (cachedBundle && Date.now() - cachedBundle.at < CACHE_TTL_MS) {
    return cachedBundle.bundle;
  }
  const pageRes = await fetch(NAHB_HMI_PAGE_URL, {
    headers: {
      "User-Agent": process.env.NAHB_USER_AGENT?.trim() || "Mozilla/5.0 (compatible; finance-site-scheduler/1.0)",
      Accept: "text/html,*/*",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(45_000),
  });
  if (!pageRes.ok) throw new Error(`NAHB HMI landing page HTTP ${pageRes.status}`);
  const { t2Url, t3Url } = discoverNahbHmiUrls(await pageRes.text());
  const [t2Buf, t3Buf] = await Promise.all([fetchBinary(t2Url), fetchBinary(t3Url)]);
  const composite = parseNahbTable2Composite(t2Buf);
  const components = parseNahbTable3Components(t3Buf);
  const bundle: NahbHmiBundle = {
    t2Url,
    t3Url,
    series: {
      hmi_composite: composite,
      ...components,
    },
  };
  cachedBundle = { at: Date.now(), bundle };
  return bundle;
}

export function clearNahbHmiCache(): void {
  cachedBundle = null;
}
