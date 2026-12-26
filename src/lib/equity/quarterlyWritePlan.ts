import { calendarQuarterLabel, type SecQuarterlyFundamentals as Quarter } from "./secFundamentals";
import { shiftFinancialQuarter } from "./industryFinancials";
import { readStatementLines, statementLineKind, type StatementLines } from "./statementTemplate";
import { readSharesAnomaly, sharesAnomalyKey } from "./sharesValidation";
import { quarterProblem, replacementProblem } from "./secQuarterIntegrity";

export const QUARTER_VALUE_FIELDS = ["fiscalQuarter", "revenue", "revenueYoY", "grossMargin", "opMargin", "netIncome", "eps", "epsYoY", "ocf", "capex", "dividendsPaid", "buybackPaid", "totalAssets", "totalLiabilities", "equity", "longTermDebt", "cash", "sharesOutstanding"] as const;
export type StoredQuarter = Partial<Omit<Quarter, "fiscalDate" | "firstReportedAt" | "lines" | "sharesAnomaly">> & {
  period: string; fiscalDate: Date | string | null; firstReportedAt?: Date | string | null; lines?: unknown; sharesAnomaly?: unknown;
};

/** 逐科目合并：前者优先，缺失科目保留另一侧（用于补空写入与同财季遗留副本合并）。 */
function mergeLines(preferred: StatementLines | undefined, fallback: StatementLines | undefined): StatementLines {
  return { ...(fallback ?? {}), ...(preferred ?? {}) };
}
const linesKey = (lines: StatementLines | undefined) => JSON.stringify(Object.entries(lines ?? {}).sort(([a], [b]) => a.localeCompare(b)));
const iso = (value: Date | string | null | undefined) => value instanceof Date ? value.toISOString().slice(0, 10) : value?.slice(0, 10) ?? null;

// A Companyfacts refresh can omit temporary equity or combine incompatible totals.
// Keep the previous balance sheet as a unit when the same fiscal date regresses.
function residual(q: Quarter): number | null {
  const { totalAssets: a, totalLiabilities: l, equity: e, lines } = q;
  if (a == null || a <= 0 || l == null || l < 0 || e == null) return null;
  const equity = lines?.totalEquity ?? e + (lines?.noncontrollingInterest ?? 0);
  return Math.abs(a - l - equity - (lines?.temporaryEquity ?? 0)) / a;
}

function protectBalance(merged: Quarter, old: Quarter) {
  const previous = residual(old), next = residual(merged);
  if (previous == null || previous > 0.05 || next == null || next <= 0.05) return;
  for (const key of ["totalAssets", "totalLiabilities", "equity", "cash", "longTermDebt"] as const)
    merged[key] = old[key];
  const lines = { ...merged.lines };
  for (const key of new Set([...Object.keys(lines), ...Object.keys(old.lines ?? {})])) {
    if (statementLineKind(key) !== "instant") continue;
    const prior = old.lines?.[key];
    if (prior == null) delete lines[key];
    else lines[key] = prior;
  }
  merged.lines = lines;
}

export function quarterlyWriteWindow(rows: Quarter[]) {
  if (!rows.length || rows.length > 80) throw new Error("季度写入批次须为1–80条");
  const periods = rows.map(r => r.period).sort();
  const first = periods[0]!, last = periods.at(-1)!;
  if (new Set(periods).size !== periods.length || periods.some(p => !/^\d{4}Q[1-4]$/.test(p)) || shiftFinancialQuarter(first, 99) < last) throw new Error("季度写入时间范围过大、重复或无效");
  return { gte: shiftFinancialQuarter(first, -1), lte: shiftFinancialQuarter(last, 1) };
}

function storedValue(row: StoredQuarter): Quarter | null {
  const date = iso(row.fiscalDate);
  if (!date) return null;
  const value = { period: row.period, fiscalDate: date, firstReportedAt: iso(row.firstReportedAt) } as Quarter;
  for (const key of QUARTER_VALUE_FIELDS) Object.assign(value, { [key]: row[key] ?? null });
  value.lines = readStatementLines(row.lines);
  value.sharesAnomaly = readSharesAnomaly(row.sharesAnomaly);
  return value;
}

export type PlanQuarterlyWriteOptions = {
  /** 仅补空字段（不覆写非空旧值） */
  fillMissing?: boolean;
  /** 例行增量同步：仅追加晚于库内最新财季的新季度，不改写历史行 */
  preserveExisting?: boolean;
  /**
   * 经审计的规则升级历史重刷模式（显式启用）：
   * 必须通过 quarterProblem + 同主体核心财务锚点核验（至少 2 个非零核心锚点在 ±0.5% 内一致），
   * 允许补齐新提取字段（如 longTermDebt / interestExpense / depreciationAmortization / capex）、
   * 纠正旧版误入库的 sharesOutstanding / sharesAnomaly，并在 quarterSource 核实更早首报日时纠正历史误推迟的 firstReportedAt；
   * 已入库的非空主表补充字段（如离线现金流 capex）在源端为空时原样保留，绝不清空。
   */
  refreshExisting?: boolean;
};

/** 核心财务锚点：核验旧行与新提取行确属同一经营主体与同一财报，拦截 SPAC/壳公司跨主体覆盖 */
const REFRESH_IDENTITY_ANCHORS = ["totalAssets", "revenue", "netIncome", "ocf", "equity"] as const;

function refreshIdentityProblem(row: Quarter, old: Quarter): string | null {
  if (old.fiscalDate !== row.fiscalDate) return "fiscal-date-conflict";
  if (
    old.totalAssets != null &&
    row.totalAssets != null &&
    old.totalAssets > 0 &&
    Math.abs(old.totalAssets - row.totalAssets) > old.totalAssets * 0.05
  ) {
    return "refresh-identity-mismatch";
  }
  let comparable = 0;
  let matched = 0;
  for (const key of REFRESH_IDENTITY_ANCHORS) {
    const a = old[key];
    const b = row[key];
    if (a == null || b == null || a === 0 || b === 0) continue;
    comparable++;
    if (Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 0.005) matched++;
  }
  const required = Math.min(2, comparable);
  if (comparable === 0 || matched < required || matched * 2 < comparable) return "refresh-identity-mismatch";
  return null;
}

/** 财季身份是实际截止日；仅迁移可证明由旧首三日规则产生的标签，禁止拼接不同财季字段。 */
export function planQuarterlyWrite(
  incoming: Quarter[],
  existing: StoredQuarter[],
  fillMissingOrOpts: boolean | PlanQuarterlyWriteOptions = false,
  preserveExistingArg = false,
) {
  const opts: PlanQuarterlyWriteOptions =
    typeof fillMissingOrOpts === "object" && fillMissingOrOpts !== null
      ? fillMissingOrOpts
      : { fillMissing: fillMissingOrOpts, preserveExisting: preserveExistingArg };
  const fillMissing = Boolean(opts.fillMissing);
  const preserveExisting = Boolean(opts.preserveExisting) && !opts.refreshExisting;
  const refreshExisting = Boolean(opts.refreshExisting);
  // Scheduled SEC jobs only add new periods. Re-labeling and rewriting old
  // snapshots require a separate reviewed backfill. Amendments go to vintages.
  if (preserveExisting) {
    const dates = new Set(existing.map(r => iso(r.fiscalDate)));
    const periods = new Set(existing.map(r => r.period));
    const latest = [...dates].map(d => d ?? "").sort().at(-1) ?? "";
    const fresh = incoming.filter(r => !periods.has(r.period) && r.fiscalDate > latest);
    const result = planChanges(fresh, [], fillMissing, false);
    result.skipped.push(...incoming.filter(r => !fresh.includes(r)).map(r => r.period));
    return result;
  }
  return planChanges(incoming, existing, fillMissing, refreshExisting);
}

function planChanges(incoming: Quarter[], existing: StoredQuarter[], fillMissing: boolean, refreshExisting: boolean) {
  const before = new Map(existing.map(r => [r.period, r]));
  const final = new Map<string, Quarter>();
  const migratedDates = new Set<string>();
  const relabelled: { from: string; to: string; fiscalDate: string }[] = [];
  // 正确标签优先，随后才合并同一实际财季的遗留副本。
  const ordered = [...existing].sort((a, b) => Number(iso(b.fiscalDate) != null && calendarQuarterLabel(iso(b.fiscalDate)!) === b.period)
    - Number(iso(a.fiscalDate) != null && calendarQuarterLabel(iso(a.fiscalDate)!) === a.period));
  for (const old of ordered) {
    const row = storedValue(old);
    if (!row) continue;
    const canonical = calendarQuarterLabel(row.fiscalDate);
    if (canonical !== row.period && calendarQuarterLabel(row.fiscalDate, 3) === row.period) {
      relabelled.push({ from: row.period, to: canonical, fiscalDate: row.fiscalDate });
      migratedDates.add(row.fiscalDate);
      row.period = canonical;
    }
    const other = final.get(row.period);
    if (other && other.fiscalDate !== row.fiscalDate) throw new Error(`财季标签冲突，需人工核查：${row.period} ${other.fiscalDate}/${row.fiscalDate}`);
    if (other) {
      let filled = false;
      for (const key of QUARTER_VALUE_FIELDS) {
        const a = other[key], b = row[key];
        if (key !== "fiscalQuarter" && key !== "epsYoY" && a != null && b != null
          && Math.abs(a - b) > Math.max(1, Math.abs(a), Math.abs(b)) * 1e-12) throw new Error(`同财季副本金额冲突：${row.fiscalDate}/${key}`);
        if (a == null && b != null) { Object.assign(other, { [key]: b }); filled = true; }
      }
      const lines = mergeLines(other.lines, row.lines);
      if (linesKey(lines) !== linesKey(other.lines)) { other.lines = lines; filled = true; }
      if (filled) other.firstReportedAt = [other.firstReportedAt ?? "", row.firstReportedAt ?? ""].sort().at(-1) || null;
    } else final.set(row.period, row);
  }
  for (const move of relabelled) {
    const target = before.get(move.to);
    if (target && !iso(target.fiscalDate)) throw new Error(`迁移目标缺少真实财季日期：${move.to}`);
  }
  const skipped: string[] = [];
  const quarantined: { period: string; reason: string; accession?: string }[] = [];
  for (const row of incoming) {
    if (row.period !== calendarQuarterLabel(row.fiscalDate)) throw new Error(`写入标签与实际财季不符：${row.period}/${row.fiscalDate}`);
    const old = final.get(row.period);
    const reason = quarterProblem(row) ?? (row.quarterSource && before.has(row.period) && !old ? "unknown-prior-date"
      : row.quarterSource && old
        ? refreshExisting
          ? refreshIdentityProblem(row, old)
          : old.fiscalDate !== row.fiscalDate ? "fiscal-date-conflict" : replacementProblem(row, old, fillMissing)
        : null);
    if (reason && (row.quarterSource || !old)) {
      skipped.push(row.period);
      quarantined.push({ period: row.period, reason, accession: row.quarterSource?.accession });
      continue;
    }
    if (row.quarterSource && !refreshExisting) {
      // Never transplant individual fields between independent SEC versions.
      if (old && fillMissing && QUARTER_VALUE_FIELDS.some(key => old[key] != null && old[key] !== row[key])) {
        skipped.push(row.period);
        quarantined.push({ period: row.period, reason: "fill-conflict", accession: row.quarterSource.accession });
        continue;
      }
      final.set(row.period, { ...row, firstReportedAt: [old?.firstReportedAt ?? "", row.firstReportedAt!].sort()[1]! });
      continue;
    }
    if (row.quarterSource && refreshExisting && old) {
      // 规则升级重刷：已通过同主体核心锚点核验。保留已入库的非空补充字段，补齐新提取字段，
      // 纠正旧版误存的 sharesOutstanding / sharesAnomaly，并在验证过的新 quarterSource 更早时修正误推迟的 firstReportedAt。
      const refreshed: Quarter = { ...row };
      const OVERWRITE_ON_REFRESH = new Set<string>([
        "fiscalQuarter", "sharesOutstanding", "eps", "epsYoY", "revenueYoY", "grossMargin", "opMargin",
      ]);
      for (const key of QUARTER_VALUE_FIELDS) {
        const value = OVERWRITE_ON_REFRESH.has(key)
          ? (key === "fiscalQuarter" ? row[key] ?? old[key] : row[key])
          : row[key] ?? old[key];
        Object.assign(refreshed, { [key]: value });
      }
      refreshed.sharesAnomaly = row.sharesAnomaly === undefined ? (old.sharesAnomaly ?? null) : row.sharesAnomaly;
      refreshed.lines = row.lines === undefined ? old.lines : mergeLines(row.lines, old.lines);
      protectBalance(refreshed, old);
      // 仅当新提取拥有合法 quarterSource 且 firstReportedAt >= quarterSource.filed >= fiscalDate 时，
      // 允许纠偏旧库因 comparative latestFiledAt 误推迟的 firstReportedAt。
      refreshed.firstReportedAt = row.firstReportedAt ?? old.firstReportedAt;
      final.set(row.period, refreshed);
      continue;
    }
    if (row.quarterSource && refreshExisting && !old) {
      final.set(row.period, { ...row });
      continue;
    }
    if ((old && old.fiscalDate !== row.fiscalDate) || (!old && before.has(row.period) && !iso(before.get(row.period)?.fiscalDate))) {
      if (old && migratedDates.has(old.fiscalDate)) throw new Error(`迁移目标财季冲突：${row.period}`);
      if (fillMissing) { skipped.push(row.period); continue; }
      final.set(row.period, { ...row });
      continue;
    }
    if (!old) { final.set(row.period, { ...row }); continue; }
    const merged = { ...row };
    let changed = false;
    // 非离线补充的派生/校验字段：普通重导（!fillMissing）必须以最新提取为准，
    // 否则新规则将脏值（如 BE -60 EPS、负营收利润率、异常股本）置空时会被旧库残留值盖回。
    const OVERWRITE_ON_SYNC = new Set<string>([
      "sharesOutstanding",
      "eps",
      "epsYoY",
      "revenueYoY",
      "grossMargin",
      "opMargin",
    ]);
    for (const key of QUARTER_VALUE_FIELDS) {
      // 财季位置由完整序列重新锚定，不沿用缺季时的错位编号。
      const scrubInvalidAssets =
        key === "totalAssets" && !fillMissing && row[key] == null && old[key] != null && old[key]! <= 0;
      const scrubInvalidCash =
        key === "cash" &&
        !fillMissing &&
        row[key] == null &&
        old[key] != null &&
        row.totalAssets != null &&
        row.totalAssets > 0 &&
        old[key]! > row.totalAssets * 1.05 &&
        old[key]! - row.totalAssets > 1e6;
      const scrubInvalidLiab =
        key === "totalLiabilities" &&
        !fillMissing &&
        row[key] == null &&
        old[key] != null &&
        (old[key]! < 0 ||
          (row.lines?.currentLiabilities != null &&
            row.lines.currentLiabilities > old[key]! * 1.05 &&
            row.lines.currentLiabilities - old[key]! > 1e6) ||
          (row.longTermDebt != null &&
            row.longTermDebt > old[key]! * 1.25 &&
            row.longTermDebt - old[key]! > 1e6));
      const value = key === "fiscalQuarter" ? row[key] ?? old[key]
        : (OVERWRITE_ON_SYNC.has(key) && !fillMissing) || scrubInvalidAssets || scrubInvalidCash || scrubInvalidLiab ? row[key]
        : fillMissing ? old[key] ?? row[key] : row[key] ?? old[key];
      Object.assign(merged, { [key]: value });
      if (value !== old[key]) changed = true;
    }
    merged.sharesAnomaly = row.sharesAnomaly === undefined
      ? (old.sharesAnomaly ?? null)
      : fillMissing ? (old.sharesAnomaly ?? row.sharesAnomaly) : row.sharesAnomaly;
    if (sharesAnomalyKey(merged.sharesAnomaly) !== sharesAnomalyKey(old.sharesAnomaly)) changed = true;
    // lines 总是来自同一次完整提取：普通写入整体替换（模板或口径调整后不残留旧科目），
    // 补空模式只增不改；调用方未提供 lines（旧路径）时原样保留库内科目。
    merged.lines = row.lines === undefined ? old.lines : fillMissing ? mergeLines(old.lines, row.lines) : { ...row.lines };
    protectBalance(merged, old);
    if (linesKey(merged.lines) !== linesKey(old.lines)) changed = true;
    merged.firstReportedAt = changed || !fillMissing
      ? [old.firstReportedAt ?? "", row.firstReportedAt ?? ""].sort().at(-1) || null : old.firstReportedAt;
    final.set(row.period, merged);
  }
  // 同比依赖季度标签；迁移后用同一组保留的EPS重算，不能留下与旧错标季度比较的同比。
  if (relabelled.length) for (const row of final.values()) {
    const prior = final.get(shiftFinancialQuarter(row.period, -4));
    if (row.eps != null && prior?.eps != null && prior.eps !== 0) {
      row.epsYoY = row.eps / prior.eps - 1;
      row.firstReportedAt = [row.firstReportedAt ?? "", prior.firstReportedAt ?? ""].sort().at(-1) || null;
    } else if (migratedDates.has(row.fiscalDate)) row.epsYoY = null;
  }
  const rows = [...final.values()].filter(row => {
    const old = before.get(row.period);
    return !old || iso(old.fiscalDate) !== row.fiscalDate || QUARTER_VALUE_FIELDS.some(k => (old[k] ?? null) !== row[k])
      || iso(old.firstReportedAt) !== row.firstReportedAt || linesKey(readStatementLines(old.lines)) !== linesKey(row.lines)
      || sharesAnomalyKey(readSharesAnomaly(old.sharesAnomaly)) !== sharesAnomalyKey(row.sharesAnomaly);
  }).sort((a, b) => a.period.localeCompare(b.period));
  const obsolete = relabelled.filter(r => !final.has(r.from)).map(r => ({ period: r.from, fiscalDate: r.fiscalDate }));
  return { rows, obsolete, relabelled, skipped, quarantined };
}
