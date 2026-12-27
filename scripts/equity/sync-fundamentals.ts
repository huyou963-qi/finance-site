/**
 * 同步行业基本面快照（主路径：SEC companyfacts，免密钥）。
 * FMP 当前套餐对 period=quarter 的 ratios/income 常 402，不再作为默认源。
 *
 * Usage:
 *   npm run equity:sync-fundamentals                     # 年报 FY 快照
 *   npm run equity:sync-fundamentals -- --limit=100
 *   npm run equity:sync-fundamentals -- --period-type=Q --quarters=12   # 季度三表
 *   npm run equity:sync-fundamentals -- --period-type=Q --symbols=AAPL,MSFT,JPM
 *   # 深历史回填（幂等可续跑）：名单走文件，成功的 symbol 记进 resume-log，重跑自动跳过
 *   npm run equity:sync-fundamentals -- --period-type=Q --quarters=70 \
 *     --symbols-file=tmp/backfill-universe.txt --resume-log=tmp/backfill.log
 *   # 离线：从 SEC 全量归档读 companyfacts（开发机，不访问 data.sec.gov、不加请求间隔）
 *   npm run equity:sync-fundamentals -- --period-type=Q --quarters=70  *     --facts-zip=.data/sec-bulk/companyfacts.zip --symbols-file=... --resume-log=...
 *
 * 注意：`--limit` 只在「无显式名单」模式下默认生效（100）；给了 --symbols/--symbols-file
 * 时默认不截断（历史上 --limit 静默截断名单是踩过的坑），要截断请显式传 --limit。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { prisma } from "../../src/lib/prisma";
import {
  extractAnnualFundamentals,
  extractQuarterlyFundamentals,
  fetchSecCompanyFacts,
  fetchSecTickerCikMap,
  fetchYahooLastClose,
} from "../../src/lib/equity/secFundamentals";
import { SEC_PREDECESSORS } from "../../src/lib/equity/secPredecessors";
import { upsertQuarterlyFundamentals } from "../../src/lib/equity/equityFundamentalsStore";
import { planQuarterlyWrite, quarterlyWriteWindow } from "../../src/lib/equity/quarterlyWritePlan";
import { supplementSecCashCapex } from "../../src/lib/equity/secCashFlowSupplement";
import { CASH_CAPEX_COMPONENTS } from "../../src/lib/equity/issuerCashCapex";
import { openSecBulkArchive, type SecBulkArchive } from "../../src/lib/equity/secBulkArchive";
import { formatSharesAnomalySummary } from "../../src/lib/equity/sharesValidation";

function argValue(name: string): string | undefined {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 名单文件：每行一个 symbol，支持逗号分隔与 `#` 注释 */
function readSymbolsFile(path: string): string[] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean)
    .flatMap((l) => l.split(","))
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

/** resume-log 里已成功的 symbol（失败的不记，重跑自动重试） */
function readResumeLog(path: string): Set<string> {
  try {
    return new Set(
      readFileSync(path, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

async function main() {
  const limitArg = argValue("--limit");
  const delayMs = Math.max(120, Number(argValue("--delay-ms") ?? 200) || 200);
  const periodType = (argValue("--period-type") ?? "FY").toUpperCase();
  const quarters = Math.max(4, Number(argValue("--quarters") ?? 20) || 20);
  const symbolsArg = argValue("--symbols");
  const symbolsFile = argValue("--symbols-file");
  const resumeLog = argValue("--resume-log");
  const fromPeriod = argValue("--from-period");
  const throughPeriod = argValue("--through-period");
  const fillMissing = process.argv.includes("--fill-missing");
  const refreshExisting = process.argv.includes("--refresh-existing");
  const dryRun = process.argv.includes("--dry-run");
  const auditFile = argValue("--audit-file");
  const cashSupplement = process.argv.includes("--supplement-cash-flow");
  const factsZip = argValue("--facts-zip");
  const rawXbrlDir = argValue("--raw-xbrl-dir");
  const archive: SecBulkArchive | null = factsZip ? await openSecBulkArchive(factsZip) : null;
  if (archive) console.log(`离线读取 SEC 全量归档：${factsZip}（${archive.ciks().length} 家公司）`);
  if (rawXbrlDir) console.log(`挂载原始 XBRL/DERA 补充目录：${rawXbrlDir}`);
  // 归档模式不访问 data.sec.gov，不需要请求间隔
  const pause = (ms: number) => archive ? Promise.resolve() : sleep(ms);
  if (cashSupplement && (periodType !== "Q" || !(symbolsArg || symbolsFile) || !auditFile)) throw new Error("申报补充须指定季度、名单和审计文件");
  if ((dryRun || fillMissing || refreshExisting) && periodType !== "Q") throw new Error("--dry-run/--fill-missing/--refresh-existing 仅支持季度回填");
  if (refreshExisting && !auditFile) throw new Error("--refresh-existing 必须指定 --audit-file 留存变更审计");
  if ([fromPeriod, throughPeriod].some(p => p != null && !/^\d{4}Q[1-4]$/.test(p))
    || (fromPeriod && throughPeriod && fromPeriod > throughPeriod)) throw new Error("财报期范围无效");
  if (fillMissing && (!(symbolsArg || symbolsFile) || !auditFile || !fromPeriod || !throughPeriod)) {
    throw new Error("--fill-missing 需显式名单、--audit-file、--from-period、--through-period");
  }
  if (auditFile) mkdirSync(dirname(auditFile), { recursive: true });

  const explicit = [
    ...(symbolsArg ? symbolsArg.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : []),
    ...(symbolsFile ? readSymbolsFile(symbolsFile) : []),
  ];
  const onlySymbols = explicit.length ? new Set(explicit) : null;
  // 显式名单模式下 --limit 默认不生效（避免静默截断）
  const limit = limitArg
    ? Math.max(1, Number(limitArg) || 100)
    : onlySymbols
      ? Number.POSITIVE_INFINITY
      : 100;

  const done = resumeLog ? readResumeLog(resumeLog) : new Set<string>();
  if (resumeLog) {
    mkdirSync(dirname(resumeLog), { recursive: true });
    if (done.size) console.log(`resume-log 已完成 ${done.size} 只，将跳过`);
  }
  const markDone = (symbol: string) => {
    if (resumeLog) appendFileSync(resumeLog, `${symbol}\n`, "utf8");
  };

  console.log("Loading SEC ticker→CIK map…");
  const cikMap = await fetchSecTickerCikMap();

  const securities = await prisma.equitySecurity.findMany({
    where: onlySymbols ? { symbol: { in: [...onlySymbols] } } : undefined,
    orderBy: [{ marketCap: "desc" }, { symbol: "asc" }],
    take: onlySymbols ? undefined : Math.max(limit * 3, 200),
    select: { symbol: true, cik: true, marketCap: true },
  });
  if (onlySymbols) {
    const found = new Set(securities.map((s) => s.symbol));
    const missing = [...onlySymbols].filter((s) => !found.has(s));
    if (missing.length) console.warn(`不在 equity_security（跳过 ${missing.length}）：${missing.join(",")}`);
  }

  // 回填缺失 CIK，并挑出有 CIK 的前 limit 只
  const withCik: { symbol: string; cik: string }[] = [];
  for (const row of securities) {
    let cik = row.cik;
    if (!cik) {
      const mapped = cikMap.get(row.symbol);
      if (mapped) {
        cik = mapped;
        if (!dryRun) await prisma.equitySecurity.update({
          where: { symbol: row.symbol },
          data: { cik: mapped },
        });
      }
    }
    if (cik) withCik.push({ symbol: row.symbol, cik });
    if (withCik.length >= limit) break;
  }

  if (!withCik.length) {
    console.error("无可用 CIK：请先 equity:seed-sp500，并确认可访问 sec.gov");
    process.exitCode = 1;
    return;
  }

  let ok = 0;
  let fail = 0;
  let skipped = 0;
  const failed: string[] = [];
  const sharesAnomalies: { symbol: string; period: string; summary: string }[] = [];
  const t0 = Date.now();
  const total = withCik.length;
  let seen = 0;

  for (const { symbol, cik } of withCik) {
    seen += 1;
    if (done.has(symbol)) {
      skipped += 1;
      continue;
    }
    try {
      let facts = await fetchSecCompanyFacts(cik, archive ? { load: archive.read } : {});
      if (rawXbrlDir) {
        const loadRawForCik = (c: string): unknown[] => {
          const file = join(rawXbrlDir, `CIK${c.replace(/\D/g, "").padStart(10, "0")}.json`);
          if (!existsSync(file)) return [];
          const parsed = JSON.parse(readFileSync(file, "utf8"));
          return Array.isArray(parsed) ? parsed : [];
        };
        const rawList: unknown[] = [...loadRawForCik(cik)];
        for (const rule of SEC_PREDECESSORS.filter((r) => r.current === Number(cik))) {
          rawList.push(...loadRawForCik(String(rule.predecessor)));
        }
        if (rawList.length) {
          facts = { ...(facts as Record<string, unknown>), rawXbrlSupplement: rawList.slice(-25000) };
        }
      }
      if (cashSupplement && CASH_CAPEX_COMPONENTS[Number(cik)]) {
        const missing = extractQuarterlyFundamentals(facts, { maxQuarters: quarters })
          .filter(r => r.capex == null && (!fromPeriod || r.period >= fromPeriod) && (!throughPeriod || r.period <= throughPeriod));
        const extra = await supplementSecCashCapex(facts, missing.map(r => r.fiscalDate));
        facts = extra.facts;
        if (auditFile) appendFileSync(auditFile, `${JSON.stringify({ symbol, supplementSources: extra.sources })}\n`);
      }

      if (periodType === "Q") {
        const [splitRows, priceCov] = await Promise.all([
          prisma.equitySplit.findMany({
            where: { symbol },
            orderBy: { exDate: "asc" },
            select: { exDate: true, ratio: true },
          }),
          prisma.equityPriceCoverage.findUnique({
            where: { symbol },
            select: { lastDate: true },
          }),
        ]);
        // 仅在库内有拆股记录或已拉过 Yahoo 行情/拆股历史时才传入 splits（空数组表示已确认无拆股）；
        // 未同步过行情的权证/微盘股传 undefined，避免把拆股候选锁死为 [1] 导致拆股归一失效。
        const splits =
          splitRows.length > 0 || priceCov?.lastDate != null
            ? splitRows.map((s) => ({ exDate: s.exDate.toISOString().slice(0, 10), ratio: s.ratio }))
            : undefined;
        const incoming = extractQuarterlyFundamentals(facts, { maxQuarters: quarters, splits, symbol })
          .filter(r => (!fromPeriod || r.period >= fromPeriod) && (!throughPeriod || r.period <= throughPeriod));
        for (const r of incoming) {
          if (r.sharesAnomaly) {
            const summary = formatSharesAnomalySummary(r.sharesAnomaly);
            sharesAnomalies.push({ symbol, period: r.period, summary });
            console.warn(`shares-anomaly ${symbol} ${r.period}: ${summary}`);
          }
        }
        if (!incoming.length && fillMissing) {
          skipped += 1;
          console.log(`unavailable in requested range: ${symbol}`);
          if (!dryRun) markDone(symbol);
          await pause(delayMs);
          continue;
        }
        let rows = incoming;
        let removedPeriods = 0;
        if (incoming.length) {
          quarterlyWriteWindow(incoming);
          const existing = await prisma.equityFundamentalSnapshot.findMany({
            where: { symbol, periodType: "Q" }, orderBy: { period: "desc" }, take: 103,
          });
          if (auditFile) appendFileSync(auditFile, `${JSON.stringify({ symbol, at: new Date().toISOString(), dryRun, before: existing })}\n`);
          const plan = planQuarterlyWrite(incoming, existing, { fillMissing, preserveExisting: !refreshExisting, refreshExisting });
          if (plan.quarantined.length) console.warn("sec-quarter-quarantine", symbol, JSON.stringify(plan.quarantined));
          rows = plan.rows;
          removedPeriods = plan.obsolete.length;
          if (auditFile) appendFileSync(auditFile, `${JSON.stringify({ symbol, proposed: rows, obsolete: plan.obsolete, relabelled: plan.relabelled, skippedPeriods: plan.skipped })}\n`);
          if (!rows.length && !removedPeriods) {
            console.log(`unchanged ${symbol}`);
            ok += 1;
            if (!dryRun) markDone(symbol);
            await pause(delayMs);
            continue;
          }
        }
        if (!rows.length && !removedPeriods) {
          fail += 1;
          failed.push(symbol);
          console.warn(`no quarterly facts: ${symbol}`);
          await pause(delayMs);
          continue;
        }
        const n = dryRun ? rows.length : await upsertQuarterlyFundamentals(symbol, incoming, { fillMissing, preserveExisting: !refreshExisting, refreshExisting });
        ok += 1;
        if (!dryRun) markDone(symbol);
        const first = rows[0] ?? incoming[0]!;
        const last = rows.at(-1) ?? incoming.at(-1)!;
        const eta = ((Date.now() - t0) / Math.max(1, ok + fail)) * (total - seen);
        console.log(
          `ok [${seen}/${total}] ${symbol} Q×${n} rekey-removed=${removedPeriods} ${first.fiscalDate}→${last.fiscalDate} rev=${last.revenue?.toExponential(2) ?? "n/a"} revYoY=${last.revenueYoY?.toFixed(3) ?? "n/a"} eta=${(eta / 60000).toFixed(0)}m`,
        );
        await pause(delayMs);
        continue;
      }

      const snap = extractAnnualFundamentals(facts);
      if (!snap) {
        fail += 1;
        failed.push(symbol);
        console.warn(`no annual facts: ${symbol}`);
        await pause(delayMs);
        continue;
      }

      let pe: number | null = null;
      if (snap.eps != null && snap.eps !== 0) {
        const px = await fetchYahooLastClose(symbol);
        if (px != null) pe = px / snap.eps;
      }

      const asOf = new Date(`${snap.asOf}T00:00:00.000Z`);
      await prisma.equityFundamentalSnapshot.upsert({
        where: { symbol_period: { symbol, period: snap.period } },
        create: {
          symbol,
          period: snap.period,
          revenue: snap.revenue,
          revenueYoY: snap.revenueYoY,
          eps: snap.eps,
          epsYoY: snap.epsYoY,
          grossMargin: snap.grossMargin,
          opMargin: snap.opMargin,
          pe,
          asOf,
        },
        update: {
          revenue: snap.revenue,
          revenueYoY: snap.revenueYoY,
          eps: snap.eps,
          epsYoY: snap.epsYoY,
          grossMargin: snap.grossMargin,
          opMargin: snap.opMargin,
          pe,
          asOf,
        },
      });

      // 兼容聚合：再写一条 TTM 别名指向同一套年报指标
      await prisma.equityFundamentalSnapshot.upsert({
        where: { symbol_period: { symbol, period: "TTM" } },
        create: {
          symbol,
          period: "TTM",
          revenue: snap.revenue,
          revenueYoY: snap.revenueYoY,
          eps: snap.eps,
          epsYoY: snap.epsYoY,
          grossMargin: snap.grossMargin,
          opMargin: snap.opMargin,
          pe,
          asOf,
        },
        update: {
          revenue: snap.revenue,
          revenueYoY: snap.revenueYoY,
          eps: snap.eps,
          epsYoY: snap.epsYoY,
          grossMargin: snap.grossMargin,
          opMargin: snap.opMargin,
          pe,
          asOf,
        },
      });

      ok += 1;
      markDone(symbol);
      console.log(
        `ok ${symbol} ${snap.period} revYoY=${snap.revenueYoY?.toFixed(3) ?? "n/a"} pe=${pe?.toFixed(1) ?? "n/a"}`,
      );
    } catch (e) {
      fail += 1;
      failed.push(symbol);
      console.warn(`fail ${symbol}:`, e instanceof Error ? e.message : e);
    }
    await pause(delayMs);
  }

  console.log(
    JSON.stringify(
      {
        attempted: withCik.length,
        ok,
        fail,
        skipped,
        elapsedMin: Number(((Date.now() - t0) / 60000).toFixed(1)),
        failedSymbols: failed,
        sharesAnomalyCount: sharesAnomalies.length,
        sharesAnomalies: sharesAnomalies.slice(0, 50),
      },
      null,
      2,
    ),
  );
  await archive?.close();
  if (fail) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
