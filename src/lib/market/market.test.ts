import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Instrument, PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateMarketSchema, queryMarketSchema, attachChartSchema, parseChartRouteId } from "./schema";
import { chartReferenceId, chartReferenceMarkdown, insertChartReference } from "./chartReference";

const prisma = { instrument: { findFirst() {}, findMany() {} }, macroObservation: { findMany() {}, aggregate() {} }, macroObservationVintage: { findMany() {} }, systemMacroChartPrefs: { findUnique() {} },
  article: { findFirst() {}, findUnique() {}, updateMany() {} }, articleAsset: { findMany() {}, create() {}, findUnique() {} }, featureAccessPolicy: { findUnique() {} }, $transaction() {}, async $executeRaw() {} };
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;
const market = Promise.all([import("./indicators"), import("./data"), import("./calculate"), import("./charts"), import("./attach"), import("./tools")]);
const wti = { id: "c79277d3-1091-45a9-acab-52e6999bed1d", code: "sched_fred_DCOILWTICO", fredSeriesId: "DCOILWTICO", kind: "MACRO_SERIES", name: "WTI Cushing spot", nameEn: null, shortName: null, description: "EIA spot price", freqLabel: "日", unit: "美元/桶", tickerSymbol: null, metadata: {}, updatedAt: new Date("2026-10-01") } as unknown as Instrument;
const brent = { ...wti, id: "e266276f-a6d1-49ad-9075-daf23b21a548", code: "sched_fred_DCOILBRENTEU", name: "Brent spot", fredSeriesId: "DCOILBRENTEU" };
const principal = { userId: "owner", grantId: "test-grant", scopes: ["articles:read", "articles:write"] };
const articleId = "7e567a23-b701-4d89-b11e-1a4131cc7b45";
const chartId = "builtin-us-oil-diesel-monitor:0";
function fixture(t: TestContext) {
  t.mock.method(prisma.instrument, "findFirst", async ({ where }: { where: { OR: Record<string, unknown>[] } }) => [wti, brent].find(row => where.OR.some(c => c.id === row.id || c.code === row.code || c.fredSeriesId === row.fredSeriesId)) ?? null);
  t.mock.method(prisma.instrument, "findMany", async () => [wti, brent]);
  t.mock.method(prisma.macroObservation, "aggregate", async () => ({ _min: { obsDate: new Date("2026-10-01") }, _max: { obsDate: new Date("2026-10-28") }, _count: 3 }));
  t.mock.method(prisma.macroObservation, "findMany", async ({ where, take }: { where: { instrumentId: string; obsDate: { gte?: Date; lte?: Date; gt?: Date } }; take: number }) => (where.instrumentId === wti.id ? [{ obsDate: new Date("2026-10-14"), value: 70 }, { obsDate: new Date("2026-10-16"), value: 69 }] : [{ obsDate: new Date("2026-10-14"), value: 73 }, { obsDate: new Date("2026-10-15"), value: 75 }, { obsDate: new Date("2026-10-16"), value: 76 }]).filter(p => (!where.obsDate.gte || p.obsDate >= where.obsDate.gte) && (!where.obsDate.lte || p.obsDate <= where.obsDate.lte) && (!where.obsDate.gt || p.obsDate > where.obsDate.gt)).slice(0, take));
  t.mock.method(prisma.macroObservationVintage, "findMany", async () => []);
  t.mock.method(prisma.systemMacroChartPrefs, "findUnique", async () => null);
  t.mock.method(prisma, "$transaction", async (work: unknown) => typeof work === "function" ? work(prisma) : Promise.all(work as Promise<unknown>[]));
}
test("Chinese WTI/Brent aliases preserve stable identities, sources and basis", async t => {
  fixture(t); const [m] = await market;
  for (const query of ["库欣原油", "布伦特现货"]) {
    const found = await m.searchMarketIndicators({ query, category: "energy" });
    assert.ok(found.indicators.some(i => i.indicatorId === (query === "库欣原油" ? wti.id : brent.id)));
    assert.ok(found.indicators.every(i => i.instrumentType === "spot" && i.unit === "USD/bbl" && i.sourceUrl?.startsWith("https://")));
  }
});
test("indicator search ranks exact matches and respects country and explicit series basis", async t => {
  fixture(t);
  const [m] = await market;
  const us = { countryCode: "US" };
  const exportSeries = { ...wti, code: "a_us_exports", fredSeriesId: null, name: "出口：Canada", description: "美国货物出口", metadata: us };
  const foreignCpi = { ...wti, code: "jpov_cpi", fredSeriesId: null, name: "CPI：全国：总项", metadata: {} };
  const headline = { ...wti, code: "sched_fred_CPIAUCSL", fredSeriesId: "CPIAUCSL", name: "CPI（全部城市消费者）", metadata: {} };
  const core = { ...headline, code: "sched_fred_CPILFESL", fredSeriesId: "CPILFESL", name: "核心 CPI（剔除食物与能源）" };
  const unadjusted = { ...core, code: "sched_fred_CPILFENS", fredSeriesId: "CPILFENS", name: "核心 CPI（未季调）" };
  const positions = { ...wti, code: "cot_mm_wti_cme_long", fredSeriesId: null, name: "COT管理基金多头:WTI Crude (CME)", description: null, metadata: us };
  const supplyChain = { ...wti, code: "a_nyfed_gscpi", fredSeriesId: null, name: "全球供应链压力指数（GSCPI）", nameEn: "Global Supply Chain Pressure Index", description: null, metadata: us };
  const futures = { ...wti, code: "nymex_wti_futures", fredSeriesId: null, name: "WTI 原油期货", description: null };
  const debtCodes = ["debtcap_us_leverage_household", "debtcap_cn_leverage_household", "debtcap_jp_leverage_household", "debtcap_de_leverage_household"];
  const debtRows = debtCodes.map(code => ({ ...wti, code, fredSeriesId: null, name: "居民部门杠杆率" }));
  const rows = [foreignCpi, exportSeries, positions, futures, supplyChain, ...debtRows, ...Array.from({ length: 201 }, (_, index) => ({
    ...headline, code: `a_cpi_${index}`, fredSeriesId: null, name: "CPI 分项", metadata: us,
  })), core, unadjusted, headline, wti, { ...brent, metadata: { countryCode: "EA" } }];
  t.mock.method(prisma.instrument, "findMany", async ({ take }: { take?: number }) => rows.slice(0, take));
  for (const query of ["美国CPI", "美国 CPI", "US CPI", "U.S. ＣＰＩ", "美国消费者物价指数", "CPIAUCSL", "fred:cpiaucsl"]) {
    const result = await m.searchMarketIndicators({ query, limit: 3 });
    assert.equal(result.indicators[0]?.symbol, "CPIAUCSL", query);
    assert.deepEqual(result.indicators[0]?.basis, { type: "price_index", scope: "headline", seasonalAdjustment: "adjusted" });
    assert.ok(result.indicators.every(indicator => ![exportSeries.code, supplyChain.code].includes(indicator.code)), query);
  }
  for (const [query, code] of [
    ["美国核心CPI", core.code], ["US core CPI not seasonally adjusted", unadjusted.code],
    ["美国核心CPI季调", core.code], ["WTI", wti.code], ["WTI现货", wti.code],
    ["WTI持仓", positions.code], ["WTI futures", futures.code],
  ]) {
    assert.equal((await m.searchMarketIndicators({ query, limit: 1 })).indicators[0]?.code, code, query);
  }
  assert.deepEqual((await m.searchMarketIndicators({ query: "美国CPI", limit: 40 })).indicators.map(i => i.market), Array(40).fill("US"));
  assert.equal((await m.searchMarketIndicators({ query: "日本CPI" })).indicators[0]?.code, foreignCpi.code);
  assert.equal((await m.searchMarketIndicators({ query: "美国WTI现货" })).indicators[0]?.code, wti.code);
  assert.equal((await m.searchMarketIndicators({ query: "GSCPI" })).indicators[0]?.code, supplyChain.code);
  assert.equal((await m.searchMarketIndicators({ query: "CPIAUC" })).indicators[0]?.code, headline.code);
  for (const [index, country] of ["美国", "中国", "日本", "德国"].entries()) {
    const query = `${country}居民部门杠杆率`;
    assert.deepEqual((await m.searchMarketIndicators({ query })).indicators.map(i => i.code), [debtCodes[index]]);
  }
  assert.deepEqual((await m.searchMarketIndicators({ query: "美国Brent现货" })).indicators, []);
  assert.deepEqual((await m.searchMarketIndicators({ query: "WTI持仓" })).indicators.map(i => i.basis), [{ type: "positioning" }]);
});
test("two-series query marks unmatched dates missing, retains source metadata, and never interpolates", async t => {
  fixture(t); const [, m] = await market;
  const r = await m.queryMarketData({ indicatorIds: [wti.id, brent.id], startDate: "2026-10-01", endDate: "2026-10-28", frequency: "daily" });
  assert.equal(r.series.length, 2);
  assert.deepEqual(r.series[0]!.points.map(p => p.value), [70, null, 69]);
  assert.equal(r.series[0]!.points[1]!.missing, true);
  assert.equal(r.series[0]!.points[0]!.publishedAt, null);
  assert.equal(r.series[0]!.points[0]!.revised, null);
  assert.equal(r.series[0]!.transformations.interpolated, false);
  assert.equal(r.nextCursor, null);
  await assert.rejects(m.queryMarketData({ indicatorIds: [wti.id], startDate: "2026-10-01", endDate: "2026-10-28", frequency: "monthly" }), /原生频率/);
});
test("as-of queries never fall back to current prices; version changes are identifiable", async t => {
  fixture(t); const [, m] = await market;
  const raw = { indicatorIds: [wti.id], startDate: "2026-10-01", endDate: "2026-10-28", dataCutoff: "2026-10-20T00:00:00Z" };
  assert.equal((await m.queryMarketData(raw)).series[0]!.points.length, 0);
  t.mock.method(prisma.macroObservationVintage, "findMany", async () => [
    { obsDate: new Date("2026-10-14"), value: 69, availableAt: new Date("2026-10-15"), realtimeStart: new Date("2026-10-15"), isInitialRelease: true, source: "alfred" },
    { obsDate: new Date("2026-10-14"), value: 70, availableAt: new Date("2026-10-16"), realtimeStart: new Date("2026-10-16"), isInitialRelease: false, source: "alfred" },
  ]);
  const r = await m.queryMarketData({ ...raw, dataCutoff: "2026-10-21T00:00:00Z" });
  assert.equal(r.series[0]!.points[0]!.value, 70);
  assert.equal(r.series[0]!.points[0]!.revised, true);
  assert.equal(r.series[0]!.points[0]!.publishedAt, "2026-10-15");
  assert.match(r.series[0]!.revisionFingerprint, /^[0-9a-f]{64}$/);
});
test("shared cursor bounds union dates and cannot skip sparse-series observations", async t => {
  fixture(t); const [, data] = await market;
  let cursor: string | undefined;
  const dates: string[] = [], wtiValues: (number | null)[] = [];
  for (let i = 0; i < 3; i++) {
    const page = await data.queryMarketData({ indicatorIds: [wti.id, brent.id], startDate: "2026-10-01", endDate: "2026-10-28", maxPoints: 1, cursor });
    assert.equal(page.series[0]!.points.length, 1);
    dates.push(page.series[0]!.points[0]!.date); wtiValues.push(page.series[0]!.points[0]!.value);
    cursor = page.nextCursor ?? undefined;
    if (!page.truncated) break;
  }
  assert.deepEqual(dates, ["2026-10-14", "2026-10-15", "2026-10-16"]);
  assert.deepEqual(wtiValues, [70, null, 69]);
  assert.equal(cursor, undefined);
});
test("exact-date Brent–WTI calculation, unit conversion and mixed-basis refusal", async t => {
  fixture(t); const [, data, calc, , , tools] = await market;
  const r = await data.queryMarketData({ indicatorIds: [brent.id, wti.id], startDate: "2026-10-01", endDate: "2026-10-28" });
  const p = calculateMarketSchema.parse({ operation: "spread", leftIndicatorId: brent.id, rightIndicatorId: wti.id, startDate: "2026-10-01", endDate: "2026-10-28" });
  assert.deepEqual(calc.calculateSeries(p, r.series[0]!, r.series[1]!).points.map(p => p.value), [3, null, 7]);
  const futures = { ...r.series[1]!, indicator: { ...r.series[1]!.indicator, instrumentType: "futures" } };
  assert.throws(() => calc.calculateSeries(p, r.series[0]!, futures), /口径不同/);
  assert.doesNotThrow(() => calc.calculateSeries({ ...p, allowDifferentInstrumentTypes: true }, r.series[0]!, futures));
  assert.throws(() => calc.calculateSeries(p, { ...r.series[0]!, indicator: { ...r.series[0]!.indicator, unit: "USD/gal" } }, r.series[1]!), /单位不一致/);
  assert.equal(calc.calculateSeries({ ...p, leftConversion: "usd_per_gallon_to_usd_per_barrel" }, { ...r.series[0]!, indicator: { ...r.series[0]!.indicator, unit: "USD/gal" } }, r.series[1]!).points[0]!.value, 73 * 42 - 70);
  await assert.rejects(tools.runMarketTool("query_market_data", {}, { ...principal, scopes: [] }), /缺少权限/);
});
test("同比自动读取上年基期，输出只含请求区间并区分基期缺失与零", async t => {
  fixture(t);
  const [, , calc] = await market;
  const monthly = { ...wti, id: "a57797d3-1091-45a9-acab-52e6999bed1d", freqLabel: "月" };
  t.mock.method(prisma.instrument, "findFirst", async () => monthly);
  const reads: [string, string][] = [];
  const observations = [
    ["2025-08-01", 100], ["2025-10-01", 0],
    ["2026-08-31", 120], ["2026-09-30", 90], ["2026-10-31", 5],
  ] as const;
  t.mock.method(prisma.macroObservation, "findMany", async ({ where }: { where: { obsDate: { gte: Date; lte: Date } } }) => {
    const { gte, lte } = where.obsDate;
    reads.push([gte.toISOString().slice(0, 10), lte.toISOString().slice(0, 10)]);
    return observations.map(([date, value]) => ({ obsDate: new Date(date), value }))
      .filter(row => row.obsDate >= gte && row.obsDate <= lte);
  });
  const input = { leftIndicatorId: monthly.id, startDate: "2026-08-01", endDate: "2026-10-31" };
  const result = await calc.calculateMarketSeries({ ...input, operation: "yoy" });
  assert.deepEqual(reads, [["2026-08-01", "2026-10-31"], ["2025-08-01", "2025-10-31"]]);
  assert.deepEqual(result.points, [
    { date: "2026-08-31", value: 20 }, { date: "2026-09-30", value: null }, { date: "2026-10-31", value: null },
  ]);
  assert.equal(result.validSamples, 1);
  assert.equal(result.missingSamples, 2);
  assert.ok("yoyCoverage" in result);
  assert.deepEqual(result.yoyCoverage, { baseAlignment: "same_month", missingBaseDates: ["2026-09-30"], zeroBaseDates: ["2026-10-31"] });
  assert.match(result.lookback?.revisionFingerprint ?? "", /^[0-9a-f]{64}$/);
  const change = await calc.calculateMarketSeries({ ...input, operation: "pct_change" });
  assert.equal(change.points[0]!.value, null);
  assert.equal(Object.hasOwn(change, "lookback"), false);

  const daily = { ...monthly, id: "b57797d3-1091-45a9-acab-52e6999bed1d", freqLabel: "日" };
  t.mock.method(prisma.instrument, "findFirst", async () => daily);
  const exact = await calc.calculateMarketSeries({ ...input, leftIndicatorId: daily.id, operation: "yoy" });
  assert.ok("yoyCoverage" in exact);
  assert.equal(exact.validSamples, 0);
  assert.deepEqual(exact.yoyCoverage?.missingBaseDates, ["2026-08-31", "2026-09-30", "2026-10-31"]);
});

test("existing oil chart discovery and details reuse template; price chart has exact-date nulls", async t => {
  fixture(t); const [, , , charts] = await market;
  const found = await charts.searchCharts({ query: "原油 Brent WTI", tags: ["oil"] });
  assert.ok(found.charts.some(c => c.chartId === chartId));
  const c = await charts.getChart({ chartId });
  assert.equal(c.supportsEmbed, true);
  assert.deepEqual(new Set(c.indicators.map(i => i.indicatorId)), new Set([wti.id, brent.id]));
  const data = await charts.renderChartData(c, "2026-10-01", "2026-10-28");
  assert.deepEqual(data.categories, ["2026-10-14", "2026-10-15", "2026-10-16"]);
  assert.ok(data.series.some(s => s.data[1] === null));
  await assert.rejects(charts.getChart({ chartId: "private-user-template:0" }), /不存在/);
});
test("housing chart uses prior-year observations and reports transformed units", async t => {
  fixture(t); const [indicators, , calc, charts] = await market;
  const permit = { ...wti, code: "sched_fred_PERMIT", fredSeriesId: "PERMIT", name: "建筑许可", unit: "千套", freqLabel: "月" };
  const starts = { ...brent, code: "sched_fred_HOUST1F", fredSeriesId: "HOUST1F", name: "单户新屋开工", unit: "千套", freqLabel: "月" };
  t.mock.method(prisma.instrument, "findFirst", async ({ where }: { where: { OR: Record<string, unknown>[] } }) =>
    [permit, starts].find(row => where.OR.some(c => c.id === row.id || c.fredSeriesId === row.fredSeriesId)) ?? null);
  t.mock.method(prisma.macroObservation, "findMany", async ({ where }: { where: { obsDate: { gte: Date; lte: Date } } }) =>
    [{ obsDate: new Date("2025-10-01"), value: 100 }, { obsDate: new Date("2026-10-01"), value: 110 }]
      .filter(row => row.obsDate >= where.obsDate.gte && row.obsDate <= where.obsDate.lte));
  const chart = await charts.getChart({ chartId: "builtin-us-housing-activity:0" });
  for (const query of ["房地产", "美国住房", "美国住房市场", "美国住房 开工"]) {
    const found = await charts.searchCharts({ query, limit: 1 }, { includeIndicatorCoverage: false });
    assert.equal(found.charts[0]?.chartId, chart.chartId, query);
    assert.equal(found.charts[0]?.supportsData, true);
    assert.deepEqual(found.charts[0]?.indicatorBasis.map(i => [i.catalogKey, i.scope]), [
      ["fred:PERMIT", "total"], ["fred:HOUST1F", "single_family"],
    ]);
  }
  t.mock.method(prisma.instrument, "findMany", async () => [permit, starts]);
  for (const [query, scope] of [["美国建筑许可总量", "total"], ["美国单户住宅开工", "single_family"]]) {
    const basis = (await indicators.searchMarketIndicators({ query })).indicators[0]?.basis;
    assert.equal(basis?.type, "housing_activity");
    assert.equal(basis.scope, scope);
  }
  for (const query of ["美国单户建筑许可", "single-family building permits", "PERMIT1F"]) {
    const missing = await indicators.searchMarketIndicators({ query });
    assert.deepEqual(missing.indicators, [], query);
    assert.match(missing.scopeNote ?? "", /PERMIT（住宅建筑许可总量）作为不同口径/);
  }
  const data = await charts.renderChartData(chart, "2026-10-01", "2026-10-31", undefined, { includeYearOverYearLookback: true });
  assert.deepEqual(data.categories, ["2026-10-01"]);
  assert.deepEqual(data.series.map(series => [series.unit, series.data[0]]), [["%", 10], ["%", 10]]);
  const yoy = await calc.calculateMarketSeries({ operation: "yoy", leftIndicatorId: "fred:PERMIT", startDate: "2026-10-01", endDate: "2026-10-31" });
  assert.deepEqual(yoy.points, data.categories.map((date, i) => ({ date, value: data.series[0]!.data[i] })));
});
test("attach after heading is atomic, optimistic, audited, idempotent and draft-only", async t => {
  fixture(t); const [, , , , attach] = await market;
  let row = { id: articleId, authorId: "owner", title: "测试草稿", slug: "test-draft", summary: "测试", category: "energy", tags: [], bodyMarkdown: "## 一、原油背离\n\n正文", sourceManifest: [], status: "draft", dataCutoff: null, createdAt: new Date(), updatedAt: new Date("2026-10-01"), publishedAt: null, coverImageUrl: null, author: { username: "owner" }, assets: [] };
  const assets: Record<string, unknown>[] = [];
  t.mock.method(prisma.article, "findFirst", async ({ where }: { where: { authorId: string } }) => where.authorId === row.authorId ? row : null);
  t.mock.method(prisma.article, "findUnique", async () => row);
  t.mock.method(prisma.articleAsset, "findMany", async () => assets);
  t.mock.method(prisma.articleAsset, "create", async ({ data }: { data: Record<string, unknown> }) => { assets.push(data); return data; });
  t.mock.method(prisma.article, "updateMany", async ({ data, where }: { data: Partial<typeof row>; where: { updatedAt: Date } }) => { if (row.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 }; row = { ...row, ...data }; return { count: 1 }; });
  const raw = { articleId, chartId, displayStartDate: "2026-10-01", displayEndDate: "2026-10-28", placement: { type: "after_heading", heading: "一、原油背离" }, expectedUpdatedAt: row.updatedAt.toISOString(), renderMode: "snapshot" };
  await assert.rejects(attach.attachChartToArticle(raw, { ...principal, userId: "stranger" }), /不存在/);
  await assert.rejects(attach.attachChartToArticle({ ...raw, expectedUpdatedAt: "2026-09-01T00:00:00Z" }, principal), /文章已被/);
  const added = await attach.attachChartToArticle(raw, principal);
  assert.equal(added.changed, true);
  assert.ok(row.bodyMarkdown.indexOf("gekko-chart") < row.bodyMarkdown.indexOf("正文"));
  assert.equal(assets.length, 1);
  const stored = JSON.parse(Buffer.from(assets[0]!.data as Uint8Array).toString());
  assert.ok(stored.snapshot.series.length);
  assert.equal(stored.renderMode, "snapshot");
  assert.equal((assets[0]!.sourceConfig as Record<string, unknown>).actorId, "owner");
  assert.equal((await attach.attachChartToArticle(raw, principal)).changed, false);
  assert.equal(assets.length, 1);
  row.status = "published";
  await assert.rejects(attach.attachChartToArticle(raw, principal), /先撤回/);
});
test("strict references cannot inject HTML, scripts, URLs or ambiguous placement", async () => {
  assert.equal(parseChartRouteId(encodeURIComponent(chartId)), chartId);
  assert.equal(parseChartRouteId(chartId), chartId);
  assert.equal(parseChartRouteId("%"), null);
  assert.equal(parseChartRouteId("..%2Fprivate:0"), null);
  assert.equal(chartReferenceId('{"referenceId":"javascript:alert(1)"}'), null);
  assert.equal(chartReferenceId(JSON.stringify({ referenceId: articleId, url: "https://evil.invalid" })), null);
  assert.throws(() => insertChartReference("## 重复\n## 重复", "x", { type: "after_heading", heading: "重复" }), /重复/);
  assert.throws(() => insertChartReference("```\n## 代码标题\n```", "x", { type: "after_heading", heading: "代码标题" }), /未找到/);
  assert.equal(queryMarketSchema.safeParse({ indicatorIds: ["';DROP TABLE x;--"], startDate: "2026-10-01", endDate: "2026-10-28" }).success, false);
  assert.equal(attachChartSchema.safeParse({ articleId, chartId, displayStartDate: "2026-10-28", displayEndDate: "2026-10-01", expectedUpdatedAt: new Date().toISOString() }).success, false);
  const { ArticleMarkdown } = await import("../../components/articles/ArticleMarkdown");
  const html = renderToStaticMarkup(createElement(ArticleMarkdown, { content: "# 正文\n" + chartReferenceMarkdown(articleId) + '\n<script>alert(1)</script>' }));
  assert.ok(html.includes('data-gekko-chart="' + articleId + '"'));
  assert.ok(html.includes("正在加载图表"));
  assert.ok(!html.includes("<script>"));
});
test("delivery route protects drafts, renders published snapshots, denies macro access and degrades on source failure", async t => {
  fixture(t);
  const { NextRequest } = await import("next/server");
  const { GET } = await import("../../app/api/article-charts/[id]/route");
  const { invalidateFeatureAccessCache } = await import("../access/featureAccess");
  const [, , , charts] = await market;
  const definition = await charts.getChart({ chartId });
  const snapshot = await charts.renderChartData(definition, "2026-10-01", "2026-10-28");
  const stored = { version: 1, chartId, renderMode: "snapshot", definition, snapshot, createdAt: new Date().toISOString(), dataCutoff: new Date().toISOString(), displayStartDate: "2026-10-01", displayEndDate: "2026-10-28", displayOptions: { height: 420, showSource: true, showLastUpdated: true, allowTimeRangeChange: true } };
  let status = "draft";
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => null);
  t.mock.method(prisma.articleAsset, "findUnique", async () => ({ data: Buffer.from(JSON.stringify(stored)), sourceKind: "chart-reference", article: { authorId: "owner", status, bodyMarkdown: chartReferenceMarkdown(articleId) } }));
  const context = { params: Promise.resolve({ id: articleId }) };
  const request = new NextRequest(`https://example.com/api/article-charts/${articleId}`);
  invalidateFeatureAccessCache();
  assert.equal((await GET(request, context)).status, 401);
  status = "published";
  t.mock.method(prisma.macroObservation, "findMany", async () => { throw new Error("snapshot must not read revised live prices"); });
  const published = await GET(request, context);
  assert.equal(published.status, 200);
  assert.equal((await published.json()).data.series.length, 2);
  assert.equal(published.headers.get("cache-control"), "private, no-store");
  const { GET: rawAsset } = await import("../../app/api/article-assets/[id]/route");
  assert.equal((await rawAsset(request, context)).status, 404);
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => ({ policy: { features: { macro: { status: "released", proOnly: true } } } }));
  invalidateFeatureAccessCache();
  assert.equal((await GET(request, context)).status, 403);
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => ({ policy: { features: { articles: { status: "released", proOnly: true } } } }));
  assert.equal((await GET(request, context)).status, 403);
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => null);
  invalidateFeatureAccessCache();
  t.mock.method(prisma.systemMacroChartPrefs, "findUnique", async () => { throw new Error("source database unavailable"); });
  const original = console.error; console.error = () => {};
  try {
    const failure = await GET(request, context);
    assert.equal(failure.status, 400);
    assert.equal((await failure.json()).code, "DATA_UNAVAILABLE");
  } finally { console.error = original; invalidateFeatureAccessCache(); }
});

test("P1-1: Pro 80-year window, explicit cross-frequency resample (30Y mortgage vs 10Y Treasury), and upsampling guard", async t => {
  fixture(t);
  const [, data, calc] = await market;

  // Pro schemas allow up to 80 years and reject > 80 years
  assert.equal(queryMarketSchema.safeParse({ indicatorIds: [wti.id], startDate: "1951-01-01", endDate: "2026-12-01" }).success, true);
  assert.equal(queryMarketSchema.safeParse({ indicatorIds: [wti.id], startDate: "1940-01-01", endDate: "2026-12-01" }).success, false);
  assert.equal(calculateMarketSchema.safeParse({ operation: "quantile", leftIndicatorId: wti.id, startDate: "1951-01-01", endDate: "2026-12-01" }).success, true);
  assert.equal(calculateMarketSchema.safeParse({ operation: "quantile", leftIndicatorId: wti.id, startDate: "1940-01-01", endDate: "2026-12-01" }).success, false);

  const mortgage30y = {
    ...wti,
    id: "11111111-1111-4111-8111-111111111111",
    code: "sched_fred_MORTGAGE30US",
    fredSeriesId: "MORTGAGE30US",
    name: "美国30年期固定房贷利率",
    freqLabel: "周",
    unit: "%",
  } as unknown as Instrument;
  const dgs10 = {
    ...wti,
    id: "22222222-2222-4222-8222-222222222222",
    code: "sched_fred_DGS10",
    fredSeriesId: "DGS10",
    name: "美国10年期国债收益率",
    freqLabel: "日",
    unit: "%",
  } as unknown as Instrument;
  const cpiMonthly = {
    ...wti,
    id: "33333333-3333-4333-8333-333333333333",
    code: "sched_fred_CPIAUCSL",
    fredSeriesId: "CPIAUCSL",
    name: "美国CPI",
    freqLabel: "月",
    unit: "index",
  } as unknown as Instrument;

  t.mock.method(prisma.instrument, "findFirst", async ({ where }: { where: { OR: Record<string, unknown>[] } }) =>
    [mortgage30y, dgs10, cpiMonthly].find(row => where.OR.some(c => c.id === row.id || c.code === row.code || c.fredSeriesId === row.fredSeriesId)) ?? null);

  // Thursday weekly mortgage prints vs Mon-Fri daily Treasury prints across 2 weeks in Oct 2026
  const mortgageObs = [
    { obsDate: new Date("2026-10-15"), value: 6.5 }, // Thu -> ISO week Fri 2026-10-16
    { obsDate: new Date("2026-10-22"), value: 6.7 }, // Thu -> ISO week Fri 2026-10-23
  ];
  const dgs10Obs = [
    { obsDate: new Date("2026-10-14"), value: 4.1 },
    { obsDate: new Date("2026-10-16"), value: 4.2 }, // Fri -> week 2026-10-16 (last=4.2, mean=4.15)
    { obsDate: new Date("2026-10-20"), value: 4.3 },
    { obsDate: new Date("2026-10-23"), value: 4.4 }, // Fri -> week 2026-10-23 (last=4.4, mean=4.35)
  ];
  t.mock.method(prisma.macroObservation, "findMany", async ({ where, take }: {
    where: { instrumentId: string; obsDate: { gte?: Date; lte?: Date; gt?: Date } };
    take?: number;
  }) => {
    const src = where.instrumentId === mortgage30y.id ? mortgageObs : where.instrumentId === dgs10.id ? dgs10Obs : [];
    const filtered = src.filter(p =>
      (!where.obsDate.gte || p.obsDate >= where.obsDate.gte)
      && (!where.obsDate.lte || p.obsDate <= where.obsDate.lte)
      && (!where.obsDate.gt || p.obsDate > where.obsDate.gt));
    return take != null ? filtered.slice(0, take) : filtered;
  });

  // 1. Silent cross-frequency mixing is still strictly rejected
  await assert.rejects(
    calc.calculateMarketSeries({
      operation: "spread",
      leftIndicatorId: mortgage30y.id,
      rightIndicatorId: dgs10.id,
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    }),
    /FREQUENCY_MISMATCH|禁止静默混用/,
  );

  // 2. Explicit weekly_last aligns Thursday mortgage + Friday Treasury onto ISO week Friday
  const weeklySpread = await calc.calculateMarketSeries({
    operation: "spread",
    leftIndicatorId: mortgage30y.id,
    rightIndicatorId: dgs10.id,
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    resample: "weekly_last",
  });
  assert.equal(weeklySpread.alignment, "resampled:weekly_last");
  assert.equal(weeklySpread.effectiveFrequency, "weekly");
  assert.equal(weeklySpread.points.length, 2);
  assert.equal(weeklySpread.points[0]!.date, "2026-10-16");
  assert.ok(Math.abs(weeklySpread.points[0]!.value! - 2.3) < 1e-9);
  assert.equal(weeklySpread.points[1]!.date, "2026-10-23");
  assert.ok(Math.abs(weeklySpread.points[1]!.value! - 2.3) < 1e-9);

  // 3. Explicit monthly_mean aggregates both to YYYY-MM-01 and exposes obsCount & transformation metadata
  const monthlyQuery = await data.queryMarketData({
    indicatorIds: [mortgage30y.id, dgs10.id],
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    resample: "monthly_mean",
  });
  assert.equal(monthlyQuery.series[0]!.transformations.resampled, true);
  assert.equal(monthlyQuery.series[0]!.points[0]!.date, "2026-10-01");
  assert.ok(Math.abs(monthlyQuery.series[0]!.points[0]!.value! - 6.6) < 1e-9);
  assert.equal(monthlyQuery.series[0]!.points[0]!.obsCount, 2);
  assert.ok(Math.abs(monthlyQuery.series[1]!.points[0]!.value! - 4.25) < 1e-9);
  assert.equal(monthlyQuery.series[1]!.points[0]!.obsCount, 4);

  // 4. Cursor pagination on weekly resampled data does not split or duplicate buckets
  const p1 = await data.queryMarketData({
    indicatorIds: [dgs10.id],
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    resample: "weekly_mean",
    maxPoints: 1,
  });
  assert.equal(p1.truncated, true);
  assert.equal(p1.nextCursor, "2026-10-16");
  assert.ok(Math.abs(p1.series[0]!.points[0]!.value! - 4.15) < 1e-9);
  const p2 = await data.queryMarketData({
    indicatorIds: [dgs10.id],
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    resample: "weekly_mean",
    maxPoints: 1,
    cursor: p1.nextCursor!,
  });
  assert.equal(p2.truncated, false);
  assert.equal(p2.series[0]!.points[0]!.date, "2026-10-23");
  assert.ok(Math.abs(p2.series[0]!.points[0]!.value! - 4.35) < 1e-9);

  // 5. Upsampling monthly -> weekly is strictly rejected
  await assert.rejects(
    data.queryMarketData({
      indicatorIds: [cpiMonthly.id],
      startDate: "2026-01-01",
      endDate: "2026-10-31",
      resample: "weekly_last",
    }),
    /禁止升频/,
  );
});

test("P1-1: resample-before-limit and 5000-point Pro scalar cap break the 1000-point deadlock", async t => {
  fixture(t);
  const [, , calc] = await market;

  // Build 10 years of weekdays (~2,600 daily points: > 1000 series cap, <= 5000 scalar cap)
  const weekdays: { obsDate: Date; value: number }[] = [];
  for (let ms = Date.UTC(2016, 0, 4); ms <= Date.UTC(2025, 11, 31); ms += 86_400_000) {
    const d = new Date(ms);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) weekdays.push({ obsDate: d, value: 100 + weekdays.length * 0.1 });
  }
  assert.ok(weekdays.length > 2000 && weekdays.length < 5000);

  t.mock.method(prisma.macroObservation, "findMany", async ({ where, take }: {
    where: { obsDate: { gte?: Date; lte?: Date; gt?: Date } };
    take?: number;
  }) => {
    const filtered = weekdays.filter(p =>
      (!where.obsDate.gte || p.obsDate >= where.obsDate.gte)
      && (!where.obsDate.lte || p.obsDate <= where.obsDate.lte)
      && (!where.obsDate.gt || p.obsDate > where.obsDate.gt));
    return take != null ? filtered.slice(0, take) : filtered;
  });

  // 1. Native series op (>1000 daily points) still rejects for Pro with helpful resample hint
  await assert.rejects(
    calc.calculateMarketSeries({
      operation: "change",
      leftIndicatorId: wti.id,
      startDate: "2016-01-01",
      endDate: "2025-12-31",
    }),
    /超过1000个日期/,
  );

  // 2. Explicit monthly_mean downsamples ~2,600 daily rows to 120 monthly buckets BEFORE 1000-point check
  const monthlyMom = await calc.calculateMarketSeries({
    operation: "mom",
    leftIndicatorId: wti.id,
    startDate: "2016-01-01",
    endDate: "2025-12-31",
    resample: "monthly_mean",
  });
  assert.equal(monthlyMom.points.length, 120);
  assert.equal(monthlyMom.effectiveFrequency, "monthly");
  assert.equal(monthlyMom.unit, "%");
  assert.equal(monthlyMom.validSamples, 119);

  // 3. Native scalar op (quantile) succeeds up to 5000 points for Pro and omits giant sampleDates array
  const q50 = await calc.calculateMarketSeries({
    operation: "quantile",
    leftIndicatorId: wti.id,
    startDate: "2016-01-01",
    endDate: "2025-12-31",
    quantile: 0.5,
  });
  assert.equal(q50.validSamples, weekdays.length);
  assert.ok("sampleRange" in q50);
  assert.equal(q50.sampleRange?.from, "2016-01-04");
  assert.equal(q50.sampleRange?.to, "2025-12-31");
  assert.equal("sampleDates" in q50, false);
  assert.equal("sampleDatesOmitted" in q50 && q50.sampleDatesOmitted, true);

  // 4. Quarterly YoY lookback fetches full 3-month prior-year quarter
  const qYoy = await calc.calculateMarketSeries({
    operation: "yoy",
    leftIndicatorId: wti.id,
    startDate: "2020-04-01",
    endDate: "2020-06-30",
    resample: "quarterly_mean",
  });
  assert.equal(qYoy.points.length, 1);
  assert.equal(qYoy.points[0]!.date, "2020-04-01");
  assert.ok(qYoy.points[0]!.value != null && qYoy.points[0]!.value > 0);
  assert.equal(qYoy.lookback?.startDate, "2019-04-01");
  assert.equal(qYoy.lookback?.endDate, "2019-06-30");
});

test("P1-4: FHFA HPI discovery, EXHOSLUSM495S historyNote, NAHB scopeNote, and event-series release package linkage", async t => {
  fixture(t);
  const [indicators] = await market;
  const { inferReleasePackagesForEvent, releasePackagesForMacroKey } = await import("../researchMcp/content");

  const fhfaMonthly = {
    ...wti,
    id: "44444444-4444-4444-8444-444444444444",
    code: "sched_fred_HPIPONM226S",
    fredSeriesId: "HPIPONM226S",
    name: "FHFA 购房房价指数（季调）",
    freqLabel: "月",
    unit: "指数(1991-01=100)",
    metadata: { countryCode: "US" },
  } as unknown as Instrument;
  const exHome = {
    ...wti,
    id: "55555555-5555-4555-8555-555555555555",
    code: "sched_fred_EXHOSLUSM495S",
    fredSeriesId: "EXHOSLUSM495S",
    name: "成屋销售",
    freqLabel: "月",
    unit: "套(SAAR)",
    metadata: { countryCode: "US" },
  } as unknown as Instrument;

  t.mock.method(prisma.instrument, "findMany", async () => [fhfaMonthly, exHome]);

  // 1. FHFA HPI is discoverable via English/Chinese aliases
  for (const q of ["FHFA", "美国FHFA房价", "HPIPONM226S"]) {
    const res = await indicators.searchMarketIndicators({ query: q });
    assert.equal(res.indicators[0]?.catalogKey, "fred:HPIPONM226S", q);
  }

  // 2. EXHOSLUSM495S carries explicit HUD long-history backfill note
  const exDesc = indicators.describeIndicator(exHome);
  assert.match(exDesc.historyNote ?? "", /HUD.*hud_us_existing_home_sales_annual/);

  // 3. NAHB search returns clear fallback scopeNote when unseeded, and returns mds:nahb_us_hmi_sa when seeded
  const nahbUnseeded = await indicators.searchMarketIndicators({ query: "美国NAHB建筑商信心" });
  assert.equal(nahbUnseeded.indicators.length, 0);
  assert.match(nahbUnseeded.scopeNote ?? "", /NAHB.*HPIPONM226S/);

  const nahbRow = {
    ...wti,
    id: "66666666-6666-4666-8666-666666666666",
    code: "nahb_us_hmi_sa",
    fredSeriesId: null,
    name: "美国：NAHB/富国银行住宅建筑商信心指数（HMI，季调）",
    freqLabel: "月",
    unit: "指数(0-100)",
    metadata: { countryCode: "US" },
  } as unknown as Instrument;
  const nmdbRow = {
    ...wti,
    id: "77777777-7777-4777-8777-777777777777",
    code: "fhfa_nmdb_us_effective_mortgage_rate_upb",
    fredSeriesId: null,
    name: "美国：存量房贷加权平均利率（余额加权，FHFA NMDB）",
    freqLabel: "季",
    unit: "%",
    metadata: { countryCode: "US" },
  } as unknown as Instrument;
  t.mock.method(prisma.instrument, "findMany", async () => [fhfaMonthly, exHome, nahbRow, nmdbRow]);
  const nahbSeeded = await indicators.searchMarketIndicators({ query: "美国NAHB建筑商信心" });
  assert.equal(nahbSeeded.indicators[0]?.catalogKey, "mds:nahb_us_hmi_sa");
  assert.equal(nahbSeeded.scopeNote, undefined);
  const effRate = await indicators.searchMarketIndicators({ query: "Effective Mortgage Rate" });
  assert.equal(effRate.indicators[0]?.catalogKey, "mds:fhfa_nmdb_us_effective_mortgage_rate_upb");

  // 4. Bidirectional event <-> macro release package linkage
  const inferred = inferReleasePackagesForEvent("美国 FHFA 房价指数月率公布", []);
  assert.ok(inferred.some(p => p.id === "us.fhfa.hpi"));
  const reverse = releasePackagesForMacroKey("fred:HPIPONM226S");
  assert.ok(reverse.some(p => p.id === "us.fhfa.hpi"));
});
