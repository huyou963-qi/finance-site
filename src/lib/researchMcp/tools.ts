import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { INDUSTRY_VALUATION_FEATURE_ID, STOCK_DATA_CHARTS_FEATURE_ID } from "@/lib/access/featureCatalog";
import { GICS_SECTORS } from "@/lib/equity/gicsCatalog";
import { queryIndustryValuationGuideForMcp } from "@/lib/equity/industryValuationStore";
import { MAX_STOCK_CHART_SYMBOLS, stockChartBoardSchema, stockChartSchema } from "@/lib/equity/stockData/chartConfig";
import { readStockChartQuery } from "@/lib/equity/stockData/chartSeries";
import { queryStockChart } from "@/lib/equity/stockData/chartQuery";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo/siteUrl";
import { searchMarketIndicators, type describeIndicator } from "@/lib/market/indicators";
import { calculateMarketSeries } from "@/lib/market/calculate";
import { queryMarketData } from "@/lib/market/data";
import { getChart, renderChartData, searchCharts } from "@/lib/market/charts";
import {
  calculateMarketAdminSchema,
  calculateMarketSchema,
  day,
  getChartSchema,
  MACRO_PRO_MAX_YEARS,
  MarketError,
  queryMarketAdminSchema,
  queryMarketSchema,
  searchChartsSchema,
  searchIndicatorsAdminSchema,
  searchIndicatorsSchema,
} from "@/lib/market/schema";
import { applyBatchPeriods, batchColumnCount, batchPeriodTargets, expandBatchPeriod, type BatchPeriod } from "@/lib/equity/stockData/batchPeriods";
import { INDICATORS, getIndicator } from "@/lib/equity/stockData/indicatorRegistry";
import { filterIndicators } from "@/lib/equity/stockData/indicatorSearch";
import { parseColumns, parseSymbols, StockDataRequestError } from "@/lib/equity/stockData/request";
import { planMarketData, queryStockData } from "@/lib/equity/stockData/query";
import { MAX_COLUMNS, MAX_SYMBOLS, RANGE_PRESETS } from "@/lib/equity/stockData/types";
import { parseTemplateInput, MAX_TEMPLATE_NAME } from "@/lib/equity/stockData/templates";
import { saveStockDataTemplate, TemplateStoreError } from "@/lib/equity/stockData/templateStore";
import { WatchlistStoreError } from "@/lib/data/marketWatchlistStore";
import { saveMacroTemplateInputSchema, validateMacroTemplateStructure } from "@/lib/data/macroTemplateStore";
import {
  addMyWatchlistStocks, getMyMacroTemplates, getMyScreenerStrategies, getMyTemplate, getMyWatchlist, listMyTemplates, saveMyMacroTemplate, stockDataUrl, stockTemplateQueryColumns,
} from "./personal";
import { personalReadScope, personalWriteScope, researchScope, researchScopeChallenge, workspaceReadScope, type ResearchScope, type ResearchFeature, type ResearchPrincipal } from "./oauth";
import { createLogger } from "@/lib/observability/logger";
import { createBoundedCache } from "@/lib/observability/boundedCache";
import { executeWithResearchBudget, getResearchUsage, ResearchBudgetError } from "./usage";
import { fiscalAlignmentAdminInput, fiscalAlignmentInput, prepareFiscalAlignment } from "./quarterAlignment";
import { prepareResearchChart, researchChartInput } from "./researchChartPng";
import {
  prepareStockChart, prepareStockEventPackChart, prepareStockEventReturns, prepareStockPeers,
  stockChartInput, stockEventPackChartInput, stockEventReturnsInput, stockPeersInput,
} from "./stockMarket";
import {
  get13fManagerPortfolioInput, getStock13fHoldersInput, getStockDisclosures, getStockGuidance, getStockInsiderFilings,
  getStockOverviewForMcp, industryComparison, industryComparisonAdmin, disclosureArchiveInput, getStockDisclosureArchive,
  insiderFilingInput, listScreenerFactors, prepareCompareIndustries, prepareGet13fManagerPortfolio,
  prepareGetStock13fHolders, prepareQuarterlyFinancials, ownershipMonitorInput, prepareOwnershipMonitor,
  prepareScreener, prepareSearch13fManagers, prepareSearchSecurities, quarterlyFinancialsInput, screenStocks,
  screenStocksAdmin, search13fManagersInput, searchSecuritiesAdminInput, searchSecuritiesInput, stockEvidence,
} from "./equity";
import { contentFeatures, getResearchContent, releasePackagesForMacroKey, searchResearchContent, type ResearchContent } from "./content";
import { forecastFeatures, getForecastSummary } from "./forecasts";
import {
  factorResearchInput, getMyQuantReport, listMyQuantReports, prepareFactorResearch, prepareRegime, quantReportFeatures,
  quantReportPage, quantReportSection, regimeInput, validateQuantReportSection, type QuantReportKind,
} from "./quant";

const search = z.object({
  query: z.string().trim().min(1).max(100),
  limit: z.number().int().min(1).max(20).default(10),
}).strict();
const year = z.number().int().min(1990).max(2100);
const quarter = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const asOf = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("latest") }).strict(),
  z.object({ kind: z.literal("date"), date: day }).strict(),
]);
const range = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), preset: z.enum(RANGE_PRESETS) }).strict(),
  z.object({ kind: z.literal("custom"), from: day, to: day }).strict(),
]);
const params = z.object({
  period: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("latestFY") }).strict(),
    z.object({ kind: z.literal("latestQ") }).strict(),
    z.object({ kind: z.literal("FY"), year }).strict(),
    z.object({ kind: z.literal("FQ"), year, q: quarter }).strict(),
  ]).optional(),
  basis: z.enum(["single", "ttm"]).optional(),
  asOf: asOf.optional(),
  range: range.optional(),
  adjust: z.enum(["forward", "none"]).optional(),
}).strict();

const stockColumn = z.object({
  indicatorId: z.string().max(80),
  params: params.optional(),
}).strict();
const templateColumn = stockColumn.extend({
  params: params.extend({ scale: z.enum(["auto", "raw", "k", "m", "b"]).optional() }).optional(),
});

const stockQuery = z.object({
  symbols: z.array(z.string().max(24)).min(1).max(10),
  columns: z.array(stockColumn).min(1).max(20),
}).strict();

const groupId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).nullable();
const watchlistLookup = z.object({
  groupId: groupId.optional().describe("省略为全部自选，null 为未分组，字符串为自己的分组 ID。"),
  offset: z.number().int().min(0).max(2000).default(0),
  limit: z.number().int().min(1).max(50).default(25),
}).strict();
const watchlistWrite = z.object({
  symbols: z.array(z.string().trim().min(1).max(24)).min(1).max(10),
  groupId: groupId.default(null).describe("目标分组 ID，省略或 null 为未分组。"),
}).strict();
const fiscalQuarter = z.object({ year, q: quarter }).strict();
const batchIndicatorIds = z.array(z.string().min(1).max(80)).min(1).max(MAX_COLUMNS).optional()
  .describe("只修改已在 columns 中且支持此参数的指标。省略时应用到所有适用的输入列。");
const templateBatchPeriods = z.object({
  fiscal: z.object({ from: fiscalQuarter, to: fiscalQuarter, indicatorIds: batchIndicatorIds }).strict().optional(),
  asOf: z.object({
    value: z.discriminatedUnion("kind", [
      ...asOf.options,
      z.object({ kind: z.literal("sample"), frequency: z.enum(["week", "month", "quarter"]), from: day, to: day }).strict(),
    ]),
    indicatorIds: batchIndicatorIds,
  }).strict().optional(),
  range: z.object({ value: range, indicatorIds: batchIndicatorIds }).strict().optional(),
}).strict();
const templatePreview = z.object({
  columns: z.array(templateColumn).min(1).max(MAX_COLUMNS),
  batchPeriods: templateBatchPeriods,
}).strict();
const templateWrite = z.object({
  name: z.string().trim().min(1).max(MAX_TEMPLATE_NAME),
  columns: z.array(templateColumn).min(1).max(MAX_COLUMNS),
  symbols: z.array(z.string().trim().min(1).max(24)).max(MAX_SYMBOLS).optional(),
  batchPeriods: templateBatchPeriods.optional(),
}).strict();
const templateWriteWithCharts = templateWrite.extend({
  columns: z.array(templateColumn).max(MAX_COLUMNS),
  charts: stockChartBoardSchema.optional(),
});

const stockDataChartInput = z.object({
  symbols: z.array(z.string().min(1).max(24)).min(1).max(MAX_STOCK_CHART_SYMBOLS),
  chart: stockChartSchema,
  years: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  previewImage: z.boolean().default(false),
}).strict();

function supportedStockIndicator(id: string) {
  const def = getIndicator(id);
  // Exchange needs an external directory on a cache miss.
  return def && id !== "sec.exchange" ? def : undefined;
}

function prepareTemplateColumns(input: z.output<typeof templatePreview>["columns"], changes?: z.output<typeof templateBatchPeriods>) {
  const columns = parseColumns(input.map((column, i) => ({ ...column, key: `c${i + 1}` })));
  const requests: Array<{ batch: BatchPeriod; indicatorIds?: string[] }> = [];
  if (changes?.fiscal) {
    const { from, to, indicatorIds } = changes.fiscal;
    requests.push({ batch: { mode: "period", from, to }, indicatorIds });
  }
  if (changes?.asOf) requests.push({ batch: { mode: "asOf", value: changes.asOf.value }, indicatorIds: changes.asOf.indicatorIds });
  if (changes?.range) requests.push({ batch: { mode: "range", value: changes.range.value }, indicatorIds: changes.range.indicatorIds });
  if (changes && !requests.length) throw new StockDataRequestError("请提供至少一种批量期间");
  const today = new Date().toISOString().slice(0, 10);
  const plans = requests.map(({ batch, indicatorIds }) => {
    const ids = indicatorIds && new Set(indicatorIds);
    const keys = ids && new Set(columns.filter((column) => ids.has(column.indicatorId)).map((column) => column.key));
    const targets = batchPeriodTargets(columns, batch.mode, keys);
    const eligible = new Set(targets.map((target) => target.columns[0]!.indicatorId));
    if (!targets.length || indicatorIds?.some((id) => !eligible.has(id))) {
      throw new StockDataRequestError("请选择输入列中支持此期间类型的指标");
    }
    const periods = expandBatchPeriod(batch, today);
    return { targets, periods, projected: batchColumnCount(columns, targets, periods.length) };
  });
  // Shrink independent groups first so the shared 50-column limit also works at each expansion step.
  plans.sort((a, b) => a.projected - b.projected);
  let nextKey = 0;
  const expanded = plans.reduce((current, plan) => applyBatchPeriods(current, plan.targets, plan.periods, () => `b${++nextKey}`), columns);
  return expanded.map((column, i) => ({ ...column, key: `c${i + 1}` }));
}

function prepareStockQuery(input: z.infer<typeof stockQuery>) {
  const { symbols, ignored } = parseSymbols(input.symbols);
  if (!symbols.length || ignored.length) throw new MarketError("INVALID_INPUT", "请提供有效的美股或 ETF 代码");
  const columns = parseColumns(input.columns.map((column, i) => {
    if (!supportedStockIndicator(column.indicatorId)) throw new MarketError("INVALID_INPUT", "指标不可用，请先搜索股票指标");
    return { ...column, key: `c${i + 1}` };
  }));
  const today = new Date().toISOString().slice(0, 10);
  const plan = planMarketData(columns, today);
  const days = plan?.windows.reduce((total, w) => total + Math.max(1, (Date.parse(w.to) - Date.parse(w.from)) / 86_400_000 + 1), 0) ?? 0;
  const dates = (plan?.pitDates.length ?? 0) + (plan?.insiderDates.length ?? 0) + (plan?.institutionalDates.length ?? 0);
  if (days > 4000 || dates > 4) throw new MarketError("RANGE_TOO_LARGE", "请缩短行情查询区间或减少不同的截止日");
  const cost = 1 + Math.ceil(symbols.length * (columns.length + days / 90 + dates * 4) / 10);
  return { symbols, columns, cost };
}

function publicMacro(i: ReturnType<typeof describeIndicator>) {
  const releasePackageId = releasePackagesForMacroKey(i.catalogKey)[0]?.id ?? null;
  return {
    indicatorId: i.indicatorId, catalogKey: i.catalogKey, name: i.name, nameEn: i.nameEn, frequency: i.frequency,
    unit: i.unit, currency: i.currency, instrumentType: i.instrumentType, location: i.location, basis: i.basis,
    releasePackageId,
    ...(i.historyNote ? { historyNote: i.historyNote } : {}),
    lastUpdatedAt: i.lastUpdatedAt, websiteUrl: absoluteUrl("/macro"),
  };
}

const mcpAuditLog = createLogger("research-mcp:audit");

export type ResearchMcpAuditStatus = "ok" | "denied_scope" | "rejected_budget" | "invalid_input" | "error";

export type ResearchMcpAuditRecord = {
  userId: string;
  role: string;
  adminExempt: boolean;
  grantId: string | null;
  clientId: string | null;
  toolName: string;
  calledAt: string;
  durationMs: number;
  status: ResearchMcpAuditStatus;
  errorCode: string | null;
  budgetReason: string | null;
  estimatedPoints: number;
  chargedPoints: number;
  responseBytes: number;
};

export type ResearchMcpServerOptions = {
  onAudit?: (record: ResearchMcpAuditRecord) => void;
};

function result(payload: Record<string, unknown>, isError = false, image?: Buffer) {
  const text = JSON.stringify(payload);
  const responseBytes = Buffer.byteLength(text, "utf8") + (image?.byteLength ?? 0);
  const chartLink = image && typeof payload.imageUrl === "string" && typeof payload.imageFilename === "string"
    ? [{ type: "resource_link" as const, uri: payload.imageUrl, name: payload.imageFilename, mimeType: "image/png", size: image.byteLength }]
    : [];
  const eventPackLink = typeof payload.eventPackDownloadUrl === "string" && typeof payload.eventPackFilename === "string"
    ? [{ type: "resource_link" as const, uri: payload.eventPackDownloadUrl, name: payload.eventPackFilename, mimeType: "application/json" }]
    : [];
  return {
    response: { isError, content: [
      { type: "text" as const, text },
      ...(image ? [{ type: "image" as const, data: image.toString("base64"), mimeType: "image/png" }] : []),
      ...chartLink,
      ...eventPackLink,
    ], structuredContent: JSON.parse(text) },
    responseBytes,
  };
}

const staticToolJsonSchemaCache = new WeakMap<z.ZodObject, Record<string, unknown>>();
const dynamicToolJsonSchemaCache = createBoundedCache<Record<string, unknown>>({
  name: "research-mcp:tool-json-schema",
  maxEntries: 256,
  ttlMs: 24 * 60 * 60_000,
});

function cachedToolInputJsonSchema(cacheKey: string, schema: z.ZodObject): Record<string, unknown> {
  const byRef = staticToolJsonSchemaCache.get(schema);
  if (byRef) return byRef;
  const byKey = dynamicToolJsonSchemaCache.get(cacheKey);
  if (byKey) return byKey;
  const converted = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  staticToolJsonSchemaCache.set(schema, converted);
  dynamicToolJsonSchemaCache.set(cacheKey, converted);
  return converted;
}

export function createResearchMcpServer(user: ResearchPrincipal, options?: ResearchMcpServerOptions) {
  const server = new McpServer({ name: "gekkotech-research", version: "1.2.0" });
  const descriptors: Record<string, unknown>[] = [];
  const isAdminPrincipal = user.role === "admin";
  const featureFingerprint = [...user.enabledFeatures].sort().join(",");

  function emitAudit(record: ResearchMcpAuditRecord) {
    options?.onAudit?.(record);
    if (record.status === "ok") {
      mcpAuditLog.info("tool call", record);
    } else if (record.status === "error") {
      mcpAuditLog.error("tool call", record);
    } else {
      mcpAuditLog.warn("tool call", record);
    }
  }

  function register<S extends z.ZodObject>(name: string, description: string, schema: S, feature: ResearchFeature | undefined,
    prepare: (input: z.output<S>) => { cost: number; run: (ctx: { adminExempt: boolean; chargedPoints: number }) => Promise<Record<string, unknown> & { image?: Buffer }> },
    scope: ResearchScope = researchScope) {
    if (feature && !user.enabledFeatures.includes(feature)) return;
    const write = scope === personalWriteScope;
    const annotations = { readOnlyHint: !write, destructiveHint: false, idempotentHint: write, openWorldHint: false };
    const requiredScopes = scope === researchScope ? [researchScope] : [researchScope, scope];
    const securitySchemes = [{ type: "oauth2", scopes: requiredScopes }];
    const meta = { securitySchemes };
    const schemaCacheKey = `${name}:${isAdminPrincipal ? "admin" : "user"}:${featureFingerprint}`;
    descriptors.push({
      name,
      description,
      inputSchema: cachedToolInputJsonSchema(schemaCacheKey, schema),
      annotations,
      securitySchemes,
      _meta: meta,
    });
    server.registerTool(name, { description, inputSchema: schema as z.ZodObject, annotations, _meta: meta }, async (args: Record<string, unknown>) => {
      const startedAtMs = Date.now();
      const calledAt = new Date(startedAtMs).toISOString();
      let adminExempt = user.role === "admin";
      let estimatedPoints = 0;
      let chargedPoints = 0;

      const auditAndReturn = (
        built: ReturnType<typeof result>,
        status: ResearchMcpAuditStatus,
        errorCode: string | null,
        budgetReason: string | null = null,
        extra?: Record<string, unknown>,
      ) => {
        emitAudit({
          userId: user.id,
          role: user.role,
          adminExempt,
          grantId: user.grantId ?? null,
          clientId: user.clientId ?? null,
          toolName: name,
          calledAt,
          durationMs: Math.max(0, Date.now() - startedAtMs),
          status,
          errorCode,
          budgetReason,
          estimatedPoints,
          chargedPoints,
          responseBytes: built.responseBytes,
        });
        return extra ? { ...built.response, ...extra } : built.response;
      };

      if (!user.scopes.includes(scope)) {
        return auditAndReturn(
          result({ success: false, error: { code: "insufficient_scope", message: "请在 AI 客户端连接设置中授权此权限" } }, true),
          "denied_scope",
          "insufficient_scope",
          null,
          { _meta: { "mcp/www_authenticate": [researchScopeChallenge(scope)] } },
        );
      }
      try {
        const input = schema.parse(args);
        const job = prepare(input);
        estimatedPoints = job.cost;
        const execution = await executeWithResearchBudget(user.id, job.cost, job.run, {
          onReserved(info) {
            adminExempt = info.adminExempt;
            chargedPoints = info.chargedPoints;
          },
        });
        const { image, ...payload } = execution.value;
        return auditAndReturn(result(payload, false, image), "ok", null);
      } catch (error) {
        if (error instanceof ResearchBudgetError) {
          adminExempt = error.adminExempt;
          return auditAndReturn(
            result({ success: false, error: { code: error.code, message: error.message, ...error.details } }, true),
            "rejected_budget",
            error.code,
            error.details.reason,
          );
        }
        if (error instanceof MarketError || error instanceof WatchlistStoreError || error instanceof TemplateStoreError) {
          return auditAndReturn(
            result({ success: false, error: { code: error.code, message: error.message } }, true),
            error.code === "INVALID_INPUT" || error.code === "RANGE_TOO_LARGE" || error.code === "INVALID_RESAMPLE" ? "invalid_input" : "error",
            error.code,
          );
        }
        if (error instanceof StockDataRequestError || error instanceof z.ZodError) {
          const code = "INVALID_INPUT";
          const firstIssue = error instanceof z.ZodError ? error.issues[0]?.message : undefined;
          const message = error instanceof z.ZodError
            ? (firstIssue && /[\u4e00-\u9fff]/.test(firstIssue) ? firstIssue : "工具参数无效，请核对日期和查询范围")
            : error.message;
          return auditAndReturn(
            result({ success: false, error: { code, message } }, true),
            "invalid_input",
            code,
          );
        }
        console.error("[research-mcp] tool failed", name, error);
        return auditAndReturn(
          result({ success: false, error: { code: "INTERNAL_ERROR", message: "查询暂时不可用" } }, true),
          "error",
          "INTERNAL_ERROR",
        );
      }
    });
  }

  register("get_usage", "查看当前账号的会员月度额度、重置时间和 AI 调用限制。", z.object({}).strict(), undefined,
    () => ({ cost: 0, run: () => getResearchUsage(user.id) }));

  register("search_market_indicators", "搜索宏观指标。返回查询所需的指标 ID、频率、单位和覆盖范围。",
    isAdminPrincipal ? searchIndicatorsAdminSchema : searchIndicatorsSchema, "macro",
    input => ({ cost: 1, run: async ({ adminExempt }) => {
      const limit = adminExempt ? input.limit : Math.min(input.limit, 10);
      const data = await searchMarketIndicators({ ...input, limit }, { unrestricted: adminExempt });
      return { truncated: data.truncated, scopeNote: data.scopeNote, indicators: data.indicators.map(i => ({
          ...publicMacro(i), availableFrom: i.availableFrom, availableTo: i.availableTo, observations: i.observations,
      })) };
    } }));

  register("query_macro_data", "按指标 ID 查询宏观时间序列（默认原生频率，可显式传 resample 降频聚合）。可指定历史可见截止时间；按 nextCursor 翻页。",
    isAdminPrincipal ? queryMarketAdminSchema : queryMarketSchema, "macro",
    input => ({
      cost: 1 + input.indicatorIds.length * (1 + Math.ceil((Date.parse(input.endDate) - Date.parse(input.startDate)) / (5 * 365 * 86_400_000)) + Number(Boolean(input.dataCutoff))),
      run: async ({ adminExempt }) => {
        const data = await queryMarketData(input, { unrestricted: adminExempt });
        return { ...data, series: data.series.map(s => ({ ...s, indicator: publicMacro(s.indicator) })) };
      },
    }));

  register("calculate_macro_series", "计算价差、比值、变化、均值、同比环比、分位数和相关性。默认原生同日对齐，跨频计算可显式传入 resample 降频；同比自动补读上年基期，仅返回请求区间；核对单位与口径。",
    isAdminPrincipal ? calculateMarketAdminSchema : calculateMarketSchema, "macro",
    input => ({
      cost: 4 + Number(Boolean(input.rightIndicatorId)) + Math.ceil(Math.max(0, Date.parse(input.endDate) - Date.parse(input.startDate)) / (5 * 365 * 86_400_000)),
      run: async ({ adminExempt }) => {
        const data = await calculateMarketSeries(input, { unrestricted: adminExempt });
        return { ...data, inputs: data.inputs.map(i => ({ ...publicMacro(i), revisionFingerprint: i.revisionFingerprint })) };
      },
    }));

  register("search_system_charts", "搜索系统图表并返回站内查看链接。", searchChartsSchema, "macro",
    input => ({ cost: 1, run: async () => {
      const data = await searchCharts(input, { includeIndicatorCoverage: false });
      return { truncated: data.truncated, charts: data.charts.map(c => ({
        chartId: c.chartId, title: c.title, chartType: c.chartType, supportsData: c.supportsData, indicatorBasis: c.indicatorBasis,
        websiteUrl: c.supportsInteraction ? c.previewUrl : absoluteUrl("/macro"),
      })) };
    } }));

  register("get_system_chart_data", "按 search_system_charts 返回的图表 ID，读取站内系统宏观图表的变换后序列、单位、日期和来源。仅支持目录中 supportsData 的图表。", getChartSchema.extend({
    startDate: day, endDate: day, dataCutoff: z.string().datetime({ offset: true }).optional(),
  }), "macro", input => {
    const days = (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86_400_000;
    if (days < 0 || (input.dataCutoff && Date.parse(input.dataCutoff) > Date.now())) {
      throw new MarketError("INVALID_INPUT", "图表日期区间须按升序，可见截止时间不能在未来");
    }
    if (!isAdminPrincipal && days > MACRO_PRO_MAX_YEARS * 366) {
      throw new MarketError("INVALID_INPUT", `图表日期区间须按升序且不超过 ${MACRO_PRO_MAX_YEARS} 年，可见截止时间不能在未来`);
    }
    return { cost: 5 + Math.ceil(days / 366) + Number(Boolean(input.dataCutoff)), run: async ({ adminExempt }) => {
      if (!adminExempt && days > MACRO_PRO_MAX_YEARS * 366) {
        throw new MarketError("INVALID_INPUT", `图表日期区间须按升序且不超过 ${MACRO_PRO_MAX_YEARS} 年，可见截止时间不能在未来`);
      }
      const chart = await getChart({ chartId: input.chartId });
      const data = await renderChartData(chart, input.startDate, input.endDate, input.dataCutoff, {
        includeYearOverYearLookback: true,
        unrestricted: adminExempt,
      });
      return {
        chartId: data.chartId, title: data.title, dates: data.categories, series: data.series.map(({ name, unit, data }) => ({ name, unit, values: data })),
        sources: data.sources.map(publicMacro), revisionFingerprints: data.revisionFingerprints,
        dataCutoff: data.dataCutoff, displayedStartDate: data.displayStartDate, displayedEndDate: data.displayEndDate,
        lastUpdatedAt: data.lastUpdatedAt, retrievedAt: data.retrievedAt,
        coverageNote: "同比计算会读取所需的上年数据。不同序列按实际日期对齐，缺口按图表既有配置处理。",
        websiteUrl: absoluteUrl(chart.page),
      };
    } };
  });

  register("search_securities", "从站内证券目录按代码、名称、GICS 板块/行业/子行业或资产类别搜索美股与精选宽基/板块/主题 ETF（如 SPY、QQQ、XL*、ITB、XHB、VNQ）。",
    isAdminPrincipal ? searchSecuritiesAdminInput : searchSecuritiesInput, "equity-stock-data",
    prepareSearchSecurities);

  register("search_stock_indicators", "查找股票数据指标 ID、单位和适用参数，例如营收、ROE、TTM 市盈率或 RSI。", search, "equity-stock-data",
    input => ({ cost: 1, run: async () => {
      const found = filterIndicators(INDICATORS, input.query).filter(d => supportedStockIndicator(d.id));
      return { truncated: found.length > input.limit, indicators: found.slice(0, input.limit).map(d => {
        const { id, label, path, unit, params } = d;
        return { id, label, path, unit, params };
      }) };
    } }));

  register("query_stock_data", "查询最多 10 只股票、20 列指标。财报按公司财年选择；单季毛利率包含取值来源。估值和收益可指定截止日或区间。缺失时返回状态。", stockQuery, "equity-stock-data",
    input => {
      const { symbols, columns, cost } = prepareStockQuery(input);
      return { cost, run: async () => {
        const data = await queryStockData(symbols, columns, [], { dbOnly: true, refreshStaleBars: true });
        return {
          rows: data.rows, generatedAt: data.generatedAt, unavailableSymbols: data.ignored,
          columns: columns.map(({ key, indicatorId, params }) => {
            const def = getIndicator(indicatorId)!;
            return { key, indicatorId, label: def.label, unit: def.unit, params };
          }),
          websiteUrl: absoluteUrl("/equity/data"),
          valueNote: "pct 使用比例值，0.15 代表 15%；金额与股数使用未缩放原值。",
          historicalNote: "指定财报期返回站内已知值，可能包含后续修订。历史估值按已有披露日期过滤，不能保证完整的历史版本。",
        };
      } };
    });

  register("query_stock_quarterly_financials", "按实际财季末日期范围一次读取一只美股多项单季财务报表指标。包含财季末和缺失状态。", quarterlyFinancialsInput, "equity-stock-data",
    prepareQuarterlyFinancials);
  if (user.enabledFeatures.includes("macro")) {
    register("compare_stock_macro_quarters", "将日/周/月频宏观指标对齐到公司实际财季（支持 fs.* 财报指标、val.pe/val.pb、mkt.quarterReturn/mkt.quarterExcessReturn）。默认 summary 摘要模式返回相关系数、双尾 pValue、最近 4 季样本，支持 splitDate 分时期对比；需全量明细时传 includeSeries=true。",
      isAdminPrincipal ? fiscalAlignmentAdminInput : fiscalAlignmentInput, "equity-stock-data",
      prepareFiscalAlignment);
  }
  register("get_stock_overview", "读取一只美股的公司基本信息：中英文全称、主营业务介绍（含中文与英文）、GICS 四级分类与 SEC SIC 分类、CEO/总部/员工数/上市日期/CIK/CUSIP/ISIN、市值/52周区间及同子行业代表公司。", stockEvidence, "markets",
    ({ symbol }) => ({ cost: 1, run: () => getStockOverviewForMcp(symbol) }));
  register("get_stock_disclosures", "查看一只美股近期公告及最新财报申报。返回可用于查询归档的公告编号和附件名称。", stockEvidence, "markets",
    ({ symbol }) => ({ cost: 2, run: () => getStockDisclosures(symbol) }));
  register("get_stock_disclosure_archive", "按证券、公告编号和附件名称读取站内归档的公告文字。使用 nextOffset 翻页；缺少归档时明确返回状态。", disclosureArchiveInput, "markets",
    input => ({ cost: 2, run: () => getStockDisclosureArchive(input) }));
  register("compare_stock_peers", "自动查找一只美股的站内同业，比较最新估值、利润率和指定期间的前复权收益，并返回相对同业及 SPY 的表现。", stockPeersInput, "markets",
    prepareStockPeers);
  register("get_stock_event_returns", "按财报业绩公告、申报、8-K 或拆股事件比较后续交易日的前复权收益，返回公告来源、窗口及相对同业和 SPY 的表现。", stockEventReturnsInput, "markets",
    prepareStockEventReturns);
  register("render_stock_chart_png", "用站内行情绘制一只美股或 ETF 指定区间的 K 线和成交量 PNG，个股可叠加财报业绩公告标记。支持日、周、月和复权选择。使用返回的 imageUrl 展示原图，并将 downloadUrl 提供给用户下载。链接 24 小时内有效。", stockChartInput, "markets",
    prepareStockChart);
  register("render_stock_event_pack_chart", "把外部 AI 已查证的公开事件直接叠加到站内美股或 ETF K 线并生成 PNG 和行情页可导入的 v2 事件 JSON，用户无需操作行情页。先用客户端搜索核实事件与日期，提供原始公开来源，不确定的事件放入 skipped。工具在服务端临时预览事件包，按编号标注并返回编号对应事件及未上图原因；用 imageUrl 展示 PNG、downloadUrl 下载 PNG、eventPackDownloadUrl 下载事件包，链接 24 小时内有效。", stockEventPackChartInput, "markets",
    prepareStockEventPackChart);
  register("render_research_chart_png", "生成机构级研报分析图 PNG（24 小时有效 imageUrl + downloadUrl）：支持 (1) multi_stock_compare 多只美股/ETF 归一化走势对比图（起点=100 或累计收益率%）；(2) stock_vs_macro 个股股价/毛利率/营收同比/PE 与宏观指标双轴叠加图（可选反转右轴）。",
    researchChartInput, "markets", prepareResearchChart);
  register("get_stock_guidance", "读取近期公司已披露的管理层指引、目标报告期、口径和原文证据。", stockEvidence, "markets",
    ({ symbol }) => ({ cost: 5, run: () => getStockGuidance(symbol) }));
  register("get_stock_insider_filings", "获取一只股票的近期 Form 4 内部人申报引用。", insiderFilingInput, "equity-ownership",
    ({ symbol, limit }) => ({ cost: 2, run: () => getStockInsiderFilings(symbol, limit) }));
  register("get_stock_ownership_monitor", "读取美股已核实的内部人买卖（含职务/角色、D/I 与账户备注、账户交易后持股及占比）、请求区间聚合统计（rangeSummary：按季度与 10b5-1 状态拆分）、90 日净卖出占流通股与总股本比例、待裁定样本（pendingTransactions）及 Form 4 结构化覆盖。先读 resultSummary 区分覆盖缺口与空结果；section=plans 可分页读取已核实的 10b5-1 计划。", ownershipMonitorInput, "equity-ownership",
    prepareOwnershipMonitor);
  register("search_13f_managers", "按机构中英文名、基金经理别名（如 巴菲特、段永平、高瓴、Berkshire）或 CIK 搜索 SEC Form 13F 申报机构，返回 CIK、最新报告期、持仓总市值和站内链接。", search13fManagersInput, "equity-institutions",
    prepareSearch13fManagers);
  register("get_13f_manager_portfolio", "按 SEC 10 位 CIK 读取某机构指定季度（或严格 PIT asOf）的 13F 完整有效持仓组合、环比增减仓（拆股对齐）、行业分布、历史 AUM 及 SEC 原文链接。支持按动作、正股/期权、关键词及 symbols 代码数组批量过滤分页。", get13fManagerPortfolioInput, "equity-institutions",
    prepareGet13fManagerPortfolio);
  register("get_stock_13f_holders", "查询一只美股在指定季度（或严格 PIT asOf）的 SEC Form 13F 机构股东汇总（含同机构匹配口径 matched* 与排除被动巨头的主动汇总块 activeSummary）、附 marketFilerCount 的历史趋势，以及重仓/增持/减持/精选机构明细（仅计正股）。支持 activeOnly 排除被动指数巨头。", getStock13fHoldersInput, "equity-institutions",
    prepareGetStock13fHolders);

  register("compare_industries", "比较美股板块 ETF 或自定义同业篮子（传入 symbols 或 baskets，如 [\"DHI\",\"LEN\",\"PHM\",\"NVR\",\"TOL\"]）的聚合财务：输出营收增速、毛利率中位数、净利率、经营现金流、自由现金流与总净债务。",
    isAdminPrincipal ? industryComparisonAdmin : industryComparison, "equity-industries",
    prepareCompareIndustries);

  const industryValuationGuideInput = z.object({
    symbol: z.string().trim().min(1).max(16).optional(),
    industryCode: z.string().trim().regex(/^\d{6}$/, "industryCode 须为 6 位 GICS 三级行业代码").optional(),
    subIndustryCode: z.string().trim().regex(/^\d{8}$/, "subIndustryCode 须为 8 位 GICS 四级子行业代码").optional(),
    sector: z.enum(GICS_SECTORS).optional(),
  }).strict();

  register(
    "get_industry_valuation_guide",
    "查询 GICS 11 大行业 / 74 三级行业 / 163 四级子行业或指定标普 500 个股的适用估值方法（如 PE+FCF、EV/EBITDA、EV/Sales、PB-ROE、P/FFO、股息率等）、商业与会计逻辑、常见估值陷阱、同业成分股，以及可直接传入 query_stock_data 的推荐指标列（recommendedQueryColumns）与站内跟踪模板链接。",
    industryValuationGuideInput,
    INDUSTRY_VALUATION_FEATURE_ID,
    (input) => {
      if (input.symbol) {
        const { symbols, ignored } = parseSymbols([input.symbol]);
        if (!symbols.length || ignored.length) throw new MarketError("INVALID_INPUT", "美股代码无效");
      }
      return {
        cost: 1,
        run: async () => {
          const res = await queryIndustryValuationGuideForMcp(input);
          const stockDataPath = "stockDataTemplate" in res && res.stockDataTemplate
            ? res.stockDataTemplate.stockDataPath
            : null;
          return {
            ...res,
            websiteUrl: absoluteUrl("/equity/industries?view=valuation"),
            ...(stockDataPath ? { stockDataTemplateUrl: absoluteUrl(stockDataPath) } : {}),
          };
        },
      };
    },
  );

  register("list_screener_factors", "列出选股可用因子、GICS 一级板块、二级行业、四级子行业目录与默认排序方向。", z.object({}).strict(), "quant-screener",
    () => ({ cost: 1, run: async () => listScreenerFactors() }));
  register("screen_stocks", "在一个已入库的美股因子截面上筛选，支持 GICS 板块、二级行业（gicsIndustries）与四级子行业（gicsSubIndustries）过滤。Pro 最多 5 个条件和 30 条结果。",
    isAdminPrincipal ? screenStocksAdmin : screenStocks, "quant-screener",
    prepareScreener);
  register("get_macro_regime", "读取站内当前增长与通胀环境和市场定价摘要；提供起止日期时读取已保存的月度环境记录。", regimeInput, "quant-regime",
    prepareRegime);
  register("get_factor_research_summary", "使用站内历史截面研究最多 4 个因子的 IC、分层收益、IC 衰减、宏观环境分组和因子相关性。", factorResearchInput, "quant-factor-research",
    prepareFactorResearch);

  const reportKinds = (Object.keys(quantReportFeatures) as QuantReportKind[])
    .filter(kind => user.enabledFeatures.includes(quantReportFeatures[kind]));
  if (reportKinds.length) {
    const kind = z.enum(reportKinds);
    register("list_my_quant_reports", "分页列出你自己已完成的回测或稳健性报告，返回报告 ID。", z.object({ kind, ...quantReportPage }).strict(), undefined,
      input => ({ cost: 1, run: () => listMyQuantReports(user.id, input.kind, input.offset, input.limit) }), workspaceReadScope);
    register("get_my_quant_report", "读取你自己已完成的量化报告。回测支持净值及调仓时的宏观状态；稳健性报告支持参数扫描或分段详情及已保存的净值。", z.object({
      kind, id: z.uuid(), section: quantReportSection.default("summary"), ...quantReportPage,
    }).strict(), undefined, input => {
      validateQuantReportSection(input.kind, input.section);
      return { cost: 2, run: () => getMyQuantReport(user.id, input.kind, input.id, input.section, input.offset, input.limit) };
    }, workspaceReadScope);
  }

  const contentKinds = (Object.keys(contentFeatures) as ResearchContent[])
    .filter(kind => user.enabledFeatures.includes(contentFeatures[kind]));
  if (contentKinds.length) {
    const kind = z.enum(contentKinds);
    const contentSearch = z.object({
      kind,
      query: z.string().trim().min(1).max(100).optional().describe("检索关键词；当 kind=event 且提供了 macroKey 时可省略。"),
      macroKey: z.string().trim().min(1).max(100).optional().describe("仅 kind=event 可用：按宏观指标 ID 或 catalogKey（如 fred:HPIPONM226S）反查关联发布事件。"),
      limit: z.number().int().min(1).max(20).default(10),
      offset: z.number().int().min(0).max(100).default(0),
    }).strict();
    const contentGet = z.object({ kind, id: z.string().min(1).max(120), offset: z.number().int().min(0).max(1_000_000).default(0) }).strict();
    register("search_research", "按类型检索已发布专题文章、周报或公开市场事件，返回可供读取的 ID；event 类型返回关联宏观指标并支持按 macroKey 反查事件。", contentSearch, undefined,
      input => ({ cost: 2, run: () => searchResearchContent(input.kind, input.query, input.limit, input.offset, { macroKey: input.macroKey }) }));
    register("get_research", "按搜索返回的类型和 ID 读取正文或事件内容（事件含关联宏观指标与结构化发布字段）。按 nextOffset 翻页。", contentGet, undefined,
      input => ({ cost: 2, run: () => getResearchContent(input.kind, input.id, input.offset) }));
  }

  const forecasts = (Object.keys(forecastFeatures) as (keyof typeof forecastFeatures)[])
    .filter(key => user.enabledFeatures.includes(forecastFeatures[key]));
  if (forecasts.length) {
    const forecastInput = z.object({ forecast: z.enum(forecasts) }).strict();
    register("get_forecast_summary", "读取已开放的美国宏观预测摘要，包括目标期、预测值、区间和数据日期。", forecastInput, undefined,
      ({ forecast }) => ({ cost: 6, run: () => getForecastSummary(forecast) }));
  }

  register("get_my_watchlist", "分页读取你自己的自选股和分组，供后续股票数据查询。", watchlistLookup, "markets",
    input => ({ cost: 1, run: () => getMyWatchlist(user.id, input.groupId, input.offset, input.limit) }), personalReadScope);
  register("list_my_stock_templates", "列出你自己保存的股票数据模板。", z.object({}).strict(), "equity-stock-data",
    () => ({ cost: 1, run: () => listMyTemplates(user.id) }), personalReadScope);
  register("get_my_stock_template", "读取自己的股票数据模板、股票列表和可用于取数的列参数。", z.object({ id: z.string().min(1).max(64) }).strict(), "equity-stock-data",
    ({ id }) => ({ cost: 1, run: () => getMyTemplate(user.id, id, user.enabledFeatures.includes(STOCK_DATA_CHARTS_FEATURE_ID)) }), personalReadScope);
  if (user.enabledFeatures.includes("equity-stock-data")) {
    register("query_stock_chart", "按股票图表配置取数，支持财季、行情取样和横截面对比；previewImage 可返回 PNG 预览。", stockDataChartInput, STOCK_DATA_CHARTS_FEATURE_ID,
      (input) => {
        let request: ReturnType<typeof readStockChartQuery>;
        try { request = readStockChartQuery(input); }
        catch { throw new StockDataRequestError("请核对图表配置及股票范围"); }
        return { cost: 4 + request.symbols.length * (request.chart.years ?? request.years),
          run: async () => {
            const data = await queryStockChart(request.symbols, request.chart, request.years);
            const image = input.previewImage && data.categories.length
              ? await import("@/lib/equity/stockData/chartImage").then(module => module.renderStockChartImage(data, request.chart, request.symbols))
              : undefined;
            return { ...data, websiteUrl: stockDataUrl(), image };
          },
        };
      });
  }
  register("preview_stock_template_periods", "预览对输入的股票数据模板列批量设置财季、取值截止日或统计区间后的列配置。不会取数或保存。", templatePreview, "equity-stock-data",
    ({ columns, batchPeriods }) => {
      const expanded = prepareTemplateColumns(columns, batchPeriods);
      return { cost: 1, run: async () => ({
        beforeColumnCount: columns.length,
        columnCount: expanded.length,
        columns: expanded.map(({ indicatorId, params }) => ({ indicatorId, params })),
        queryColumns: stockTemplateQueryColumns(expanded),
      }) };
    });
  register("get_my_macro_templates", "列出你自己的宏观模板；提供模板 ID 时返回图表分组、指标和计算配置。", z.object({
    id: z.string().min(1).max(128).optional(),
  }).strict(), "macro", ({ id }) => ({ cost: 1, run: () => getMyMacroTemplates(user.id, id) }), workspaceReadScope);
  register("get_my_screener_strategies", "分页列出你自己已保存的选股策略；提供策略 ID 时返回该策略的筛选条件和排序配置。", z.object({
    id: z.uuid().optional(), ...quantReportPage,
  }).strict(), "quant-screener", input => ({ cost: 1, run: () => getMyScreenerStrategies(user.id, input) }), workspaceReadScope);

  register("add_to_my_watchlist", "仅在用户明确要求时，将最多 10 只站内美股加入其自选分组。已有标的保留原分组。", watchlistWrite, "markets",
    input => ({ cost: 2, run: () => addMyWatchlistStocks(user.id, input.symbols, input.groupId) }), personalWriteScope);
  const chartsEnabled = user.enabledFeatures.includes(STOCK_DATA_CHARTS_FEATURE_ID);
  register("save_my_stock_template", chartsEnabled
    ? "仅在用户明确要求时另存股票数据模板。支持批量期间和自定义图表，同名内容冲突时须换名。"
    : "仅在用户明确要求时另存股票数据模板。支持批量期间，同名内容冲突时须换名。",
  chartsEnabled ? templateWriteWithCharts : templateWrite, "equity-stock-data",
    input => {
      if (input.symbols?.length && parseSymbols(input.symbols).ignored.length) {
        throw new StockDataRequestError("股票代码格式不正确");
      }
      const columns = input.columns.length || input.batchPeriods ? prepareTemplateColumns(input.columns, input.batchPeriods) : [];
      const charts = "charts" in input ? input.charts : undefined;
      const template = parseTemplateInput({ name: input.name, symbols: input.symbols, columns, charts });
      return { cost: 2, run: async () => {
        const { created, template: saved } = await saveStockDataTemplate(user.id, template, "create-only");
        return { created, template: saved, websiteUrl: stockDataUrl() };
      } };
    }, personalWriteScope);
  register("save_my_macro_template",
    "仅在用户明确要求时另存宏观模板。支持多图表分组、左右双轴、指标变换/计算配置及归入文件夹，同名内容冲突时须换名。",
    saveMacroTemplateInputSchema, "macro",
    input => {
      validateMacroTemplateStructure(input);
      return { cost: 2, run: () => saveMyMacroTemplate(user.id, input) };
    }, personalWriteScope);

  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: descriptors }));
  return server;
}
