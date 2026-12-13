import { z } from "zod";
import { absoluteUrl } from "@/lib/seo/siteUrl";
import { aggregateDailyBars } from "@/lib/data/providers/yahooKlineProvider";
import { easternParts, equitySession } from "@/lib/equity/disclosureTiming";
import { ensureDailyBars, getAdjustedDailyBars, getDailyCloseRowsDbOnly } from "@/lib/equity/equityPriceStore";
import { getCuratedEtf } from "@/lib/equity/etfCatalog";
import { BENCHMARK_ETF } from "@/lib/equity/gicsCatalog";
import { loadStockContext, type StockContext } from "@/lib/equity/stockDetail";
import { loadStockEvents, type StockEvent } from "@/lib/equity/stockEvents";
import { loadStockPeers } from "@/lib/equity/stockPeers";
import { day, MarketError } from "@/lib/market/schema";
import { prisma } from "@/lib/prisma";
import { stockEvidence } from "./equity";
import { isCompleteChartBar, renderStockChartPng } from "./stockChartPng";
import { saveStockChartImage, saveStockEventPack } from "./stockChartArtifacts";
import { prepareResearchEventPack, researchEventPackInput } from "./stockEventPack";

const dayMs = 86_400_000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const dayOfBar = (time: number) => dateKey(new Date(time * 1000));
const shift = (value: string, days: number) => dateKey(new Date(Date.parse(value) + days * dayMs));
const stockUrl = (symbol: string) => absoluteUrl(`/equity/stocks/${encodeURIComponent(symbol)}`);
const priceWindow = { startDate: day, endDate: day };
const peerLimit = z.number().int().min(1).max(10).default(5);

export const stockPeersInput = stockEvidence.extend({ ...priceWindow, peerLimit });
export const stockEventReturnsInput = stockEvidence.extend({
  ...priceWindow, peerLimit,
  eventType: z.enum(["earnings_release", "quarterly_filing", "annual_filing", "8k", "split"]).default("earnings_release"),
  limit: z.number().int().min(1).max(20).default(8),
  sessionsAfter: z.number().int().min(1).max(10).default(3),
});
export const stockChartInput = stockEvidence.extend({
  ...priceWindow,
  interval: z.enum(["1d", "1w", "1M"]).default("1d"),
  adjustment: z.enum(["forward", "backward", "none"]).default("forward"),
  showEarnings: z.boolean().default(true),
});

export const stockEventPackChartInput = stockChartInput.extend({
  showEarnings: z.boolean().default(false),
  eventPack: researchEventPackInput,
});

function rangeDays(input: { startDate: string; endDate: string }, maxDays: number) {
  const days = (Date.parse(input.endDate) - Date.parse(input.startDate)) / dayMs;
  if (days < 0 || days > maxDays) throw new MarketError("INVALID_INPUT", `日期区间无效，最多 ${maxDays} 天`);
  return days + 1;
}

async function stockContext(symbol: string) {
  const canonical = symbol.toUpperCase();
  const stock = await loadStockContext(canonical)
    ?? (canonical.includes("-") ? await loadStockContext(canonical.replace("-", ".")) : null);
  if (!stock) throw new MarketError("NOT_FOUND", "站内证券目录未找到该标的");
  return stock;
}

type ChartTarget = {
  symbol: string;
  cik: string | null;
  isEtf: boolean;
};

async function chartTarget(symbol: string): Promise<ChartTarget> {
  const canonical = symbol.toUpperCase();
  const stock = await loadStockContext(canonical)
    ?? (canonical.includes("-") ? await loadStockContext(canonical.replace("-", ".")) : null);
  if (stock) return { symbol: stock.symbol, cik: stock.cik, isEtf: false };
  const etf = getCuratedEtf(canonical)
    ?? (canonical.includes("-") ? getCuratedEtf(canonical.replace("-", ".")) : null);
  if (etf) return { symbol: etf.symbol, cik: null, isEtf: true };
  const coverage = await prisma.equityPriceCoverage.findUnique({
    where: { symbol: canonical },
    select: { symbol: true, firstDate: true, notFound: true },
  });
  if (coverage?.firstDate && !coverage.notFound) {
    return { symbol: coverage.symbol, cik: null, isEtf: true };
  }
  throw new MarketError("NOT_FOUND", "站内证券目录未找到该标的");
}

type CloseBook = Map<string, Map<string, number>>;
async function readCloses(symbols: string[], from: string, to: string): Promise<CloseBook> {
  const rows = await getDailyCloseRowsDbOnly({ symbols, from: new Date(from), to: new Date(to) });
  const result: CloseBook = new Map();
  for (const row of rows) {
    if (!Number.isFinite(row.adjClose) || row.adjClose <= 0) continue;
    const closes = result.get(row.symbol) ?? new Map();
    closes.set(dateKey(row.date), row.adjClose);
    result.set(row.symbol, closes);
  }
  return result;
}

function performance(book: CloseBook, symbol: string, dates: string[]) {
  if (dates.length < 2) return null;
  const closes = book.get(symbol);
  if (!closes || dates.some(date => !closes.has(date))) return null;
  return closes.get(dates.at(-1)!)! / closes.get(dates[0]!)! - 1;
}

function latestCloseDate(book: CloseBook, symbol: string): string | null {
  const closes = book.get(symbol);
  if (!closes?.size) return null;
  return [...closes.keys()].sort().at(-1) ?? null;
}

export function resolvePeerReturnDates(
  spyDates: readonly string[],
  stockCloses: ReadonlyMap<string, number> | undefined,
  startDate: string,
): {
  baselineDate: string | null;
  firstTradingDate: string | null;
  lastTradingDate: string | null;
  spyLastTradingDate: string | null;
  dates: string[];
  stalePriceNote: string | null;
} {
  const sortedSpy = [...spyDates].sort();
  const baselineDate = sortedSpy.filter((date) => date < startDate).at(-1) ?? null;
  const within = sortedSpy.filter((date) => date >= startDate);
  const firstTradingDate = within[0] ?? null;
  const spyLastTradingDate = within.at(-1) ?? null;
  // 取目标股与 SPY 的共同最晚交易日，避免标的滞后于 SPY 时整组收益全为 null
  const commonEnd = stockCloses
    ? within.filter((date) => stockCloses.has(date)).at(-1) ?? null
    : null;
  const lastTradingDate = commonEnd ?? spyLastTradingDate;
  const dates = baselineDate && lastTradingDate ? [baselineDate, lastTradingDate] : [];
  const stalePriceNote =
    commonEnd && spyLastTradingDate && commonEnd < spyLastTradingDate
      ? `标的最新有效日线为 ${commonEnd}（早于 SPY 最新日线 ${spyLastTradingDate}），收益区间已对齐至共同交易日 ${commonEnd}。`
      : null;
  return { baselineDate, firstTradingDate, lastTradingDate, spyLastTradingDate, dates, stalePriceNote };
}

function compareWindow(book: CloseBook, symbol: string, peers: string[], dates: string[]) {
  const stockReturn = performance(book, symbol, dates);
  const spyReturn = performance(book, BENCHMARK_ETF, dates);
  const peerReturns = peers.map(ticker => {
    const ret = performance(book, ticker, dates);
    const latest = ret == null ? latestCloseDate(book, ticker) : null;
    return latest ? { symbol: ticker, return: ret, latestPriceDate: latest } : { symbol: ticker, return: ret };
  });
  const covered = peerReturns.flatMap(row => row.return == null ? [] : [row.return]);
  const peerReturn = covered.length ? covered.reduce((sum, value) => sum + value, 0) / covered.length : null;
  return {
    stockReturn, spyReturn, peerReturn, peerReturns,
    peerCount: covered.length, requestedPeerCount: peers.length,
    excessVsSpy: stockReturn != null && spyReturn != null ? stockReturn - spyReturn : null,
    excessVsPeers: stockReturn != null && peerReturn != null ? stockReturn - peerReturn : null,
  };
}

function completedSessionCutoff() {
  const current = easternParts(new Date());
  const session = equitySession(current.date);
  const close = session?.closeMinute ?? 16 * 60;
  return current.hour * 60 + current.minute < close + 15 ? shift(current.date, -1) : current.date;
}

function selectPeers(stock: StockContext, limit: number) {
  const narrow = stock.subIndustryPeerSymbols.filter(symbol => symbol !== stock.symbol);
  const broad = stock.peerSymbols.filter(symbol => symbol !== stock.symbol);
  const eligible = narrow.length >= 2 ? narrow : broad;
  return {
    peers: eligible.slice(0, limit), eligibleCount: eligible.length,
    classification: narrow.length >= 2
      ? { level: "gics_sub_industry", name: stock.gicsSubIndustry }
      : { level: "gics_industry", name: stock.industry?.nameEn ?? null },
  };
}

export function prepareStockPeers(input: z.output<typeof stockPeersInput>) {
  const days = rangeDays(input, 5 * 366);
  return { cost: 4 + Math.ceil(days / 366) * 2 + input.peerLimit, run: async () => {
    const stock = await stockContext(input.symbol);
    const { peers, eligibleCount, classification } = selectPeers(stock, input.peerLimit);
    const { startDate, endDate } = input;
    const cutoff = completedSessionCutoff();
    // 方案 A：尾部日期接近最近交易日时，允许对滞后标的做一次短超时（2.5s）增量回补
    if (process.env.NODE_ENV !== "test" && endDate >= shift(cutoff, -7)) {
      await ensureDailyBars([stock.symbol, BENCHMARK_ETF, ...peers], {
        concurrency: 4,
        budgetMs: 2_500,
      }).catch(() => ({ missing: [] as string[] }));
    }
    const [details, book] = await Promise.all([
      loadStockPeers(stock, { symbols: [stock.symbol, ...peers], dbOnly: true }),
      readCloses([stock.symbol, BENCHMARK_ETF, ...peers], shift(startDate, -14), endDate < cutoff ? endDate : cutoff),
    ]);
    const window = resolvePeerReturnDates(
      [...(book.get(BENCHMARK_ETF)?.keys() ?? [])],
      book.get(stock.symbol),
      startDate,
    );
    const comparison = compareWindow(book, stock.symbol, peers, window.dates);
    return {
      symbol: stock.symbol, industry: details.industry,
      eligiblePeerCount: eligibleCount, peerClassification: classification,
      fundamentals: details.peers, startDate, endDate, baselineDate: window.baselineDate,
      firstTradingDate: window.firstTradingDate, lastTradingDate: window.lastTradingDate,
      ...(window.stalePriceNote ? { stalePriceNote: window.stalePriceNote } : {}),
      ...comparison,
      returnBasis: "forward_adjusted_close",
      coverageNote: "收益优先对齐到目标股与 SPY 的共同最晚交易日，从起始日前最后一个交易日收盘算到共同终点收盘。同行使用当前站内分类，优先选子行业，按市值排序且排除目标股；基准为有两端行情的样本等权收益。估值及报表为最新可得值，具体财期见 latestPeriod。",
      websiteUrl: stockUrl(stock.symbol),
    };
  } };
}

export function stockEventWindow(event: Pick<StockEvent, "date" | "timing">, count: number, proxySessions: string[]) {
  const { date, timing } = event;
  const session = timing?.displayBasis === "company-publication" ? timing.session
    : timing?.displayBasis === "sec-acceptance" ? timing.acceptedSession : "unknown";
  // For date-only, regular-session, or unverified times, start after the event date.
  const allowSameDay = session === "before-open";
  const candidates = Array.from({ length: 42 }, (_, index) => shift(date, index - 14));
  const useCalendar = candidates.every(candidate => equitySession(candidate) !== null);
  const calendar = useCalendar ? candidates.filter(candidate => equitySession(candidate)?.open) : proxySessions;
  const first = calendar.findIndex(candidate => allowSameDay ? candidate >= date : candidate > date);
  const dates = first >= 1 ? calendar.slice(first - 1, first + count) : [];
  return {
    dates: dates.length === count + 1 ? dates : [],
    session: session ?? "unknown", calendarBasis: useCalendar ? "nyse" : "spy_stored_sessions",
    windowBasis: allowSameDay ? "same_session_before_open" : "sessions_strictly_after_event_date",
  };
}

export function prepareStockEventReturns(input: z.output<typeof stockEventReturnsInput>) {
  const days = rangeDays(input, 5 * 366);
  return { cost: 6 + Math.ceil(days / 366) * 2 + input.peerLimit + input.limit, run: async () => {
    const stock = await stockContext(input.symbol);
    const { peers, classification } = selectPeers(stock, input.peerLimit);
    const type = { earnings_release: "8k", quarterly_filing: "earnings", annual_filing: "annual", "8k": "8k", split: "split" } as const;
    const cutoff = completedSessionCutoff();
    const requestedEnd = shift(input.endDate, 27);
    const [events, book] = await Promise.all([
      loadStockEvents(stock.symbol, {
        cik: stock.cik, from: input.startDate, to: input.endDate,
        types: [type[input.eventType]], limit: input.limit + 1, dbOnly: true,
        earningsReleasesOnly: input.eventType === "earnings_release",
      }),
      readCloses([stock.symbol, BENCHMARK_ETF, ...peers], shift(input.startDate, -14), requestedEnd < cutoff ? requestedEnd : cutoff),
    ]);
    const proxySessions = [...(book.get(BENCHMARK_ETF)?.keys() ?? [])];
    return {
      symbol: stock.symbol, eventType: input.eventType, sessionsAfter: input.sessionsAfter,
      startDate: input.startDate, endDate: input.endDate, hasMore: events.length > input.limit,
      events: events.slice(0, input.limit).map(event => {
        const { dates, ...window } = stockEventWindow(event, input.sessionsAfter, proxySessions);
        const comparison = compareWindow(book, stock.symbol, peers, dates);
        return {
          ...eventSummary(event), ...window,
          baselineDate: dates[0] ?? null, tradingDates: dates.slice(1),
          status: dates.length === 0 ? "window_unavailable" : comparison.stockReturn === null ? "price_incomplete" : "ok",
          ...comparison,
        };
      }),
      returnBasis: "forward_adjusted_close", peerSymbols: peers, peerClassification: classification,
      coverageNote: "从窗口首个交易日前一交易日收盘计算。核验为盘前的事件可含当天，其余从事件后交易日计。盘中或仅有日期时，该窗口不包含当日即时反应。未完成或缺行情返回 null。同业以当前分类成分中覆盖完整窗口者等权，排除目标股。",
      websiteUrl: stockUrl(stock.symbol),
    };
  } };
}

function eventSummary(event: StockEvent) {
  return {
    date: event.date, type: event.type, title: event.titleZh, form: event.form, accession: event.accession ?? null,
    dateBasis: event.timing?.displayBasis ?? (event.type === "split" ? "effective-date" : null),
    publishedAt: event.timing?.publishedAt ?? null, acceptedAt: event.timing?.acceptedAt ?? null,
    sourceUrl: event.url?.startsWith("https://www.sec.gov/Archives/") ? event.url : null,
  };
}

export function prepareStockEventPackChart(input: z.output<typeof stockEventPackChartInput>) {
  return prepareStockChart(input, input.eventPack);
}

export function prepareStockChart(
  input: z.output<typeof stockChartInput>,
  eventPack?: z.output<typeof researchEventPackInput>,
) {
  const days = rangeDays(input, input.interval === "1d" ? 366 : 5 * 366);
  return { cost: 6 + Math.ceil(days / 366) * 2, run: async () => {
    const target = await chartTarget(input.symbol);
    const research = eventPack && prepareResearchEventPack(eventPack, target.symbol);
    const cutoff = completedSessionCutoff();
    const endDate = input.endDate < cutoff ? input.endDate : cutoff;
    if (input.startDate > endDate) throw new MarketError("DATA_UNAVAILABLE", "所选区间还没有已完成的交易日");
    if (process.env.NODE_ENV !== "test") {
      await ensureDailyBars([target.symbol], { concurrency: 1, budgetMs: 2_500 }).catch(() => ({ missing: [] as string[] }));
    }
    const [prices, events] = await Promise.all([
      getAdjustedDailyBars(target.symbol, {
        mode: input.adjustment, fromSec: Date.parse(input.startDate) / 1000, toSec: Date.parse(endDate) / 1000,
      }, { dbOnly: true }),
      input.showEarnings && !target.isEtf ? loadStockEvents(target.symbol, {
        cik: target.cik, from: input.startDate, to: endDate, types: ["8k"],
        earningsReleasesOnly: true, dbOnly: true, limit: 61,
      }) : [],
    ]);
    const bars = aggregateDailyBars(prices.bars, input.interval);
    const earnings = events.slice(0, 60).map(eventSummary);
    const firstTradingDate = prices.bars[0] ? dateKey(new Date(prices.bars[0].time * 1000)) : null;
    const lastBar = prices.bars.at(-1);
    const lastTradingDate = lastBar ? dateKey(new Date(lastBar.time * 1000)) : null;
    const markers = earnings.filter(event => firstTradingDate && lastTradingDate && event.date >= firstTradingDate && event.date <= lastTradingDate);
    const candleDates = new Set(bars.filter(isCompleteChartBar).map(bar => dayOfBar(bar.time)));
    // Use the eligible daily market session first, then locate its weekly or monthly candle.
    const sessions = input.interval === "1d" ? prices.bars.filter(isCompleteChartBar) : prices.bars;
    let markerNumber = 0;
    const datedEvents = research?.events.map(event => ({
      event,
      // Match the website's daily marker date for timezone-bearing timestamps.
      eventDate: event.record?.datePrecision === "DATETIME"
        ? dateKey(new Date(event.occurredAt))
        : event.occurredAt.slice(0, 10),
    })).sort((a, b) => a.eventDate.localeCompare(b.eventDate));
    const researchEvents = datedEvents?.map(({ event, eventDate }) => {
      const inRange = eventDate >= input.startDate && eventDate <= input.endDate;
      const session = inRange ? sessions.find(bar => dayOfBar(bar.time) >= eventDate) : undefined;
      const candle = session && aggregateDailyBars([session], input.interval)[0];
      const candleDate = candle && dayOfBar(candle.time);
      const plotted = candleDate !== undefined && candleDates.has(candleDate);
      return {
        externalId: event.externalId, title: event.title, markerLabel: event.markerLabel,
        occurredAt: event.occurredAt, eventType: event.eventType, color: event.color,
        evidenceUrls: eventPack?.events.find(row => row.externalId === event.externalId)?.sources.map(source => source.url) ?? [],
        status: plotted ? "plotted" : inRange ? "no_trading_candle" : "out_of_range",
        number: plotted ? ++markerNumber : null,
        tradingDate: plotted && session ? dayOfBar(session.time) : null,
        candleDate: plotted ? candleDate : null,
      };
    });
    const researchMarkers = researchEvents?.flatMap(event => event.number !== null && event.candleDate
      ? [{ number: event.number, candleDate: event.candleDate, color: event.color }] : []);
    const png = await renderStockChartPng(target.symbol, bars, markers.map(event => event.date), input, researchMarkers);
    const delivery = await saveStockChartImage(target.symbol, png.image).catch(error => {
      console.error("[research-mcp] chart image delivery failed", error);
      return { imageDeliveryNote: "浏览器预览与下载链接暂不可用，原始 PNG 仍在工具的图片响应中。" };
    });
    const researchDelivery = research && await saveStockEventPack(target.symbol, research.document).catch(error => {
      console.error("[research-mcp] event pack delivery failed", error);
      return { eventPack: research.document, eventPackDeliveryNote: "下载链接暂不可用，可将 eventPack 对象直接保存为 JSON。" };
    });
    return {
      image: png.image, symbol: target.symbol, interval: input.interval, adjustment: input.adjustment,
      ...delivery,
      ...(research && {
        ...researchDelivery, researchEvents, plottedEventCount: markerNumber,
        eventCoverageNote: "仅日期事件保留记录日期，带时区事件按 UTC 日对齐当天或区间内下一根已完成交易日，再归入对应 K 线。外部 AI 提供的证据链接随事件包保留，站内校验格式与显示范围。",
      }),
      startDate: input.startDate, endDate: input.endDate,
      firstTradingDate, lastTradingDate,
      bars: png.candleCount, events: earnings, earningsTruncated: events.length > 60,
      coverageNote: "按请求区间内已有的完整日线绘制。周线和月线只聚合区间内的交易日，首尾周期可能不足整周或整月。",
      websiteUrl: absoluteUrl(`/markets?symbol=${encodeURIComponent(target.symbol)}`),
    };
  } };
}
