import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
import type { ResearchPrincipal } from "./oauth";

const prisma = {
  equitySecurity: { findFirst() {}, findUnique() {}, findMany() {} },
  equityFundamentalSnapshot: { findFirst() {}, findMany() {} },
  secFiling: { findFirst() {}, findMany() {} },
  equitySplit: { findMany() {} },
  equityDailyBar: { findMany() {} },
  equityPriceCoverage: { findUnique() {} },
  userMacroChartPrefs: { findUnique() {} },
  instrument: { findMany() {} },
  strategyDefinition: { findFirst() {}, findMany() {} },
  macroRegime: { findMany() {} },
  factorSnapshot: { findMany() {} },
  backtestRun: { findMany() {}, findUnique() {} },
  backtestNav: { findMany() {} },
  robustnessRun: { findMany() {}, findUnique() {} },
  insiderTransaction: { findMany() {} },
  ownershipReview: { findMany() {} },
  session: { findUnique() {} },
  user: { findUnique() {} },
  featureAccessPolicy: { findUnique() {} },
  weeklyOAuthConsent: { deleteMany() {}, create() {}, findUnique() {} },
  $queryRaw() {},
  researchMcpCall: { updateMany() {} },
  $transaction() {},
};
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;
const modules = Promise.all([import("./oauth"), import("./tools")]);

const paid: ResearchPrincipal = {
  id: "test", username: "test", role: "user", plan: "pro",
  planExpiresAt: new Date("2099-01-01"), trialEndsAt: null, creditBalance: 0,
  enabledFeatures: ["macro", "equity-stock-data"], scopes: ["research:read"],
};

test("AI access uses the current subscription, independent of trial and backtest credits", async () => {
  const [{ requireResearchEntitlement }] = await modules;
  assert.equal(requireResearchEntitlement(paid), paid);
  assert.throws(() => requireResearchEntitlement({
    ...paid, plan: "standard", trialEndsAt: new Date("2099-01-01"), creditBalance: 100,
  }), { code: "pro_required" });
  assert.throws(() => requireResearchEntitlement({ ...paid, planExpiresAt: new Date(0) }), { code: "pro_required" });
  assert.throws(() => requireResearchEntitlement(null), { code: "invalid_token" });
});

test("workspace consent is an unchecked option and only an explicit selection grants it", async t => {
  const [{ workspaceReadScope, researchScope, researchResource }] = await modules;
  const { GET, POST } = await import("@/app/api/mcp/oauth/authorize/route");
  const previousClients = process.env.RESEARCH_MCP_OAUTH_CLIENTS;
  const redirectUri = "https://client.example/callback";
  process.env.RESEARCH_MCP_OAUTH_CLIENTS = JSON.stringify([{ clientId: "p1-client", name: "MCP Test", redirectUris: [redirectUri] }]);
  t.after(() => {
    if (previousClients === undefined) delete process.env.RESEARCH_MCP_OAUTH_CLIENTS;
    else process.env.RESEARCH_MCP_OAUTH_CLIENTS = previousClients;
  });
  t.mock.method(prisma.session, "findUnique", async () => ({ userId: paid.id, expiresAt: new Date("2099-01-01") }));
  t.mock.method(prisma.user, "findUnique", async () => ({ ...paid, status: "active" }));
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => ({ policy: { features: { "research-mcp": { status: "released" } } } }));
  t.mock.method(prisma.weeklyOAuthConsent, "deleteMany", async () => ({ count: 0 }));
  let consent: Record<string, unknown> = {};
  const grants: string[] = [];
  t.mock.method(prisma.weeklyOAuthConsent, "create", async ({ data }: { data: Record<string, unknown> }) => { consent = data; });
  t.mock.method(prisma.weeklyOAuthConsent, "findUnique", async ({ where }: { where: { nonceHash: string } }) =>
    consent.nonceHash === where.nonceHash ? consent : null);
  const tx = {
    weeklyOAuthConsent: { deleteMany: async () => ({ count: 1 }) },
    weeklyOAuthGrant: { create: async ({ data }: { data: { scope: string } }) => { grants.push(data.scope); } },
  };
  t.mock.method(prisma, "$transaction", async (work: (transaction: typeof tx) => unknown) => work(tx));
  const origin = new URL(researchResource()).origin;
  const endpoint = `${origin}/api/mcp/oauth/authorize`;
  const request = new URL(endpoint);
  request.search = new URLSearchParams({
    client_id: "p1-client", redirect_uri: redirectUri, scope: `${researchScope} ${workspaceReadScope}`,
    response_type: "code", code_challenge_method: "S256", code_challenge: "a".repeat(43), resource: researchResource(),
  }).toString();
  const headers = { cookie: "finance_sid=mock-session", origin };
  for (const allowWorkspace of [false, true]) {
    const page = await GET(new NextRequest(request, { headers }));
    const html = await page.text();
    assert.equal(page.status, 200, html);
    assert.match(html, /name="viewport" content="width=device-width,initial-scale=1"/);
    const choice = html.match(/<input type="checkbox" name="include_scope" value="research:workspace:read"[^>]*>/)?.[0];
    assert.ok(choice);
    assert.doesNotMatch(choice, /\bchecked\b/);
    const nonce = html.match(/name="nonce" value="([^"]+)"/)?.[1];
    assert.ok(nonce);
    const form = new URLSearchParams({ nonce, decision: "allow" });
    if (allowWorkspace) form.set("include_scope", workspaceReadScope);
    assert.equal((await POST(new NextRequest(endpoint, { method: "POST", headers, body: form }))).status, 303);
  }
  assert.deepEqual(grants, [researchScope, `${researchScope} ${workspaceReadScope}`]);
});

async function send(method: string, params?: unknown, user = paid) {
  const [, { createResearchMcpServer }] = await modules;
  const server = createResearchMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://example.com/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    assert.equal(response.status, 200);
    return response.json();
  } finally {
    await server.close();
  }
}

test("SDK discovery exposes separate personal scopes and enforces them before queries", async () => {
  const [{ parseResearchScopes, personalReadScope, personalWriteScope, researchScope, workspaceReadScope }] = await modules;
  const { result } = await send("tools/list");
  assert.deepEqual(result.tools.map((tool: { name: string }) => tool.name), [
    "get_usage", "search_market_indicators", "query_macro_data", "calculate_macro_series",
    "search_system_charts", "get_system_chart_data", "search_securities", "search_stock_indicators", "query_stock_data",
    "query_stock_quarterly_financials", "compare_stock_macro_quarters",
    "list_my_stock_templates", "get_my_stock_template", "preview_stock_template_periods", "get_my_macro_templates",
    "save_my_stock_template", "save_my_macro_template",
  ]);
  for (const tool of result.tools) {
    const write = tool.name === "save_my_stock_template" || tool.name === "save_my_macro_template";
    const personal = /^(get|list|save)_my_/.test(tool.name);
    const extraScope = tool.name === "get_my_macro_templates" ? workspaceReadScope : write ? personalWriteScope : personalReadScope;
    const scopes = personal ? [researchScope, extraScope] : [researchScope];
    assert.deepEqual(tool.securitySchemes, [{ type: "oauth2", scopes }]);
    assert.equal(tool.annotations.readOnlyHint, !write);
  }
  const templates = result.tools.find((tool: { name: string }) => tool.name === "save_my_stock_template");
  assert.equal(Object.hasOwn(templates.inputSchema.properties, "charts"), false);
  const chartTools = (await send("tools/list", undefined, {
    ...paid, enabledFeatures: [...paid.enabledFeatures, "equity-stock-data-charts"],
  })).result.tools;
  const chartQuery = chartTools.find((tool: { name: string }) => tool.name === "query_stock_chart");
  assert.deepEqual(chartQuery.securitySchemes, [{ type: "oauth2", scopes: [researchScope] }]);
  assert.equal(Object.hasOwn(chartTools.find((tool: { name: string }) => tool.name === "save_my_stock_template").inputSchema.properties, "charts"), true);
  const restricted = await send("tools/list", undefined, { ...paid, enabledFeatures: [] });
  assert.deepEqual(restricted.result.tools.map((tool: { name: string }) => tool.name), ["get_usage"]);
  const oversized = await send("tools/call", {
    name: "query_stock_data",
    arguments: { symbols: Array.from({ length: 11 }, () => "AAPL"), columns: [{ indicatorId: "sec.name" }] },
  });
  assert.equal(oversized.result.isError, true);
  const indicatorsOutsideTemplate = await send("tools/call", {
    name: "preview_stock_template_periods",
    arguments: {
      columns: [{ indicatorId: "val.pe" }],
      batchPeriods: { fiscal: { from: { year: 2024, q: 3 }, to: { year: 2025, q: 2 }, indicatorIds: ["fs.revenue"] } },
    },
  });
  assert.equal(indicatorsOutsideTemplate.result.isError, true);
  assert.match(indicatorsOutsideTemplate.result.content[0].text, /INVALID_INPUT/);

  const phaseTwo: ResearchPrincipal = { ...paid, enabledFeatures: [
    "markets", "equity-ownership", "equity-industries", "weekly", "quant-screener", "forecast-us-nfp",
  ] };
  const next = await send("tools/list", undefined, phaseTwo);
  assert.deepEqual(next.result.tools.map((tool: { name: string }) => tool.name), [
    "get_usage", "get_stock_overview", "get_stock_disclosures", "get_stock_disclosure_archive",
    "compare_stock_peers", "get_stock_event_returns", "render_stock_chart_png", "render_stock_event_pack_chart", "render_research_chart_png",
    "get_stock_guidance", "get_stock_insider_filings", "get_stock_ownership_monitor",
    "compare_industries", "list_screener_factors", "screen_stocks", "search_research", "get_research", "get_forecast_summary",
    "get_my_watchlist", "get_my_screener_strategies", "add_to_my_watchlist",
  ]);
  const deniedInputs = [
    { name: "get_research", arguments: { kind: "article", id: "draft" } },
    { name: "get_forecast_summary", arguments: { forecast: "us-gdp" } },
    { name: "screen_stocks", arguments: { sortFactor: "roe", topN: 31 } },
    { name: "compare_industries", arguments: { etfs: ["XLB", "XLE", "XLF", "XLK"] } },
  ];
  for (const input of deniedInputs) {
    const denied = await send("tools/call", input, phaseTwo);
    assert.equal(denied.result.isError, true);
  }

  const readOnly = { ...phaseTwo, scopes: [researchScope, personalReadScope] as ResearchPrincipal["scopes"] };
  const access = await send("tools/call", { name: "add_to_my_watchlist", arguments: { symbols: ["AAPL"] } }, readOnly);
  assert.equal(access.result.structuredContent.error.code, "insufficient_scope");
  assert.match(access.result._meta["mcp/www_authenticate"][0], /research:personal:write/);
  const legacy = await send("tools/call", { name: "get_my_watchlist", arguments: {} }, phaseTwo);
  assert.equal(legacy.result.structuredContent.error.code, "insufficient_scope");
  assert.deepEqual(parseResearchScopes(null), [researchScope]);
  assert.throws(() => parseResearchScopes(`${researchScope} articles:write`), { code: "invalid_scope" });
});

function allowResearchBudget(t: TestContext) {
  const budget = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-11-26") }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof budget) => unknown) => work(budget));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
}

test("personal P1 tools require consent, enforce report ownership and completion, and page stored results", async t => {
  allowResearchBudget(t);
  const id = "10000000-0000-4000-8000-000000000001";
  const otherId = "10000000-0000-4000-8000-000000000002";
  const queuedId = "10000000-0000-4000-8000-000000000003";
  const anonymousId = "10000000-0000-4000-8000-000000000004";
  const date = new Date("2026-09-30");
  const own = { id, name: "My run", userId: paid.id, status: "done", createdAt: date, finishedAt: date,
    metrics: { sharpe: 1.4 }, params: { weighting: "equal" },
    summary: { periods: [{ date: "2026-09-30", execDate: "2026-10-01", dalioRegime: "reflation" }] } };
  const runs = [own, { ...own, id: otherId, userId: "another-user" }, { ...own, id: queuedId, status: "queued" }, { ...own, id: anonymousId, userId: null }];
  t.mock.method(prisma.backtestRun, "findMany", async ({ where }: { where: { userId: string; status: string } }) =>
    runs.filter(row => row.userId === where.userId && row.status === where.status));
  t.mock.method(prisma.backtestRun, "findUnique", async ({ where }: { where: { id: string; userId: string; status: string } }) =>
    runs.find(row => row.id === where.id && row.userId === where.userId && row.status === where.status) ?? null);
  t.mock.method(prisma.backtestNav, "findMany", async ({ skip, take }: { skip: number; take: number }) =>
    [{ date, nav: 1.1, benchNav: 1.05 }, { date: new Date("2026-10-01"), nav: 1.12, benchNav: 1.05 }].slice(skip, skip + take));
  t.mock.method(prisma.robustnessRun, "findUnique", async ({ where }: { where: { id: string; userId: string; status: string } }) =>
    where.id === id && where.userId === paid.id && where.status === "done"
      ? { ...own, mode: "walkforward", result: { walkforward: { folds: [{ index: 0, testStart: "2026-01-31" }],
        stitchedNav: [{ date: "2026-01-31", nav: 1.1 }], fixedStrategy: true, overallMetrics: { sharpe: 1 } } } } : null);
  const template = { id: "housing", name: "My housing", selectedKeys: ["fred:HOUST1F::yoy"], slotAssignment: { "fred:HOUST1F::yoy": 0 } };
  t.mock.method(prisma.userMacroChartPrefs, "findUnique", async ({ where }: { where: { userId: string } }) => {
    assert.equal(where.userId, paid.id);
    return { prefs: { templates: [template, { ...template, id: "system", builtIn: true }] } };
  });
  t.mock.method(prisma.strategyDefinition, "findFirst", async ({ where }: { where: { id: string; userId: string } }) =>
    where.id === id && where.userId === paid.id ? { id, name: "My strategy", config: { conditions: [] }, createdAt: date, updatedAt: date } : null);
  t.mock.method(prisma.strategyDefinition, "findMany", async ({ where }: { where: { userId: string } }) =>
    where.userId === paid.id ? [{ id, name: "My strategy", createdAt: date, updatedAt: date }] : []);
  const baseline: ResearchPrincipal = { ...paid, enabledFeatures: ["macro", "quant-screener", "quant-backtest"] };
  const authorized: ResearchPrincipal = { ...baseline, enabledFeatures: [...baseline.enabledFeatures, "quant-robustness"],
    scopes: ["research:read", "research:workspace:read"] };
  const call = async (name: string, args: Record<string, unknown>, user = authorized) =>
    (await send("tools/call", { name, arguments: args }, user)).result.structuredContent;
  for (const [tool, args] of [["get_my_macro_templates", {}], ["get_my_screener_strategies", {}], ["list_my_quant_reports", { kind: "backtest" }]] as const) {
    assert.equal((await call(tool, args, baseline)).error.code, "insufficient_scope");
  }
  const legacyGrant: ResearchPrincipal = { ...baseline, scopes: ["research:read", "research:personal:read"] };
  const legacy = await send("tools/call", { name: "list_my_quant_reports", arguments: { kind: "backtest" } }, legacyGrant);
  assert.equal(legacy.result.structuredContent.error.code, "insufficient_scope");
  assert.match(legacy.result._meta["mcp/www_authenticate"][0], /research:workspace:read/);
  const hidden = await send("tools/call", { name: "get_my_quant_report", arguments: { id, kind: "robustness" } },
    { ...baseline, scopes: authorized.scopes });
  assert.equal(hidden.result.isError, true);
  const listed = await call("list_my_quant_reports", { kind: "backtest" });
  assert.deepEqual(listed.reports.map((run: { id: string }) => run.id), [id]);
  for (const deniedId of [otherId, queuedId, anonymousId]) {
    assert.equal((await call("get_my_quant_report", { kind: "backtest", id: deniedId })).error.code, "NOT_FOUND");
  }
  const nav = await call("get_my_quant_report", { kind: "backtest", id, section: "nav", limit: 1 });
  assert.equal(nav.rows[0].nav, 1.1);
  assert.equal(nav.nextOffset, 1);
  const periods = await call("get_my_quant_report", { kind: "backtest", id, section: "regime_periods" });
  assert.equal(periods.rows[0].dalioRegime, "reflation");
  const checks = await call("get_my_quant_report", { kind: "robustness", id, section: "details" });
  assert.equal(checks.rows[0].testStart, "2026-01-31");
  assert.equal(checks.report.walkforward.overallMetrics.sharpe, 1);
  const templates = await call("get_my_macro_templates", {});
  assert.deepEqual(templates.templates.map((t: { id: string }) => t.id), ["housing"]);
  assert.deepEqual((await call("get_my_macro_templates", { id: "housing" })).queryMacroIndicatorIds, ["fred:HOUST1F"]);
  assert.equal((await call("get_my_screener_strategies", {})).strategies[0].id, id);
  assert.equal((await call("get_my_screener_strategies", { id })).strategy.name, "My strategy");
  assert.equal((await call("get_my_screener_strategies", { id: otherId })).error.code, "NOT_FOUND");
});

test("factor and regime tools reuse stored samples and respect missing and excessive coverage", async t => {
  allowResearchBudget(t);
  const factorKey = "grossMargin", dates = [new Date("2026-01-31"), new Date("2026-02-28")];
  t.mock.method(prisma, "$queryRaw", async (strings: TemplateStringsArray) => strings[0]?.includes("DISTINCT")
    ? dates.map(date => ({ date })) : dates.flatMap((date, period) => [
      { symbol: "DHI", date, adj_close: 100 + 10 * period }, { symbol: "LEN", date, adj_close: 100 - 10 * period },
    ]));
  const snapshots = dates.flatMap(date => [
    { date, factorKey, symbol: "DHI", zscore: 1, sectorZscore: 1 },
    { date, factorKey, symbol: "LEN", zscore: -1, sectorZscore: -1 },
  ]);
  let panelLimit: number | undefined;
  t.mock.method(prisma.factorSnapshot, "findMany", async ({ take }: { take: number }) => {
    panelLimit = take;
    return snapshots;
  });
  t.mock.method(prisma.macroRegime, "findMany", async () => [{
    date: dates[0], regime: "recovery", dalioRegime: "reflation", growthState: "above", growthDirection: "rising",
    inflationState: "rising", recession: -1, inputs: { internal: true },
  }]);
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["quant-regime", "quant-factor-research"] };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await send("tools/call", { name, arguments: args }, user)).result.structuredContent;
  const range = { startDate: "2026-01-01", endDate: "2026-03-01" };
  const regime = await call("get_macro_regime", range);
  assert.equal(regime.observations[0].dalioRegime, "reflation");
  assert.equal(regime.observations[0].recession, null);
  assert.equal(regime.observations[0].inputs, undefined);
  const report = await call("get_factor_research_summary", { ...range, factorKeys: [factorKey], quantiles: 2 });
  assert.equal(report.factors[0].ic.meanIC, 1);
  assert.equal(report.factors[0].icByRegime.stagflation, null);
  assert.equal(panelLimit, 300001);
  assert.equal((await call("get_factor_research_summary", { ...range, startDate: "2010-01-01", factorKeys: [factorKey] })).error.code, "INVALID_INPUT");
});

test("ownership MCP exposes confirmed sales and verified plans with incomplete coverage", async t => {
  allowResearchBudget(t);
  const asOf = "2026-09-05";
  const url = "https://www.sec.gov/Archives/edgar/data/882184/000088218426000119/results.htm";
  const plan = { id: "jane:2026-07-01", ownerName: "Jane", ownerCik: "2", adopted: "2026-07-01", start: "2026-08-01",
    end: "2026-12-31", terminated: null, maxShares: 300, security: "Common Stock", account: "direct:2",
    status: "adopted", rule10b51: true, conditions: "", sourceUrl: url, filedAt: "2026-07-02", evidence: "test", verified: true };
  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({ cik: "882184", symbol: "DHI" }));
  let synchronized = false;
  t.mock.method(prisma.equitySecurity, "findUnique", async () => ({ cik: "0000882184", name: "D.R. Horton", metadata: { ownershipCoverage: {
    since: "2026-01-01", through: asOf, checkedAt: asOf, complete: synchronized, error: "internal upstream details",
  } } }));
  t.mock.method(prisma.equityFundamentalSnapshot, "findFirst", async () => ({
    sharesOutstanding: 280_000_000,
    sharesAnomaly: null,
    lines: null,
    netIncome: null,
    eps: null,
    fiscalDate: new Date("2026-06-30"),
    firstReportedAt: new Date("2026-07-23"),
  }));
  t.mock.method(prisma, "$queryRaw", async (sql: TemplateStringsArray, ...args: unknown[]) => {
    if (sql.join("").includes("AS indexed")) {
      assert.deepEqual(args.slice(-2), [new Date("2026-06-08"), new Date(asOf)]);
      return [synchronized ? { indexed: 20, parsed: 20, readable: 20 } : { indexed: 20, parsed: 17, readable: 16 }];
    }
    return [{ filedAt: new Date("2026-07-02"), ownershipData: {
      version: 2, holdings: [], plans: [plan, { ...plan, id: "unverified", verified: false }],
    } }];
  });
  t.mock.method(prisma.ownershipReview, "findMany", async () => []);
  t.mock.method(prisma.equityDailyBar, "findMany", async () => []);
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  t.mock.method(prisma.equityPriceCoverage, "findUnique", async () => null);
  const trade = {
    cik: "882184", accession: "0000882184-26-000119", filerCik: "2", filerName: "Jane", lineIndex: 1,
    isDirector: false, isOfficer: true, isTenPercentOwner: false, officerTitle: "Chief Financial Officer",
    transactionDate: new Date("2026-08-05"), filedAt: new Date("2026-08-06"),
    transactionCode: "S", acquiredDisposedCode: "D", shares: 100, pricePerShare: 120, sharesOwnedAfter: 1000,
    evidence: { security: "Common Stock", ownership: "D", nature: null, owners: [{ cik: "2", name: "Jane" }], footnotes: [],
      documentType: "4", derivative: false, plan: false },
  };
  const pendingTrade = { ...trade, lineIndex: 2, evidence: null };
  let rows = [trade, pendingTrade];
  t.mock.method(prisma.insiderTransaction, "findMany", async () => rows);
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-ownership"] };
  const call = async (section: string, offset = 0) => (await send("tools/call", {
    name: "get_stock_ownership_monitor", arguments: { symbol: "DHI", asOf, section, limit: 1, offset },
  }, user)).result.structuredContent;
  const summary = await call("transactions");
  assert.deepEqual(summary.transactions.map((row: { reportedShares: number }) => row.reportedShares), [100]);
  assert.equal(summary.transactions[0].lineIndex, 1);
  assert.equal(summary.transactions[0].transactionCode, "S");
  assert.equal(summary.transactions[0].officerTitle, "Chief Financial Officer");
  assert.equal(summary.transactions[0].isOfficer, true);
  assert.equal(summary.transactions[0].isDirector, false);
  assert.equal(summary.transactions[0].isTenPercentOwner, false);
  assert.equal(summary.transactions[0].directOrIndirect, "D");
  assert.equal(summary.transactions[0].ownershipNature, null);
  assert.equal(summary.transactions[0].sharesOwnedAfter, 1000);
  assert.equal(summary.transactions[0].preTradeAccountShares, 1100);
  assert.ok(Math.abs(summary.transactions[0].tradePctOfAccountShares - 100 / 1100) < 1e-10);
  assert.equal(summary.supply[0].netSells90, 100);
  assert.equal(summary.supply[0].floatShares, null);
  assert.equal(summary.supply[0].netSellingToFloat90, null);
  assert.equal(summary.supply[0].sharesOutstanding, 280_000_000);
  assert.equal(summary.supply[0].sharesOutstandingDate, "2026-06-30");
  // incomplete90（覆盖未完成 + 存在待裁定）时比例仍保持 null
  assert.equal(summary.supply[0].netSellingToSharesOutstanding90, null);
  assert.equal(summary.rangeSummary.confirmedCount, 1);
  assert.equal(summary.rangeSummary.pendingCount, 1);
  assert.equal(summary.rangeSummary.sellCount, 1);
  assert.equal(summary.rangeSummary.sellShares, 100);
  assert.equal(summary.rangeSummary.sellValueUsd, 12000);
  assert.equal(summary.rangeSummary.netBuyValueUsd, -12000);
  assert.equal(summary.rangeSummary.byPlanStatus.no.sellCount, 1);
  assert.equal(summary.rangeSummary.byQuarter[0].quarter, "2026-Q3");
  assert.equal(summary.pendingSummary.count, 1);
  assert.equal(summary.pendingTransactions.length, 1);
  assert.equal(summary.pendingTransactions[0].lineIndex, 2);
  assert.equal(summary.coverage.error, undefined);
  assert.equal(summary.nextOffset, null);
  assert.equal(summary.resultSummary.coverageStatus, "incomplete");
  assert.equal(summary.resultSummary.matchedCount, 1);
  assert.equal(summary.form4Coverage.withoutStructuredDocument, 3);
  assert.equal(summary.form4Coverage.parsedOutsideMonitorSymbol, 1);
  const pastLastPage = await call("transactions", 1);
  assert.equal(pastLastPage.resultSummary.matchedCount, 1);
  assert.equal(pastLastPage.resultSummary.returnedCount, 0);
  const plans = await call("plans");
  assert.equal(plans.plans[0].id, plan.id);
  assert.equal(plans.plans[0].remainingUpperBoundShares, null);
  assert.equal(plans.nextOffset, null);
  rows = [];
  const empty = await call("transactions");
  assert.deepEqual(empty.transactions, []);
  assert.equal(empty.resultSummary.matchedCount, 0);
  assert.equal(empty.pendingSummary, undefined);
  assert.match(empty.resultSummary.message, /覆盖不完整，未检出已核实/);

  synchronized = true;
  rows = [trade];
  const completeWithShares = await call("transactions");
  assert.equal(completeWithShares.resultSummary.coverageStatus, "complete");
  assert.equal(completeWithShares.supply[0].floatShares, null);
  assert.equal(completeWithShares.supply[0].netSellingToFloat90, null);
  assert.equal(completeWithShares.supply[0].sharesOutstanding, 280_000_000);
  assert.equal(completeWithShares.supply[0].netSellingToSharesOutstanding90, 100 / 280_000_000);
  assert.equal(completeWithShares.pendingSummary, undefined);

  rows = [
    { ...trade, lineIndex: 3, evidence: { ...trade.evidence, derivative: true } },
    { ...pendingTrade, lineIndex: 4, transactionCode: "M" },
  ];
  const complete = await call("transactions");
  assert.deepEqual(complete.transactions, []);
  assert.equal(complete.resultSummary.coverageStatus, "complete");
  rows.push(pendingTrade);
  const incompletePending = await call("transactions");
  assert.equal(incompletePending.resultSummary.coverageStatus, "incomplete");
  assert.equal(incompletePending.pendingSummary.count, 1);
  assert.match(incompletePending.resultSummary.message, /待裁定 P\/S 交易/);
});

test("ownership MCP disambiguates same-filing dual trusts and summarizes multi-class ranges safely", async t => {
  allowResearchBudget(t);
  const asOf = "2026-09-05";
  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({ cik: "354950", symbol: "HD" }));
  t.mock.method(prisma.equitySecurity, "findUnique", async () => ({
    cik: "0000354950",
    name: "Home Depot",
    metadata: { ownershipCoverage: { since: "2025-01-01", through: asOf, checkedAt: asOf, complete: true } },
  }));
  t.mock.method(prisma.equityFundamentalSnapshot, "findFirst", async () => null);
  t.mock.method(prisma, "$queryRaw", async (sql: TemplateStringsArray) => {
    if (sql.join("").includes("AS indexed")) return [{ indexed: 2, parsed: 2, readable: 2 }];
    return [];
  });
  t.mock.method(prisma.ownershipReview, "findMany", async () => []);
  t.mock.method(prisma.equityDailyBar, "findMany", async () => []);
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  t.mock.method(prisma.equityPriceCoverage, "findUnique", async () => null);
  const trustBase = {
    cik: "0000354950", accession: "0000354950-25-000082", filerCik: "0001164027", filerName: "BRENNEMAN GREGORY D",
    isDirector: true, isOfficer: false, isTenPercentOwner: false, officerTitle: null,
    transactionDate: new Date("2025-03-14"), filedAt: new Date("2025-03-18"),
    transactionCode: "P", acquiredDisposedCode: "A", shares: 1442, pricePerShare: 346.66, sharesOwnedAfter: 1442,
  };
  t.mock.method(prisma.insiderTransaction, "findMany", async () => [
    {
      ...trustBase, lineIndex: 0,
      evidence: { security: "$.05 Common Stock", ownership: "I", nature: "By Bethany G. Brenneman 2005 Trust",
        owners: [{ cik: "0001164027", name: "BRENNEMAN GREGORY D" }], footnotes: [], documentType: "4", derivative: false, formPlan: false, plan: null },
    },
    {
      ...trustBase, lineIndex: 1,
      evidence: { security: "$.05 Common Stock", ownership: "I", nature: "By Aaron S. Brenneman 2005 Trust",
        owners: [{ cik: "0001164027", name: "BRENNEMAN GREGORY D" }], footnotes: [], documentType: "4", derivative: false, formPlan: false, plan: null },
    },
  ]);
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-ownership"] };
  const res = (await send("tools/call", {
    name: "get_stock_ownership_monitor",
    arguments: { symbol: "HD", asOf, from: "2025-03-01", limit: 10 },
  }, user)).result.structuredContent;
  assert.equal(res.transactions.length, 2);
  assert.deepEqual(res.transactions.map((r: { lineIndex: number }) => r.lineIndex), [0, 1]);
  assert.deepEqual(res.transactions.map((r: { directOrIndirect: string }) => r.directOrIndirect), ["I", "I"]);
  assert.deepEqual(res.transactions.map((r: { ownershipNature: string }) => r.ownershipNature), [
    "By Bethany G. Brenneman 2005 Trust",
    "By Aaron S. Brenneman 2005 Trust",
  ]);
  assert.equal(res.transactions[0].security, "common stock");
  assert.equal(res.transactions[0].isDirector, true);
  assert.equal(res.transactions[0].preTradeAccountShares, 0);
  assert.equal(res.transactions[0].tradePctOfAccountShares, null);
  assert.equal(res.rangeSummary.buyCount, 2);
  assert.equal(res.rangeSummary.buyShares, 2884);
  assert.equal(res.rangeSummary.buyValueUsd, 999767.44);
  assert.equal(res.rangeSummary.byQuarter[0].quarter, "2025-Q1");
});

test("ownership MCP handles multi-class rangeSummary without mixing share counts across classes", async t => {
  allowResearchBudget(t);
  const asOf = "2026-12-13";
  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({ cik: "920760", symbol: "LEN" }));
  t.mock.method(prisma.equitySecurity, "findUnique", async () => ({
    cik: "0000920760",
    name: "Lennar",
    metadata: { ownershipCoverage: { since: "2025-01-01", through: asOf, checkedAt: asOf, complete: true } },
  }));
  t.mock.method(prisma.equityFundamentalSnapshot, "findFirst", async () => null);
  t.mock.method(prisma, "$queryRaw", async (sql: TemplateStringsArray) => {
    if (sql.join("").includes("AS indexed")) return [{ indexed: 1, parsed: 1, readable: 1 }];
    return [];
  });
  t.mock.method(prisma.ownershipReview, "findMany", async () => []);
  t.mock.method(prisma.equityDailyBar, "findMany", async () => []);
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  t.mock.method(prisma.equityPriceCoverage, "findUnique", async () => null);
  const brkOwners = [
    { cik: "0001067983", name: "BERKSHIRE HATHAWAY INC", isOfficer: false, isDirector: false, isTenPercentOwner: true, title: null },
    { cik: "0000315090", name: "BUFFETT WARREN E", isOfficer: false, isDirector: false, isTenPercentOwner: true, title: null },
  ];
  const fnA = "Shares of Class A Common Stock are owned by Berkshire subsidiaries.";
  const fnB = "Shares of Class B Common Stock are owned by Berkshire subsidiaries.";
  t.mock.method(prisma.insiderTransaction, "findMany", async () => [
    {
      cik: "0000920760", accession: "0001193125-26-397059", filerCik: "0001067983", filerName: "BERKSHIRE HATHAWAY INC", lineIndex: 0,
      isDirector: false, isOfficer: false, isTenPercentOwner: true, officerTitle: null,
      transactionDate: new Date("2026-09-17"), filedAt: new Date("2026-09-21"),
      transactionCode: "P", acquiredDisposedCode: "A", shares: 1000, pricePerShare: 78.5, sharesOwnedAfter: 21000,
      evidence: { security: "Class A Common Stock", ownership: "I", nature: "See footnote", owners: brkOwners, footnotes: [fnA], documentType: "4", derivative: false, formPlan: false, plan: null },
    },
    {
      cik: "0000920760", accession: "0001193125-26-397059", filerCik: "0001067983", filerName: "BERKSHIRE HATHAWAY INC", lineIndex: 1,
      isDirector: false, isOfficer: false, isTenPercentOwner: true, officerTitle: null,
      transactionDate: new Date("2026-09-17"), filedAt: new Date("2026-09-21"),
      transactionCode: "P", acquiredDisposedCode: "A", shares: 500, pricePerShare: 76.0, sharesOwnedAfter: 462155,
      evidence: { security: "Class B Common Stock", ownership: "I", nature: "See footnote", owners: brkOwners, footnotes: [fnB], documentType: "4", derivative: false, formPlan: false, plan: null },
    },
  ]);
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-ownership"] };
  const res = (await send("tools/call", {
    name: "get_stock_ownership_monitor",
    arguments: { symbol: "LEN", asOf, from: "2026-09-01", limit: 10 },
  }, user)).result.structuredContent;
  assert.equal(res.resultSummary.coverageStatus, "complete");
  assert.equal(res.transactions.length, 2);
  assert.deepEqual(res.transactions[0].coFilers, ["BUFFETT WARREN E"]);
  assert.equal(res.supply[0].pending90, 0);
  assert.equal(res.supply[1].pending90, 0);
  assert.equal(res.rangeSummary.buyCount, 2);
  // 多类股不跨类直接加总股数，但总金额精确汇总且 bySecurity 给出各类股数
  assert.equal(res.rangeSummary.buyShares, null);
  assert.equal(res.rangeSummary.buyValueUsd, 1000 * 78.5 + 500 * 76.0);
  assert.equal(res.rangeSummary.bySecurity.length, 2);
  assert.equal(res.rangeSummary.bySecurity[0].buyShares, 1000);
  assert.equal(res.rangeSummary.bySecurity[1].buyShares, 500);
  assert.equal(res.pendingSummary, undefined);
});

test("Pro can read 28 single quarters in one call and page an issuer's archived announcement", async t => {
  const quarterRows = Array.from({ length: 28 }, (_, index) => {
    const fiscalDate = new Date(Date.UTC(2020, index * 3, 0));
    return {
      symbol: "DHI", period: fiscalDate.toISOString().slice(0, 10), fiscalDate,
      fiscalQuarter: index === 1 ? null : index % 4 + 1,
      asOf: fiscalDate, firstReportedAt: new Date(Date.UTC(2020, index * 3, 29)),
      revenue: (index + 1) * 1000, netIncome: null, grossMargin: index === 27 ? 0 : null,
      lines: { costOfRevenue: 500, ...(index === 26 ? { grossProfit: 9000 } : {}) },
    };
  });
  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({ symbol: "DHI", cik: "882184" }));
  t.mock.method(prisma.equityFundamentalSnapshot, "findMany", async (query: unknown) => {
    const range = { gte: new Date("2019-10-01"), lte: new Date("2026-09-30") };
    assert.deepEqual(query, { where: {
      symbol: { in: ["DHI"] }, periodType: "Q",
      OR: [{ fiscalDate: range }, { fiscalDate: null, asOf: range }],
    } });
    return [...quarterRows].reverse();
  });
  const accession = "0000882184-26-000119";
  const doc = "交付🏠 22,915\n净订单 18,619\n取消率 23%";
  const url = "https://www.sec.gov/Archives/edgar/data/882184/archive.htm";
  t.mock.method(prisma.secFiling, "findFirst", async ({ where }: { where: { cik: string; accession: string } }) => {
    assert.equal(where.cik, "0000882184");
    if (where.accession !== accession) return null;
    return {
      accession, form: "8-K", filedAt: new Date("2026-10-29"), reportPeriodEnd: new Date("2026-10-29"),
      url, items: "2.02,9.01", earningsRelease: { attachments: [
        { filename: "results.htm", url, text: doc },
        { filename: "empty.htm", url, text: "" },
      ] },
    };
  });
  const budget = {
    $executeRaw: async () => 0,
    equitySecurity: { findMany: async () => [{ symbol: "DHI", name: "D.R. Horton" }] },
    equityFundamentalSnapshot: { findMany: async () => quarterRows },
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-11-26") }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof budget) => unknown) => work(budget));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-stock-data", "markets"] };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await send("tools/call", { name, arguments: args }, user)).result;
  const qArgs = { symbol: "DHI", startDate: "2019-10-01", endDate: "2026-09-30", indicatorIds: ["fs.revenue", "fs.netIncome", "fs.costOfRevenue"] };
  const quarterly = (await call("query_stock_quarterly_financials", qArgs)).structuredContent;
  assert.equal(quarterly.basis, "single_quarter");
  assert.equal(quarterly.coverage.returnedQuarters, 28);
  assert.deepEqual(quarterly.quarters[0], {
    periodEnd: "2019-12-31", firstReportedAt: "2020-01-29", fiscalYear: 2020, fiscalQuarter: 1,
    values: { "fs.revenue": 1000, "fs.netIncome": null, "fs.costOfRevenue": 500 }, missingIndicatorIds: ["fs.netIncome"],
  });
  assert.equal(quarterly.quarters[1].fiscalYear, null);
  assert.equal(quarterly.quarters.at(-1).periodEnd, "2026-09-30");
  const margins = (await call("query_stock_quarterly_financials", { ...qArgs, indicatorIds: ["fs.grossMargin"] })).structuredContent;
  assert.equal(margins.quarters[0].values["fs.grossMargin"], 0.5);
  assert.equal(margins.quarters[0].grossMarginSource, "revenue_less_cost_over_revenue");
  const batch = (await call("query_stock_data", {
    symbols: ["DHI"], columns: [
      { indicatorId: "fs.grossMargin", params: { period: { kind: "FQ", year: 2020, q: 1 } } },
      { indicatorId: "fs.grossMargin", params: { period: { kind: "FQ", year: 2026, q: 3 } } },
      { indicatorId: "fs.grossMargin", params: { period: { kind: "latestQ" } } },
    ],
  })).structuredContent;
  const cells = Object.values(batch.rows[0].cells) as { v: number; s: string; d: string; grossMarginSource: string }[];
  assert.deepEqual(cells.map(cell => cell.grossMarginSource), ["revenue_less_cost_over_revenue", "gross_profit_over_revenue", "stored"]);
  for (const cell of cells) {
    const quarter = margins.quarters.find((row: { periodEnd: string }) => row.periodEnd === cell.d);
    assert.equal(cell.s, "ok");
    assert.equal(cell.v, quarter.values["fs.grossMargin"]);
    assert.equal(cell.grossMarginSource, quarter.grossMarginSource);
  }
  assert.equal(cells.at(-1)?.v, 0);
  assert.equal((await call("query_stock_quarterly_financials", { ...qArgs, indicatorIds: ["px.close"] })).isError, true);
  assert.equal((await call("query_stock_quarterly_financials", { ...qArgs, startDate: "2000-01-01" })).isError, true);
  const archive = { symbol: "DHI", accession };
  const selection = (await call("get_stock_disclosure_archive", archive)).structuredContent;
  assert.equal(selection.status, "select_attachment");
  assert.deepEqual(selection.attachments.map((a: { hasArchivedText: boolean }) => a.hasArchivedText), [true, false]);
  const first = (await call("get_stock_disclosure_archive", { ...archive, filename: "results.htm", maxChars: 3 })).structuredContent;
  assert.equal(first.text, "交付🏠");
  assert.equal(first.nextOffset, 3);
  assert.equal(first.filingReportPeriodEnd, "2026-10-29");
  const last = (await call("get_stock_disclosure_archive", { ...archive, filename: "results.htm", offset: first.nextOffset })).structuredContent;
  assert.equal(first.text + last.text, doc);
  assert.equal(last.nextOffset, null);
  assert.equal((await call("get_stock_disclosure_archive", { ...archive, filename: "empty.htm" })).structuredContent.status, "archive_unavailable");
  assert.equal((await call("get_stock_disclosure_archive", { ...archive, accession: "0000882184-26-000110" })).structuredContent.error.code, "NOT_FOUND");
});

test("MCP rate, concurrency and quota denials include distinct retry guidance", async t => {
  let block = "lock";
  const now = new Date("2026-11-26T00:00:00Z");
  const gate = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: block !== "lock" }] : [{ now }],
    researchMcpCall: {
      deleteMany: async () => ({}), count: async () => block === "rate" ? 20 : 0,
      findFirst: async () => ({ startedAt: new Date("2026-11-25T23:59:15.500Z") }),
      groupBy: async () => block === "concurrent" ? [{ userId: paid.id, _count: { _all: 2 } }]
        : block === "service" ? [{ userId: "other", _count: { _all: 1000 } }] : [],
    },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: block === "zero_quota" ? 0 : 10 }) },
    researchMcpUsage: { findUnique: async () => ({ used: block === "zero_quota" ? 0 : 10 }) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof gate) => unknown) => work(gate));
  for (const [cause, code, reason, seconds] of [
    ["lock", "BUSY", "admission_contention", 1],
    ["rate", "RATE_LIMITED", "request_rate", 16],
    ["concurrent", "ACCOUNT_BUSY", "account_concurrency", 2],
    ["service", "BUSY", "service_concurrency", 3],
    ["quota", "QUOTA_EXCEEDED", "monthly_quota", 432000],
    ["zero_quota", "QUOTA_EXCEEDED", "monthly_quota", null],
  ] as const) {
    block = cause;
    const { result } = await send("tools/call", {
      name: "search_market_indicators", arguments: { query: "CPI" },
    });
    assert.equal(result.isError, true);
    const error = result.structuredContent.error;
    assert.equal(error.code, code);
    assert.equal(error.reason, reason);
    assert.equal(error.retryAfterSeconds, seconds);
    if (cause === "quota" || cause === "zero_quota") {
      assert.equal(error.limit, cause === "quota" ? 10 : 0);
      assert.equal(error.remaining, 0);
      assert.equal(error.requestedPoints, 1);
      assert.equal(error.retryAt, cause === "quota" ? "2026-12-01T00:00:00.000Z" : null);
    }
  }
});

test("Pro compares DHI peers and event windows, and receives a real PNG over MCP", async t => {
  const imageRoot = await mkdtemp(join(tmpdir(), "mcp-chart-delivery-"));
  t.after(() => rm(imageRoot, { recursive: true }));
  const company = {
    symbol: "DHI", name: "D.R. Horton", cik: "882184", marketCap: 50e9,
    gicsSector: "Consumer Discretionary", gicsIndustryCode: "252010", gicsSubIndustry: "Homebuilding",
  };
  const peers = [
    company, { ...company, symbol: "WHR", gicsSubIndustry: "Household Appliances" },
    { ...company, symbol: "LEN", name: "Lennar" }, { ...company, symbol: "PHM", name: "PulteGroup" },
  ];
  t.mock.method(prisma.equitySecurity, "findUnique", async () => company);
  t.mock.method(prisma.equitySecurity, "findMany", async ({ where }: { where: { symbol?: { in: string[] } } }) =>
    peers.filter(row => where.symbol?.in.includes(row.symbol) ?? true));
  t.mock.method(prisma.equityFundamentalSnapshot, "findMany", async () => []);
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  t.mock.method(prisma.equityPriceCoverage, "findUnique", async () => null);
  t.mock.method(prisma.secFiling, "findMany", async () => [{
    accession: "0000882184-26-000119", form: "8-K", items: "2.02,9.01",
    filedAt: new Date("2026-10-29"), publishedAt: new Date("2026-10-29T12:00Z"),
    url: "https://www.sec.gov/Archives/edgar/data/882184/results.htm",
  }]);
  const dates = ["2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02"];
  const returns = { DHI: 10, SPY: 1, LEN: 4, PHM: 8 };
  t.mock.method(prisma.equityDailyBar, "findMany", async ({ where }: { where: {
    symbol: string | { in: (keyof typeof returns)[] }; date: { gte: Date; lte: Date };
  } }) => {
    const tickers = typeof where.symbol === "string" ? [where.symbol as keyof typeof returns] : where.symbol.in;
    return tickers.flatMap(symbol => dates.flatMap((date, index) => {
      if (symbol === "PHM" && index === 2) return [];
      const close = 100 + (index === 3 ? returns[symbol] : index);
      return [{ symbol, date: new Date(date), close, adjClose: close, open: close - 1, high: close + 1, low: close - 2, volume: 12345 }];
    })).filter(row => row.date >= where.date.gte && row.date <= where.date.lte);
  });
  t.mock.method(prisma, "$queryRaw", async () => peers.map(row => ({ symbol: row.symbol, close: 100 })));
  const budget = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-11-26") }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof budget) => unknown) => work(budget));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["markets"] };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await send("tools/call", { name, arguments: args }, user)).result;
  const input = { symbol: "DHI", startDate: dates[1], endDate: dates[3] };
  const comparison = (await call("compare_stock_peers", input)).structuredContent;
  assert.equal(comparison.peerClassification.name, "Homebuilding");
  assert.deepEqual(comparison.peerReturns.map((row: { symbol: string }) => row.symbol), ["LEN", "PHM"]);
  assert.equal(comparison.baselineDate, dates[0]);
  assert.ok(Math.abs(comparison.excessVsPeers - 0.04) < 1e-12);
  const [event] = (await call("get_stock_event_returns", input)).structuredContent.events;
  assert.deepEqual(event.tradingDates, dates.slice(1));
  assert.equal(event.windowBasis, "same_session_before_open");
  assert.ok(Math.abs(event.excessVsPeers - 0.06) < 1e-12);
  assert.equal(event.peerReturns[1].return, null);
  t.mock.method(process, "cwd", () => imageRoot);
  const image = await call("render_stock_chart_png", input);
  assert.equal(image.isError, false);
  assert.equal(image.structuredContent.bars, 3);
  assert.equal(image.structuredContent.events[0].date, dates[1]);
  assert.equal(Object.hasOwn(image.structuredContent, "image"), false);
  assert.equal(image.content[1].mimeType, "image/png");
  const png = Buffer.from(image.content[1].data, "base64");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const { imageUrl, downloadUrl, imageExpiresAt } = image.structuredContent;
  assert.equal(image.content[2].type, "resource_link");
  assert.equal(image.content[2].uri, imageUrl);
  assert.ok(Date.parse(imageExpiresAt) > Date.now());
  const name = new URL(imageUrl).pathname.split("/").at(-1)!;
  const { GET } = await import("@/app/api/mcp/chart-images/[name]/route");
  const request = (url: string, value = name) => GET(new Request(url), { params: Promise.resolve({ name: value }) });
  const preview = await request(imageUrl);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "image/png");
  assert.equal(preview.headers.get("content-disposition"), 'inline; filename="DHI-chart.png"');
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png);
  const download = await request(downloadUrl);
  assert.equal(download.headers.get("content-disposition"), 'attachment; filename="DHI-chart.png"');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  assert.equal((await request(imageUrl, "../../not-an-image.txt")).status, 404);
  assert.equal((await request(imageUrl, name.replace("DHI", "LEN"))).status, 404);
  const expiryClock = t.mock.method(Date, "now", () => Date.parse(imageExpiresAt) + 1000);
  try {
    assert.equal((await request(imageUrl)).status, 404);
  } finally {
    expiryClock.mock.restore();
  }
  const evidence = { url: "https://example.org/official-release", note: "Primary source" };
  const researchEvent = {
    title: "Research catalyst", content: "Verified public announcement", occurredAt: "2026-10-31T11:30:00-04:00",
    datePrecision: "DATETIME", eventType: "company.product", markerLabel: "Launch", sources: [evidence],
    payload: { impact: { summary: "Potential demand change", channels: ["demand"] } },
  };
  const eventPack = {
    pack: { id: "dhi-test", name: "DHI research test", color: "#13579B" },
    events: [
      { ...researchEvent, externalId: "in-range" },
      { ...researchEvent, externalId: "crosses-utc-date", occurredAt: "2026-10-29T23:30:00-04:00" },
      { ...researchEvent, externalId: "outside", occurredAt: "2026-10-27", datePrecision: "DATE" },
    ],
  };
  const eventChart = await call("render_stock_event_pack_chart", { ...input, eventPack });
  assert.equal(eventChart.isError, false, JSON.stringify(eventChart.structuredContent));
  const { researchEvents, plottedEventCount, eventPackDownloadUrl } = eventChart.structuredContent;
  assert.equal(plottedEventCount, 2);
  assert.deepEqual(researchEvents.map((row: { externalId: string; number: number | null; status: string; candleDate: string | null }) =>
    [row.externalId, row.number, row.status, row.candleDate]), [
    ["outside", null, "out_of_range", null],
    ["crosses-utc-date", 1, "plotted", "2026-10-30"],
    ["in-range", 2, "plotted", "2026-11-02"],
  ]);
  assert.equal(researchEvents[1].occurredAt, "2026-10-29T23:30:00-04:00");
  assert.equal(researchEvents[1].color, "#13579B");
  assert.deepEqual(researchEvents[1].evidenceUrls, [evidence.url]);
  assert.equal(eventChart.content[1].mimeType, "image/png");
  assert.equal(eventChart.content[3].uri, eventPackDownloadUrl);
  assert.equal(eventChart.content[3].mimeType, "application/json");
  const eventPng = Buffer.from(eventChart.content[1].data, "base64");
  assert.equal(eventPng.readUInt32BE(16), 1200);
  assert.equal(eventPng.readUInt32BE(20), 640);
  const unmarked = await call("render_stock_chart_png", { ...input, showEarnings: false });
  assert.notDeepEqual(eventPng, Buffer.from(unmarked.content[1].data, "base64"));
  const eventFile = await request(eventPackDownloadUrl, new URL(eventPackDownloadUrl).pathname.split("/").at(-1));
  assert.equal(eventFile.status, 200);
  assert.equal(eventFile.headers.get("content-type"), "application/json");
  assert.equal(eventFile.headers.get("content-disposition"), 'attachment; filename="DHI-events.json"');
  const eventDocument = await eventFile.json();
  assert.equal(eventDocument.schemaVersion, 2);
  assert.deepEqual(eventDocument.pack.symbols, ["DHI"]);
  assert.deepEqual(eventDocument.events[1].sources, [evidence]);
  assert.equal(eventDocument.events[1].sourceUrl, evidence.url);
  assert.equal(eventDocument.events[2].occurredAt, researchEvent.occurredAt);
  const { parseMilestoneIngestJson } = await import("@/lib/equity/companyMilestones");
  const reparsed = parseMilestoneIngestJson(eventDocument);
  assert.deepEqual(reparsed.errors, []);
  assert.equal(reparsed.milestones.length, 3);
  const { validateIngestRun } = await import("@/lib/data/marketEventsIngest");
  assert.equal(validateIngestRun(eventDocument).ok, true);
  const expiry = t.mock.method(Date, "now", () => Date.parse(eventChart.structuredContent.eventPackExpiresAt) + 1000);
  try {
    assert.equal((await request(eventPackDownloadUrl, new URL(eventPackDownloadUrl).pathname.split("/").at(-1))).status, 404);
  } finally {
    expiry.mock.restore();
  }
  const weekly = await call("render_stock_event_pack_chart", { ...input, interval: "1w", eventPack });
  assert.equal(weekly.structuredContent.researchEvents[1].candleDate, "2026-10-26");
  assert.equal(weekly.structuredContent.researchEvents[2].candleDate, "2026-11-02");
  const invalidScope = await call("render_stock_event_pack_chart", {
    ...input, eventPack: { ...eventPack, pack: { ...eventPack.pack, symbols: ["LEN"] } },
  });
  assert.equal(invalidScope.isError, true);
  assert.match(invalidScope.structuredContent.error.message, /显示范围未包含当前标的/);
  const duplicate = await call("render_stock_event_pack_chart", {
    ...input, eventPack: { ...eventPack, events: [eventPack.events[0], eventPack.events[0]] },
  });
  assert.equal(duplicate.structuredContent.error.code, "INVALID_INPUT");
  assert.match(duplicate.structuredContent.error.message, /externalId 重复/);
  const deniedChart = await send("tools/call", { name: "render_stock_event_pack_chart", arguments: { ...input, eventPack } }, paid);
  assert.equal(deniedChart.result.isError, true);

  const denied = await send("tools/call", { name: "render_stock_chart_png", arguments: input }, paid);
  assert.equal(denied.result.isError, true);
});

test("date-only earnings windows skip the holiday and keep the same baseline for all securities", async () => {
  const { stockEventWindow } = await import("./stockMarket");
  const window = stockEventWindow({ date: "2026-11-25" }, 2, []);
  assert.deepEqual(window.dates, ["2026-11-25", "2026-11-27", "2026-11-30"]);
  assert.equal(window.session, "unknown");
  assert.equal(window.windowBasis, "sessions_strictly_after_event_date");
});

test("fiscal windows respect actual boundaries and leave sparse series empty", async () => {
  const { fiscalWindowMean } = await import("./quarterAlignment");
  const start = "2026-06-27", end = "2026-09-26";
  const observations = [
    { date: start, value: 1000 },
    { date: "2026-07-01", value: 3 },
    { date: "2026-08-01", value: 6 },
    { date: end, value: 9 },
    { date: "2026-09-27", value: 1000 },
  ];
  assert.deepEqual(fiscalWindowMean(observations, "monthly", start, end), {
    value: 6, observations: 3, minimumObservations: 3,
  });
  assert.equal(fiscalWindowMean(observations.filter(p => p.date !== end), "monthly", start, end).value, null);
  const weeks = Array.from({ length: 13 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 6, 2 + i * 7)).toISOString().slice(0, 10), value: i,
  }));
  assert.equal(fiscalWindowMean(weeks, "weekly", start, end).value, 6);
  assert.equal(fiscalWindowMean(weeks.slice(0, -1), "weekly", start, end).value, null);
});

test("OAuth metadata, CIMD, allowlisted DCR, and MCP origins support Claude and Antigravity", async t => {
  const [{ researchClient, researchClientDisplayName, researchIssuer }] = await modules;
  const { GET: getAuthMetadata } = await import("@/app/.well-known/oauth-authorization-server/api/mcp/oauth/route");
  const { POST: postRegister } = await import("@/app/api/mcp/oauth/register/route");
  const { POST: postMcp } = await import("@/app/api/mcp/route");
  const previousClients = process.env.RESEARCH_MCP_OAUTH_CLIENTS;
  process.env.RESEARCH_MCP_OAUTH_CLIENTS = JSON.stringify([
    { clientId: "mama", name: "GekkoTech Pro (ChatGPT)", redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"] },
  ]);
  t.after(() => {
    if (previousClients === undefined) delete process.env.RESEARCH_MCP_OAUTH_CLIENTS;
    else process.env.RESEARCH_MCP_OAUTH_CLIENTS = previousClients;
  });

  const meta = await (await getAuthMetadata()).json();
  assert.equal(meta.client_id_metadata_document_supported, true);
  assert.equal(meta.registration_endpoint, `${researchIssuer()}/register`);

  assert.equal(
    researchClient("https://claude.ai/oauth/mcp-oauth-client-metadata", "https://claude.ai/api/mcp/auth_callback").name,
    "Claude",
  );
  assert.equal(
    researchClient("https://antigravity.google/oauth/client-metadata.json", "https://antigravity.google/oauth-callback").name,
    "Google Antigravity",
  );
  assert.equal(researchClient("mama", "https://chatgpt.com/connector_platform_oauth_redirect").name, "GekkoTech Pro (ChatGPT)");
  assert.equal(researchClientDisplayName("https://claude.ai/oauth/mcp-oauth-client-metadata"), "Claude");
  assert.equal(researchClientDisplayName("https://antigravity.google/oauth/client-metadata.json"), "Google Antigravity");

  const registerUrl = `${researchIssuer()}/register`;
  const register = (body: unknown) => postRegister(new NextRequest(registerUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));

  const claudeDcr = await register({
    client_name: "Claude",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
  assert.equal(claudeDcr.status, 201);
  assert.equal((await claudeDcr.json()).client_id, "claude");

  const agyRemoteDcr = await register({
    client_name: "Google Antigravity Remote",
    redirect_uris: ["https://antigravity.google.com/oauth/callback"],
    token_endpoint_auth_method: "none",
  });
  assert.equal(agyRemoteDcr.status, 201);
  assert.equal((await agyRemoteDcr.json()).client_id, "antigravity");

  const untrusted = await register({ redirect_uris: ["https://evil.example/callback"] });
  assert.equal(untrusted.status, 400);
  assert.equal((await untrusted.json()).error, "invalid_redirect_uri");

  const confidential = await register({
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    token_endpoint_auth_method: "client_secret_basic",
  });
  assert.equal(confidential.status, 400);
  assert.equal((await confidential.json()).error, "invalid_client_metadata");

  const mcpUrl = `${new URL(researchIssuer()).origin}/api/mcp`;
  const claudeOrigin = await postMcp(new NextRequest(mcpUrl, { method: "POST", headers: { origin: "https://claude.ai" } }));
  assert.equal(claudeOrigin.status, 401);
  const agyOrigin = await postMcp(new NextRequest(mcpUrl, { method: "POST", headers: { origin: "https://antigravity.google" } }));
  assert.equal(agyOrigin.status, 401);
  const badOrigin = await postMcp(new NextRequest(mcpUrl, { method: "POST", headers: { origin: "https://evil.example" } }));
  assert.equal(badOrigin.status, 403);
});

test("P1-2: search_securities and screen_stocks support GICS sub-industries, curated ETFs, and admin unrestricted mode", async t => {
  allowResearchBudget(t);
  const subUser: ResearchPrincipal = {
    ...paid,
    enabledFeatures: ["equity-stock-data", "quant-screener"],
  };
  const adminUser: ResearchPrincipal = {
    ...subUser,
    id: "admin-p12",
    role: "admin",
  };

  const secRows = [
    { symbol: "DHI", name: "D.R. Horton", gicsSector: "Consumer Discretionary", gicsIndustry: "Household Durables", gicsSubIndustry: "Homebuilding" },
    { symbol: "LEN", name: "Lennar", gicsSector: "Consumer Discretionary", gicsIndustry: "Household Durables", gicsSubIndustry: "Homebuilding" },
    { symbol: "LULU", name: "Lululemon Athletica", gicsSector: "Consumer Discretionary", gicsIndustry: "Textiles, Apparel & Luxury Goods", gicsSubIndustry: "Apparel, Accessories & Luxury Goods" },
  ];
  t.mock.method(prisma.equitySecurity, "findMany", async ({ where }: { where?: Record<string, unknown> }) => {
    const subFilter = JSON.stringify(where ?? "").toLowerCase();
    if (subFilter.includes("homebuilding")) return secRows.slice(0, 2);
    if (subFilter.includes("itb") || subFilter.includes("xlre")) return [];
    return secRows;
  });

  // 1. search_securities finds curated thematic & sector ETFs (ITB, XHB, XLRE)
  const itbRes = await send("tools/call", { name: "search_securities", arguments: { query: "ITB" } }, subUser);
  assert.equal(itbRes.result.isError, false, JSON.stringify(itbRes.result));
  assert.equal(itbRes.result.structuredContent.securities[0].symbol, "ITB");
  assert.equal(itbRes.result.structuredContent.securities[0].assetType, "ETF");
  assert.equal(itbRes.result.structuredContent.securities[0].gicsSubIndustry, "Homebuilding");

  // 2. search_securities browses Homebuilding sub-industry without query (returns both equities + ITB/XHB ETFs)
  const hbRes = await send("tools/call", { name: "search_securities", arguments: { gicsSubIndustry: "homebuilding", limit: 10 } }, subUser);
  assert.equal(hbRes.result.isError, false, JSON.stringify(hbRes.result));
  const hbSymbols = hbRes.result.structuredContent.securities.map((s: { symbol: string }) => s.symbol);
  assert.ok(hbSymbols.includes("DHI") && hbSymbols.includes("LEN"));
  assert.ok(hbSymbols.includes("ITB") && hbSymbols.includes("XHB"));

  // 3. search_securities lists curated ETFs only when assetType="etf"
  const etfOnly = await send("tools/call", { name: "search_securities", arguments: { assetType: "etf", gicsSector: "Real Estate" } }, subUser);
  assert.equal(etfOnly.result.isError, false);
  assert.deepEqual(
    etfOnly.result.structuredContent.securities.map((s: { symbol: string }) => s.symbol).sort(),
    ["IYR", "VNQ", "XLRE"],
  );

  // 4. list_screener_factors exposes industriesBySector and subIndustriesBySector
  const factorsRes = await send("tools/call", { name: "list_screener_factors", arguments: {} }, subUser);
  assert.equal(factorsRes.result.isError, false);
  assert.ok(factorsRes.result.structuredContent.subIndustriesBySector["Consumer Discretionary"].includes("Homebuilding"));

  // 5. screen_stocks filters by gicsSubIndustries and rejects unknown sub-industry
  const badSub = await send("tools/call", {
    name: "screen_stocks",
    arguments: { gicsSubIndustries: ["NonExistentSubIndustry"], sortFactor: "roeTtm" },
  }, subUser);
  assert.equal(badSub.result.isError, true);
  assert.equal(badSub.result.structuredContent.error.code, "INVALID_INPUT");

  const factorDate = new Date("2026-11-30T00:00:00.000Z");
  const screenerTx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-12-09") }],
    $executeRaw: async () => 0,
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => where.id === adminUser.id
        ? { role: "admin", status: "active", adminTotpSecret: "totp-ok", researchMcpMonthlyPoints: null }
        : { role: "user", status: "active", adminTotpSecret: null, researchMcpMonthlyPoints: 1000 },
      findMany: async () => [],
    },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
    factorSnapshot: {
      findFirst: async () => ({ date: factorDate }),
      findMany: async () => [
        { symbol: "DHI", factorKey: "roeTtm", value: 0.22, zscore: 1.0, sectorZscore: 1.1 },
        { symbol: "LEN", factorKey: "roeTtm", value: 0.18, zscore: 0.7, sectorZscore: 0.8 },
        { symbol: "LULU", factorKey: "roeTtm", value: 0.41, zscore: 2.0, sectorZscore: 2.2 },
      ],
    },
    equitySecurity: {
      findMany: async () => secRows,
    },
    factorSectorSnapshot: { findMany: async () => [] },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof screenerTx) => unknown) => work(screenerTx));

  const screened = await send("tools/call", {
    name: "screen_stocks",
    arguments: { gicsSubIndustries: ["homebuilding"], sortFactor: "roeTtm", topN: 10 },
  }, subUser);
  assert.equal(screened.result.isError, false, JSON.stringify(screened.result));
  assert.deepEqual(screened.result.structuredContent.rows.map((r: { symbol: string }) => r.symbol), ["DHI", "LEN"]);
  assert.equal(screened.result.structuredContent.rows[0].subIndustry, "Homebuilding");

  // 6. Verified MFA admin bypasses screen_stocks topN=30 cap; Pro still blocked at topN=31
  const adminScreened = await send("tools/call", {
    name: "screen_stocks",
    arguments: { gicsSubIndustries: ["homebuilding"], sortFactor: "roeTtm", topN: 100 },
  }, adminUser);
  assert.equal(adminScreened.result.isError, false, JSON.stringify(adminScreened.result));
  assert.deepEqual(adminScreened.result.structuredContent.rows.map((r: { symbol: string }) => r.symbol), ["DHI", "LEN"]);
});

test("render_stock_chart_png and render_stock_event_pack_chart support curated and stored ETFs", async t => {
  const imageRoot = await mkdtemp(join(tmpdir(), "mcp-etf-chart-"));
  t.after(() => rm(imageRoot, { recursive: true }));
  t.mock.method(process, "cwd", () => imageRoot);

  // ETFs are not in equitySecurity table
  t.mock.method(prisma.equitySecurity, "findUnique", async () => null);
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  const secFilingSpy = t.mock.method(prisma.secFiling, "findMany", async () => []);
  t.mock.method(prisma.equityPriceCoverage, "findUnique", async ({ where }: { where: { symbol: string } }) => {
    if (where.symbol === "SCHD") {
      return { symbol: "SCHD", firstDate: new Date("2020-01-02"), notFound: false, source: "yahoo" };
    }
    return null;
  });

  const dates = ["2026-10-29", "2026-10-30", "2026-11-02"];
  t.mock.method(prisma.equityDailyBar, "findMany", async ({ where }: { where: { symbol: string; date: { gte: Date; lte: Date } } }) =>
    dates.map((date, index) => {
      const close = 100 + index * 2;
      return {
        symbol: where.symbol,
        date: new Date(date),
        close,
        adjClose: close,
        open: close - 1,
        high: close + 1,
        low: close - 2,
        volume: 500_000,
      };
    }).filter(row => row.date >= where.date.gte && row.date <= where.date.lte));

  const budget = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-11-26") }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof budget) => unknown) => work(budget));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));

  const user: ResearchPrincipal = { ...paid, enabledFeatures: ["markets"] };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await send("tools/call", { name, arguments: args }, user)).result;

  // 1. Curated ETFs (ITB, XHB) render PNG without NOT_FOUND and skip corporate 8-K earnings query
  for (const symbol of ["ITB", "XHB"]) {
    const res = await call("render_stock_chart_png", { symbol, startDate: dates[0], endDate: dates[2] });
    assert.equal(res.isError, false, `${symbol}: ${JSON.stringify(res.structuredContent)}`);
    assert.equal(res.structuredContent.symbol, symbol);
    assert.equal(res.structuredContent.bars, 3);
    assert.deepEqual(res.structuredContent.events, []);
    assert.equal(res.content[1].mimeType, "image/png");
    const png = Buffer.from(res.content[1].data, "base64");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  }
  assert.equal(secFilingSpy.mock.callCount(), 0);

  // 2. render_stock_event_pack_chart also works for curated ETF (ITB)
  const eventPack = {
    pack: { id: "itb-macro", name: "ITB Housing Catalysts", color: "#13579B" },
    events: [{
      externalId: "mortgage-rate-drop",
      title: "30Y mortgage rate eased",
      content: "Freddie Mac PMMS weekly survey declined.",
      occurredAt: "2026-10-30",
      datePrecision: "DATE",
      eventType: "macro.release",
      markerLabel: "Rates",
      sources: [{ url: "https://example.org/pmms", note: "Primary release" }],
      payload: { impact: { summary: "Lower financing cost for homebuyers", channels: ["demand"] } },
    }],
  };
  const eventRes = await call("render_stock_event_pack_chart", {
    symbol: "ITB",
    startDate: dates[0],
    endDate: dates[2],
    eventPack,
  });
  assert.equal(eventRes.isError, false, JSON.stringify(eventRes.structuredContent));
  assert.equal(eventRes.structuredContent.symbol, "ITB");
  assert.equal(eventRes.structuredContent.plottedEventCount, 1);
  assert.equal(eventRes.content[1].mimeType, "image/png");

  // 3. Non-curated ETF with stored price coverage (SCHD) also renders
  const storedEtfRes = await call("render_stock_chart_png", {
    symbol: "SCHD",
    startDate: dates[0],
    endDate: dates[2],
  });
  assert.equal(storedEtfRes.isError, false, JSON.stringify(storedEtfRes.structuredContent));
  assert.equal(storedEtfRes.structuredContent.symbol, "SCHD");

  // 4. Unknown ticker still returns NOT_FOUND
  const missingRes = await call("render_stock_chart_png", {
    symbol: "ZZZZZZ",
    startDate: dates[0],
    endDate: dates[2],
  });
  assert.equal(missingRes.isError, true);
  assert.equal(missingRes.structuredContent.error.code, "NOT_FOUND");
});

test("save_my_macro_template requires personal write scope, validates inputs, and round-trips through get_my_macro_templates", async t => {
  const macroStore = new Map<string, { prefs: unknown; updatedAt: Date }>();
  const mockInstruments = [
    { id: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", code: "sched_fred_MORTGAGE30US", fredSeriesId: "MORTGAGE30US" },
    { id: "be9d7f04-4f4c-4377-a0ee-f61a33fe3d86", code: "sched_fred_WALCL", fredSeriesId: "WALCL" },
    { id: "10eaadc6-a73f-4564-b47f-29c14e92e0df", code: "nahb_us_hmi_sa", fredSeriesId: null },
    { id: "4e4fedee-613f-49d8-8e6c-197376496b9d", code: "fhfa_nmdb_us_effective_mortgage_rate_upb", fredSeriesId: null },
  ];
  t.mock.method(prisma.instrument, "findMany", async ({ where }: { where: { OR?: Array<Record<string, { in: string[] }>> } }) => {
    const clauses = where.OR ?? [];
    return mockInstruments.filter(row => clauses.some(clause =>
      (clause.id?.in && clause.id.in.includes(row.id))
      || (clause.fredSeriesId?.in && row.fredSeriesId !== null && clause.fredSeriesId.in.includes(row.fredSeriesId))
      || (clause.code?.in && clause.code.in.includes(row.code))));
  });
  t.mock.method(prisma.userMacroChartPrefs, "findUnique", async ({ where }: { where: { userId: string } }) =>
    macroStore.get(where.userId) ?? null);
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings[0]?.includes("pg_try_advisory")
      ? [{ locked: true }] : [{ now: new Date("2026-12-13T12:00:00.000Z"), id: paid.id }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
    userMacroChartPrefs: {
      findUnique: async ({ where }: { where: { userId: string } }) => macroStore.get(where.userId) ?? null,
      upsert: async ({ where, create, update }: { where: { userId: string }; create: { prefs: unknown }; update: { prefs: unknown } }) => {
        const next = { prefs: macroStore.has(where.userId) ? update.prefs : create.prefs, updatedAt: new Date("2026-12-13T12:00:00.000Z") };
        macroStore.set(where.userId, next);
        return next;
      },
    },
  };
  t.mock.method(prisma, "$transaction", async (work: (client: typeof tx) => unknown) => work(tx));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));

  const readOnlyUser: ResearchPrincipal = { ...paid, enabledFeatures: ["macro"], scopes: ["research:read", "research:workspace:read"] };
  const fullUser: ResearchPrincipal = { ...paid, enabledFeatures: ["macro"], scopes: ["research:read", "research:workspace:read", "research:personal:write"] };

  const sampleArgs = {
    name: "美国房地产监控测试",
    folderName: "地产专题",
    charts: [
      {
        title: "利率之锚与美联储政策",
        series: [
          { indicatorId: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", axis: "left", color: "#5470c6" },
          { indicatorId: "be9d7f04-4f4c-4377-a0ee-f61a33fe3d86", axis: "right", chartType: "area" },
        ],
      },
      {
        title: "建筑商信心与锁房利率",
        series: [
          { indicatorId: "10eaadc6-a73f-4564-b47f-29c14e92e0df", axis: "left" },
          { indicatorId: "4e4fedee-613f-49d8-8e6c-197376496b9d", axis: "right" },
          { indicatorId: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", axis: "right", transform: { op: "none", frequency: "month", resampleMethod: "avg" } },
        ],
      },
    ],
  };

  // 1. Scope check before execution
  const denied = await send("tools/call", { name: "save_my_macro_template", arguments: sampleArgs }, readOnlyUser);
  assert.equal(denied.result.isError, true);
  assert.equal(denied.result.structuredContent.error.code, "insufficient_scope");
  assert.match(denied.result._meta["mcp/www_authenticate"][0], /research:personal:write/);

  // 2. Save template via MCP
  const savedRes = await send("tools/call", { name: "save_my_macro_template", arguments: sampleArgs }, fullUser);
  assert.equal(savedRes.result.isError, false, JSON.stringify(savedRes.result.structuredContent));
  const saved = savedRes.result.structuredContent;
  assert.equal(saved.created, true);
  assert.equal(saved.name, "美国房地产监控测试");
  assert.equal(saved.chartCount, 2);
  assert.equal(saved.indicatorCount, 5);
  assert.ok(saved.folderId);
  assert.match(saved.websiteUrl, /\/macro$/);

  // 3. Idempotent retry returns created: false with same ID
  const retryRes = await send("tools/call", { name: "save_my_macro_template", arguments: sampleArgs }, fullUser);
  assert.equal(retryRes.result.isError, false);
  assert.equal(retryRes.result.structuredContent.created, false);
  assert.equal(retryRes.result.structuredContent.id, saved.id);

  // 4. Conflict with same name and different content returns TEMPLATE_NAME_EXISTS
  const conflictRes = await send("tools/call", {
    name: "save_my_macro_template",
    arguments: { ...sampleArgs, charts: [sampleArgs.charts[0]] },
  }, fullUser);
  assert.equal(conflictRes.result.isError, true);
  assert.equal(conflictRes.result.structuredContent.error.code, "TEMPLATE_NAME_EXISTS");

  // 5. Read back via get_my_macro_templates (list + detail)
  const listed = (await send("tools/call", { name: "get_my_macro_templates", arguments: {} }, fullUser)).result.structuredContent;
  assert.equal(listed.templates.length, 1);
  assert.equal(listed.templates[0].id, saved.id);
  assert.equal(listed.templates[0].folderId, saved.folderId);
  assert.equal(listed.folders[0].name, "地产专题");

  const detail = (await send("tools/call", { name: "get_my_macro_templates", arguments: { id: saved.id } }, fullUser)).result.structuredContent;
  assert.equal(detail.template.id, saved.id);
  assert.equal(detail.template.folderId, saved.folderId);
  assert.equal(detail.template.charts.length, 2);
  assert.equal(detail.template.charts[0].title, "利率之锚与美联储政策");
  assert.deepEqual(detail.template.charts[0].series.map((s: { key: string; axis: string }) => [s.key, s.axis]), [
    ["fred:MORTGAGE30US", "left"],
    ["fred:WALCL", "right"],
  ]);
  assert.equal(detail.template.charts[1].title, "建筑商信心与锁房利率");
  assert.deepEqual(detail.template.charts[1].series.map((s: { key: string; axis: string }) => [s.key, s.axis]), [
    ["mds:nahb_us_hmi_sa", "left"],
    ["mds:fhfa_nmdb_us_effective_mortgage_rate_upb", "right"],
    ["fred:MORTGAGE30US::level", "right"],
  ]);
  assert.equal(detail.template.seriesTransforms["fred:MORTGAGE30US::level"].frequency, "month");
  assert.equal(detail.template.seriesTransforms["fred:MORTGAGE30US::level"].resampleMethod, "avg");
  assert.deepEqual(detail.queryMacroIndicatorIds, [
    "fred:MORTGAGE30US",
    "fred:WALCL",
    "mds:nahb_us_hmi_sa",
    "mds:fhfa_nmdb_us_effective_mortgage_rate_upb",
  ]);
});

test("13F institutional tools are feature-gated by equity-institutions, read-only, and validate inputs", async () => {
  const [{ researchScope }] = await modules;
  const without13f = (await send("tools/list", undefined, paid)).result.tools.map((t: { name: string }) => t.name);
  assert.equal(without13f.includes("search_13f_managers"), false);
  assert.equal(without13f.includes("get_13f_manager_portfolio"), false);
  assert.equal(without13f.includes("get_stock_13f_holders"), false);

  const with13fUser: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-institutions"] };
  const tools13f = (await send("tools/list", undefined, with13fUser)).result.tools;
  assert.deepEqual(tools13f.map((t: { name: string }) => t.name), [
    "get_usage",
    "search_13f_managers",
    "get_13f_manager_portfolio",
    "get_stock_13f_holders",
  ]);
  for (const name of ["search_13f_managers", "get_13f_manager_portfolio", "get_stock_13f_holders"]) {
    const t = tools13f.find((tool: { name: string }) => tool.name === name);
    assert.ok(t);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.deepEqual(t.securitySchemes, [{ type: "oauth2", scopes: [researchScope] }]);
  }

  const badCik = await send("tools/call", {
    name: "get_13f_manager_portfolio",
    arguments: { cik: "not-a-cik" },
  }, with13fUser);
  assert.equal(badCik.result.isError, true);
  assert.equal(badCik.result.structuredContent.error.code, "INVALID_INPUT");

  const badBatchSym = await send("tools/call", {
    name: "get_13f_manager_portfolio",
    arguments: { cik: "0001067983", symbols: ["AAPL", "600519.SH"] },
  }, with13fUser);
  assert.equal(badBatchSym.result.isError, true);
  assert.equal(badBatchSym.result.structuredContent.error.code, "INVALID_INPUT");

  const badTicker = await send("tools/call", {
    name: "get_stock_13f_holders",
    arguments: { symbol: "600519.SH" },
  }, with13fUser);
  assert.equal(badTicker.result.isError, true);
  assert.match(badTicker.result.content[0].text, /美股代码无效/);
});

test("get_industry_valuation_guide is gated by equity-industry-valuation and returns GICS valuation guides and templates", async (t) => {
  const [{ researchScope }] = await modules;
  const budget = {
    $executeRaw: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray) =>
      strings[0]?.includes("pg_try_advisory") ? [{ locked: true }] : [{ now: new Date("2026-12-24") }],
    researchMcpCall: { deleteMany: async () => ({}), count: async () => 0, groupBy: async () => [], create: async () => ({}) },
    user: { findUnique: async () => ({ researchMcpMonthlyPoints: null }) },
    researchMcpUsage: { findUnique: async () => null, upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof budget) => unknown) => work(budget));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({
    symbol: "MMC",
    name: "Marsh & McLennan",
    marketCap: 110_000_000_000,
    gicsSector: "Financials",
    gicsIndustryGroup: "Insurance",
    gicsIndustry: "Insurance",
    gicsIndustryCode: "403010",
    gicsSubIndustry: "Insurance Brokers",
  } as never));
  t.mock.method(prisma.equitySecurity, "findMany", async () => ([
    { symbol: "MMC", name: "Marsh & McLennan", marketCap: 110_000_000_000, gicsSubIndustry: "Insurance Brokers" },
    { symbol: "AJG", name: "Arthur J. Gallagher", marketCap: 78_000_000_000, gicsSubIndustry: "Insurance Brokers" },
  ] as never));

  const defaultTools = (await send("tools/list")).result.tools.map((tool: { name: string }) => tool.name);
  assert.equal(defaultTools.includes("get_industry_valuation_guide"), false);

  const valuationUser: ResearchPrincipal = { ...paid, enabledFeatures: ["equity-industry-valuation"] };
  const listed = (await send("tools/list", undefined, valuationUser)).result.tools;
  assert.deepEqual(listed.map((tool: { name: string }) => tool.name), ["get_usage", "get_industry_valuation_guide"]);
  const guideTool = listed.find((tool: { name: string }) => tool.name === "get_industry_valuation_guide");
  assert.equal(guideTool.annotations.readOnlyHint, true);
  assert.deepEqual(guideTool.securitySchemes, [{ type: "oauth2", scopes: [researchScope] }]);

  const financials = await send("tools/call", {
    name: "get_industry_valuation_guide",
    arguments: { sector: "Financials" },
  }, valuationUser);
  assert.ok(!financials.result.isError);
  const data = financials.result.structuredContent;
  assert.equal(data.found, true);
  assert.equal(data.scope, "Financials");
  const insurance = data.industries.find((i: { industryCode: string }) => i.industryCode === "403010");
  assert.equal(insurance.archetypeId, "insurer-pb");
  assert.equal(insurance.templateId, "sys:val-insurer-pb");
  assert.ok(insurance.subIndustryOverrides.some((s: { subIndustryCode: string; archetypeId: string }) =>
    s.subIndustryCode === "40301010" && s.archetypeId === "cap-markets"));

  const mmc = await send("tools/call", {
    name: "get_industry_valuation_guide",
    arguments: { symbol: "MMC" },
  }, valuationUser);
  assert.ok(!mmc.result.isError);
  assert.equal(mmc.result.structuredContent.valuation.archetypeId, "cap-markets");
  assert.equal(mmc.result.structuredContent.valuation.isSubIndustryOverride, true);
  assert.equal(mmc.result.structuredContent.stockDataTemplate.templateId, "sys:val-cap-markets");
  assert.ok(mmc.result.structuredContent.stockDataTemplate.recommendedQueryColumns.length >= 8);

  const badSymbol = await send("tools/call", {
    name: "get_industry_valuation_guide",
    arguments: { symbol: "600519.SH" },
  }, valuationUser);
  assert.equal(badSymbol.result.isError, true);
  assert.equal(badSymbol.result.structuredContent.error.code, "INVALID_INPUT");
});

