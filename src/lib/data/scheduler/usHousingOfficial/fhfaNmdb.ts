import { inflateRawSync } from "node:zlib";
import type { ObservationPoint } from "../types";
import { FHFA_NMDB_OUTSTANDING_ZIP_URL, FHFA_NMDB_SERIES } from "./catalog";

/**
 * FHFA National Mortgage Database (NMDB) — Outstanding Residential Mortgage Statistics
 *
 * Official Data Dictionary (June 26, 2026):
 * - GEOLEVEL="National", GEOID="USA", MARKET="All Mortgages"
 * - VALUE1: weighted by number of active mortgages at quarter-end
 * - VALUE2: weighted by unpaid principal balance (UPB) at quarter-end (dollar-weighted)
 * - Quarter obsDate follows repo quarterly convention (quarter start: YYYY-01-01 / 04-01 / 07-01 / 10-01).
 */

export function extractFirstCsvFromZip(zip: Uint8Array): string {
  const buffer = Buffer.from(zip);
  const centralSignature = 0x02014b50;
  let centralOffset = -1;
  for (let i = buffer.length - 46; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === centralSignature) {
      centralOffset = i;
      break;
    }
  }
  if (centralOffset < 0) throw new Error("FHFA NMDB ZIP central directory not found");

  const method = buffer.readUInt16LE(centralOffset + 10);
  const compressedSize = buffer.readUInt32LE(centralOffset + 20);
  const localOffset = buffer.readUInt32LE(centralOffset + 42);
  if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
    throw new Error("FHFA NMDB ZIP local header not found");
  }
  const fileNameLength = buffer.readUInt16LE(localOffset + 26);
  const extraLength = buffer.readUInt16LE(localOffset + 28);
  const dataOffset = localOffset + 30 + fileNameLength + extraLength;
  const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize);
  const uncompressed =
    method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
  if (!uncompressed) throw new Error(`FHFA NMDB ZIP unsupported compression method: ${method}`);
  return Buffer.from(uncompressed).toString("utf8");
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (ch === "," && !quoted) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseNmdbQuarter(period: string): Date | null {
  const m = period.trim().match(/^(\d{4})Q([1-4])$/i);
  if (!m) return null;
  const year = Number(m[1]);
  const quarter = Number(m[2]);
  return new Date(Date.UTC(year, (quarter - 1) * 3, 1));
}

export function parseFhfaNmdbOutstandingCsv(csvText: string): Map<string, ObservationPoint[]> {
  const lines = csvText.split(/\r?\n/);
  const headerLine = lines.find((l) => l.trim().length > 0);
  if (!headerLine) throw new Error("FHFA NMDB CSV is empty");
  const header = splitCsvLine(headerLine.replace(/^\uFEFF/, ""));
  const idx = (name: string): number => {
    const pos = header.indexOf(name);
    if (pos < 0) throw new Error(`FHFA NMDB CSV missing required column: ${name}`);
    return pos;
  };
  const iGeoId = idx("GEOID");
  const iMarket = idx("MARKET");
  const iPeriod = idx("PERIOD");
  const iSuppressed = idx("SUPPRESSED");
  const iSeriesId = idx("SERIESID");
  const iVal1 = idx("VALUE1");
  const iVal2 = idx("VALUE2");

  const wantedSpecs = FHFA_NMDB_SERIES.map((row) => {
    const [seriesId, col] = row.sourceSeriesKey.split("|") as [string, "VALUE1" | "VALUE2"];
    return { sourceSeriesKey: row.sourceSeriesKey, seriesId, col };
  });
  const wantedBySeriesId = new Map<string, { sourceSeriesKey: string; col: "VALUE1" | "VALUE2" }[]>();
  for (const spec of wantedSpecs) {
    const list = wantedBySeriesId.get(spec.seriesId) ?? [];
    list.push({ sourceSeriesKey: spec.sourceSeriesKey, col: spec.col });
    wantedBySeriesId.set(spec.seriesId, list);
  }

  const out = new Map<string, Map<number, ObservationPoint>>();
  for (const spec of wantedSpecs) out.set(spec.sourceSeriesKey, new Map());

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const fields = splitCsvLine(line);
    if (fields[iGeoId] !== "USA" || fields[iMarket] !== "All Mortgages") continue;
    if (fields[iSuppressed] === "1") continue;
    const seriesId = fields[iSeriesId] ?? "";
    const targets = wantedBySeriesId.get(seriesId);
    if (!targets) continue;
    const obsDate = parseNmdbQuarter(fields[iPeriod] ?? "");
    if (!obsDate) continue;

    for (const target of targets) {
      const raw = target.col === "VALUE1" ? fields[iVal1] : fields[iVal2];
      if (!raw) continue;
      const val = Number(raw);
      if (!Number.isFinite(val) || val < 0 || val > 100) continue;
      out.get(target.sourceSeriesKey)!.set(obsDate.getTime(), {
        obsDate,
        value: Number(val.toFixed(6)),
      });
    }
  }

  const result = new Map<string, ObservationPoint[]>();
  for (const [key, map] of out.entries()) {
    const sorted = [...map.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
    if (sorted.length < 40 || sorted[0]!.obsDate.getUTCFullYear() > 2013) {
      throw new Error(`FHFA NMDB series ${key} unexpectedly short: ${sorted.length} quarters`);
    }
    result.set(key, sorted);
  }
  return result;
}

let cachedNmdb: { at: number; series: Map<string, ObservationPoint[]> } | null = null;
const CACHE_TTL_MS = 60_000;

export async function fetchFhfaNmdbOutstandingSeries(): Promise<Map<string, ObservationPoint[]>> {
  if (cachedNmdb && Date.now() - cachedNmdb.at < CACHE_TTL_MS) {
    return cachedNmdb.series;
  }
  const res = await fetch(FHFA_NMDB_OUTSTANDING_ZIP_URL, {
    headers: {
      "User-Agent": process.env.FHFA_USER_AGENT?.trim() || "Mozilla/5.0 (compatible; finance-site-scheduler/1.0)",
      Accept: "application/zip,*/*",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`FHFA NMDB HTTP ${res.status}: ${FHFA_NMDB_OUTSTANDING_ZIP_URL}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > 20_000_000) throw new Error(`FHFA NMDB ZIP unexpectedly large: ${buf.length}`);
  const csv = extractFirstCsvFromZip(buf);
  const series = parseFhfaNmdbOutstandingCsv(csv);
  cachedNmdb = { at: Date.now(), series };
  return series;
}

export function clearFhfaNmdbCache(): void {
  cachedNmdb = null;
}
