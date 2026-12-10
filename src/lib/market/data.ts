import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import { prisma } from "@/lib/prisma";
import { describeIndicator, resolveIndicator } from "./indicators";
import {
  MACRO_PRO_MAX_INDICATORS,
  MACRO_PRO_MAX_TOTAL_POINTS,
  MACRO_PRO_MAX_YEARS,
  MarketError,
  queryMarketAdminSchema,
  queryMarketSchema,
  validateResampleFrequency,
  type MacroResample,
  type MacroResampleTargetFrequency,
  type QueryMarketInput,
} from "./schema";

export type MarketPoint = {
  date: string;
  value: number | null;
  unit: string | null;
  missing: boolean;
  publishedAt: string | null;
  availableAt: string | null;
  lastUpdatedAt: string | null;
  revised: boolean | null;
  revisionCoverage: string;
  obsCount?: number;
};
export type MarketSeries = Awaited<ReturnType<typeof readMarketSeries>>;
export type QueryMarketOptions = {
  alignDates?: boolean;
  unrestricted?: boolean;
  maxPointsOverride?: number;
  maxYearsOverride?: number;
};

const dayMs = 86_400_000;
const PRO_VINTAGE_LIMIT = 20_000;
const PRO_RESAMPLE_RAW_LIMIT = 50_000;
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

const BUCKET_DATE_POLICY: Record<MacroResampleTargetFrequency, string> = {
  weekly: "iso_week_friday",
  monthly: "month_start",
  quarterly: "quarter_start",
  annual: "year_start",
};

/**
 * 将 YYYY-MM-DD 归入目标降频桶的 canonical YYYY-MM-DD 标签：
 * - weekly: ISO 周五（Mon..Sun 同周均落到该周周五，周四房贷利率与周内美债自动对齐）
 * - monthly: YYYY-MM-01（月初锚点）
 * - quarterly: YYYY-01/04/07/10-01（季初锚点）
 * - annual: YYYY-01-01（年初锚点）
 */
export function resampleBucketDate(dateStr: string, targetFreq: MacroResampleTargetFrequency): string {
  if (targetFreq === "monthly") return `${dateStr.slice(0, 7)}-01`;
  if (targetFreq === "annual") return `${dateStr.slice(0, 4)}-01-01`;
  if (targetFreq === "quarterly") {
    const month = Number(dateStr.slice(5, 7));
    const qStart = Math.floor((month - 1) / 3) * 3 + 1;
    return `${dateStr.slice(0, 4)}-${String(qStart).padStart(2, "0")}-01`;
  }
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  const offsetFromMon = (new Date(ms).getUTCDay() + 6) % 7;
  return new Date(ms + (4 - offsetFromMon) * dayMs).toISOString().slice(0, 10);
}

const cache = createBoundedCache<MarketSeries>({
  name: "market-mcp:series",
  maxEntries: 100,
  ttlMs: 30_000,
  maxBytes: 16 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});

type ReadSeriesInput = Omit<QueryMarketInput, "maxPoints"> & {
  maxPoints: number | null;
  unrestricted: boolean;
};

async function applyLocalStatementTimeout(tx: { $executeRaw: Prisma.TransactionClient["$executeRaw"] }, unrestricted: boolean) {
  if (unrestricted) {
    await tx.$executeRaw`SET LOCAL statement_timeout = '60000'`;
  } else {
    await tx.$executeRaw`SET LOCAL statement_timeout = '12000'`;
  }
}

// No upstream requests: this reader uses the same Instrument/MacroObservation tables as the website.
export async function readMarketSeries(
  input: ReturnType<typeof queryMarketSchema.parse> | ReadSeriesInput,
  requestedId: string,
) {
  const unrestricted = "unrestricted" in input ? input.unrestricted : false;
  const maxPoints: number | null = input.maxPoints ?? null;
  const resample: MacroResample = input.resample ?? "none";

  const row = await resolveIndicator(requestedId), indicator = describeIndicator(row);
  if (input.frequency !== "native" && input.frequency !== indicator.frequency) {
    throw new MarketError("FREQUENCY_MISMATCH", `指标 ${indicator.name} 原生频率为 ${indicator.frequency}，请求频率不能静默转换`);
  }
  const resampleSpec = validateResampleFrequency(indicator.frequency, resample, indicator.name);

  const start = new Date(input.startDate), end = new Date(input.endDate);
  const txTimeout = unrestricted ? 65_000 : 15_000;
  const vintageSelect = { obsDate: true, value: true, availableAt: true, realtimeStart: true, source: true, isInitialRelease: true } as const;
  // Legacy Census workbooks contained zero placeholders for future periods.
  // Preserve their ledger entries but exclude them from visible vintages.
  const vintageValidity: Prisma.MacroObservationVintageWhereInput = row.code.startsWith("census_us_trade_")
    ? { NOT: { source: "us_census_ft900_seed", value: 0, availableAt: { lt: prisma.macroObservationVintage.fields.obsDate } } }
    : {};
  type VintageRow = { obsDate: Date; value: number; availableAt: Date; realtimeStart: Date | null; source: string; isInitialRelease: boolean };

  if (resampleSpec) {
    // 显式降频：先按完整时间区间读取原始观测并分桶，再按桶分页与截断
    let lowerDate = start;
    let useStrictGt = false;
    if (input.cursor) {
      if (resampleSpec.targetFreq === "weekly") {
        // 周桶按 ISO 周五对齐，向前多留 7 天避免把首个未翻页周切碎
        const cursorBuffer = new Date(Date.parse(input.cursor) - 7 * dayMs);
        if (cursorBuffer > lowerDate) lowerDate = cursorBuffer;
      } else {
        const cursorDate = new Date(input.cursor);
        if (cursorDate >= lowerDate) {
          lowerDate = cursorDate;
          useStrictGt = true;
        }
      }
    }
    const rawObsDate: Prisma.DateTimeFilter = useStrictGt
      ? { gt: lowerDate, lte: end }
      : { gte: lowerDate, lte: end };
    const rawTake = unrestricted ? undefined : PRO_RESAMPLE_RAW_LIMIT + 1;

    const [rawRows, cutoffVintages] = await prisma.$transaction(async tx => {
      await applyLocalStatementTimeout(tx, unrestricted);
      if (input.dataCutoff) {
        const vintages = await tx.macroObservationVintage.findMany({
          where: { ...vintageValidity, instrumentId: row.id, obsDate: rawObsDate, availableAt: { lte: new Date(input.dataCutoff) } },
          orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
          ...(rawTake != null ? { take: rawTake } : {}),
          select: vintageSelect,
        });
        return [[] as { obsDate: Date; value: number }[], vintages] as const;
      }
      const rows = await tx.macroObservation.findMany({
        where: { instrumentId: row.id, obsDate: rawObsDate },
        orderBy: { obsDate: "asc" },
        ...(rawTake != null ? { take: rawTake } : {}),
        select: { obsDate: true, value: true },
      });
      return [rows, [] as VintageRow[]] as const;
    }, { isolationLevel: "RepeatableRead", timeout: txTimeout, maxWait: 3000 });

    if (!unrestricted && (rawRows.length > PRO_RESAMPLE_RAW_LIMIT || cutoffVintages.length > PRO_RESAMPLE_RAW_LIMIT)) {
      throw new MarketError("RANGE_TOO_LARGE", "降频原始观测过多，请缩短查询区间");
    }

    const byDateCutoff = new Map<string, VintageRow[]>();
    if (input.dataCutoff) {
      for (const v of cutoffVintages) {
        const d = dateOnly(v.obsDate);
        const group = byDateCutoff.get(d) ?? [];
        group.push(v);
        byDateCutoff.set(d, group);
      }
    }

    const sourceObs: { date: string; value: number }[] = input.dataCutoff
      ? [...byDateCutoff.entries()]
          .map(([date, v]) => ({ date, value: v.at(-1)!.value }))
          .filter(x => Number.isFinite(x.value))
          .sort((a, b) => a.date.localeCompare(b.date))
      : rawRows
          .map(r => ({ date: dateOnly(r.obsDate), value: r.value }))
          .filter(x => Number.isFinite(x.value));

    const bucketMap = new Map<string, { date: string; obs: { date: string; value: number }[] }>();
    for (const obs of sourceObs) {
      const bucketDate = resampleBucketDate(obs.date, resampleSpec.targetFreq);
      if (input.cursor && bucketDate <= input.cursor) continue;
      let bucket = bucketMap.get(bucketDate);
      if (!bucket) {
        bucket = { date: bucketDate, obs: [] };
        bucketMap.set(bucketDate, bucket);
      }
      bucket.obs.push(obs);
    }

    const allBuckets = [...bucketMap.values()].sort((a, b) => a.date.localeCompare(b.date));
    const truncated = maxPoints != null && allBuckets.length > maxPoints;
    const pageBuckets = maxPoints != null ? allBuckets.slice(0, maxPoints) : allBuckets;

    let byDateVintages = byDateCutoff;
    let vintagesOverflowed = false;
    if (!input.dataCutoff && pageBuckets.length > 0) {
      const firstNative = pageBuckets[0]!.obs[0]!.date;
      const lastNative = pageBuckets.at(-1)!.obs.at(-1)!.date;
      const pageVintages = await prisma.$transaction(async tx => {
        await applyLocalStatementTimeout(tx, unrestricted);
        return tx.macroObservationVintage.findMany({
          where: { ...vintageValidity, instrumentId: row.id, obsDate: { gte: new Date(firstNative), lte: new Date(lastNative) } },
          orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
          ...(rawTake != null ? { take: rawTake } : {}),
          select: vintageSelect,
        });
      }, { isolationLevel: "RepeatableRead", timeout: txTimeout, maxWait: 3000 });
      if (!unrestricted && pageVintages.length > PRO_RESAMPLE_RAW_LIMIT) {
        vintagesOverflowed = true;
      } else {
        byDateVintages = new Map<string, VintageRow[]>();
        for (const v of pageVintages) {
          const d = dateOnly(v.obsDate);
          const group = byDateVintages.get(d) ?? [];
          group.push(v);
          byDateVintages.set(d, group);
        }
      }
    }

    const points: MarketPoint[] = pageBuckets.map(bucket => {
      const values = bucket.obs.map(x => x.value);
      const aggregated = resampleSpec.method === "last"
        ? values.at(-1)!
        : values.reduce((sum, v) => sum + v, 0) / values.length;
      let latestAvailable: string | null = null;
      let anyMatched = false;
      let anyRevised = false;
      if (!vintagesOverflowed) {
        for (const item of bucket.obs) {
          const v = byDateVintages.get(item.date) ?? [];
          const last = v.at(-1);
          if (last && last.value === item.value) {
            anyMatched = true;
            const iso = last.availableAt.toISOString();
            if (!latestAvailable || iso > latestAvailable) latestAvailable = iso;
            if (v.length > 1 && new Set(v.map(x => x.value)).size > 1) anyRevised = true;
          }
        }
      }
      return {
        date: bucket.date,
        value: Number.isFinite(aggregated) ? aggregated : null,
        unit: indicator.unit,
        missing: !Number.isFinite(aggregated),
        publishedAt: null,
        availableAt: latestAvailable,
        lastUpdatedAt: latestAvailable,
        revised: anyRevised ? true : null,
        revisionCoverage: anyMatched ? "captured_versions_only_not_complete_release_history" : "unknown",
        obsCount: bucket.obs.length,
      };
    });

    return {
      indicator,
      points,
      timezone: "UTC (date labels only; not publication timestamps)",
      query: { startDate: input.startDate, endDate: input.endDate, dataCutoff: input.dataCutoff ?? null, resample },
      coverage: {
        from: points[0]?.date ?? null,
        to: points.at(-1)?.date ?? null,
        count: points.length,
        truncated,
        nextCursor: truncated ? points.at(-1)?.date ?? null : null,
      },
      transformations: {
        adjusted: false,
        converted: false,
        interpolated: false,
        resampled: true,
        resample,
        targetFrequency: resampleSpec.targetFreq,
        resampleMethod: resampleSpec.method,
        bucketDatePolicy: BUCKET_DATE_POLICY[resampleSpec.targetFreq],
      },
      missingValuePolicy: "显式降频仅聚合桶内实际有效观测，不插值补点；联合比较按桶日期并集标记缺失；历史截止模式不回退最新值",
      revisionFingerprint: createHash("sha256").update(JSON.stringify(points)).digest("hex"),
    };
  }

  // 原生频率读取（resample === "none"）
  const obsDate: Prisma.DateTimeFilter = { gte: start, lte: end, ...(input.cursor ? { gt: new Date(input.cursor) } : {}) };
  const obsTake = maxPoints != null ? maxPoints + 1 : undefined;
  const vintageTake = unrestricted ? undefined : PRO_VINTAGE_LIMIT + 1;

  const [current, versions] = await prisma.$transaction(async tx => {
    await applyLocalStatementTimeout(tx, unrestricted);
    if (input.dataCutoff) {
      return Promise.all([
        tx.macroObservation.findMany({
          where: { instrumentId: row.id, obsDate },
          orderBy: { obsDate: "asc" },
          ...(obsTake != null ? { take: obsTake } : {}),
          select: { obsDate: true, value: true },
        }),
        tx.macroObservationVintage.findMany({
          where: { ...vintageValidity, instrumentId: row.id, obsDate, availableAt: { lte: new Date(input.dataCutoff) } },
          orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
          ...(vintageTake != null ? { take: vintageTake } : {}),
          select: vintageSelect,
        }),
      ]);
    }
    const pageRows = await tx.macroObservation.findMany({
      where: { instrumentId: row.id, obsDate },
      orderBy: { obsDate: "asc" },
      ...(obsTake != null ? { take: obsTake } : {}),
      select: { obsDate: true, value: true },
    });
    if (pageRows.length === 0) {
      const emptyVintages: VintageRow[] = [];
      return [pageRows, emptyVintages] as [typeof pageRows, typeof emptyVintages];
    }
    const pageSlice = maxPoints != null ? pageRows.slice(0, maxPoints) : pageRows;
    const pageVintages = await tx.macroObservationVintage.findMany({
      where: { ...vintageValidity, instrumentId: row.id, obsDate: { gte: pageSlice[0]!.obsDate, lte: pageSlice.at(-1)!.obsDate } },
      orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
      ...(vintageTake != null ? { take: vintageTake } : {}),
      select: vintageSelect,
    });
    return [pageRows, pageVintages] as [typeof pageRows, typeof pageVintages];
  }, { isolationLevel: "RepeatableRead", timeout: txTimeout, maxWait: 3000 });

  if (!unrestricted && versions.length > PRO_VINTAGE_LIMIT) {
    throw new MarketError("RANGE_TOO_LARGE", "版本数据过多，请缩短查询区间");
  }
  const byDate = new Map<string, typeof versions>();
  for (const v of versions) { const d = dateOnly(v.obsDate); const group = byDate.get(d) ?? []; group.push(v); byDate.set(d, group); }
  const selected = input.dataCutoff ? [...byDate].map(([date, v]) => ({ obsDate: new Date(date), value: v.at(-1)!.value })) : current;
  const truncated = maxPoints != null && selected.length > maxPoints;
  const sliced = maxPoints != null ? selected.slice(0, maxPoints) : selected;
  const points: MarketPoint[] = sliced.map(point => {
    const date = dateOnly(point.obsDate), v = byDate.get(date) ?? [], last = v.at(-1), matches = last?.value === point.value;
    const officialInitial = v.find(x => x.source === "alfred" && x.isInitialRelease);
    return {
      date,
      value: Number.isFinite(point.value) ? point.value : null,
      unit: indicator.unit,
      missing: !Number.isFinite(point.value),
      // ALFRED proves a release date, not a midnight publication timestamp.
      publishedAt: officialInitial?.realtimeStart ? dateOnly(officialInitial.realtimeStart) : null,
      availableAt: matches ? last!.availableAt.toISOString() : null,
      lastUpdatedAt: matches ? last!.availableAt.toISOString() : null,
      revised: matches && v.length > 1 && new Set(v.map(x => x.value)).size > 1 ? true : officialInitial && matches ? false : null,
      revisionCoverage: matches ? "captured_versions_only_not_complete_release_history" : "unknown",
    };
  });
  return {
    indicator,
    points,
    timezone: "UTC (date labels only; not publication timestamps)",
    query: { startDate: input.startDate, endDate: input.endDate, dataCutoff: input.dataCutoff ?? null, resample },
    coverage: {
      from: points[0]?.date ?? null,
      to: points.at(-1)?.date ?? null,
      count: points.length,
      truncated,
      nextCursor: truncated ? points.at(-1)?.date ?? null : null,
    },
    transformations: { adjusted: false, converted: false, interpolated: false, resampled: false },
    missingValuePolicy: "未发布/缺失日期不补点；联合比较按日期并集标记缺失，计算只使用同日有效值；历史截止模式不回退最新值",
    revisionFingerprint: createHash("sha256").update(JSON.stringify(points)).digest("hex"),
  };
}

async function cachedRead(p: ReadSeriesInput, id: string) {
  const key = JSON.stringify([p, id]), hit = cache.get(key);
  if (hit) return hit;
  const result = await readMarketSeries(p, id);
  cache.set(key, result);
  return result;
}

export async function queryMarketData(raw: unknown, options?: QueryMarketOptions) {
  const unrestricted = Boolean(options?.unrestricted);
  let p: QueryMarketInput;
  let effectiveMaxPoints: number | null;
  let maxTotalPoints: number | null;

  if (unrestricted) {
    p = queryMarketAdminSchema.parse(raw);
    effectiveMaxPoints = options?.maxPointsOverride ?? p.maxPoints ?? null;
    maxTotalPoints = null;
  } else if (options?.maxPointsOverride != null || options?.maxYearsOverride != null) {
    p = queryMarketAdminSchema.parse(raw);
    if (p.indicatorIds.length > MACRO_PRO_MAX_INDICATORS) {
      throw new MarketError("INVALID_INPUT", `单次查询指标数不能超过 ${MACRO_PRO_MAX_INDICATORS} 个`);
    }
    const maxYears = options.maxYearsOverride ?? MACRO_PRO_MAX_YEARS;
    if (Date.parse(p.endDate) - Date.parse(p.startDate) > 366 * dayMs * maxYears) {
      throw new MarketError("INVALID_INPUT", `区间必须按时间升序且不超过${maxYears}年`);
    }
    const idCount = new Set(p.indicatorIds).size;
    if (options.maxPointsOverride != null) {
      effectiveMaxPoints = options.maxPointsOverride;
      maxTotalPoints = options.maxPointsOverride * idCount;
    } else {
      const requestedMax = Math.min(p.maxPoints ?? 500, 1000);
      effectiveMaxPoints = Math.min(requestedMax, Math.floor(MACRO_PRO_MAX_TOTAL_POINTS / idCount));
      maxTotalPoints = MACRO_PRO_MAX_TOTAL_POINTS;
    }
  } else {
    const parsed = queryMarketSchema.parse(raw);
    p = parsed;
    const idCount = new Set(parsed.indicatorIds).size;
    effectiveMaxPoints = Math.min(parsed.maxPoints, Math.floor(MACRO_PRO_MAX_TOTAL_POINTS / idCount));
    maxTotalPoints = MACRO_PRO_MAX_TOTAL_POINTS;
  }

  const ids = [...new Set(p.indicatorIds)];
  const readInput: ReadSeriesInput = {
    indicatorIds: ids,
    startDate: p.startDate,
    endDate: p.endDate,
    frequency: p.frequency,
    resample: p.resample,
    cursor: p.cursor,
    dataCutoff: p.dataCutoff,
    maxPoints: effectiveMaxPoints,
    unrestricted,
  };
  const series = await Promise.all(ids.map(id => cachedRead(readInput, id)));
  // A common date cursor must not skip a slower series' unseen points.
  const pages = series.filter(s => s.coverage.truncated);
  const allDates = [...new Set(series.flatMap(s => s.points.map(pt => pt.date)))].sort();
  const cutoffs = [
    ...pages.map(s => s.coverage.to!),
    ...(effectiveMaxPoints != null && allDates.length > effectiveMaxPoints ? [allDates[effectiveMaxPoints - 1]!] : []),
  ];
  const nextCursor = cutoffs.length ? cutoffs.sort()[0]! : null;
  const dates = allDates.filter(date => !nextCursor || date <= nextCursor);
  return {
    series: series.map(s => {
      const nativePoints = s.points.filter(point => !nextCursor || point.date <= nextCursor);
      const nativeByDate = new Map(nativePoints.map(pt => [pt.date, pt]));
      const points = options?.alignDates === false
        ? nativePoints
        : dates.map(date => nativeByDate.get(date) ?? {
            date,
            value: null,
            unit: s.indicator.unit,
            missing: true,
            publishedAt: null,
            availableAt: null,
            lastUpdatedAt: null,
            revised: null,
            revisionCoverage: "unknown",
          });
      return {
        ...s,
        points,
        coverage: {
          from: nativePoints[0]?.date ?? null,
          to: nativePoints.at(-1)?.date ?? null,
          count: nativePoints.length,
          truncated: Boolean(nextCursor),
          nextCursor,
        },
        revisionFingerprint: createHash("sha256").update(JSON.stringify(points)).digest("hex"),
      };
    }),
    nextCursor,
    truncated: Boolean(nextCursor),
    effectiveMaxPoints,
    maxTotalPoints,
    asOfRequested: p.dataCutoff ?? null,
    retrievedAt: new Date().toISOString(),
  };
}
