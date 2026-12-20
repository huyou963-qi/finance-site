import type { ObservationPoint } from "../types";
import type { OwidOilSeries } from "./catalog";

export type ParsedOwidOilSeries = {
  points: ObservationPoint[];
  latestObsDate: Date;
  skippedInvalid: number;
};

/** RFC-4180 minimal CSV line splitter handling quoted commas. */
function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseOwidOilCsv(csvText: string, series: OwidOilSeries): ParsedOwidOilSeries {
  const lines = csvText.split(/\r?\n/);
  if (lines.length < 2) {
    throw new Error(`OWID ${series.code}：CSV 内容过短`);
  }
  const header = splitCsvLine(lines[0]!.replace(/^\uFEFF/, ""));
  const countryIdx = header.indexOf("country");
  const yearIdx = header.indexOf("year");
  const valueIdx = header.indexOf(series.column);
  if (countryIdx < 0 || yearIdx < 0 || valueIdx < 0) {
    throw new Error(
      `OWID ${series.code}：表头缺少必需列（country=${countryIdx}, year=${yearIdx}, ${series.column}=${valueIdx}）`,
    );
  }

  const points: ObservationPoint[] = [];
  let skippedInvalid = 0;
  let prevYear = -Infinity;
  const maxYear = new Date().getUTCFullYear() + 1;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    // Fast pre-check before splitting all 130+ columns for every non-matching country.
    if (!line.startsWith(`${series.entity},`) && !line.startsWith(`"${series.entity}",`)) {
      continue;
    }
    const cols = splitCsvLine(line);
    if (cols[countryIdx] !== series.entity) continue;

    const year = Number(cols[yearIdx]);
    if (!Number.isInteger(year) || year < 1850 || year > maxYear) {
      throw new Error(`OWID ${series.code}：年份异常（${cols[yearIdx]}）`);
    }
    const rawVal = (cols[valueIdx] ?? "").trim();
    if (!rawVal) {
      skippedInvalid++;
      continue;
    }
    const value = Number(rawVal);
    if (!Number.isFinite(value)) {
      throw new Error(`OWID ${series.code}：${year} 数值无效（${rawVal}）`);
    }
    if (value < series.minValue || value > series.maxValue) {
      throw new Error(
        `OWID ${series.code}：${year} 数值 ${value} 超出 [${series.minValue}, ${series.maxValue}]`,
      );
    }
    if (year <= prevYear) {
      throw new Error(`OWID ${series.code}：年份未严格递增（${year}）`);
    }
    prevYear = year;
    points.push({
      obsDate: new Date(Date.UTC(year, 0, 1)),
      value: Math.round(value * 1_000) / 1_000,
    });
  }

  if (points.length === 0) {
    throw new Error(`OWID ${series.code}：解析后 0 个有效点（entity=${series.entity}）`);
  }
  return {
    points,
    latestObsDate: points[points.length - 1]!.obsDate,
    skippedInvalid,
  };
}
