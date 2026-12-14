import { prisma } from "@/lib/prisma";
import { disclosureDays } from "./dailyDisclosurePolicy";
import { discoverSecFilings, fetchSecDailyIndex } from "./secEdgar";
import {
  OWNERSHIP_DAILY_FORMS,
  OWNERSHIP_PARSER_VERSION,
  refreshOwnershipFmpFloat,
  syncOwnershipFilingsForCik,
  syncOwnershipSymbol,
  writeOwnershipCoverage,
} from "./ownershipSync";
import {
  loadOwnershipUniverseGroups,
  needsDailyCatchup,
  needsOwnershipBackfill,
  shiftIsoDay,
  type OwnershipCikGroup,
  type OwnershipUniverseName,
} from "./ownershipUniverse";
import type { OwnershipCoverage, OwnershipDocument } from "./ownershipTypes";

export type DailyIndexDayOutcome = "ok" | "weekend" | "holiday" | "failed";

function nthWeekdayOfMonth(year: number, monthIndex0: number, weekday: number, nth: number): string {
  const first = new Date(Date.UTC(year, monthIndex0, 1));
  const diff = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + diff + (nth - 1) * 7;
  return new Date(Date.UTC(year, monthIndex0, day)).toISOString().slice(0, 10);
}

function lastWeekdayOfMonth(year: number, monthIndex0: number, weekday: number): string {
  const last = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  const diff = (last.getUTCDay() - weekday + 7) % 7;
  const day = last.getUTCDate() - diff;
  return new Date(Date.UTC(year, monthIndex0, day)).toISOString().slice(0, 10);
}

function observedFixedHoliday(year: number, monthIndex0: number, dayOfMonth: number): string {
  const date = new Date(Date.UTC(year, monthIndex0, dayOfMonth));
  const dow = date.getUTCDay();
  if (dow === 6) date.setUTCDate(date.getUTCDate() - 1); // Saturday -> Friday
  else if (dow === 0) date.setUTCDate(date.getUTCDate() + 1); // Sunday -> Monday
  return date.toISOString().slice(0, 10);
}

/**
 * SEC EDGAR 休市法定节假日（5 U.S.C. § 6103 的 11 个美国联邦假日及补休日）。
 * 注意：不同于 NYSE 日历——耶稣受难日（Good Friday）NYSE 休市但 SEC EDGAR 照常开放，
 * 哥伦布日与退伍军人节 NYSE 开市但 SEC EDGAR 休市（实测 master.idx 返回 403）。
 */
export function isSecFederalHoliday(day: string): boolean {
  const year = Number(day.slice(0, 4));
  if (!Number.isInteger(year) || year < 1990) return false;
  const holidays = new Set<string>([
    observedFixedHoliday(year, 0, 1),          // New Year's Day
    observedFixedHoliday(year + 1, 0, 1),      // Next year's New Year's Day observed on Dec 31
    nthWeekdayOfMonth(year, 0, 1, 3),          // MLK Jr. Day (3rd Mon Jan)
    nthWeekdayOfMonth(year, 1, 1, 3),          // Washington's Birthday (3rd Mon Feb)
    lastWeekdayOfMonth(year, 4, 1),            // Memorial Day (last Mon May)
    observedFixedHoliday(year, 5, 19),         // Juneteenth
    observedFixedHoliday(year, 6, 4),          // Independence Day
    nthWeekdayOfMonth(year, 8, 1, 1),          // Labor Day (1st Mon Sep)
    nthWeekdayOfMonth(year, 9, 1, 2),          // Columbus Day (2nd Mon Oct)
    observedFixedHoliday(year, 10, 11),        // Veterans Day
    nthWeekdayOfMonth(year, 10, 4, 4),         // Thanksgiving Day (4th Thu Nov)
    observedFixedHoliday(year, 11, 25),        // Christmas Day
  ]);
  return holidays.has(day);
}

/**
 * 计算日索引连续无缺口覆盖的最晚日期：
 * 从 `days[0]` 起顺序推进，遇到任一 `"failed"` 立即停止（绝不跨越失败日虚报覆盖）；
 * 且至少须有一个真实拉取成功的 `"ok"` 日，避免全窗异常时误推 `through`。
 */
export function computeContinuousIndexThrough(
  days: readonly string[],
  outcomes: ReadonlyMap<string, DailyIndexDayOutcome>,
): string | null {
  let seenOk = false;
  let continuous: string | null = null;
  for (const day of days) {
    const outcome = outcomes.get(day);
    if (!outcome || outcome === "failed") break;
    if (outcome === "ok") seenOk = true;
    continuous = day;
  }
  return seenOk ? continuous : null;
}

/** 仅当旧覆盖完整且与日索引窗口首日衔接（无缺口）时，才可由日索引直接推进 `through`。 */
export function canAdvanceCoverageThrough(
  prev: OwnershipCoverage | null | undefined,
  windowStart: string,
  continuousThrough: string | null,
): prev is OwnershipCoverage {
  if (!continuousThrough || !prev || !prev.complete) return false;
  return prev.through >= shiftIsoDay(windowStart, -1) && prev.through < continuousThrough;
}

export type OwnershipDailySyncOptions = {
  days?: number;
  through?: string;
  since?: string;
  universe?: OwnershipUniverseName;
  budgetMinutes?: number;
  catchupLimit?: number;
  onboardLimit?: number;
  floatRefreshLimit?: number;
  dryRun?: boolean;
};

export type OwnershipDailySyncResult = {
  mode: "daily-index";
  days: string[];
  continuousThrough: string | null;
  failedIndexDays: string[];
  trackedCiks: number;
  activeCiks: number;
  syncedActiveCiks: number;
  parsedFilings: number;
  skippedFilings: number;
  failedFilings: number;
  advancedSymbols: number;
  catchupCiks: number;
  onboardedCiks: number;
  floatRefreshed: number;
  budgetExhausted: boolean;
  failedCiks: string[];
  dryRun?: boolean;
};

const defaultDeps = {
  prisma,
  fetchSecDailyIndex,
  discoverSecFilings,
  syncOwnershipFilingsForCik,
  syncOwnershipSymbol,
  writeOwnershipCoverage,
  refreshOwnershipFmpFloat,
  loadOwnershipUniverseGroups,
  now: () => new Date(),
};

type DailySyncDeps = typeof defaultDeps;

/**
 * 基于 SEC `master.YYYYMMDD.idx` 的每日增量持股同步：
 * 1) 仅拉取近 N 天全市场日索引，过滤出已跟踪 CIK 的 Form 3/4/5/10-Q/10-K；
 * 2) 仅对存在未解析新申报的活跃 CIK 拉 `submissions` + XML，其余零请求；
 * 3) 对无失败且连续衔接的已跟踪标的推进 `ownershipCoverage.through`（保留更早 `since`）；
 * 4) 预算内自动修复落后/不完整的已跟踪 CIK（`catchupLimit`）；
 * 5) 若配置了 `--universe` 与 `--onboard-limit`，预算内按市值降序平滑扩充新标的（如 US_TOP3000 中的 RKT/TOL）。
 */
export async function syncOwnershipDailyIndex(
  options: OwnershipDailySyncOptions = {},
  deps: Partial<DailySyncDeps> = {},
): Promise<OwnershipDailySyncResult> {
  const d: DailySyncDeps = { ...defaultDeps, ...deps };
  const nowDate = d.now();
  const days = disclosureDays(nowDate, options.days ?? 7, options.through);
  const windowStart = days[0]!;
  const windowEnd = days.at(-1)!;
  const defaultSince = options.since ?? "2025-01-01";
  const budgetMinutes = options.budgetMinutes ?? 180;
  if (!Number.isFinite(budgetMinutes) || budgetMinutes <= 0 || budgetMinutes > 1440) {
    throw new Error("budget-minutes 必须为 1–1440");
  }
  const catchupLimit = Math.max(0, Math.floor(options.catchupLimit ?? 30));
  const onboardLimit = Math.max(0, Math.floor(options.onboardLimit ?? 0));
  const floatRefreshLimit = Math.max(0, Math.floor(options.floatRefreshLimit ?? 30));
  const deadlineMs = nowDate.getTime() + budgetMinutes * 60_000;
  const overBudget = () => d.now().getTime() >= deadlineMs;

  const trackedGroups = await d.loadOwnershipUniverseGroups(d.prisma, "tracked");
  const trackedByCik = new Map<string, OwnershipCikGroup>(trackedGroups.map(g => [g.cik, g]));

  const result: OwnershipDailySyncResult = {
    mode: "daily-index",
    days,
    continuousThrough: null,
    failedIndexDays: [],
    trackedCiks: trackedGroups.length,
    activeCiks: 0,
    syncedActiveCiks: 0,
    parsedFilings: 0,
    skippedFilings: 0,
    failedFilings: 0,
    advancedSymbols: 0,
    catchupCiks: 0,
    onboardedCiks: 0,
    floatRefreshed: 0,
    budgetExhausted: false,
    failedCiks: [],
  };

  if (options.dryRun) {
    return { ...result, dryRun: true };
  }

  // 1) 拉取窗口内每日 SEC master.idx，只关注已跟踪 CIK 的持股/计划表单
  const outcomes = new Map<string, DailyIndexDayOutcome>();
  const discoveredByCik = new Map<string, Map<string, { form: string; filedAt: string }>>();
  for (const day of days) {
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) {
      outcomes.set(day, "weekend");
      continue;
    }
    if (isSecFederalHoliday(day)) {
      outcomes.set(day, "holiday");
      continue;
    }
    try {
      const entries = await d.fetchSecDailyIndex(day, OWNERSHIP_DAILY_FORMS);
      outcomes.set(day, "ok");
      for (const entry of entries) {
        if (!trackedByCik.has(entry.cik)) continue;
        const map = discoveredByCik.get(entry.cik) ?? new Map<string, { form: string; filedAt: string }>();
        map.set(entry.accession, { form: entry.form, filedAt: entry.filedAt });
        discoveredByCik.set(entry.cik, map);
      }
    } catch (error) {
      if (error instanceof Error && error.message === "SEC HTTP 404") {
        outcomes.set(day, "holiday");
        continue;
      }
      outcomes.set(day, "failed");
      result.failedIndexDays.push(day);
      console.warn(`[ownership daily-index ${day}]`, error instanceof Error ? error.message : error);
    }
  }

  const continuousThrough = computeContinuousIndexThrough(days, outcomes);
  result.continuousThrough = continuousThrough;
  result.activeCiks = discoveredByCik.size;
  const failedCikSet = new Set<string>();

  // 2) 仅对有未解析申报的活跃 CIK 拉取 submissions + XML 并入库
  for (const [cik, accessionsMap] of discoveredByCik) {
    if (overBudget()) {
      result.budgetExhausted = true;
      failedCikSet.add(cik);
      continue;
    }
    const group = trackedByCik.get(cik)!;
    const accessions = [...accessionsMap.keys()];
    try {
      const existing = await d.prisma.secFiling.findMany({
        where: { cik, accession: { in: accessions } },
        select: { accession: true, ownershipData: true },
      });
      const freshSet = new Set(
        existing
          .filter(row => {
            const doc = row.ownershipData as unknown as OwnershipDocument | null;
            return doc?.version === 2 && doc.parserVersion === OWNERSHIP_PARSER_VERSION;
          })
          .map(row => row.accession),
      );
      const unparsed = accessions.filter(acc => !freshSet.has(acc));
      if (!unparsed.length) continue;

      const unparsedSet = new Set(unparsed);
      let indexRows = await d.discoverSecFilings(cik, windowStart, false);
      let targets = indexRows.filter(r => unparsedSet.has(r.accession) && OWNERSHIP_DAILY_FORMS.has(r.form));
      if (targets.length < unparsed.length) {
        indexRows = await d.discoverSecFilings(cik, windowStart, true);
        targets = indexRows.filter(r => unparsedSet.has(r.accession) && OWNERSHIP_DAILY_FORMS.has(r.form));
      }
      const counts = await d.syncOwnershipFilingsForCik(cik, group.primarySymbol, targets);
      result.syncedActiveCiks++;
      result.parsedFilings += counts.parsed;
      result.skippedFilings += counts.skipped;
      result.failedFilings += counts.failed;
      // 若日索引中有申报在 submissions 尚未可见（极少数传播延迟），标为本次失败等待下次重试，不虚推 through
      if (counts.failed > 0 || targets.length < unparsed.length) {
        failedCikSet.add(cik);
      } else if (group.symbols.length === 1) {
        const refreshed = await d.refreshOwnershipFmpFloat(
          group.primarySymbol,
          cik,
          continuousThrough ?? windowEnd,
          { minRefreshDays: 14 },
        );
        if (refreshed) result.floatRefreshed++;
      }
    } catch (error) {
      failedCikSet.add(cik);
      result.failedFilings++;
      console.warn(`[ownership daily-index ${group.primarySymbol}]`, error instanceof Error ? error.message : error);
    }
  }

  // 3) 对全部无失败且与窗口连续衔接的已跟踪标的推进 ownershipCoverage.through（保留原 since）
  if (continuousThrough) {
    const checkedAt = d.now().toISOString();
    for (const group of trackedGroups) {
      if (failedCikSet.has(group.cik)) continue;
      for (const symbol of group.symbols) {
        const prev = group.coverages.get(symbol);
        if (!canAdvanceCoverageThrough(prev, windowStart, continuousThrough)) continue;
        const updated: OwnershipCoverage = {
          ...prev,
          through: continuousThrough,
          checkedAt,
        };
        await d.writeOwnershipCoverage(symbol, updated);
        group.coverages.set(symbol, updated);
        result.advancedSymbols++;
      }
    }
  }

  // 4) 自动修复落后于日索引窗口或上次不完整的已跟踪 CIK
  if (catchupLimit > 0) {
    for (const group of trackedGroups) {
      if (result.catchupCiks >= catchupLimit) break;
      if (failedCikSet.has(group.cik)) continue;
      if (!needsDailyCatchup(group, windowStart)) continue;
      if (overBudget()) {
        result.budgetExhausted = true;
        break;
      }
      const completeThroughs = group.symbols
        .map(s => group.coverages.get(s))
        .filter((c): c is OwnershipCoverage => !!c?.complete)
        .map(c => c.through)
        .sort();
      // 若组内全部标的此前完整，仅从最早停滞日接续（mergeOwnershipCoverage 会自动保留原 since）
      const catchupSince =
        completeThroughs.length === group.symbols.length && completeThroughs[0]
          ? completeThroughs[0]
          : defaultSince;
      const cov = await d.syncOwnershipSymbol(group.primarySymbol, {
        since: catchupSince,
        siblingSymbols: group.symbols,
      });
      result.catchupCiks++;
      if (!cov.complete) failedCikSet.add(group.cik);
    }
  }

  // 5) 预算内平滑扩充目标宇宙（如 US_TOP3000）中尚未初始化或未补齐兄弟代码的大中盘标的
  if (options.universe && onboardLimit > 0 && !overBudget()) {
    const universeGroups = await d.loadOwnershipUniverseGroups(d.prisma, options.universe);
    const untracked = universeGroups.filter(
      g => !failedCikSet.has(g.cik) && needsOwnershipBackfill(g, defaultSince),
    );
    for (const group of untracked) {
      if (result.onboardedCiks >= onboardLimit) break;
      if (overBudget()) {
        result.budgetExhausted = true;
        break;
      }
      const cov = await d.syncOwnershipSymbol(group.primarySymbol, {
        since: defaultSince,
        siblingSymbols: group.symbols,
      });
      result.onboardedCiks++;
      if (!cov.complete) failedCikSet.add(group.cik);
    }
  }

  // 6) 周期保鲜已有 FMP float 证据（超过 14 天才刷，避免对非白名单标的空打 402）
  if (floatRefreshLimit > 0 && process.env.FMP_API_KEY && !overBudget()) {
    const staleBefore = new Date(`${shiftIsoDay(continuousThrough ?? windowEnd, -14)}T00:00:00Z`);
    const staleRows = await d.prisma.$queryRaw<{ symbol: string; cik: string }[]>`
      SELECT r.symbol, s.cik
      FROM (
        SELECT symbol, max(available_at) AS latest_at
        FROM mds.ownership_review
        WHERE kind = 'float' AND key LIKE 'float:fmp:%'
        GROUP BY symbol
        HAVING max(available_at) <= ${staleBefore}
      ) r
      JOIN mds.equity_security s ON s.symbol = r.symbol
      WHERE s.cik IS NOT NULL
      ORDER BY r.latest_at ASC, r.symbol ASC
      LIMIT ${floatRefreshLimit}
    `;
    for (const row of staleRows) {
      if (overBudget()) {
        result.budgetExhausted = true;
        break;
      }
      const paddedCik = row.cik.replace(/\D/g, "").padStart(10, "0");
      const refreshed = await d.refreshOwnershipFmpFloat(
        row.symbol,
        paddedCik,
        continuousThrough ?? windowEnd,
        { minRefreshDays: 14 },
      );
      if (refreshed) result.floatRefreshed++;
    }
  }

  result.failedCiks = [...failedCikSet].sort();
  return result;
}
