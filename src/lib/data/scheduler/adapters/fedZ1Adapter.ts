import { strFromU8, unzipSync } from "fflate";
import { Z1_PRIVATE_CREDIT_SERIES, Z1_ZIP_URL } from "../usPrivateCreditCatalog";
import type { FetchIncrementalResult, ObservationPoint } from "../types";
import { parseCsvLine } from "./ecbAdapter";

type Z1Column = { points: ObservationPoint[]; skippedInvalid: number };

function quarterDate(raw: string): Date | null {
  const match = /^(\d{4})[: -]?Q([1-4])$/i.exec(raw.trim());
  return match ? new Date(Date.UTC(Number(match[1]), (Number(match[2]) - 1) * 3, 1)) : null;
}

export function parseZ1Csv(csv: string, ids: ReadonlySet<string>): Map<string, Z1Column> {
  const [header, ...lines] = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const columns = parseCsvLine(header).flatMap((label, index) => {
    const match = /^(\w{11})\.Q$/i.exec(label.trim());
    const id = match?.[1].toUpperCase();
    return id && ids.has(id) ? [{ id, index, points: [] as ObservationPoint[], skippedInvalid: 0 }] : [];
  });
  if (!columns.length) return new Map();
  const dates = new Set<number>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const fields = parseCsvLine(line);
    const obsDate = quarterDate(fields[0]);
    if (!obsDate && /^\d{4}$/.test(fields[0].trim())) continue;
    if (!obsDate || dates.has(obsDate.getTime())) throw new Error("Z.1 CSV 日期无效或重复");
    dates.add(obsDate.getTime());
    for (const column of columns) {
      const raw = fields[column.index]?.trim();
      if (raw === "" || raw === "ND" || raw === "NA" || raw === ".") {
        column.skippedInvalid++;
        continue;
      }
      if (!raw || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) {
        throw new Error(`Z.1 ${column.id} 数值无效（${fields[0]}）`);
      }
      column.points.push({ obsDate, value: Number(raw) });
    }
  }
  return new Map(columns.map(({ id, points, skippedInvalid }) => [
    id, { points: points.sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()), skippedInvalid },
  ]));
}

export function readFedZ1Archive(bytes: Uint8Array) {
  const files = unzipSync(bytes, { filter: file => /\.csv$/i.test(file.name) });
  const byId = new Map<string, { filename: string; csv: string }[]>();
  const known = new Set(Z1_PRIVATE_CREDIT_SERIES.map(row => `${row.id}.Q`));
  for (const [path, file] of Object.entries(files)) {
    const filename = path.split("/").at(-1)?.toLowerCase() ?? "";
    const csv = strFromU8(file);
    const header = csv.slice(0, csv.indexOf("\n")).replace(/^\uFEFF/, "");
    for (const field of parseCsvLine(header)) {
      const code = field.trim().toUpperCase();
      if (!known.has(code)) continue;
      const candidates = byId.get(code) ?? [];
      candidates.push({ filename, csv });
      byId.set(code, candidates);
    }
  }
  const columns = new Map<string, Z1Column | undefined>();
  return {
    get(id: string) {
      if (columns.has(id)) return columns.get(id);
      const table = Z1_PRIVATE_CREDIT_SERIES.find(row => row.id === id)?.table.toLowerCase();
      const candidates = byId.get(`${id}.Q`) ?? [];
      const source = candidates.find(file => file.filename === `${table}.csv`) ?? candidates[0];
      const column = source ? parseZ1Csv(source.csv, new Set([id])).get(id) : undefined;
      columns.set(id, column);
      return column;
    },
  };
}

let cachedArchive: { expiresAt: number; data: Promise<ReturnType<typeof readFedZ1Archive>> } | undefined;

async function downloadArchive() {
  const response = await fetch(Z1_ZIP_URL, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Z.1 CSV archive HTTP ${response.status}`);
  return readFedZ1Archive(new Uint8Array(await response.arrayBuffer()));
}

export async function fetchFedZ1Series(id: string): Promise<FetchIncrementalResult> {
  if (!cachedArchive || cachedArchive.expiresAt <= Date.now()) {
    const data = downloadArchive().catch((error: unknown) => {
      if (cachedArchive?.data === data) cachedArchive = undefined;
      throw error;
    });
    cachedArchive = { expiresAt: Date.now() + 15 * 60_000, data };
  }
  const archive = await cachedArchive.data;
  const reference = archive.get("LA154104005")?.points.at(-1)?.obsDate;
  const series = archive.get(id);
  if (!reference || !series?.points.length) throw new Error(`Z.1 官方季度序列缺失或为空：${id}`);
  const dates = new Set(series.points.map(point => point.obsDate.getTime()));
  const recentMissing = Array.from({ length: 8 }, (_, index) =>
    new Date(Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth() - 3 * index, 1)),
  ).filter(date => !dates.has(date.getTime())).map(date => date.toISOString().slice(0, 10));
  return {
    ...series,
    sourceLatestObsDate: series.points.at(-1)!.obsDate,
    sourceMetadata: {
      url: Z1_ZIP_URL,
      series: `${id}.Q`,
      releaseQuarter: reference.toISOString().slice(0, 10),
      recentMissing,
    },
  };
}
