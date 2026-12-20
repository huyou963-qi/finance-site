import * as XLSX from "xlsx";
import type { ObservationPoint } from "../types";
import { HUD_HOUSING_DEMAND_XLSX_URL } from "./catalog";

/**
 * HUD User — U.S. Housing Market Conditions (USHMC) HousingDemand.xlsx
 *
 * Official U.S. Department of Housing and Urban Development workbook compiling
 * NAR Existing Home Sales:
 * - Sheet `Sales_Monthly`, column `ExSold_US` (thousands, SAAR, since 2012-01):
 *   multiplied by 1000 to match FRED `EXHOSLUSM495S` unit (`套(SAAR)`).
 *   Verified 8/8 overlapping months match FRED `EXHOSLUSM495S` to the exact integer.
 * - Sheet `Sales_Annual`, column `ExSold_US` (thousands, since 1968):
 *   multiplied by 1000 (`套`) for 58-year secular cycle analysis.
 */

export type HudExistingHomeSalesData = {
  /** Monthly SAAR Existing Home Sales in units (ExSold_US * 1000), since 2012-01 */
  monthlyUnits: ObservationPoint[];
  /** Annual Existing Home Sales in units (ExSold_US * 1000), since 1968 */
  annualUnits: ObservationPoint[];
  /** Monthly Existing Home Median Sales Price in USD (ExistingPrices_Monthly.Price_US) */
  existingPriceMonthly: ObservationPoint[];
  /** Annual Existing Home Median Sales Price in USD (Prices_Annual.ExPrice_US), since 1968 */
  existingPriceAnnual: ObservationPoint[];
  /** Monthly NAR Housing Affordability Index Fixed (HAI_Monthly.FIXED_US) */
  haiMonthly: ObservationPoint[];
  /** Annual NAR Housing Affordability Index Fixed (HAI_Annual.FIXED_US), since 1970 */
  haiAnnual: ObservationPoint[];
};

function parseExcelMonthCell(raw: unknown): Date | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 10000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (!parsed || parsed.y < 1960 || parsed.m < 1 || parsed.m > 12) return null;
    return new Date(Date.UTC(parsed.y, parsed.m - 1, 1));
  }
  const s = String(raw ?? "").trim();
  const iso = s.match(/^(\d{4})-(\d{2})/);
  if (iso) {
    return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, 1));
  }
  return null;
}

function parseThousandsToUnits(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  if (!s || /^na$/i.test(s)) return null;
  const n = typeof raw === "number" ? raw : Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n > 20_000) return null;
  return Math.round(n * 1000);
}

export function parseHudHousingDemandWorkbook(buffer: Buffer): HudExistingHomeSalesData {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });

  // 1. Sales_Monthly -> ExSold_US
  const monthlySheet = wb.Sheets.Sales_Monthly;
  if (!monthlySheet) throw new Error("HUD HousingDemand workbook missing Sales_Monthly sheet");
  const mRows = XLSX.utils.sheet_to_json<unknown[]>(monthlySheet, { header: 1, defval: "" });
  const mHeader = (mRows[0] ?? []).map((x) => String(x ?? "").trim());
  const mCol = mHeader.indexOf("ExSold_US");
  if (mCol < 0) throw new Error("HUD Sales_Monthly missing ExSold_US column");

  const monthlyMap = new Map<number, ObservationPoint>();
  for (const row of mRows.slice(1)) {
    const obsDate = parseExcelMonthCell(row[0]);
    const value = parseThousandsToUnits(row[mCol]);
    if (!obsDate || value == null) continue;
    monthlyMap.set(obsDate.getTime(), { obsDate, value });
  }
  const monthlyUnits = [...monthlyMap.values()].sort(
    (a, b) => a.obsDate.getTime() - b.obsDate.getTime(),
  );
  if (monthlyUnits.length < 150 || monthlyUnits[0]!.obsDate.getUTCFullYear() > 2012) {
    throw new Error(`HUD Sales_Monthly ExSold_US unexpectedly short: ${monthlyUnits.length} months`);
  }

  // 2. Sales_Annual -> ExSold_US
  const annualSheet = wb.Sheets.Sales_Annual;
  if (!annualSheet) throw new Error("HUD HousingDemand workbook missing Sales_Annual sheet");
  const aRows = XLSX.utils.sheet_to_json<unknown[]>(annualSheet, { header: 1, defval: "" });
  const aHeader = (aRows[0] ?? []).map((x) => String(x ?? "").trim());
  const aCol = aHeader.indexOf("ExSold_US");
  if (aCol < 0) throw new Error("HUD Sales_Annual missing ExSold_US column");

  const annualMap = new Map<number, ObservationPoint>();
  for (const row of aRows.slice(1)) {
    const year = Number(String(row[0] ?? "").trim());
    const value = parseThousandsToUnits(row[aCol]);
    if (!Number.isInteger(year) || year < 1968 || year > 2100 || value == null) continue;
    const obsDate = new Date(Date.UTC(year, 0, 1));
    annualMap.set(obsDate.getTime(), { obsDate, value });
  }
  const annualUnits = [...annualMap.values()].sort(
    (a, b) => a.obsDate.getTime() - b.obsDate.getTime(),
  );
  if (annualUnits.length < 50 || annualUnits[0]!.obsDate.getUTCFullYear() > 1968) {
    throw new Error(`HUD Sales_Annual ExSold_US unexpectedly short: ${annualUnits.length} years`);
  }

function parsePositiveNumber(raw: unknown, maxVal = 1e9): number | null {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  if (!s || /^na$/i.test(s)) return null;
  const n = typeof raw === "number" ? raw : Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n > maxVal) return null;
  return n;
}

function parseOptionalMonthlyColumn(
  wb: XLSX.WorkBook,
  sheetName: string,
  colName: string,
  maxVal = 1e9,
): ObservationPoint[] {
  const sheet = wb.Sheets[sheetName];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  const header = (rows[0] ?? []).map((x) => String(x ?? "").trim());
  const colIdx = header.indexOf(colName);
  if (colIdx < 0) return [];
  const map = new Map<number, ObservationPoint>();
  for (const row of rows.slice(1)) {
    const obsDate = parseExcelMonthCell(row[0]);
    const value = parsePositiveNumber(row[colIdx], maxVal);
    if (!obsDate || value == null) continue;
    map.set(obsDate.getTime(), { obsDate, value });
  }
  return [...map.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
}

function parseOptionalAnnualColumn(
  wb: XLSX.WorkBook,
  sheetName: string,
  colName: string,
  minYear: number,
  maxVal = 1e9,
): ObservationPoint[] {
  const sheet = wb.Sheets[sheetName];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  const header = (rows[0] ?? []).map((x) => String(x ?? "").trim());
  const colIdx = header.indexOf(colName);
  if (colIdx < 0) return [];
  const map = new Map<number, ObservationPoint>();
  for (const row of rows.slice(1)) {
    const year = Number(String(row[0] ?? "").trim());
    const value = parsePositiveNumber(row[colIdx], maxVal);
    if (!Number.isInteger(year) || year < minYear || year > 2100 || value == null) continue;
    const obsDate = new Date(Date.UTC(year, 0, 1));
    map.set(obsDate.getTime(), { obsDate, value });
  }
  return [...map.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
}

  const existingPriceMonthly = parseOptionalMonthlyColumn(wb, "ExistingPrices_Monthly", "Price_US", 50_000_000);
  const existingPriceAnnual = parseOptionalAnnualColumn(wb, "Prices_Annual", "ExPrice_US", 1968, 50_000_000);
  const haiMonthly = parseOptionalMonthlyColumn(wb, "HAI_Monthly", "FIXED_US", 1_000);
  const haiAnnual = parseOptionalAnnualColumn(wb, "HAI_Annual", "FIXED_US", 1970, 1_000);

  return {
    monthlyUnits,
    annualUnits,
    existingPriceMonthly,
    existingPriceAnnual,
    haiMonthly,
    haiAnnual,
  };
}

/**
 * Filter HUD monthly Existing Home Sales points to historical months strictly
 * earlier than `fredEarliestObsDate` (when FRED data exists), after checking
 * overlapping months agree within tolerance (default 1%).
 */
export function selectHudHistoricalBackfillPoints(
  hudMonthly: readonly ObservationPoint[],
  existingFredPoints: readonly ObservationPoint[],
  toleranceRatio = 0.01,
): { pointsToUpsert: ObservationPoint[]; overlapChecked: number; maxOverlapDiffRatio: number } {
  if (!existingFredPoints.length) {
    return { pointsToUpsert: [...hudMonthly], overlapChecked: 0, maxOverlapDiffRatio: 0 };
  }
  const fredByTime = new Map(existingFredPoints.map((p) => [p.obsDate.getTime(), p.value]));
  const fredEarliestMs = Math.min(...existingFredPoints.map((p) => p.obsDate.getTime()));

  let overlapChecked = 0;
  let maxOverlapDiffRatio = 0;
  for (const pt of hudMonthly) {
    const fredVal = fredByTime.get(pt.obsDate.getTime());
    if (fredVal == null || fredVal <= 0) continue;
    overlapChecked++;
    const diffRatio = Math.abs(pt.value - fredVal) / fredVal;
    if (diffRatio > maxOverlapDiffRatio) maxOverlapDiffRatio = diffRatio;
    if (diffRatio > toleranceRatio) {
      throw new Error(
        `HUD vs FRED EXHOSLUSM495S overlap mismatch at ${pt.obsDate.toISOString().slice(0, 10)}: HUD=${pt.value}, FRED=${fredVal}`,
      );
    }
  }

  const pointsToUpsert = hudMonthly.filter((p) => p.obsDate.getTime() < fredEarliestMs);
  return { pointsToUpsert, overlapChecked, maxOverlapDiffRatio };
}

let cachedHud: { at: number; data: HudExistingHomeSalesData } | null = null;
const CACHE_TTL_MS = 60_000;

export async function fetchHudExistingHomeSales(): Promise<HudExistingHomeSalesData> {
  if (cachedHud && Date.now() - cachedHud.at < CACHE_TTL_MS) {
    return cachedHud.data;
  }
  const res = await fetch(HUD_HOUSING_DEMAND_XLSX_URL, {
    headers: {
      "User-Agent": process.env.HUD_USER_AGENT?.trim() || "Mozilla/5.0 (compatible; finance-site-scheduler/1.0)",
      Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`HUD HousingDemand HTTP ${res.status}: ${HUD_HOUSING_DEMAND_XLSX_URL}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20_000_000) throw new Error(`HUD HousingDemand workbook unexpectedly large: ${buf.length}`);
  const data = parseHudHousingDemandWorkbook(buf);
  cachedHud = { at: Date.now(), data };
  return data;
}

export function clearHudExistingHomeSalesCache(): void {
  cachedHud = null;
}
