import type { ObservationPoint } from "../types";

/**
 * 解析 TradingEconomics 指标页 `#calendar` 表格中的实际发布历史行。
 *
 * 表格典型结构（2026-12 实测）：
 * | Calendar   | GMT      | (Event Name)              | Reference | Actual | Previous | Consensus | TEForecast |
 * | 2026-12-17 | 03:00 PM | Pending Home Sales MoM    | Nov       | -0.6%  | -4.5%    | 0.3%      | 0.8%       |
 * | 2026-12-16 | 12:00 PM | MBA Purchase Index        | Dec/11    | 148.7  | 149.0    |           |            |
 *
 * 支持月度 Reference（`Nov` / `Nov 2026`）与周度 Reference（`Dec/11`），
 * 根据发布日期（`Calendar` 列 YYYY-MM-DD）自动推断跨年年份（例如 1 月发布 12 月数据 → 发布年 - 1）。
 */

const MONTH_ABBR: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function stripTags(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseNumericCell(raw: string): number | null {
  const cleaned = raw.replace(/[,%\s]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function resolveReferenceObsDate(
  releaseDateIso: string,
  referenceText: string,
  kind: "monthly" | "weekly",
): Date | null {
  const relMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(releaseDateIso.trim());
  if (!relMatch) return null;
  const relYear = Number(relMatch[1]);
  const relMonth = Number(relMatch[2]) - 1; // 0-11
  const ref = referenceText.trim();

  if (kind === "weekly") {
    // e.g. "Dec/11" or "Jan/02"
    const wm = /^([A-Za-z]{3,9})\/(\d{1,2})$/.exec(ref);
    if (!wm) return null;
    const mon = MONTH_ABBR[wm[1]!.slice(0, 3).toLowerCase()];
    const day = Number(wm[2]);
    if (mon == null || day < 1 || day > 31) return null;
    // If released in Jan/Feb for a Nov/Dec week, it belongs to relYear - 1
    const year = relMonth <= 1 && mon >= 10 ? relYear - 1 : relYear;
    return new Date(Date.UTC(year, mon, day));
  }

  // monthly: "Nov", "Nov 2026", "Nov/2026"
  const explicitYear = /^([A-Za-z]{3,9})[\s/]+(\d{4})$/.exec(ref);
  if (explicitYear) {
    const mon = MONTH_ABBR[explicitYear[1]!.slice(0, 3).toLowerCase()];
    if (mon == null) return null;
    return new Date(Date.UTC(Number(explicitYear[2]), mon, 1));
  }
  const monOnly = /^([A-Za-z]{3,9})$/.exec(ref);
  if (!monOnly) return null;
  const mon = MONTH_ABBR[monOnly[1]!.slice(0, 3).toLowerCase()];
  if (mon == null) return null;
  // Monthly macro release is always for a past or same month; if ref month > relMonth + 1, it is prior year
  const year = mon > relMonth + 1 ? relYear - 1 : relYear;
  return new Date(Date.UTC(year, mon, 1));
}

export function parseTeCalendarActuals(
  html: string,
  kind: "monthly" | "weekly",
): ObservationPoint[] {
  const tableMatch = /id="calendar"[\s\S]*?<\/table>/i.exec(html);
  if (!tableMatch) {
    throw new Error("TE 指标页缺 #calendar 表格（页面结构可能已变更）");
  }
  const trs = tableMatch[0].match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const byTime = new Map<number, ObservationPoint>();

  for (const tr of trs) {
    const cells = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    if (cells.length < 5) continue;
    const releaseDateIso = cells[0] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDateIso)) continue;
    // TE calendar rows typically have: [Calendar, GMT, EventName, Reference, Actual, Previous, ...]
    // Some pages omit EventName if 7 cols vs 8 cols; detect Reference & Actual reliably:
    const hasEventCol = cells.length >= 6 && !/^[A-Za-z]{3,9}(?:\/\d{1,2}|\s+\d{4})?$/.test(cells[2] ?? "");
    const refIdx = hasEventCol ? 3 : 2;
    const actualIdx = refIdx + 1;
    const refText = cells[refIdx] ?? "";
    const actualRaw = cells[actualIdx] ?? "";

    const value = parseNumericCell(actualRaw);
    if (value == null) continue; // Future release row with empty Actual

    const obsDate = resolveReferenceObsDate(releaseDateIso, refText, kind);
    if (!obsDate) continue;

    byTime.set(obsDate.getTime(), { obsDate, value });
  }

  const points = [...byTime.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
  if (points.length === 0) {
    throw new Error("TE #calendar 表格未解析出任何已发布实际值");
  }
  return points;
}
