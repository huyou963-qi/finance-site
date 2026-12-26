/**
 * 执行所有到期的 DataSubscription（单次，适合 Windows 计划任务 / cron）
 *
 * npm run data:worker
 * npm run data:worker -- --force   # 忽略 nextRunAt，跑全部 enabled
 * npm run data:worker -- --limit=5
 * npm run data:worker -- --source=bis --force
 */
import { loadEnvConfig } from "@next/env";
import { FetchRunStatus, PrismaClient, SchedulerInvocationStatus } from "@prisma/client";
import { Client as PgClient } from "pg";
import {
  listDueSubscriptions,
  runDataSubscription,
  type UnschedulableSubscription,
} from "../../src/lib/data/scheduler/runSubscription";
import {
  recoverAbandonedSchedulerRuns,
} from "../../src/lib/data/scheduler/schedulerAudit";
import { syncSafePackage } from "../../src/lib/data/scheduler/safeExternal/syncPackage";
import { parsePackageReleaseTemplate } from "../../src/lib/data/scheduler/releasePackageStore";
import { syncCensusPackage } from "../../src/lib/data/scheduler/usTradeDetail/syncPackage";
import { backoffFailedPackage } from "../../src/lib/data/scheduler/packageFailureBackoff";
import { isSourcePending } from "../../src/lib/data/scheduler/sourcePending";

loadEnvConfig(process.cwd());

const prisma = new PrismaClient();

function parseArgs() {
  const args = process.argv.slice(2);
  let force = false;
  let limit = 20;
  let sourceId: string | undefined;
  let excludeSourceIds: string[] = [];
  for (const a of args) {
    if (a === "--force") force = true;
    else if (a.startsWith("--limit=")) limit = Math.max(1, parseInt(a.split("=")[1] ?? "20", 10));
    else if (a.startsWith("--source=")) sourceId = a.split("=").slice(1).join("=");
    else if (a.startsWith("--exclude-source=")) excludeSourceIds = a.slice("--exclude-source=".length).split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (sourceId && excludeSourceIds.includes(sourceId)) throw new Error("--source 与 --exclude-source 不能包含同一数据源");
  return { force, limit, sourceId, excludeSourceIds };
}

function workerJobName(sourceId: string | undefined, excludeSourceIds: string[]): string {
  if (sourceId === "safe-external") return "data:worker:safe";
  if (excludeSourceIds.includes("safe-external") && !sourceId) return "data:worker:macro";
  return "data:worker";
}

/**
 * 申请会话级 PostgreSQL Advisory Lock（使用独立 pg.Client 连接保证会话固定），
 * 防止 5 分钟 cron 重叠启动同类 worker 导致重复抓取与写冲突；进程意外退出时 PG 自动释放锁。
 */
async function acquireWorkerAdvisoryLock(job: string): Promise<(() => Promise<void>) | null> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return async () => {};
  const lockKey = `finance-site:worker:${job}`;
  const client = new PgClient({ connectionString });
  await client.connect();
  try {
    const res = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [lockKey],
    );
    if (!res.rows[0]?.locked) {
      await client.end().catch(() => {});
      return null;
    }
    return async () => {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]);
      } catch {
        // 连接已断时 PG 自动释放会话锁
      } finally {
        await client.end().catch(() => {});
      }
    };
  } catch (err) {
    await client.end().catch(() => {});
    throw err;
  }
}

async function main() {
  const { force, limit, sourceId, excludeSourceIds } = parseArgs();
  const startedAt = new Date();
  const job = workerJobName(sourceId, excludeSourceIds);
  const releaseLock = await acquireWorkerAdvisoryLock(job);
  if (!releaseLock) {
    console.log(
      `[data:worker] SKIP ${startedAt.toISOString()} pid=${process.pid} job=${job} 已有同类 worker 正在运行`,
    );
    return;
  }
  try {
    await runWorkerBody({ force, limit, sourceId, excludeSourceIds, startedAt, job });
  } finally {
    await releaseLock();
  }
}

async function runWorkerBody(params: {
  force: boolean;
  limit: number;
  sourceId: string | undefined;
  excludeSourceIds: string[];
  startedAt: Date;
  job: string;
}) {
  const { force, limit, sourceId, excludeSourceIds, startedAt, job } = params;
  console.log(
    `[data:worker] START ${startedAt.toISOString()} pid=${process.pid} job=${job} force=${force} limit=${limit} source=${sourceId ?? "all"} exclude=${excludeSourceIds.join(",") || "none"}`,
  );
  const staleAfterHours = Number(process.env.SCHEDULER_ABANDONED_AFTER_HOURS ?? "6");
  const recovered = await recoverAbandonedSchedulerRuns(prisma, {
    now: startedAt,
    staleAfterHours: Number.isFinite(staleAfterHours) ? staleAfterHours : 6,
    job,
    sourceId,
    excludeSourceIds,
  });
  if (recovered.fetchRuns || recovered.invocations) {
    console.warn(
      `[data:worker] 收口中断记录：fetch=${recovered.fetchRuns}, invocation=${recovered.invocations}`,
    );
  }
  const invocation = await prisma.schedulerInvocation.create({
    data: {
      job,
      startedAt,
      status: SchedulerInvocationStatus.RUNNING,
      metadata: {
        pid: process.pid,
        host: process.env.HOSTNAME ?? null,
        force,
        limit,
        sourceId: sourceId ?? null,
        excludeSourceIds,
      },
    },
  });
  let success = 0;
  let skipped = 0;
  let fail = 0;
  try {
    // Capture before slow source fetches can carry a worker past the BLS release boundary.
    if ((!sourceId || sourceId === "fred") && !excludeSourceIds.includes("fred")) {
      try {
        const { captureScheduledNfpForecast } = await import("../../src/lib/forecast/usNfp/capture");
        await captureScheduledNfpForecast();
      } catch (error) {
        console.warn("[nfp] pre-release snapshot failed", error);
      }
    }

    // 到期却因 fetchAcquisition 未确认被丢弃的订阅原本完全静默。seed 脚本
    // 只建订阅、不写 fetchAcquisition，忘跑 data:probe-sources 就会这样无声无息
    // 漏掉（2026-07~09 漏了 410 条，其中 116 条零数据）。这里打进日志，
    // seed 完当轮就能看见。
    let unschedulable: UnschedulableSubscription[] = [];
    let subs = await listDueSubscriptions(prisma, limit, {
      forceAll: force,
      sourceId,
      excludeSourceIds,
      onUnschedulable: (rows) => {
        unschedulable = rows;
      },
    });
    if (unschedulable.length > 0) {
      const bySource = new Map<string, number>();
      for (const row of unschedulable) {
        bySource.set(row.sourceId, (bySource.get(row.sourceId) ?? 0) + 1);
      }
      console.warn(
        `[data:worker] ⚠ ${unschedulable.length} 条订阅已到期但获取方式未确认，被跳过：` +
          [...bySource].map(([src, n]) => `${src}×${n}`).join("，") +
          `；示例 ${unschedulable
            .slice(0, 5)
            .map((r) => `${r.instrumentCode}(${r.fetchAcquisitionStatus})`)
            .join(", ")}` +
          `。修：npm run data:probe-sources -- --prefix=<code前缀> --skip-known`,
      );
    }
    await prisma.schedulerInvocation.update({
      where: { id: invocation.id },
      data: { selectedCount: subs.length },
    });
    if (subs.length === 0) {
      console.log("[data:worker] 无到期订阅。");
    } else {
      console.log(`[data:worker] 处理 ${subs.length} 条订阅…`);
    }

    const failedPackages = new Map<string, { memberCode: string; error: string }>();
    // listDueSubscriptions 会把一个到期发布包完整展开。经济日历包首个成员已将本包的
    // nextRunAt 扇出给全部订阅；后续成员若重复做相同扇出，会把 N 个成员放大为
    // N² 次数据库更新。Census 伙伴国包约 800 条，曾因此运行超过 6 小时并被
    // abandoned-run audit 误判为中断。包内其余成员仍需拉取和写入自身观测，只需
    // 保留已经由首个成员确定的包级排期。probe 包只用于同源分组；成员独立排期与退避。
    const scheduledPackages = new Set<string>();
    for (const sub of subs) {
      if (sub.releasePackageId && subs.some(member =>
        member.releasePackageId === sub.releasePackageId && member.sourceId === "us-census-trade-detail")) {
        if (scheduledPackages.has(sub.releasePackageId)) continue;
        await syncCensusPackage(prisma, subs.filter(member => member.releasePackageId === sub.releasePackageId), {
          force,
          onMember: (member, result) => {
            if (result.status === "failed") fail++;
            else if (result.status === "skipped") skipped++;
            else success++;
            console.log(`  ${member.instrument.code} … ${result.status} (+${result.rowsUpserted} upsert)${result.error ? " " + result.error : ""}`);
          },
        });
        scheduledPackages.add(sub.releasePackageId);
        continue;
      }
      if (sub.sourceId === "safe-external" && sub.releasePackageId) {
        if (scheduledPackages.has(sub.releasePackageId)) continue;
        const members = subs.filter((member) => member.releasePackageId === sub.releasePackageId);
        console.log(`[package] SAFE ${sub.releasePackageId} members=${members.length}`);
        await syncSafePackage(prisma, members, {
          force,
          onMember: (member, result) => {
            if (result.status === "failed") fail += 1;
            else if (result.status === "skipped") skipped += 1;
            else success += 1;
            console.log(`  ${member.instrument.code} … ${result.status} (+${result.rowsUpserted} upsert)${result.error ? ` ${result.error}` : ""}`);
          },
        });
        scheduledPackages.add(sub.releasePackageId);
        continue;
      }
      const label = `${sub.instrument.code} ← ${sub.sourceSeriesKey}`;
      process.stdout.write(`  ${label} … `);
      const sharedCalendarSchedule = Boolean(parsePackageReleaseTemplate(sub.releasePackage?.releaseTemplate));
      const packageFailure = sub.releasePackageId && sharedCalendarSchedule
        ? failedPackages.get(sub.releasePackageId)
        : undefined;
      if (packageFailure) {
        const now = new Date();
        await prisma.fetchRun.create({
          data: {
            subscriptionId: sub.id,
            startedAt: now,
            finishedAt: now,
            status: FetchRunStatus.SKIPPED,
            error: `package_aborted_after_member_failure: ${packageFailure.memberCode}`,
            metadata: {
              trigger: "scheduled",
              skipReason: "package_aborted_after_member_failure",
              failedMemberCode: packageFailure.memberCode,
              packageError: packageFailure.error.slice(0, 500),
              releasePackageId: sub.releasePackageId,
            },
          },
        });
        skipped += 1;
        console.log(`skipped (发布包成员 ${packageFailure.memberCode} 已失败，本轮不重复请求同源)`);
        continue;
      }
      const preservePackageSchedule = Boolean(
        sub.releasePackageId && sharedCalendarSchedule && scheduledPackages.has(sub.releasePackageId),
      );
      const result = await runDataSubscription(prisma, sub, {
        force,
        preserveNextRunAt: preservePackageSchedule,
      });
      if (sub.releasePackageId) scheduledPackages.add(sub.releasePackageId);
      if (result.status === "failed") {
        fail += 1;
        console.log(`FAIL: ${result.error}`);
        if (sub.releasePackageId && sharedCalendarSchedule) {
          // The source is up but this member's period is not out yet: keep
          // fetching the siblings that do have it, and retry the package.
          const sourcePending = isSourcePending(result.error);
          if (!sourcePending) {
            failedPackages.set(sub.releasePackageId, {
              memberCode: sub.instrument.code,
              error: result.error ?? "unknown package member failure",
            });
          }
          await backoffFailedPackage(prisma, sub, result.error ?? "unknown", new Date(), { sourcePending });
        }
      } else {
        if (result.status === "skipped") skipped += 1;
        else success += 1;
        console.log(
          `${result.status} (+${result.rowsUpserted} upsert, skip ${result.rowsSkipped})`,
        );
      }
    }

    const finishedAt = new Date();
    await prisma.schedulerInvocation.update({
      where: { id: invocation.id },
      data: {
        finishedAt,
        status: fail > 0 ? SchedulerInvocationStatus.PARTIAL : SchedulerInvocationStatus.SUCCESS,
        successCount: success,
        skippedCount: skipped,
        failedCount: fail,
      },
    });
    console.log(
      `[data:worker] END ${finishedAt.toISOString()} success=${success} skipped=${skipped} failed=${fail}`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.schedulerInvocation.update({
      where: { id: invocation.id },
      data: {
        finishedAt: new Date(),
        status: SchedulerInvocationStatus.FAILED,
        successCount: success,
        skippedCount: skipped,
        failedCount: fail,
        error: message.slice(0, 2000),
      },
    });
    console.error(`[data:worker] ABORT ${new Date().toISOString()} ${message}`);
    throw error;
  }

  if (process.env.DATA_LAG_ALERT_AFTER_WORKER?.trim() === "1") {
    const { runLagAlerts } = await import("../../src/lib/data/scheduler/lagAlerts");
    const lag = await runLagAlerts(prisma);
    if (lag.alerts.length > 0) {
      console.log(
        `[data:worker] 滞后告警 ${lag.alerts.length} 条，通知 ${lag.toNotify.length}（抑制 ${lag.suppressed}）`,
      );
    }
  }

  // 可作为 cron monitor 的冗余入口；复用同一 Stage H heartbeat/告警状态，不创建第二套监控。
  if (process.env.SECTOR_REGIME_MONITOR_AFTER_WORKER?.trim() === "1") {
    try {
      const { monitorSectorRegimeStageH } = await import(
        "../../src/lib/equity/sectorRegimeStageH"
      );
      const monitor = await monitorSectorRegimeStageH();
      console.log(
        `[data:worker] Stage H 监控 ${monitor.alerts.length} 条，通知 ${monitor.notified.length}（抑制 ${monitor.suppressed}）`,
      );
    } catch (error) {
      console.error(`[data:worker] Stage H 监控失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (fail > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
