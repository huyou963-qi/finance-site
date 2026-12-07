import { expandToGroups } from "./columns";
import { getIndicator, normalizeParams } from "./indicatorRegistry";
import { MAX_RANGE_DAYS, StockDataRequestError } from "./request";
import { MAX_COLUMNS, type AsOfSpec, type ColumnParams, type ColumnSpec, type PeriodSpec, type RangeSpec } from "./types";

export const BATCH_PERIOD_MODES = ["period", "asOf", "range"] as const;
export type BatchPeriodMode = (typeof BATCH_PERIOD_MODES)[number];
export type FiscalQuarter = Pick<Extract<PeriodSpec, { kind: "FQ" }>, "year" | "q">;
export type SnapshotFrequency = "week" | "month" | "quarter";
export type BatchPeriod =
  | { mode: "period"; from: FiscalQuarter; to: FiscalQuarter }
  | { mode: "asOf"; value: AsOfSpec | { kind: "sample"; from: string; to: string; frequency: SnapshotFrequency } }
  | { mode: "range"; value: RangeSpec };

export const BATCH_MIN_DATE = "1990-01-01";
const DAY_MS = 86_400_000;
const quarterIndex = ({ year, q }: FiscalQuarter) => year * 4 + q - 1;
const dateLabel = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function isBatchDate(date: string, today: string): boolean {
  const ms = Date.parse(date);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= BATCH_MIN_DATE && date <= today
    && Number.isFinite(ms) && dateLabel(ms) === date;
}

export function expandBatchPeriod(batch: BatchPeriod, today: string): ColumnParams[] {
  if (batch.mode === "period") {
    const valid = ({ year, q }: FiscalQuarter) =>
      Number.isInteger(year) && year >= 1990 && year <= 2100 && [1, 2, 3, 4].includes(q);
    if (!valid(batch.from) || !valid(batch.to)) throw new StockDataRequestError("请选择有效的财年和季度");
    const from = quarterIndex(batch.from);
    const to = quarterIndex(batch.to);
    if (from > to) throw new StockDataRequestError("起始财季不能晚于结束财季");
    return Array.from({ length: to - from + 1 }, (_, offset) => {
      const i = from + offset;
      return { period: { kind: "FQ", year: Math.floor(i / 4), q: (i % 4 + 1) as FiscalQuarter["q"] } };
    });
  }

  const value = batch.value;
  if (value.kind === "preset") return [{ range: value }];
  if (value.kind === "latest") return [{ asOf: value }];
  if (value.kind === "date") {
    if (!isBatchDate(value.date, today)) throw new StockDataRequestError("请选择有效的截止日");
    return [{ asOf: value }];
  }
  if (!isBatchDate(value.from, today) || !isBatchDate(value.to, today) || value.from > value.to) {
    throw new StockDataRequestError("请选择有效的起止日期，结束日期不能晚于今天");
  }
  const from = Date.parse(value.from);
  const to = Date.parse(value.to);
  if (value.kind === "custom") {
    if ((to - from) / DAY_MS > MAX_RANGE_DAYS) throw new StockDataRequestError("区间最长 10 年");
    return [{ range: value }];
  }

  const dates: number[] = [];
  if (value.frequency === "week") {
    const firstFriday = from + ((5 - new Date(from).getUTCDay() + 7) % 7) * DAY_MS;
    for (let date = firstFriday; date <= to; date += 7 * DAY_MS) dates.push(date);
  } else {
    const start = new Date(from);
    const step = value.frequency === "month" ? 1 : 3;
    const firstMonthEnd = Math.floor(start.getUTCMonth() / step) * step + step;
    const end = new Date(to);
    const monthLimit = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() + 1;
    for (let month = firstMonthEnd; month <= monthLimit; month += step) {
      const date = Date.UTC(start.getUTCFullYear(), month, 0);
      if (date <= to) dates.push(date);
    }
  }
  if (!dates.length) throw new StockDataRequestError("该区间内没有取样日，请调整日期或取样频率");
  return dates.map((date) => ({ asOf: { kind: "date", date: dateLabel(date) } }));
}

function withoutTime(params: ColumnParams, mode: BatchPeriodMode): ColumnParams {
  const other = { ...params };
  delete other[mode];
  // 年报或缺省口径的财务列转成季度时，与默认单季归在一起。
  if (mode === "period" && other.basis === "single") delete other.basis;
  return other;
}

export type BatchTarget = { id: string; columns: ColumnSpec[]; other: ColumnParams };

/** 仅从模板现有列识别目标。同指标但口径不同的列分别列出。 */
export function batchPeriodTargets(columns: readonly ColumnSpec[], mode: BatchPeriodMode, scope?: ReadonlySet<string>): BatchTarget[] {
  const scopedKeys = scope ? new Set(expandToGroups(columns, scope)) : null;
  const targets = new Map<string, BatchTarget>();
  for (const column of columns) {
    if (scopedKeys && !scopedKeys.has(column.key)) continue;
    const def = getIndicator(column.indicatorId);
    if (!def?.params.includes(mode)) continue;
    const other = withoutTime(normalizeParams(def, column.params), mode);
    const id = JSON.stringify([column.indicatorId, other]);
    const target = targets.get(id) ?? { id, columns: [], other };
    target.columns.push(column);
    targets.set(id, target);
  }
  return [...targets.values()];
}

export function batchColumnCount(columns: readonly ColumnSpec[], targets: readonly BatchTarget[], periodCount: number): number {
  return targets.reduce((count, target) => count + periodCount - target.columns.length, columns.length);
}

export function applyBatchPeriods(
  columns: readonly ColumnSpec[], targets: readonly BatchTarget[], periods: readonly ColumnParams[], newKey: () => string,
): ColumnSpec[] {
  if (!targets.length || !periods.length) throw new StockDataRequestError("请至少选择一个适用指标和期间");
  if (batchColumnCount(columns, targets, periods.length) > MAX_COLUMNS) {
    throw new StockDataRequestError("最多 50 列，请缩短期间或少选几项指标");
  }
  const replacements = new Map<string, ColumnSpec[]>();
  for (const target of targets) {
    const first = target.columns[0]!;
    const def = getIndicator(first.indicatorId)!;
    const oldByParams = new Map(target.columns.map((column) => [JSON.stringify(column.params), column]));
    const params = periods.map((period) => normalizeParams(def, { ...target.other, ...period }));
    if (params.length === target.columns.length && params.every((value, i) => JSON.stringify(value) === JSON.stringify(target.columns[i]!.params))) continue;
    const next = params.map((value) => ({
      key: oldByParams.get(JSON.stringify(value))?.key ?? newKey(),
      indicatorId: first.indicatorId,
      params: value,
    }));
    for (const column of target.columns) replacements.set(column.key, []);
    replacements.set(first.key, next);
  }
  return columns.flatMap((column) => replacements.get(column.key) ?? [column]);
}
