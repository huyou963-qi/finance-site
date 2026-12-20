import fs from "node:fs";
import * as XLSX from "xlsx";
import { WB_CMO_FALLBACK_XLSX_URL, WB_CMO_PAGE_URL } from "./catalog";

const CACHE_TTL_MS = 60_000;
const UA =
  process.env.WB_USER_AGENT?.trim() ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36";

let cachedWorkbook: { at: number; url: string; workbook: XLSX.WorkBook } | null = null;

function readXlsx(buffer: Buffer): XLSX.WorkBook {
  const zipMagic = buffer.subarray(0, 4).toString("hex").toLowerCase();
  if (zipMagic !== "504b0304") {
    throw new Error(`WB CMO：下载内容不是 XLSX（magic=${zipMagic || "empty"}）`);
  }
  return XLSX.read(buffer, { type: "buffer", raw: true });
}

export async function discoverWbCmoMonthlyUrl(): Promise<string> {
  try {
    const res = await fetch(WB_CMO_PAGE_URL, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const html = await res.text();
      const matches = html.match(/https?:\/\/[^"'\s<>]+CMO-Historical-Data-Monthly\.xlsx/gi);
      if (matches && matches.length > 0) {
        return matches[0]!;
      }
    }
  } catch {
    // Fallback to last verified URL below.
  }
  return WB_CMO_FALLBACK_XLSX_URL;
}

export async function fetchWbCmoWorkbook(options?: {
  url?: string;
  fixturePath?: string;
}): Promise<{ workbook: XLSX.WorkBook; url: string }> {
  if (options?.fixturePath) {
    return { workbook: readXlsx(fs.readFileSync(options.fixturePath)), url: options.fixturePath };
  }
  if (cachedWorkbook && Date.now() - cachedWorkbook.at < CACHE_TTL_MS && !options?.url) {
    return { workbook: cachedWorkbook.workbook, url: cachedWorkbook.url };
  }

  const url = options?.url ?? (await discoverWbCmoMonthlyUrl());
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream",
    },
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`WB CMO 下载 HTTP ${res.status}: ${url}`);
  }
  const workbook = readXlsx(Buffer.from(await res.arrayBuffer()));
  cachedWorkbook = { at: Date.now(), url, workbook };
  return { workbook, url };
}

export function clearWbCmoCache(): void {
  cachedWorkbook = null;
}
