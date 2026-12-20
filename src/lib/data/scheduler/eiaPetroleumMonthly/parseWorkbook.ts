import * as XLSX from "xlsx";
import type { ObservationPoint } from "../types";
import type { EiaPetroleumMonthlySeries } from "./catalog";

const DATA_SHEET = "Data 1";
const CONTENTS_SHEET = "Contents";

export type ParsedEiaMonthlyWorkbook = {
  points: ObservationPoint[];
  latestObsDate: Date;
  skippedInvalid: number;
};

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseExcelMonthStart(raw: unknown, rowNumber: number): Date {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new Error(`EIA Monthly：第 ${rowNumber} 行日期不是 Excel 序列号`);
  }
  const parsed = XLSX.SSF.parse_date_code(raw);
  if (!parsed || !parsed.y || !parsed.m) {
    throw new Error(`EIA Monthly：第 ${rowNumber} 行日期无法解析（${String(raw)}）`);
  }
  // Normalize monthly observation to YYYY-MM-01 UTC (standard mds monthly convention).
  return new Date(Date.UTC(parsed.y, parsed.m - 1, 1));
}

function parseUsMonthYear(raw: unknown): Date {
  if (typeof raw !== "string") {
    throw new Error("EIA Monthly：Contents 缺少 Latest Data for 月份");
  }
  const trimmed = raw.trim();
  const mMy = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (mMy) {
    return new Date(Date.UTC(Number(mMy[2]), Number(mMy[1]) - 1, 1));
  }
  const mMdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (mMdy) {
    return new Date(Date.UTC(Number(mMdy[3]), Number(mMdy[1]) - 1, 1));
  }
  throw new Error(`EIA Monthly：Latest Data for 格式异常（${raw}）`);
}

export function parseEiaMonthlyWorkbook(
  workbook: XLSX.WorkBook,
  series: EiaPetroleumMonthlySeries,
): ParsedEiaMonthlyWorkbook {
  const dataSheet = workbook.Sheets[DATA_SHEET];
  const contentsSheet = workbook.Sheets[CONTENTS_SHEET];
  if (!dataSheet || !contentsSheet) {
    throw new Error(
      `EIA Monthly ${series.sourceSeriesKey}：缺少 ${CONTENTS_SHEET}/${DATA_SHEET} sheet`,
    );
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(dataSheet, {
    header: 1,
    raw: true,
    defval: null,
  });
  if (
    rows[0]?.[0] !== "Back to Contents" ||
    rows[1]?.[0] !== "Sourcekey" ||
    rows[1]?.[1] !== series.sourceSeriesKey ||
    rows[2]?.[0] !== "Date"
  ) {
    throw new Error(
      `EIA Monthly ${series.sourceSeriesKey}：Data 1 锚点或 Sourcekey 不匹配，源结构可能已变`,
    );
  }

  const points: ObservationPoint[] = [];
  let previousTime = -Infinity;
  const futureLimit = Date.now() + 45 * 86_400_000;
  for (let index = 3; index < rows.length; index++) {
    const rawDate = rows[index]?.[0];
    const rawValue = rows[index]?.[1];
    if (rawDate == null && rawValue == null) continue;

    const obsDate = parseExcelMonthStart(rawDate, index + 1);
    const value = typeof rawValue === "number" ? rawValue : Number.NaN;
    if (!Number.isFinite(value)) {
      throw new Error(`EIA Monthly ${series.sourceSeriesKey}：第 ${index + 1} 行数值无效`);
    }
    if (value < series.minValue || value > series.maxValue) {
      throw new Error(
        `EIA Monthly ${series.sourceSeriesKey}：第 ${index + 1} 行 ${value} 超出 [${series.minValue}, ${series.maxValue}]`,
      );
    }
    if (obsDate.getTime() <= previousTime) {
      throw new Error(`EIA Monthly ${series.sourceSeriesKey}：月份未严格递增（${isoDay(obsDate)}）`);
    }
    if (obsDate.getTime() > futureLimit) {
      throw new Error(`EIA Monthly ${series.sourceSeriesKey}：出现异常未来月份 ${isoDay(obsDate)}`);
    }
    previousTime = obsDate.getTime();
    points.push({ obsDate, value });
  }

  if (points.length === 0) {
    throw new Error(`EIA Monthly ${series.sourceSeriesKey}：解析后 0 个有效点`);
  }

  const contentsRows = XLSX.utils.sheet_to_json<unknown[]>(contentsSheet, {
    header: 1,
    raw: true,
    defval: null,
  });
  const summaryRow = contentsRows.find((row) => row[0] === DATA_SHEET);
  if (!summaryRow || summaryRow[2] !== 1 || summaryRow[3] !== "Monthly") {
    throw new Error(`EIA Monthly ${series.sourceSeriesKey}：Contents 的 Data 1 摘要异常`);
  }
  const declaredLatest = parseUsMonthYear(summaryRow[4]);
  const latestObsDate = points[points.length - 1]!.obsDate;
  if (declaredLatest.getTime() !== latestObsDate.getTime()) {
    throw new Error(
      `EIA Monthly ${series.sourceSeriesKey}：Contents 最新月 ${isoDay(declaredLatest)} 与数据末行 ${isoDay(latestObsDate)} 不一致`,
    );
  }

  return { points, latestObsDate, skippedInvalid: 0 };
}
