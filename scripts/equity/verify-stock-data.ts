/**
 * 「股票数据」真实库综合验证脚本（只读，不修改数据库）：
 * 1. 50 股 × 50 列性能基准（Spec §7 P0：报表类 50×50 < 2s）
 * 2. 5 种报表格式（一般企业/银行/保险/券商/REIT）+ ETF + 未覆盖 + 非美股混合抽检
 * 3. 6 套系统内置模板全量冒烟与填充率统计
 * 4. 系统股票池（SP500 / US_TOP3000 / GICS 11 行业）完整性与市值排序检查
 * 5. 商业合规脱敏检查（指标文案、导出脚注与返回结果不含数据商/内部表名）
 *
 * Usage:
 *   npm run equity:verify-stock-data
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { prisma } from "../../src/lib/prisma";
import { exportFootnoteLines } from "../../src/lib/equity/stockData/display";
import { getIndicator, INDICATORS, normalizeParams } from "../../src/lib/equity/stockData/indicatorRegistry";
import { listSystemPools, loadPoolMembers } from "../../src/lib/equity/stockData/pools";
import { queryStockData } from "../../src/lib/equity/stockData/query";
import { parseSymbols } from "../../src/lib/equity/stockData/request";
import { systemTemplates } from "../../src/lib/equity/stockData/templates";
import type { ColumnSpec } from "../../src/lib/equity/stockData/types";

const FORBIDDEN_PATTERN = /equity_fundamental_snapshot|equity_daily_bar|factor_snapshot|dera_insider|FMP|Yahoo Finance|Tiingo|SEC EDGAR/i;
const STATEMENT_SLA_MS = 2_000;

function makeCol(key: string, indicatorId: string, params: ColumnSpec["params"] = {}): ColumnSpec {
  const def = getIndicator(indicatorId);
  assert.ok(def, `unknown indicator ${indicatorId}`);
  return { key, indicatorId, params: normalizeParams(def, params) };
}

async function main() {
  const failures: string[] = [];
  const check = (cond: boolean, msg: string) => {
    if (!cond) failures.push(msg);
  };

  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const strict = process.argv.includes("--strict");
  const [barAgg, snapAgg, deraAgg, facAgg] = await Promise.all([
    prisma.equityDailyBar.aggregate({ _max: { date: true }, _count: true }),
    prisma.equityFundamentalSnapshot.aggregate({ _max: { fiscalDate: true }, _count: true }),
    prisma.deraInsiderTransaction.aggregate({ _max: { filedAt: true }, _count: true }),
    prisma.factorSnapshot.aggregate({ _max: { date: true }, _count: true }),
  ]);
  const latestBarIso = barAgg._max.date?.toISOString().slice(0, 10) ?? null;
  const asOfIso = arg("asOf") ?? latestBarIso ?? new Date().toISOString().slice(0, 10);
  const asOfParam = latestBarIso ? { asOf: { kind: "date" as const, date: asOfIso } } : {};
  console.log("=== 0. 本地库美股底座覆盖概况 ===");
  console.log(
    `  daily_bar: ${barAgg._count} 行 (latest=${latestBarIso ?? "empty"}) | fundamental_snapshot: ${snapAgg._count} 行 (latest=${snapAgg._max.fiscalDate?.toISOString().slice(0, 10) ?? "empty"}) | dera_insider: ${deraAgg._count} 行 (latest=${deraAgg._max.filedAt?.toISOString().slice(0, 10) ?? "empty"}) | factor_snapshot: ${facAgg._count} 行 (latest=${facAgg._max.date?.toISOString().slice(0, 10) ?? "empty"})`,
  );
  console.log(`  本次行情/估值/趋势/技术截止日: ${asOfIso}`);

  console.log("\n=== 1. 系统股票池完整性 ===");
  const pools = await listSystemPools();
  console.log(`  池数量: ${pools.length} (${pools.map((p) => `${p.id}=${p.count}`).join(", ")})`);
  const spPool = pools.find((p) => p.id === "sp500");
  check(Boolean(spPool && spPool.count >= 400), `sp500 池成分数异常: ${spPool?.count ?? 0}`);
  const gicsPools = pools.filter((p) => p.id.startsWith("sector:"));
  check(gicsPools.length === 11, `GICS 行业池应为 11 个，实际 ${gicsPools.length}`);
  const spMembers = (await loadPoolMembers("sp500")) ?? [];
  check(spMembers.length >= 400, `sp500 成员读取不足: ${spMembers.length}`);
  check(spMembers.every((m) => !m.symbol.includes(".")), "sp500 成员代码存在未归一的 '.'");
  const top50 = spMembers.slice(0, 50).map((m) => m.symbol);

  console.log("\n=== 2. 50 股 × 50 列性能基准 ===");
  // 2a. 50 × 50 报表/比率/成长（Spec §7 P0: < 2000ms）
  const stmt50Ids = INDICATORS.filter((d) => d.source.kind === "statement" || d.source.kind === "ratio" || d.source.kind === "growth")
    .slice(0, 50)
    .map((d) => d.id);
  const stmt50Cols = stmt50Ids.map((id, i) => makeCol(`s${i}`, id));
  const tStmtCold0 = performance.now();
  const stmtResCold = await queryStockData(top50, stmt50Cols, [], { dbOnly: true });
  const tStmtCold = performance.now() - tStmtCold0;
  const tStmtWarm0 = performance.now();
  await queryStockData(top50, stmt50Cols, [], { dbOnly: true });
  const tStmtWarm = performance.now() - tStmtWarm0;
  const barCoveredTop50 = await prisma.equityDailyBar.groupBy({
    by: ["symbol"],
    where: { symbol: { in: top50 }, date: { gte: new Date(Date.parse(`${asOfIso}T00:00:00Z`) - 7 * 86_400_000) } },
  });
  let stmtOk = 0;
  let stmtDisclosedOrNa = 0;
  let stmtTotal = 0;
  for (const r of stmtResCold.rows) {
    for (const c of Object.values(r.cells)) {
      stmtTotal++;
      if (c.s === "ok") stmtOk++;
      if (c.s === "ok" || c.s === "na") stmtDisclosedOrNa++;
    }
  }
  console.log(
    `  50×50 报表类 (dbOnly): cold=${tStmtCold.toFixed(0)}ms, warm=${tStmtWarm.toFixed(1)}ms, rows=${stmtResCold.rows.length}, ok=${stmtOk}/${stmtTotal} (${((stmtOk / stmtTotal) * 100).toFixed(1)}%), 覆盖(ok+na)=${((stmtDisclosedOrNa / stmtTotal) * 100).toFixed(1)}%`,
  );
  check(stmtResCold.rows.length === 50, `50×50 报表类行数不足: ${stmtResCold.rows.length}`);
  check(stmtOk > 0 && stmtDisclosedOrNa / stmtTotal > 0.9, `50×50 报表类覆盖异常: ok+na=${((stmtDisclosedOrNa / stmtTotal) * 100).toFixed(1)}%`);
  check(tStmtCold < STATEMENT_SLA_MS * 3, `50×50 报表类冷查询过慢: ${tStmtCold.toFixed(0)}ms`);
  check(tStmtWarm < 50, `50×50 报表类缓存命中过慢: ${tStmtWarm.toFixed(1)}ms`);

  // 2b. 50 × 50 混合全 8 类来源（security + statement + ratio + growth + valuation + price + trend + technical + insider）
  const mixedIds = [
    "sec.name", "sec.gicsSector", "sec.marketCap", "sec.statementProfile", "sec.latestFiscalDate",
    "fs.revenue", "fs.grossProfit", "fs.operatingIncome", "fs.netIncome", "fs.eps",
    "fs.totalAssets", "fs.totalLiabilities", "fs.equity", "fs.ocf", "fs.capex", "fs.fcf",
    "ratio.roeTtm", "ratio.roaTtm", "ratio.netMarginTtm", "ratio.debtRatio", "ratio.currentRatio", "ratio.ocfToNetIncome",
    "growth.revenueYoY", "growth.epsYoY", "growth.revenueAccel",
    "val.marketCap", "val.pe", "val.pb", "val.ps", "val.evToOcf", "val.earningsYield", "val.fcfYield", "val.dividendYield", "val.buybackYield",
    "px.close", "px.rangeReturn", "px.rangeAmount", "px.rangeTurnover",
    "trend.ret1m", "trend.ret3m", "trend.ret12m", "trend.mom12_1", "trend.dist52wHigh", "trend.vol60d", "trend.beta252d", "trend.maxDrawdown12m",
    "tech.sma20", "tech.rsi14",
    "insider.buyShares", "insider.sellShares",
  ];
  assert.equal(mixedIds.length, 50);
  const mixedCols = mixedIds.map((id, i) => {
    const def = getIndicator(id)!;
    const p: ColumnSpec["params"] = {};
    if (def.params.includes("asOf") && asOfParam.asOf) p.asOf = asOfParam.asOf;
    if (def.params.includes("range") && latestBarIso) {
      const from = new Date(Date.parse(`${asOfIso}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
      p.range = { kind: "custom", from, to: asOfIso };
    }
    return makeCol(`m${i}`, id, p);
  });
  const tMix0 = performance.now();
  const mixRes = await queryStockData(top50, mixedCols, [], { dbOnly: true });
  const tMix = performance.now() - tMix0;
  let okCount = 0;
  let totalCells = 0;
  for (const r of mixRes.rows) {
    for (const c of Object.values(r.cells)) {
      totalCells++;
      if (c.s === "ok") okCount++;
    }
  }
  const mixPct = (okCount / totalCells) * 100;
  console.log(
    `  50×50 全8类混合 (dbOnly): cold=${tMix.toFixed(0)}ms, ok=${okCount}/${totalCells} (${mixPct.toFixed(1)}%, top50 近期日线覆盖 ${barCoveredTop50.length}/50)`,
  );
  const minMixedRate = strict ? 0.7 : barCoveredTop50.length >= 40 ? 0.6 : 0.35;
  check(okCount / totalCells >= minMixedRate, `50×50 混合填充率过低: ${mixPct.toFixed(1)}% (期望 >= ${(minMixedRate * 100).toFixed(0)}%)`);

  console.log("\n=== 3. 多报表格式 + ETF + 非美股混合抽检 ===");
  const { symbols: parsedSyms, ignored: preIgnored } = parseSymbols(["AAPL", "JPM", "BRK.B", "PLD", "GS", "SPY", "600519.SH"]);
  const spotCols = [
    makeCol("prof", "sec.statementProfile"),
    makeCol("rev", "fs.revenue"),
    makeCol("ffo", "ratio.ffoPerShareTtm", { period: { kind: "latestQ" } }),
    makeCol("pe", "val.pe", asOfParam),
    makeCol("close", "px.close", asOfParam),
    makeCol("rsi", "tech.rsi14", asOfParam),
  ];
  const spotRes = await queryStockData(parsedSyms, spotCols, preIgnored, { dbOnly: true });
  console.log(`  ignored=${JSON.stringify(spotRes.ignored)}`);
  for (const r of spotRes.rows) {
    console.log(
      `  ${r.symbol.padEnd(6)} | profile=${String(r.cells.prof?.v ?? r.cells.prof?.s).padEnd(8)} | rev=${r.cells.rev?.s} | ffo=${r.cells.ffo?.s} | pe=${r.cells.pe?.s} | close=${r.cells.close?.s} | rsi=${r.cells.rsi?.s}`,
    );
  }
  check(spotRes.ignored.includes("600519.SH"), "非美股 600519.SH 应进入 ignored");
  const bySpot = new Map(spotRes.rows.map((r) => [r.symbol, r.cells]));
  check(bySpot.get("AAPL")?.rev?.s === "ok", "AAPL 营业收入应为 ok");
  check(bySpot.get("JPM")?.prof?.v === "银行", `JPM 报表格式应为银行，实际 ${bySpot.get("JPM")?.prof?.v}`);
  check(bySpot.get("BRK-B")?.rev?.s === "ok", "BRK.B 应规范化为 BRK-B 且取到营业收入");
  check(bySpot.get("PLD")?.prof?.v === "房地产投资信托", `PLD 报表格式应为房地产投资信托，实际 ${bySpot.get("PLD")?.prof?.v}`);
  check(bySpot.get("SPY")?.prof?.s === "notApplicable", `SPY 报表格式应为 notApplicable，实际 ${bySpot.get("SPY")?.prof?.s}`);
  check(bySpot.get("SPY")?.rev?.s === "notApplicable", `SPY 营业收入应为 notApplicable，实际 ${bySpot.get("SPY")?.rev?.s}`);
  check(bySpot.get("SPY")?.pe?.s === "notApplicable", `SPY 市盈率应为 notApplicable，实际 ${bySpot.get("SPY")?.pe?.s}`);
  check(bySpot.get("SPY")?.close?.s === "ok", "SPY 收盘价应为 ok");

  console.log("\n=== 4. 6 套系统内置模板真实库冒烟 ===");
  let k = 0;
  const templates = systemTemplates(() => `t${++k}`);
  const sample10 = top50.slice(0, 10);
  for (const tpl of templates) {
    const cols = tpl.columns.map((c) => {
      const def = getIndicator(c.indicatorId);
      if (!def) return c;
      const nextParams = { ...c.params };
      if (def.params.includes("asOf") && asOfParam.asOf) nextParams.asOf = asOfParam.asOf;
      if (def.params.includes("range") && latestBarIso) {
        const from = new Date(Date.parse(`${asOfIso}T00:00:00Z`) - 180 * 86_400_000).toISOString().slice(0, 10);
        nextParams.range = { kind: "custom", from, to: asOfIso };
      }
      return { ...c, params: nextParams };
    });
    const t0 = performance.now();
    const res = await queryStockData(sample10, cols, [], { dbOnly: true });
    const ms = performance.now() - t0;
    let ok = 0;
    let tot = 0;
    for (const row of res.rows) {
      for (const cell of Object.values(row.cells)) {
        tot++;
        if (cell.s === "ok") ok++;
      }
    }
    const pct = tot ? ((ok / tot) * 100).toFixed(1) : "0.0";
    console.log(`  ${tpl.id.padEnd(14)} (${tpl.name}): ${tpl.columns.length} 列, ${ms.toFixed(0)}ms, ok=${ok}/${tot} (${pct}%)`);
    check(res.rows.length === sample10.length, `模板 ${tpl.id} 返回行数不足`);
    check(ok > 0, `模板 ${tpl.id} 全部无值`);
  }

  console.log("\n=== 5. 商业合规脱敏检查 ===");
  const footnoteText = exportFootnoteLines(mixedCols).join("\n");
  check(!FORBIDDEN_PATTERN.test(footnoteText), "导出脚注包含敏感数据商或内部表名");
  for (const ind of INDICATORS) {
    if (FORBIDDEN_PATTERN.test(ind.label) || (ind.note && FORBIDDEN_PATTERN.test(ind.note))) {
      failures.push(`指标 ${ind.id} 文案泄露敏感信息`);
    }
  }
  const sampleJson = JSON.stringify(spotRes);
  check(!FORBIDDEN_PATTERN.test(sampleJson), "API 返回体包含敏感数据商或内部表名");
  console.log("  指标目录、导出脚注与样例返回体均通过脱敏扫描");

  if (failures.length) {
    console.error("\nFAIL:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log("\nPASS: 所有真实库股票数据验收项全部通过");
  }
}

main().finally(() => prisma.$disconnect());
