import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { checkFeatureAccess } from "@/lib/access/featureAccess";
import { MARKET_ADVANCED_OVERLAYS_FEATURE_ID } from "@/lib/access/featureCatalog";
import { DEFAULT_LAG_DAYS, periodEnd, resolveLagDays } from "@/lib/data/macroAsOf";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDayStrict(raw: string): Date | null {
  const s = raw.slice(0, 10);
  if (!ISO_DAY_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return d;
}

/**
 * GET /api/data/macro-observations?instrumentId=&from=&to=&limit=
 * 读取 mds.MacroObservation。instrumentId 为 Instrument.id（UUID）。
 */
export async function GET(request: NextRequest) {
  try {
    const url = new URL(request.url);
    const instrumentId = url.searchParams.get("instrumentId")?.trim();
    if (!instrumentId) {
      return NextResponse.json({ error: "缺少 instrumentId" }, { status: 400 });
    }

    const includeAvailability = url.searchParams.get("timing") === "available";
    if (includeAvailability && !(await checkFeatureAccess(MARKET_ADVANCED_OVERLAYS_FEATURE_ID)).allowed) {
      return NextResponse.json({ error: "当前账号无法使用高级行情叠加" }, { status: 403 });
    }
    if (!UUID_RE.test(instrumentId)) {
      return NextResponse.json({ error: "未找到标的" }, { status: 404 });
    }

    const fromRaw = url.searchParams.get("from")?.trim();
    const toRaw = url.searchParams.get("to")?.trim();
    const limit = Math.min(
      includeAvailability ? 20000 : 5000,
      Math.max(1, Math.floor(Number(url.searchParams.get("limit")) || 500)),
    );

    if (!fromRaw && toRaw) {
      return NextResponse.json(
        { error: "单独指定 to 时请同时指定 from" },
        { status: 400 },
      );
    }

    const fromDate = fromRaw ? parseDayStrict(fromRaw) : null;
    if (fromRaw && !fromDate) {
      return NextResponse.json({ error: "from 日期格式不正确，须为 YYYY-MM-DD" }, { status: 400 });
    }
    const toDate = toRaw ? parseDayStrict(toRaw) : null;
    if (toRaw && !toDate) {
      return NextResponse.json({ error: "to 日期格式不正确，须为 YYYY-MM-DD" }, { status: 400 });
    }
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      return NextResponse.json({ error: "from 不能晚于 to" }, { status: 400 });
    }

    const inst = await prisma.instrument.findUnique({
      where: { id: instrumentId },
      select: { id: true, code: true, name: true, ...(includeAvailability ? { freqLabel: true } : {}) },
    });
    if (!inst) {
      return NextResponse.json({ error: "未找到标的" }, { status: 404 });
    }

    const filter: Prisma.MacroObservationWhereInput = { instrumentId };
    if (fromDate && toDate) {
      filter.obsDate = { gte: fromDate, lte: toDate };
    } else if (fromDate) {
      filter.obsDate = { gte: fromDate };
    }

    const rows = await prisma.macroObservation.findMany({
      where: filter,
      orderBy: { obsDate: includeAvailability ? "desc" : "asc" },
      take: limit,
      select: {
        obsDate: true,
        value: true,
      },
    });

    const points = rows.map(row => ({ date: row.obsDate.toISOString().slice(0, 10), value: row.value }));
    const cacheHeaders = { "Cache-Control": "private, max-age=60, stale-while-revalidate=300" };
    if (!includeAvailability || !rows.length) {
      return NextResponse.json({ instrument: inst, points, count: rows.length }, { headers: cacheHeaders });
    }
    points.reverse();
    const [timing, vintages] = await Promise.all([
      resolveLagDays(instrumentId),
      prisma.macroObservationVintage.findMany({
        where: { instrumentId, realtimeStart: { not: null }, isInitialRelease: true,
          obsDate: { gte: rows.at(-1)!.obsDate, lte: rows[0]!.obsDate } },
        distinct: ["obsDate"],
        orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
        select: { obsDate: true, availableAt: true, value: true },
      }),
    ]);
    const official = new Map(vintages.map(row => [row.obsDate.toISOString().slice(0, 10), row]));
    const label = inst.freqLabel ?? "";
    const fallback = /日|daily/i.test(label) ? "DAILY" : /周|weekly/i.test(label) ? "WEEKLY" :
      /季|quarter/i.test(label) ? "QUARTERLY" : /年|annual/i.test(label) ? "ANNUAL" : timing.granularity;
    const granularity = timing.lagSource === "default" ? fallback : timing.granularity;
    const lag = granularity === timing.granularity ? timing.lagDays : DEFAULT_LAG_DAYS[granularity];
    const available = points.map(point => {
      const release = official.get(point.date);
      const date = release?.availableAt ?? new Date(Date.parse(periodEnd(point.date, granularity)) + lag * 86400000);
      return { date: date.toISOString().slice(0, 10), value: release?.value ?? point.value };
    });
    return NextResponse.json(
      { instrument: inst, points, count: rows.length, available, timingEstimated: official.size < points.length },
      { headers: cacheHeaders },
    );
  } catch (e) {
    logApiError("data:macro-observations", request, "GET failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "宏观观测数据加载失败") },
      { status: 500 },
    );
  }
}
