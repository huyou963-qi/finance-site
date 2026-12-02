import { NextRequest, NextResponse } from "next/server";
import { adminErrorResponse, requireAdmin } from "@/lib/auth/requireAdmin";
import {
  listBoundedCacheStats,
  pruneAllBoundedCaches,
} from "@/lib/observability/boundedCache";
import { createLogger, requestContextFromNextRequest, runWithRequestContext } from "@/lib/observability/logger";
import { getQuantRunCoordinatorStats } from "@/lib/quant/runExecutionGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const diagnosticsLog = createLogger("admin:diagnostics");

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function buildRuntimeSnapshot() {
  const mem = process.memoryUsage();
  const caches = listBoundedCacheStats();
  const summary = caches.reduce(
    (acc, item) => ({
      cacheCount: acc.cacheCount + 1,
      totalEntries: acc.totalEntries + item.size,
      totalBytes: acc.totalBytes + item.totalBytes,
      totalHits: acc.totalHits + item.hits,
      totalMisses: acc.totalMisses + item.misses,
      totalEvictions: acc.totalEvictions + item.evictions,
      totalExpirations: acc.totalExpirations + item.expirations,
      totalOversizedSkips: acc.totalOversizedSkips + item.oversizedSkips,
    }),
    {
      cacheCount: 0,
      totalEntries: 0,
      totalBytes: 0,
      totalHits: 0,
      totalMisses: 0,
      totalEvictions: 0,
      totalExpirations: 0,
      totalOversizedSkips: 0,
    },
  );
  const totalLookups = summary.totalHits + summary.totalMisses;
  return {
    ts: new Date().toISOString(),
    pid: process.pid,
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    memory: {
      rssBytes: mem.rss,
      rssMb: toMb(mem.rss),
      heapUsedBytes: mem.heapUsed,
      heapUsedMb: toMb(mem.heapUsed),
      heapTotalBytes: mem.heapTotal,
      heapTotalMb: toMb(mem.heapTotal),
      externalBytes: mem.external,
      externalMb: toMb(mem.external),
      arrayBuffersBytes: mem.arrayBuffers,
    },
    cacheSummary: {
      ...summary,
      totalMb: toMb(summary.totalBytes),
      hitRate: totalLookups > 0 ? Number((summary.totalHits / totalLookups).toFixed(4)) : null,
    },
    quantRuns: getQuantRunCoordinatorStats(),
    caches,
  };
}

/** GET /api/admin/diagnostics/runtime — 管理员运行时内存与有界缓存诊断视图 */
export async function GET(req: NextRequest) {
  return runWithRequestContext(requestContextFromNextRequest(req), async () => {
    try {
      await requireAdmin(req);
      return NextResponse.json(buildRuntimeSnapshot(), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      const { message, status } = adminErrorResponse(error);
      return NextResponse.json({ error: message }, { status });
    }
  });
}

/** POST /api/admin/diagnostics/runtime — 支持清理所有已注册缓存的过期条目 */
export async function POST(req: NextRequest) {
  return runWithRequestContext(requestContextFromNextRequest(req), async () => {
    try {
      const admin = await requireAdmin(req);
      const body = (await req.json()) as { action?: string };
      if (body.action !== "prune_caches") {
        return NextResponse.json({ error: "不支持的操作类型" }, { status: 400 });
      }
      const pruned = pruneAllBoundedCaches();
      diagnosticsLog.info("pruned expired bounded cache entries", {
        actor: admin.username,
        ...pruned,
      });
      return NextResponse.json(
        { ok: true, pruned, snapshot: buildRuntimeSnapshot() },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      const { message, status } = adminErrorResponse(error, { fallbackStatus: 400 });
      return NextResponse.json({ error: message }, { status });
    }
  });
}
