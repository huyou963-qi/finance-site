import fs from "node:fs";
import * as XLSX from "xlsx";
import {
  eiaPetroleumMonthlyWorkbookUrl,
  findEiaPetroleumMonthlyBySourceKey,
} from "./catalog";
import { fetchEiaPetroleumWorkbookHttp } from "../eiaTransport";

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { at: number; workbook: XLSX.WorkBook }>();

function readWorkbook(buffer: Buffer, sourceSeriesKey: string): XLSX.WorkBook {
  const oleMagic = buffer.subarray(0, 8).toString("hex").toLowerCase();
  if (oleMagic !== "d0cf11e0a1b11ae1") {
    throw new Error(
      `EIA Monthly ${sourceSeriesKey}：下载内容不是 OLE/BIFF XLS（magic=${oleMagic || "empty"}）`,
    );
  }
  return XLSX.read(buffer, { type: "buffer", raw: true });
}

export async function fetchEiaPetroleumMonthlyWorkbook(
  sourceSeriesKey: string,
  options?: { url?: string; fixturePath?: string },
): Promise<XLSX.WorkBook> {
  if (!findEiaPetroleumMonthlyBySourceKey(sourceSeriesKey)) {
    throw new Error(`EIA Monthly：未登记 sourceSeriesKey=${sourceSeriesKey}`);
  }
  if (options?.fixturePath) {
    return readWorkbook(fs.readFileSync(options.fixturePath), sourceSeriesKey);
  }
  const url = options?.url ?? eiaPetroleumMonthlyWorkbookUrl(sourceSeriesKey);
  const cached = cache.get(url);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.workbook;

  const response = await fetchEiaPetroleumWorkbookHttp(url);
  if (!response.ok) {
    throw new Error(`EIA Monthly ${sourceSeriesKey} 抓取 HTTP ${response.status}: ${url}`);
  }
  const workbook = readWorkbook(Buffer.from(await response.arrayBuffer()), sourceSeriesKey);
  cache.set(url, { at: Date.now(), workbook });
  return workbook;
}

export function clearEiaPetroleumMonthlyCache(): void {
  cache.clear();
}
