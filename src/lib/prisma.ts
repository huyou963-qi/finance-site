import { PrismaClient } from "@prisma/client";

const SLOW_QUERY_MS = (() => {
  const raw = Number(process.env.PRISMA_SLOW_QUERY_MS ?? "500");
  return Number.isFinite(raw) && raw > 0 ? raw : 500;
})();

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  __financePrismaSlowQueryHooked?: boolean;
};

const isServerRuntime = typeof window === "undefined";

export const prisma =
  globalForPrisma.prisma ??
  (isServerRuntime
    ? new PrismaClient({
        log:
          process.env.NODE_ENV === "development"
            ? [{ emit: "event", level: "query" }, "error", "warn"]
            : [{ emit: "event", level: "query" }, "error"],
      })
    : (undefined as unknown as PrismaClient));

if (isServerRuntime) {
  // Next.js 的页面和 Route Handler 可能各自打包此模块；生产也需复用进程级连接池。
  globalForPrisma.prisma = prisma;

  if (!globalForPrisma.__financePrismaSlowQueryHooked && typeof prisma.$on === "function") {
    globalForPrisma.__financePrismaSlowQueryHooked = true;
    (prisma.$on as (event: "query", cb: (e: { duration: number; query: string; target: string }) => void) => void)(
      "query",
      (event) => {
        if (event.duration < SLOW_QUERY_MS) return;
        // 仅记录 SQL 摘要与耗时，绝不输出 params 防止敏感凭据入日志；
        // 不静态导入 logger.ts（含 node:async_hooks），避免间接引用 prisma 的 client chunk 打包失败。
        const querySummary = event.query.replace(/\s+/g, " ").trim().slice(0, 240);
        console.warn(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "warn",
            scope: "prisma:slow-query",
            msg: "slow_query",
            durationMs: event.duration,
            target: event.target,
            query: querySummary,
          }),
        );
      },
    );
  }
}
