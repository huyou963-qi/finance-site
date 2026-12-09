import sharp from "sharp";
import { z } from "zod";
import { ensureDailyBars, getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { getCuratedEtf } from "@/lib/equity/etfCatalog";
import { adjustDailyBars, type AdjustedBar, type RawDailyBar } from "@/lib/equity/priceAdjustment";
import { resolveValuationSharesFromHistory } from "@/lib/equity/sharesValidation";
import { normalizeUsTicker } from "@/lib/equity/stockData/request";
import { resolveQuarterlyGrossMargin } from "@/lib/equity/stockData/resolve";
import { computeTtm } from "@/lib/equity/ttm";
import { queryMarketData } from "@/lib/market/data";
import { day, indicatorId, macroResampleSchema, MarketError } from "@/lib/market/schema";
import { absoluteUrl } from "@/lib/seo/siteUrl";
import { loadResearchQuarters } from "./equity";
import { saveStockChartImage } from "./stockChartArtifacts";

const WIDTH = 1200;
const HEIGHT = 640;
const DAY_MS = 86_400_000;
const INK = "#162337";
const LABEL = "#536178";
const GRID = "#e4eaf0";
const PALETTE = [
  "#1d4ed8", // cobalt blue
  "#dc2626", // crimson
  "#059669", // emerald
  "#d97706", // amber
  "#7c3aed", // violet
  "#0891b2", // cyan
  "#db2777", // magenta
  "#334155", // slate
] as const;

const xml = (value: string) =>
  value.replace(/[<>&"']/g, ch => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);

function svgText(x: number, y: number, value: string, size = 13, color = LABEL, anchor = "start", weight = "normal") {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${xml(value)}</text>`;
}

function svgLine(x1: number, y1: number, x2: number, y2: number, stroke: string, dash?: string, width = 1) {
  return `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
}

function formatAxisNumber(value: number, suffix = ""): string {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 0 : abs >= 10 ? 1 : 2;
  return `${value.toFixed(digits)}${suffix}`;
}

function formatPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "N/A";
  const pct = value * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function paddedBounds(values: number[]): { min: number; max: number } {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;
  const pad = span > 0 ? span * 0.08 : Math.max(Math.abs(hi) * 0.1, 1);
  return { min: lo - pad, max: hi + pad };
}

export type MultiStockSeriesInput = {
  symbol: string;
  points: { date: string; value: number }[];
  totalReturn: number | null;
};

/** 渲染多股/ETF 归一化对比折线图 PNG（1200×640） */
export async function renderMultiStockComparePng(
  series: readonly MultiStockSeriesInput[],
  options: { title: string; subtitle: string; normalize: "base100" | "pct_return" },
): Promise<Buffer> {
  const valid = series.filter(s => s.points.length >= 2);
  if (!valid.length) throw new MarketError("DATA_UNAVAILABLE", "所选标的在指定区间没有足够的行情数据可绘图");

  const left = 64, right = 1090, top = 128, bottom = 548;
  const allMs = valid.flatMap(s => s.points.map(p => Date.parse(`${p.date}T00:00:00Z`)));
  const minMs = Math.min(...allMs);
  const maxMs = Math.max(...allMs);
  const spanMs = Math.max(DAY_MS, maxMs - minMs);

  const allVals = valid.flatMap(s => s.points.map(p => p.value));
  const baseline = options.normalize === "base100" ? 100 : 0;
  const { min, max } = paddedBounds([...allVals, baseline]);

  const xOf = (date: string) => left + ((Date.parse(`${date}T00:00:00Z`) - minMs) / spanMs) * (right - left);
  const yOf = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);

  const suffix = options.normalize === "pct_return" ? "%" : "";
  const yAxis = Array.from({ length: 6 }, (_, i) => {
    const val = min + ((max - min) * i) / 5;
    const py = yOf(val);
    return svgLine(left, py, right, py, GRID) + svgText(right + 12, py + 4, formatAxisNumber(val, suffix), 12, LABEL);
  }).join("");

  const baseLineY = yOf(baseline);
  const baseLineSvg = svgLine(left, baseLineY, right, baseLineY, "#94a3b8", "5 4", 1.2);

  const paths = valid.map((s, idx) => {
    const color = PALETTE[idx % PALETTE.length]!;
    const coords = s.points.map(p => `${xOf(p.date).toFixed(2)},${yOf(p.value).toFixed(2)}`).join(" ");
    return `<polyline fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" points="${coords}"/>`;
  }).join("");

  const legend = valid.map((s, idx) => {
    const color = PALETTE[idx % PALETTE.length]!;
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const lx = left + col * 255;
    const ly = 96 + row * 20;
    return `<rect x="${lx}" y="${ly - 9}" width="12" height="4" rx="2" fill="${color}"/>`
      + svgText(lx + 18, ly - 3, `${s.symbol}  ${formatPct(s.totalReturn)}`, 13, INK, "start", "600");
  }).join("");

  const tickCount = 6;
  const dateTicks = Array.from({ length: tickCount }, (_, i) => {
    const ms = minMs + (spanMs * i) / (tickCount - 1);
    const iso = new Date(ms).toISOString().slice(0, 10);
    const px = left + ((right - left) * i) / (tickCount - 1);
    return svgText(px, bottom + 24, iso, 12, LABEL, i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle");
  }).join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Arial, sans-serif">
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>
    ${svgText(left, 44, options.title, 24, INK, "start", "700")}
    ${svgText(left, 68, options.subtitle, 13, LABEL)}
    ${legend}
    ${yAxis}${baseLineSvg}${paths}
    ${svgLine(left, bottom, right, bottom, "#cbd5e1")}
    ${dateTicks}
    ${svgText(left, 616, "GekkoTech · Forward-adjusted US equity comparison (stored daily bars)", 12, LABEL)}
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export type DualAxisSeries = {
  label: string;
  unit: string;
  points: { date: string; value: number }[];
  inverted?: boolean;
};

/** 渲染个股指标 vs 宏观序列双轴叠加图 PNG（1200×640） */
export async function renderStockVsMacroDualAxisPng(
  leftSeries: DualAxisSeries,
  rightSeries: DualAxisSeries,
  options: { title: string; subtitle: string },
): Promise<Buffer> {
  if (leftSeries.points.length < 2 || rightSeries.points.length < 2) {
    throw new MarketError("DATA_UNAVAILABLE", "个股或宏观序列在指定区间不足 2 个有效点，无法绘制双轴对比图");
  }
  const left = 84, right = 1106, top = 122, bottom = 548;
  const leftColor = "#1d4ed8";
  const rightColor = "#d95f02";

  const allMs = [...leftSeries.points, ...rightSeries.points].map(p => Date.parse(`${p.date}T00:00:00Z`));
  const minMs = Math.min(...allMs);
  const maxMs = Math.max(...allMs);
  const spanMs = Math.max(DAY_MS, maxMs - minMs);

  const lBounds = paddedBounds(leftSeries.points.map(p => p.value));
  const rBounds = paddedBounds(rightSeries.points.map(p => p.value));

  const xOf = (date: string) => left + ((Date.parse(`${date}T00:00:00Z`) - minMs) / spanMs) * (right - left);
  const yLeft = (v: number) => bottom - ((v - lBounds.min) / (lBounds.max - lBounds.min)) * (bottom - top);
  const yRight = (v: number) => rightSeries.inverted
    ? top + ((v - rBounds.min) / (rBounds.max - rBounds.min)) * (bottom - top)
    : bottom - ((v - rBounds.min) / (rBounds.max - rBounds.min)) * (bottom - top);

  const gridAndAxes = Array.from({ length: 6 }, (_, i) => {
    const frac = i / 5;
    const py = bottom - frac * (bottom - top);
    const lVal = lBounds.min + (lBounds.max - lBounds.min) * frac;
    const rVal = rightSeries.inverted
      ? rBounds.max - (rBounds.max - rBounds.min) * frac
      : rBounds.min + (rBounds.max - rBounds.min) * frac;
    return svgLine(left, py, right, py, GRID)
      + svgText(left - 10, py + 4, formatAxisNumber(lVal), 12, leftColor, "end")
      + svgText(right + 10, py + 4, formatAxisNumber(rVal), 12, rightColor, "start");
  }).join("");

  const lCoords = leftSeries.points.map(p => `${xOf(p.date).toFixed(2)},${yLeft(p.value).toFixed(2)}`).join(" ");
  const rCoords = rightSeries.points.map(p => `${xOf(p.date).toFixed(2)},${yRight(p.value).toFixed(2)}`).join(" ");

  const lDots = leftSeries.points.length <= 40
    ? leftSeries.points.map(p => `<circle cx="${xOf(p.date).toFixed(2)}" cy="${yLeft(p.value).toFixed(2)}" r="3.2" fill="${leftColor}"/>`).join("")
    : "";
  const rDots = rightSeries.points.length <= 40
    ? rightSeries.points.map(p => `<circle cx="${xOf(p.date).toFixed(2)}" cy="${yRight(p.value).toFixed(2)}" r="3.2" fill="${rightColor}"/>`).join("")
    : "";

  const leftLatest = leftSeries.points.at(-1)!;
  const rightLatest = rightSeries.points.at(-1)!;
  const legendSvg =
    `<rect x="${left}" y="89" width="14" height="4" rx="2" fill="${leftColor}"/>`
    + svgText(left + 20, 95, `Left: ${leftSeries.label} (${leftSeries.unit}) · latest ${formatAxisNumber(leftLatest.value)}`, 13, leftColor, "start", "600")
    + `<rect x="${left + 520}" y="89" width="14" height="4" rx="2" fill="${rightColor}"/>`
    + svgText(left + 540, 95, `Right: ${rightSeries.label} (${rightSeries.unit}${rightSeries.inverted ? ", Inverted" : ""}) · latest ${formatAxisNumber(rightLatest.value)}`, 13, rightColor, "start", "600");

  const tickCount = 6;
  const dateTicks = Array.from({ length: tickCount }, (_, i) => {
    const ms = minMs + (spanMs * i) / (tickCount - 1);
    const iso = new Date(ms).toISOString().slice(0, 10);
    const px = left + ((right - left) * i) / (tickCount - 1);
    return svgText(px, bottom + 24, iso, 12, LABEL, i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle");
  }).join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Arial, sans-serif">
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>
    ${svgText(left, 44, options.title, 24, INK, "start", "700")}
    ${svgText(left, 68, options.subtitle, 13, LABEL)}
    ${legendSvg}
    ${gridAndAxes}
    <polyline fill="none" stroke="${leftColor}" stroke-width="2.4" stroke-linejoin="round" points="${lCoords}"/>
    <polyline fill="none" stroke="${rightColor}" stroke-width="2.2" stroke-linejoin="round" points="${rCoords}"/>
    ${lDots}${rDots}
    ${svgLine(left, bottom, right, bottom, "#cbd5e1")}
    ${dateTicks}
    ${svgText(left, 616, "GekkoTech · Stock vs Macro Dual-Axis Analysis", 12, LABEL)}
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// ──────────────────────── MCP Schema & Execution Handler ────────────────────────

const symbolField = z.string().trim().max(24).refine(v => normalizeUsTicker(v) !== null, "美股或 ETF 代码无效");

export const researchChartInput = z.object({
  chartType: z.enum(["multi_stock_compare", "stock_vs_macro"])
    .describe("multi_stock_compare：多只美股/ETF 归一化对比图；stock_vs_macro：个股指标 vs 宏观序列双轴叠加图。"),
  symbols: z.array(symbolField).min(2).max(8).optional()
    .describe("chartType=multi_stock_compare 必填：2–8 只美股或精选 ETF 代码（如 [\"DHI\",\"LEN\",\"PHM\",\"ITB\",\"SPY\"]）。"),
  normalize: z.enum(["base100", "pct_return"]).default("base100")
    .describe("multi_stock_compare 归一化方式：base100（起点=100，默认）或 pct_return（累计收益率%）。"),
  interval: z.enum(["1d", "1w"]).default("1d"),
  symbol: symbolField.optional()
    .describe("chartType=stock_vs_macro 必填：目标美股或 ETF 代码（如 DHI、ITB）。"),
  stockMetric: z.enum(["price", "grossMargin", "revenueYoY", "pe"]).default("price")
    .describe("stock_vs_macro 左轴个股指标：price（前复权收盘价，默认）、grossMargin（单季毛利率%）、revenueYoY（营收同比%）、pe（季末 TTM PE）。"),
  macroIndicatorId: indicatorId.optional()
    .describe("chartType=stock_vs_macro 必填：右轴宏观指标 ID（如 fred:MORTGAGE30US、fred:DGS10）。"),
  macroResample: macroResampleSchema,
  invertMacroAxis: z.boolean().default(false)
    .describe("stock_vs_macro 是否反转右轴（例如将 30Y 房贷利率倒置与建筑商股价叠加）。"),
  startDate: day,
  endDate: day,
  title: z.string().trim().min(1).max(120).optional(),
}).strict().superRefine((p, ctx) => {
  if (p.startDate > p.endDate) {
    ctx.addIssue({ code: "custom", message: "起止日期必须按时间升序" });
  }
  if (p.chartType === "multi_stock_compare" && (!p.symbols || p.symbols.length < 2)) {
    ctx.addIssue({ code: "custom", message: "multi_stock_compare 需要至少 2 只标的（symbols）" });
  }
  if (p.chartType === "stock_vs_macro") {
    if (!p.symbol) ctx.addIssue({ code: "custom", message: "stock_vs_macro 需要提供 symbol" });
    if (!p.macroIndicatorId) ctx.addIssue({ code: "custom", message: "stock_vs_macro 需要提供 macroIndicatorId" });
  }
});

export type ResearchChartInput = z.output<typeof researchChartInput>;

function safeArtifactStem(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 16);
  return cleaned || "CHART";
}

function sampleWeeklyLast(bars: readonly AdjustedBar[]): AdjustedBar[] {
  const byWeek = new Map<string, AdjustedBar>();
  for (const bar of bars) {
    const d = new Date(bar.time * 1000);
    const dow = d.getUTCDay() || 7; // Mon=1 .. Sun=7
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (dow - 1)));
    byWeek.set(monday.toISOString().slice(0, 10), bar);
  }
  return [...byWeek.values()];
}

function nearestBarAtOrBefore(bars: readonly RawDailyBar[], isoDate: string, maxLagDays = 10): RawDailyBar | null {
  const targetSec = Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 1000);
  let lo = 0, hi = bars.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.time <= targetSec) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (best < 0) return null;
  const bar = bars[best]!;
  return targetSec - bar.time <= maxLagDays * 86400 ? bar : null;
}

export function prepareResearchChart(input: ResearchChartInput) {
  const days = (Date.parse(input.endDate) - Date.parse(input.startDate)) / DAY_MS;
  if (days < 0) throw new MarketError("INVALID_INPUT", "图表起止日期必须按时间升序");

  const cost = input.chartType === "multi_stock_compare"
    ? 6 + (input.symbols?.length ?? 2)
    : 8;

  return {
    cost,
    run: async ({ adminExempt = false }: { adminExempt?: boolean } = {}) => {
      const maxDays = input.chartType === "multi_stock_compare" ? 10 * 366 : 15 * 366;
      if (!adminExempt && days > maxDays) {
        throw new MarketError("INVALID_INPUT", `Pro 用户该图表区间不能超过 ${Math.round(maxDays / 366)} 年`);
      }

      if (input.chartType === "multi_stock_compare") {
        const symbols = [...new Set((input.symbols ?? []).map(s => normalizeUsTicker(s)!))];
        if (symbols.length < 2) throw new MarketError("INVALID_INPUT", "多股对比至少需要 2 只不同的标的");

        if (process.env.NODE_ENV !== "test") {
          await ensureDailyBars(symbols, { concurrency: 4, budgetMs: 2_500 }).catch(() => ({ missing: [] as string[] }));
        }
        const { bars: barMap, splits: splitsBySym } = await getRawDailyBarWindowsDbOnly({
          symbols,
          from: new Date(`${input.startDate}T00:00:00Z`),
          to: new Date(`${input.endDate}T00:00:00Z`),
        });

        const seriesList: MultiStockSeriesInput[] = [];
        const seriesSummary: {
          symbol: string;
          startDate: string | null;
          endDate: string | null;
          totalReturn: number | null;
          pointCount: number;
        }[] = [];

        for (const sym of symbols) {
          const raw = barMap.get(sym) ?? [];
          const adjusted = adjustDailyBars(raw, splitsBySym.get(sym) ?? [], "forward");
          const sampled = input.interval === "1w" ? sampleWeeklyLast(adjusted) : adjusted;
          const valid = sampled.filter(b => Number.isFinite(b.close) && b.close > 0);
          if (valid.length < 2) {
            seriesSummary.push({ symbol: sym, startDate: null, endDate: null, totalReturn: null, pointCount: valid.length });
            continue;
          }
          const base = valid[0]!.close;
          const points = valid.map(b => ({
            date: new Date(b.time * 1000).toISOString().slice(0, 10),
            value: input.normalize === "base100" ? (b.close / base) * 100 : ((b.close / base) - 1) * 100,
          }));
          const totalReturn = valid.at(-1)!.close / base - 1;
          seriesList.push({ symbol: sym, points, totalReturn });
          seriesSummary.push({
            symbol: sym,
            startDate: points[0]!.date,
            endDate: points.at(-1)!.date,
            totalReturn,
            pointCount: points.length,
          });
        }

        const title = input.title ?? `${symbols.slice(0, 5).join(" vs ")}${symbols.length > 5 ? " ..." : ""} (${input.normalize === "base100" ? "Rebased = 100" : "Cumulative Return %"})`;
        const subtitle = `${input.startDate} to ${input.endDate} · Forward adjusted · ${input.interval === "1w" ? "Weekly" : "Daily"}`;
        const image = await renderMultiStockComparePng(seriesList, { title, subtitle, normalize: input.normalize });
        const artifact = await saveStockChartImage(safeArtifactStem(`CMP-${symbols[0]}`), image);
        return {
          chartType: input.chartType,
          symbols,
          startDate: input.startDate,
          endDate: input.endDate,
          normalize: input.normalize,
          seriesSummary,
          ...artifact,
          image,
          websiteUrl: absoluteUrl(`/markets?symbol=${encodeURIComponent(symbols[0]!)}`),
        };
      }

      // chartType === "stock_vs_macro"
      const symbol = normalizeUsTicker(input.symbol ?? "")!;
      const macroId = input.macroIndicatorId!;
      const macroQuery = await queryMarketData(
        {
          indicatorIds: [macroId],
          startDate: input.startDate,
          endDate: input.endDate,
          resample: input.macroResample,
          ...(adminExempt ? {} : { maxPoints: 1000 }),
        },
        { alignDates: false, unrestricted: adminExempt, ...(adminExempt ? {} : { maxPointsOverride: 5000 }) },
      );
      const macroSeries = macroQuery.series[0]!;
      const macroPoints = macroSeries.points
        .filter((p): p is typeof p & { value: number } => p.value != null && Number.isFinite(p.value))
        .map(p => ({ date: p.date, value: p.value }));

      let leftPoints: { date: string; value: number }[] = [];
      let leftLabel = `${symbol} Price`;
      let leftUnit = "USD";

      if (input.stockMetric === "price") {
        if (process.env.NODE_ENV !== "test") {
          await ensureDailyBars([symbol], { concurrency: 2, budgetMs: 2_500 }).catch(() => ({ missing: [] as string[] }));
        }
        const { bars: barMap, splits: splitMap } = await getRawDailyBarWindowsDbOnly({
          symbols: [symbol],
          from: new Date(`${input.startDate}T00:00:00Z`),
          to: new Date(`${input.endDate}T00:00:00Z`),
        });
        const adjusted = adjustDailyBars(
          barMap.get(symbol) ?? [],
          splitMap.get(symbol) ?? [],
          "forward",
        );
        const sampled = days > 4 * 366 ? sampleWeeklyLast(adjusted) : adjusted;
        leftPoints = sampled
          .filter(b => Number.isFinite(b.close) && b.close > 0)
          .map(b => ({ date: new Date(b.time * 1000).toISOString().slice(0, 10), value: b.close }));
        const etf = getCuratedEtf(symbol);
        leftLabel = `${symbol}${etf ? " ETF" : ""} Price`;
        leftUnit = "USD";
      } else {
        const lookbackStart = new Date(Date.parse(input.startDate) - 420 * DAY_MS).toISOString().slice(0, 10);
        const { quarters } = await loadResearchQuarters(symbol, lookbackStart, input.endDate);
        if (input.stockMetric === "grossMargin") {
          leftLabel = `${symbol} Gross Margin`;
          leftUnit = "%";
          leftPoints = quarters
            .filter(q => q.fiscalDate >= input.startDate)
            .flatMap(q => {
              const gm = resolveQuarterlyGrossMargin(q)?.value;
              return gm != null && Number.isFinite(gm) ? [{ date: q.fiscalDate, value: gm * 100 }] : [];
            });
        } else if (input.stockMetric === "revenueYoY") {
          leftLabel = `${symbol} Revenue YoY`;
          leftUnit = "%";
          leftPoints = quarters
            .filter(q => q.fiscalDate >= input.startDate)
            .flatMap(q =>
              q.revenueYoY != null && Number.isFinite(q.revenueYoY)
                ? [{ date: q.fiscalDate, value: q.revenueYoY * 100 }]
                : [],
            );
        } else {
          // pe
          leftLabel = `${symbol} TTM P/E`;
          leftUnit = "x";
          const barFrom = new Date(Date.parse(lookbackStart) - 14 * DAY_MS);
          const { bars: barMap, splits: splitMap } = await getRawDailyBarWindowsDbOnly({
            symbols: [symbol],
            from: barFrom,
            to: new Date(`${input.endDate}T00:00:00Z`),
          });
          const bars = barMap.get(symbol) ?? [];
          const splits = splitMap.get(symbol) ?? [];
          for (let i = 3; i < quarters.length; i++) {
            const q = quarters[i]!;
            if (q.fiscalDate < input.startDate) continue;
            const bar = nearestBarAtOrBefore(bars, q.fiscalDate);
            const sharesRes = resolveValuationSharesFromHistory(quarters.slice(0, i + 1));
            const ttm = computeTtm(quarters.slice(i - 3, i + 1));
            if (bar && bar.close > 0 && sharesRes.shares != null && !sharesRes.anomaly && ttm?.netIncome && ttm.netIncome > 0) {
              const factor = splits.reduce((acc, s) => (s.exDate > q.fiscalDate ? acc * s.ratio : acc), 1);
              const pe = (bar.close * sharesRes.shares * factor) / ttm.netIncome;
              if (Number.isFinite(pe) && pe > 0) leftPoints.push({ date: q.fiscalDate, value: pe });
            }
          }
        }
      }

      const macroLabel = macroSeries.indicator.nameEn ?? macroSeries.indicator.name;
      const macroUnit = macroSeries.indicator.unit ?? "";
      const title = input.title ?? `${leftLabel} vs ${macroLabel}`;
      const subtitle = `${input.startDate} to ${input.endDate} · Dual-axis overlay${input.invertMacroAxis ? " (macro axis inverted)" : ""}`;
      const image = await renderStockVsMacroDualAxisPng(
        { label: leftLabel, unit: leftUnit, points: leftPoints },
        { label: macroLabel, unit: macroUnit, points: macroPoints, inverted: input.invertMacroAxis },
        { title, subtitle },
      );
      const artifact = await saveStockChartImage(safeArtifactStem(`${symbol}-MAC`), image);
      return {
        chartType: input.chartType,
        symbol,
        stockMetric: input.stockMetric,
        macroIndicator: {
          indicatorId: macroSeries.indicator.indicatorId,
          catalogKey: macroSeries.indicator.catalogKey,
          name: macroSeries.indicator.name,
          unit: macroSeries.indicator.unit,
          frequency: macroSeries.indicator.frequency,
        },
        invertMacroAxis: input.invertMacroAxis,
        stockPointCount: leftPoints.length,
        macroPointCount: macroPoints.length,
        ...artifact,
        image,
        websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(symbol)}`),
      };
    },
  };
}
