/**
 * Shared Form 3/4/5 + amendments + Item 408 ingestion CLI.
 *
 * Examples:
 *   npm run quant:sync-form4 -- --symbols=TOL,RKT --since=2025-01-01
 *   npm run quant:sync-form4 -- --daily-index --universe=top3000 --since=2025-01-01 --days=7 --catchup-limit=30 --onboard-limit=100 --budget-minutes=180
 *   npm run quant:sync-form4 -- --universe=top3000 --untracked-only --since=2025-01-01 --budget-minutes=180
 */
import { prisma } from "../../src/lib/prisma";
import { syncOwnershipSymbol } from "../../src/lib/equity/ownershipSync";
import { syncOwnershipDailyIndex } from "../../src/lib/equity/ownershipDailySync";
import {
  groupSecuritiesByCik,
  loadOwnershipUniverseGroups,
  needsOwnershipBackfill,
  type OwnershipCikGroup,
  type OwnershipUniverseName,
} from "../../src/lib/equity/ownershipUniverse";
import { isDay } from "../../src/lib/equity/ownershipReviewValidation";

const arg = (key: string) => process.argv.find(v => v.startsWith(`${key}=`))?.slice(key.length + 1);
const VALID_UNIVERSES = new Set<OwnershipUniverseName>(["tracked", "sp500", "top3000", "coverage"]);

function parsePositiveInt(raw: string | undefined, flag: string): number | undefined {
  if (raw == null) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${flag} 必须为正整数`);
  return n;
}

function parseNonNegativeInt(raw: string | undefined, flag: string): number | undefined {
  if (raw == null) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${flag} 必须为非负整数`);
  return n;
}

async function main() {
  const symbols = process.argv
    .filter(v => v.startsWith("--symbols="))
    .flatMap(v => v.slice(10).split(","))
    .map(v => v.trim().toUpperCase())
    .filter(Boolean);
  const since = arg("--since") || "2006-01-01";
  if (!isDay(since)) throw new Error("--since 日期无效");

  const universeRaw = arg("--universe") as OwnershipUniverseName | undefined;
  if (universeRaw && !VALID_UNIVERSES.has(universeRaw)) {
    throw new Error(`--universe 无效，支持：${[...VALID_UNIVERSES].join(", ")}`);
  }

  const dryRun = process.argv.includes("--dry-run");
  const budgetMinutes = parsePositiveInt(arg("--budget-minutes"), "--budget-minutes");

  if (process.argv.includes("--daily-index")) {
    const days = parsePositiveInt(arg("--days"), "--days");
    const through = arg("--through");
    if (through && !isDay(through)) throw new Error("--through 日期无效");
    const catchupLimit = parseNonNegativeInt(arg("--catchup-limit"), "--catchup-limit");
    const onboardLimit = parseNonNegativeInt(arg("--onboard-limit"), "--onboard-limit");
    const floatRefreshLimit = parseNonNegativeInt(arg("--float-refresh-limit"), "--float-refresh-limit");
    const summary = await syncOwnershipDailyIndex({
      days,
      through,
      since,
      universe: universeRaw,
      budgetMinutes,
      catchupLimit,
      onboardLimit,
      floatRefreshLimit,
      dryRun,
    });
    console.log(JSON.stringify(summary));
    if (summary.failedFilings > 0 || summary.failedIndexDays.length > 0 || summary.failedCiks.length > 0) {
      process.exitCode = 1;
    }
    return;
  }

  const limit = parsePositiveInt(arg("--limit"), "--limit");
  const maxFilings = parsePositiveInt(arg("--max-filings"), "--max-filings");
  const trackedOnly = process.argv.includes("--tracked-only");
  const untrackedOnly = process.argv.includes("--untracked-only");
  const force = process.argv.includes("--force");
  const plansOnly = process.argv.includes("--plans-only");

  let groups: OwnershipCikGroup[];
  if (symbols.length) {
    const rows = await prisma.equitySecurity.findMany({
      where: { cik: { not: null }, symbol: { in: symbols } },
      select: { symbol: true, cik: true, marketCap: true, metadata: true },
    });
    groups = groupSecuritiesByCik(rows);
  } else if (universeRaw) {
    groups = await loadOwnershipUniverseGroups(prisma, universeRaw);
  } else if (trackedOnly) {
    groups = await loadOwnershipUniverseGroups(prisma, "tracked");
  } else {
    const rows = await prisma.equitySecurity.findMany({
      where: { cik: { not: null } },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      ...(limit ? { take: limit * 2 } : {}),
      select: { symbol: true, cik: true, marketCap: true, metadata: true },
    });
    groups = groupSecuritiesByCik(rows);
  }

  if (untrackedOnly) {
    groups = groups.filter(group => needsOwnershipBackfill(group, since));
  }
  if (limit != null) {
    groups = groups.slice(0, limit);
  }
  if (!groups.length) {
    if (untrackedOnly) {
      console.log(JSON.stringify({ mode: "backfill", remaining: 0, message: "目标宇宙已全部满足覆盖要求" }));
      return;
    }
    throw new Error("无匹配标的");
  }

  const deadlineMs = budgetMinutes ? Date.now() + budgetMinutes * 60_000 : Number.POSITIVE_INFINITY;
  let processed = 0;
  let failedGroups = 0;
  let budgetExhausted = false;
  for (const group of groups) {
    if (Date.now() >= deadlineMs) {
      budgetExhausted = true;
      break;
    }
    if (dryRun) {
      console.log(group.symbols.join(","));
      processed++;
      continue;
    }
    const result = await syncOwnershipSymbol(group.primarySymbol, {
      since,
      maxFilings,
      force,
      plansOnly,
      siblingSymbols: group.symbols,
    });
    processed++;
    console.log(group.primarySymbol, JSON.stringify({ ...result, symbols: group.symbols }));
    if (result.failed) {
      failedGroups++;
      process.exitCode = 1;
    }
  }
  if (budgetMinutes || universeRaw || untrackedOnly) {
    console.log(
      JSON.stringify({
        mode: "backfill",
        universe: universeRaw ?? (trackedOnly ? "tracked" : symbols.length ? "symbols" : "all"),
        since,
        plannedCiks: groups.length,
        processedCiks: processed,
        remainingCiks: groups.length - processed,
        failedCiks: failedGroups,
        budgetExhausted,
      }),
    );
  }
}

main()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
