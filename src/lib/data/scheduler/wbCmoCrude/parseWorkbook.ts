import * as XLSX from "xlsx";
import type { ObservationPoint } from "../types";
import type { WbCmoCrudeSeries } from "./catalog";

const SHEET_NAME = "Monthly Prices";

export type ParsedWbCmoSeries = {
  points: ObservationPoint[];
  latestObsDate: Date;
  skippedInvalid: number;
};

function parseWbMonth(raw: unknown): Date | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{4})M(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1950 || month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month - 1, 1));
}

function isMissingCell(raw: unknown): boolean {
  if (raw == null) return true;
  if (typeof raw === "string") {
    const t = raw.trim();
    return t === "" || t === "…" || t === ".." || t === "..." || t === "-" || t === "n/a";
  }
  return false;
}

export function parseWbCmoWorkbook(
  workbook: XLSX.WorkBook,
  series: WbCmoCrudeSeries,
): ParsedWbCmoSeries {
  const sheet = workbook.Sheets[SHEET_NAME];
  if (!sheet) {
    throw new Error(
      `WB CMO ${series.code}：缺少 "${SHEET_NAME}" sheet（实际 ${workbook.SheetNames.join(", ")}）`,
    );
  }
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: null,
  });

  // Locate header row containing "Crude oil, average"
  const headerRowIdx = rows.findIndex(
    (row) => Array.isArray(row) && row.some((cell) => typeof cell === "string" && cell.trim() === "Crude oil, average"),
  );
  if (headerRowIdx < 0) {
    throw new Error(`WB CMO ${series.code}：未找到表头行（缺少 "Crude oil, average" 锚点）`);
  }
  const headerRow = rows[headerRowIdx]!;
  const unitRow = rows[headerRowIdx + 1] ?? [];
  const colIdx = headerRow.findIndex(
    (cell) => typeof cell === "string" && cell.trim() === series.columnHeader,
  );
  if (colIdx < 0) {
    throw new Error(`WB CMO ${series.code}：未找到目标列 "${series.columnHeader}"`);
  }
  const unitCell = typeof unitRow[colIdx] === "string" ? unitRow[colIdx].trim() : "";
  if (unitCell !== "($/bbl)") {
    throw new Error(`WB CMO ${series.code}：目标列单位 "${unitCell}" 非预期 "($/bbl)"`);
  }

  const points: ObservationPoint[] = [];
  let skippedInvalid = 0;
  let prevTime = -Infinity;
  const futureLimit = Date.now() + 45 * 86_400_000;

  for (let i = headerRowIdx + 2; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const obsDate = parseWbMonth(row[0]);
    if (!obsDate) continue;

    const rawVal = row[colIdx];
    if (isMissingCell(rawVal)) {
      skippedInvalid++;
      continue;
    }
    const num = typeof rawVal === "number" ? rawVal : Number(String(rawVal).replace(/,/g, "").trim());
    if (!Number.isFinite(num)) {
      throw new Error(`WB CMO ${series.code}：${String(row[0])} 数值无效（${String(rawVal)}）`);
    }
    if (num < series.minValue || num > series.maxValue) {
      throw new Error(
        `WB CMO ${series.code}：${String(row[0])} 数值 ${num} 超出 [${series.minValue}, ${series.maxValue}]`,
      );
    }
    if (obsDate.getTime() <= prevTime) {
      throw new Error(`WB CMO ${series.code}：月份未严格递增（${obsDate.toISOString().slice(0, 10)}）`);
    }
    if (obsDate.getTime() > futureLimit) {
      throw new Error(`WB CMO ${series.code}：出现异常未来月份（${obsDate.toISOString().slice(0, 10)}）`);
    }
    prevTime = obsDate.getTime();
    points.push({ obsDate, value: Math.round(num * 10_000) / 10_000 });
  }

  if (points.length === 0) {
    throw new Error(`WB CMO ${series.code}：解析后 0 个有效点`);
  }
  return {
    points,
    latestObsDate: points[points.length - 1]!.obsDate,
    skippedInvalid,
  };
}
