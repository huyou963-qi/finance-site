import type { StockChartFrequency } from "./chartConfig";

export type CategoryDateSpan = {
  startIso: string;
  endIso: string;
  anchorIso: string;
};

const DAY_MS = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function monthEndIso(year: number, month1To12: number): string {
  const d = new Date(Date.UTC(year, month1To12, 0));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function quarterSpan(year: number, quarter: number): CategoryDateSpan {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = quarter * 3;
  const endIso = monthEndIso(year, endMonth);
  return {
    startIso: `${year}-${pad2(startMonth)}-01`,
    endIso,
    anchorIso: endIso,
  };
}

function shiftIsoDays(iso: string, deltaDays: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Parse a chart category label (stock chart or remote macro/K-line label) into its
 * inclusive ISO date span `[startIso, endIso]` and representative `anchorIso`.
 *
 * When `frequency` is provided for `YYYY-MM-DD` labels (e.g. stock chart month-end,
 * week-end, or calendar-quarter-end samples), the returned span covers that whole period
 * so higher-frequency dates inside the period map cleanly to the enclosing bar/point.
 */
export function stockCategoryDateSpan(
  label: string,
  frequency?: StockChartFrequency,
): CategoryDateSpan | null {
  const s = label.trim();
  if (!s) return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    if (frequency === "month") {
      return {
        startIso: `${isoMatch[1]}-${isoMatch[2]}-01`,
        endIso: monthEndIso(year, month),
        anchorIso: s,
      };
    }
    if (frequency === "calendarQuarter") {
      const q = Math.floor((month - 1) / 3) + 1;
      const span = quarterSpan(year, q);
      return { ...span, anchorIso: s };
    }
    if (frequency === "week") {
      return {
        startIso: shiftIsoDays(s, -6),
        endIso: s,
        anchorIso: s,
      };
    }
    return { startIso: s, endIso: s, anchorIso: s };
  }

  const ymMatch = /^(\d{4})-(\d{2})$/.exec(s);
  if (ymMatch) {
    const endIso = monthEndIso(Number(ymMatch[1]), Number(ymMatch[2]));
    return {
      startIso: `${ymMatch[1]}-${ymMatch[2]}-01`,
      endIso,
      anchorIso: endIso,
    };
  }

  const qMatch = /^(?:FY)?(\d{4})[-/\s]?Q([1-4])$/i.exec(s);
  if (qMatch) {
    return quarterSpan(Number(qMatch[1]), Number(qMatch[2]));
  }

  const yMatch = /^(?:FY)?(\d{4})$/i.exec(s);
  if (yMatch) {
    const year = Number(yMatch[1]);
    return {
      startIso: `${year}-01-01`,
      endIso: `${year}-12-31`,
      anchorIso: `${year}-12-31`,
    };
  }

  return null;
}

/** Representative ISO date (`YYYY-MM-DD`) for a chart category label. */
export function stockCategoryAnchorIso(
  label: string,
  frequency?: StockChartFrequency,
): string | null {
  return stockCategoryDateSpan(label, frequency)?.anchorIso ?? null;
}

/**
 * Find the target category index matching a source crosshair time label across charts
 * that may have different frequencies (day/week/month/quarter/calendarQuarter/year)
 * or different lookback spans.
 *
 * Matching priority:
 * 1. Exact category string match.
 * 2. Target period interval `[startIso, endIso]` contains the source anchor date.
 * 3. Latest target category whose `endIso <= sourceAnchorIso` (e.g. weekend -> Friday,
 *    or latest month after the last reported fiscal quarter).
 * 4. Returns `-1` when the source date precedes the target chart's earliest period.
 */
export function findSyncedCategoryIndex(
  targetCategories: readonly string[],
  targetFrequency: StockChartFrequency | undefined,
  sourceLabel: string | null,
  sourceFrequency?: StockChartFrequency,
): number {
  if (!sourceLabel || targetCategories.length === 0) return -1;

  const exact = targetCategories.indexOf(sourceLabel);
  if (exact >= 0) return exact;

  const targetIso = stockCategoryAnchorIso(sourceLabel, sourceFrequency);
  if (!targetIso) return -1;

  let floorIdx = -1;
  let floorEndIso = "";
  for (let i = 0; i < targetCategories.length; i++) {
    const span = stockCategoryDateSpan(targetCategories[i]!, targetFrequency);
    if (!span) continue;
    if (targetIso >= span.startIso && targetIso <= span.endIso) {
      return i;
    }
    if (span.endIso <= targetIso && (floorIdx < 0 || span.endIso >= floorEndIso)) {
      floorIdx = i;
      floorEndIso = span.endIso;
    }
  }
  return floorIdx;
}
