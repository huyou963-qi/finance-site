import fs from "node:fs";
import { OWID_OIL_FALLBACK_CSV_URL, OWID_OIL_PRIMARY_CSV_URL } from "./catalog";

const CACHE_TTL_MS = 60_000;
const UA =
  process.env.OWID_USER_AGENT?.trim() || "finance-site-data-scheduler/1.0";

let cachedCsv: { at: number; url: string; text: string } | null = null;

async function downloadCsv(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/csv,text/plain,*/*" },
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`OWID CSV HTTP ${res.status}: ${url}`);
  }
  const text = await res.text();
  if (!text.startsWith("country,year,")) {
    throw new Error(`OWID CSV 首行格式异常：${url}`);
  }
  return text;
}

export async function fetchOwidOilCsv(options?: {
  url?: string;
  fixturePath?: string;
}): Promise<{ text: string; url: string }> {
  if (options?.fixturePath) {
    return { text: fs.readFileSync(options.fixturePath, "utf8"), url: options.fixturePath };
  }
  if (cachedCsv && Date.now() - cachedCsv.at < CACHE_TTL_MS && !options?.url) {
    return { text: cachedCsv.text, url: cachedCsv.url };
  }

  const urls = options?.url
    ? [options.url]
    : [OWID_OIL_PRIMARY_CSV_URL, OWID_OIL_FALLBACK_CSV_URL];
  let lastError: unknown;
  for (const url of urls) {
    try {
      const text = await downloadCsv(url);
      cachedCsv = { at: Date.now(), url, text };
      return { text, url };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function clearOwidOilCsvCache(): void {
  cachedCsv = null;
}
