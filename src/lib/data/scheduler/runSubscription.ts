import {
  FetchRunStatus,
  SourceAdapterKind,
  type DataSubscription,
  type DataSource,
  type PrismaClient,
} from "@prisma/client";
import { scheduleAfterSuccessfulFetch, syncSubscriptionsFromEconomicCalendars } from "./applyCalendarSchedules";
import { fetchSubscriptionIncremental } from "./fetchSubscriptionIncremental";
import {
  computeBackoffRunAt,
  computeNextRunAt,
  parseReleaseRule,
} from "./releaseRule";
import { subscriptionEligibleForSchedule } from "./subscriptionEligibility";
import { readFetchAcquisition } from "./fetchAcquisition";
import {
  applyFredTransform,
  fredTransformForInstrument,
} from "./fredTransform";
import type { FetchIncrementalResult, SubscriptionRunResult } from "./types";
import {
  filterPointsFrom,
  maxObsDate,
  observationWindowForFetch,
  upsertMacroObservations,
  readStoredLastObservationDate,
} from "./upsertObservations";
import {
  effectiveReleaseRule,
  parsePackageReleaseTemplate,
  parsePackageScheduleState,
} from "./releasePackageStore";
import { isCatalogKeyExcluded, loadExcludedCatalogKeys } from "../catalogExclusions";
import { recordScheduleChange } from "./schedulerAudit";
import { hasEmploymentReleaseObservation } from "./employmentReleaseFreshness";
import { refreshProbePackageNextRunAt } from "./probePackageSchedule";
import { archiveBudgetAfterBootstrap } from "./mofBudgetAccounts/lifecycle";

export type SubscriptionWithRelations = DataSubscription & {
  source: DataSource;
  instrument: { id: string; code: string; name: string; metadata?: unknown };
  releasePackage?: {
    id: string;
    labelZh?: string;
    releaseTemplate: unknown;
    scheduleState: unknown;
    nextRunAt: Date | null;
  } | null;
};

export type RunDataSubscriptionOptions = {
  force?: boolean;
  skipCalendarRefresh?: boolean;
  /**
   * 仅做单序列新鲜度补检时保留原发布日程，避免提前检查一个发布包成员后
   * 把整包 nextRunAt 推进、令其他成员错过本期。
   */
  preserveNextRunAt?: boolean;
  /** 发布包已获取的官方快照；成员复用同一快照，不重复节流或请求。 */
  fetchIncremental?: (fetchStart: string) => Promise<FetchIncrementalResult>;
  /** 各成员计算自己的排期，整包完成后由包执行器统一提交包级排期。 */
  deferPackageSchedule?: boolean;
};

function diffDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

export async function runDataSubscription(
  prisma: PrismaClient,
  sub: SubscriptionWithRelations,
  options?: RunDataSubscriptionOptions,
): Promise<SubscriptionRunResult> {
  const now = new Date();
  const trigger = options?.force
    ? options.preserveNextRunAt ? "freshness_force" : "force"
    : "scheduled";
  const run = await prisma.fetchRun.create({
    data: {
      subscriptionId: sub.id,
      startedAt: now,
      status: FetchRunStatus.FAILED,
      metadata: {
        trigger,
        scheduledFor: sub.nextRunAt?.toISOString() ?? null,
        releasePackageId: sub.releasePackageId ?? null,
      },
    },
  });
  const finishSkipped = async (reason: string) => {
    await prisma.fetchRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        status: FetchRunStatus.SKIPPED,
        error: reason,
        metadata: {
          trigger,
          skipReason: reason,
          scheduledFor: sub.nextRunAt?.toISOString() ?? null,
          releasePackageId: sub.releasePackageId ?? null,
        },
      },
    });
  };
  // 目录树中的“彻底删除”会留下 tombstone；即使未来 seed 又写回订阅，
  // 所有调度入口最终都会经过这里，因此不会重新拉取已删除指标。
  if (
    await isCatalogKeyExcluded(prisma, [
      `mds:${sub.instrument.code}`,
      `fred:${sub.sourceSeriesKey}`,
    ])
  ) {
    await finishSkipped("catalog_deleted");
    return { status: "skipped", rowsUpserted: 0, rowsSkipped: 0, error: "catalog_deleted" };
  }
  if (!sub.enabled) {
    await finishSkipped("disabled");
    return { status: "skipped", rowsUpserted: 0, rowsSkipped: 0, error: "disabled" };
  }

  if (
    !options?.force &&
    !subscriptionEligibleForSchedule({
      subscriptionEnabled: sub.enabled,
      adapterKind: sub.source.adapterKind,
      sourceSeriesKey: sub.sourceSeriesKey,
      metadata: sub.instrument.metadata,
    })
  ) {
    await finishSkipped("acquisition_not_confirmed");
    return {
      status: "skipped",
      rowsUpserted: 0,
      rowsSkipped: 0,
      error: "acquisition_not_confirmed",
    };
  }

  if (!options?.force && sub.nextRunAt && sub.nextRunAt > now) {
    await finishSkipped("not_due");
    return { status: "skipped", rowsUpserted: 0, rowsSkipped: 0, error: "not_due" };
  }

  const effectiveRule = sub.releasePackage
    ? effectiveReleaseRule(sub.releaseRule, sub.releasePackage)
    : parseReleaseRule(sub.releaseRule);

  const rule = effectiveRule;
  // economic_calendar 自带 fallback。没有匹配到第三方日历时，nextRunAt 已由
  // fallback 控制；到期后必须允许采集，否则“固定间隔兜底”只会展示却永不执行。

  if (rule.type === "manual" && !options?.force) {
    await finishSkipped("manual subscription");
    return { status: "skipped", rowsUpserted: 0, rowsSkipped: 0, error: "manual" };
  }

  try {
    // `_yoy` 是跨来源的常用命名；只有 FRED 水平序列需要在调度器内二次计算。
    // 国家统计局等来源已直接提供同比，若仍套用此变换会把正确百分比污染为
    // “同比的同比”。
    const transform =
      sub.source.adapterKind === SourceAdapterKind.FRED_API
        ? fredTransformForInstrument(sub.instrument.code)
        : "none";
    // Seeds/backfills can populate observations without updating this cache.
    // Null cache must not force a full bootstrap against an unavailable API.
    const rawDataset = sub.sourceId === "treasury-fiscal-data" && sub.sourceSeriesKey.startsWith("raw:")
      ? sub.sourceSeriesKey.slice(4) : null;
    const storedLastObsDate = rawDataset
      ? (await prisma.treasurySourceSnapshot.findFirst({where:{dataset:rawDataset,asOfDate:{lte:now}},orderBy:{asOfDate:"desc"},select:{asOfDate:true}}))?.asOfDate ?? null
      : await readStoredLastObservationDate(prisma, sub.instrumentId);
    const { fetchStart, persistStart } = observationWindowForFetch(
      storedLastObsDate,
      sub.revisionLookback,
      { yoyTransform: transform === "yoy_pct" },
    );

    let fetchResult = await (options?.fetchIncremental
      ? options.fetchIncremental(fetchStart)
      : fetchSubscriptionIncremental(sub, fetchStart));

    if (transform !== "none") {
      fetchResult = {
        ...fetchResult,
        points: filterPointsFrom(
          applyFredTransform(fetchResult.points, transform),
          persistStart,
        ),
      };
    }

    // Rounded official NSA workbook fallback may fill new published periods, but must
    // never replace existing higher-precision API/workbook observations.
    if (fetchResult.sourceMetadata?.appendOnlyRoundedFallback === true && storedLastObsDate) {
      fetchResult = { ...fetchResult, points: fetchResult.points.filter(p => p.obsDate > storedLastObsDate) };
    }
    const isRawResult=Boolean(fetchResult.treasurySnapshots||fetchResult.treasurySnapshotBatches);
    const rawResult = isRawResult
      ? await (await import("./usFiscalFoundation/raw")).persistFiscalRawResult(prisma, fetchResult)
      : {inserted:0,fetched:0};
    const rawInserted=rawResult.inserted;
    const { upserted, skipped, inserted, changed, latestObsDate, latestValue } =
      await upsertMacroObservations(prisma, sub.instrumentId, fetchResult.points, {
        relativeValueTolerance: fetchResult.relativeValueTolerance,
      });

    const newMax = isRawResult ? fetchResult.sourceLatestObsDate : maxObsDate(fetchResult.points);
    const lastObs =
      newMax && storedLastObsDate && newMax <= storedLastObsDate
        ? storedLastObsDate
        : newMax ?? storedLastObsDate;

    const sourceLagDays =
      fetchResult.sourceLatestObsDate && lastObs
        ? diffDays(fetchResult.sourceLatestObsDate, lastObs)
        : null;

    // 只有真正写库（新增或修订）才算 SUCCESS；拉到了数据但值全部与库内一致（源端没发新值）
    // 记为 SKIPPED（无新数据），避免「+N success」掩盖实际没更新的情况。
    const status =
      upserted + rawInserted > 0 ? FetchRunStatus.SUCCESS : FetchRunStatus.SKIPPED;

    const hadNewData = upserted + rawInserted > 0;
    const sourceCaughtUp =
      sourceLagDays != null &&
      sourceLagDays <= 0 &&
      (status === FetchRunStatus.SKIPPED || status === FetchRunStatus.SUCCESS) &&
      (rule.type !== "economic_calendar" || !rule.calendarMatch?.releaseAt ||
        // Calendar sync can already point at the NEXT event while this run
        // is catching up the previous release. Its future target must not
        // prevent saving the current source publication proof.
        new Date(rule.calendarMatch.releaseAt) > new Date() ||
        hasEmploymentReleaseObservation(
          sub.releasePackageId,
          new Date(rule.calendarMatch.releaseAt),
          lastObs,
        ));

    let updatedRule = rule;
    if (rule.type === "economic_calendar" && sourceCaughtUp) {
      updatedRule = {
        ...rule,
        sourceSync: {
          status: "current",
          verifiedAt: new Date().toISOString(),
          ...(fetchResult.sourcePublishedAt ? { sourcePublishedAt: fetchResult.sourcePublishedAt.toISOString() } : {}),
          ...(fetchResult.sourcePublications ? { sourcePublications: fetchResult.sourcePublications } : {}),
          localObsDate: lastObs?.toISOString().slice(0, 10),
          sourceLatestObsDate: fetchResult.sourceLatestObsDate?.toISOString().slice(0, 10),
          fetchStatus: status,
        },
      };
    }

    const releaseRuleChanged = updatedRule !== rule;
    // Per-member proof is required even when preserving the package schedule.
    if (releaseRuleChanged && updatedRule.type === "economic_calendar") {
      const memberRule = parseReleaseRule(sub.releaseRule);
      await prisma.dataSubscription.update({
        where: { id: sub.id },
        data: { releaseRule: { ...(memberRule.type === "economic_calendar" ? memberRule : { type: "economic_calendar", fallback: memberRule }), sourceSync: updatedRule.sourceSync } as object },
      });
    }

    // 首个成员可能已经把新排期扇出。不能用本轮选取时的旧快照覆盖它。
    const preservedSchedule = options?.preserveNextRunAt
      ? await prisma.dataSubscription.findUnique({ where: { id: sub.id }, select: { nextRunAt: true } })
      : null;
    let nextRunAt = options?.preserveNextRunAt
      ? preservedSchedule ? preservedSchedule.nextRunAt : sub.nextRunAt
      : scheduleAfterSuccessfulFetch(updatedRule, hadNewData, new Date()) ??
        computeNextRunAt(updatedRule, new Date());

    const shouldRefreshCalendar =
      rule.type === "economic_calendar" &&
      Boolean(rule.calendarMatch?.releaseAt) &&
      !options?.preserveNextRunAt &&
      !options?.deferPackageSchedule &&
      (hadNewData || status === FetchRunStatus.SUCCESS || sourceCaughtUp);

    if (shouldRefreshCalendar && !options?.skipCalendarRefresh) {
      if (releaseRuleChanged) {
        if (sub.releasePackageId) {
          const scheduleState = parsePackageScheduleState(sub.releasePackage?.scheduleState);
          if (updatedRule.type === "economic_calendar" && updatedRule.sourceSync) {
            await prisma.releasePackage.update({
              where: { id: sub.releasePackageId },
              data: {
                scheduleState: {
                  ...scheduleState,
                  sourceSync: updatedRule.sourceSync,
                } as object,
              },
            });
          }
        } else {
          await prisma.dataSubscription.update({
            where: { id: sub.id },
            data: { releaseRule: updatedRule as object },
          });
        }
      }
      await syncSubscriptionsFromEconomicCalendars(prisma, {
        subscriptionIds: [sub.id],
      });
      const refreshed = await prisma.dataSubscription.findUnique({
        where: { id: sub.id },
        select: { nextRunAt: true },
      });
      if (refreshed?.nextRunAt) nextRunAt = refreshed.nextRunAt;
    }

    const archiveAfterBootstrap = archiveBudgetAfterBootstrap(sub.sourceId, sub.instrument.metadata, fetchResult.points.length);
    if (archiveAfterBootstrap) nextRunAt = null;
    const scheduleBeforeUpdate = await prisma.dataSubscription.findUnique({
      where: { id: sub.id },
      select: { nextRunAt: true },
    });
    await prisma.dataSubscription.update({
      where: { id: sub.id },
      data: {
        lastSuccessAt: new Date(),
        lastObsDate: lastObs ?? undefined,
        ...(archiveAfterBootstrap ? { enabled: false, nextRunAt: null } : {}),
        ...(options?.preserveNextRunAt ? {} : { nextRunAt }),
        retryCount: 0,
        lastError: null,
        ...(releaseRuleChanged && !shouldRefreshCalendar && !sub.releasePackageId
          ? { releaseRule: updatedRule as object }
          : {}),
      },
    });

    let packageScheduleBeforeUpdate: Date | null | undefined;
    if (sub.releasePackageId && sub.releasePackage && parseReleaseRule(sub.releasePackage.releaseTemplate).type === "probe_interval") {
      await refreshProbePackageNextRunAt(prisma, sub.releasePackageId);
    }
    if (!options?.preserveNextRunAt && !options?.deferPackageSchedule && sub.releasePackageId && parsePackageReleaseTemplate(sub.releasePackage?.releaseTemplate) && nextRunAt) {
      packageScheduleBeforeUpdate = (
        await prisma.releasePackage.findUnique({
          where: { id: sub.releasePackageId },
          select: { nextRunAt: true },
        })
      )?.nextRunAt;
      await prisma.releasePackage.update({
        where: { id: sub.releasePackageId },
        data: { nextRunAt },
      });
      await prisma.dataSubscription.updateMany({
        where: {
          releasePackageId: sub.releasePackageId,
          id: { not: sub.id },
          enabled: true,
        },
        data: { nextRunAt },
      });
    }

    await prisma.fetchRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        status,
        rowsUpserted: upserted + rawInserted,
        rowsSkipped: skipped + fetchResult.skippedInvalid,
        sourceLagDays,
        metadata: {
          trigger,
          scheduledFor: sub.nextRunAt?.toISOString() ?? null,
          releasePackageId: sub.releasePackageId ?? null,
          fetchStart,
          persistStart,
          fetched: fetchResult.points.length,
          ...(isRawResult ? { rawSnapshotsInserted: rawInserted, rawSnapshotsFetched: rawResult.fetched } : {}),
          ...(fetchResult.sourceMetadata ? { sourceMetadata: fetchResult.sourceMetadata } : {}),
          inserted,
          changed,
          latestObs: (isRawResult ? lastObs : latestObsDate)?.toISOString().slice(0, 10) ?? null,
          latestValue,
        },
      },
    });

    await recordScheduleChange(prisma, {
      subscriptionId: sub.id,
      previousNextRunAt: scheduleBeforeUpdate?.nextRunAt,
      nextRunAt,
      source: "subscription_runner",
      reason: options?.preserveNextRunAt
        ? "preserve_schedule"
        : status === FetchRunStatus.SUCCESS
          ? "fetch_success"
          : "source_no_new_data",
      metadata: { fetchRunId: run.id, trigger },
    }).catch((auditError) => {
      console.error(
        `[scheduler:audit] subscription ${sub.id} 写入失败：${auditError instanceof Error ? auditError.message : String(auditError)}`,
      );
    });
    if (!options?.preserveNextRunAt && !options?.deferPackageSchedule && sub.releasePackageId && parsePackageReleaseTemplate(sub.releasePackage?.releaseTemplate) && nextRunAt) {
      await recordScheduleChange(prisma, {
        releasePackageId: sub.releasePackageId,
        previousNextRunAt: packageScheduleBeforeUpdate,
        nextRunAt,
        source: "subscription_runner",
        reason: status === FetchRunStatus.SUCCESS ? "member_fetch_success" : "member_source_current",
        metadata: { fetchRunId: run.id, memberSubscriptionId: sub.id },
      }).catch((auditError) => {
        console.error(
          `[scheduler:audit] package ${sub.releasePackageId} 写入失败：${auditError instanceof Error ? auditError.message : String(auditError)}`,
        );
      });
    }

    return {
      status:
        status === FetchRunStatus.SUCCESS
          ? "success"
          : status === FetchRunStatus.SKIPPED
            ? "skipped"
            : "partial",
      rowsUpserted: upserted + rawInserted,
      rowsSkipped: skipped + fetchResult.skippedInvalid,
      sourceLagDays,
      inserted: inserted + rawInserted,
      changed,
      latestObsDate: (isRawResult ? lastObs : latestObsDate)?.toISOString().slice(0, 10) ?? null,
      latestValue,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const retryCount = sub.retryCount + 1;
    const nextRunAt = computeBackoffRunAt(retryCount);
    const scheduleBeforeBackoff = await prisma.dataSubscription.findUnique({
      where: { id: sub.id },
      select: { nextRunAt: true },
    });

    await prisma.dataSubscription.update({
      where: { id: sub.id },
      data: {
        retryCount,
        lastError: message.slice(0, 2000),
        ...(options?.preserveNextRunAt ? {} : { nextRunAt }),
      },
    });
    if (sub.releasePackageId && sub.releasePackage && parseReleaseRule(sub.releasePackage.releaseTemplate).type === "probe_interval") {
      await refreshProbePackageNextRunAt(prisma, sub.releasePackageId);
    }

    await prisma.fetchRun.update({
      where: { id: run.id },
      data: {
        finishedAt: new Date(),
        status: FetchRunStatus.FAILED,
        error: message.slice(0, 2000),
      },
    });
    await recordScheduleChange(prisma, {
      subscriptionId: sub.id,
      previousNextRunAt: scheduleBeforeBackoff?.nextRunAt,
      nextRunAt: options?.preserveNextRunAt ? scheduleBeforeBackoff?.nextRunAt : nextRunAt,
      source: "subscription_runner",
      reason: options?.preserveNextRunAt ? "fetch_failed_preserve_schedule" : "fetch_failed_backoff",
      metadata: { fetchRunId: run.id, retryCount, error: message.slice(0, 500) },
    }).catch((auditError) => {
      console.error(
        `[scheduler:audit] failed backoff ${sub.id} 写入失败：${auditError instanceof Error ? auditError.message : String(auditError)}`,
      );
    });

    return {
      status: "failed",
      rowsUpserted: 0,
      rowsSkipped: 0,
      error: message,
    };
  }
}

/**
 * 到期但因 `fetchAcquisition` 未确认而被丢弃的订阅。
 *
 * 这类丢弃原本是完全静默的：不报错、不计失败，包级也看不出来（受影响的发布包
 * 往往还有别的已探测成员，照常调度成功）。2026-07 ~ 09 用 seed 脚本种下的
 * 410 条序列就这样漏了两个月，其中 116 条一条数据都没有。
 * 这里把它抖出来，调用方（data:worker）会打进日志，seed 完当轮就能看见。
 */
export type UnschedulableSubscription = {
  instrumentCode: string;
  sourceId: string;
  fetchAcquisitionStatus: string;
};

export async function listDueSubscriptions(
  prisma: PrismaClient,
  limit: number,
  options?: {
    forceAll?: boolean;
    sourceId?: string;
    excludeSourceIds?: string[];
    /** 收集「到期但不合格」的订阅，用于日志告警；不影响选择结果 */
    onUnschedulable?: (rows: UnschedulableSubscription[]) => void;
  },
) {
  const now = new Date();
  const subs = await prisma.dataSubscription.findMany({
    where: {
      enabled: true,
      ...(options?.sourceId
        ? { sourceId: options.sourceId }
        : options?.excludeSourceIds?.length
          ? { sourceId: { notIn: options.excludeSourceIds } }
          : {}),
      ...(options?.forceAll
        ? {}
        : {
            OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }],
          }),
    },
    orderBy: [{ priority: "desc" }, { nextRunAt: "asc" }],
    include: {
      source: true,
      instrument: { select: { id: true, code: true, name: true, metadata: true } },
      releasePackage: {
        select: {
          id: true,
          releaseTemplate: true,
          scheduleState: true,
          nextRunAt: true,
        },
      },
    },
  });

  const excluded = await loadExcludedCatalogKeys(prisma);
  const deleted = (sub: (typeof subs)[number]) => excluded.has(`mds:${sub.instrument.code}`) || excluded.has(`fred:${sub.sourceSeriesKey}`);
  const eligible = subs.filter((sub) => !deleted(sub) &&
      subscriptionEligibleForSchedule({
        subscriptionEnabled: sub.enabled,
        adapterKind: sub.source.adapterKind,
        sourceSeriesKey: sub.sourceSeriesKey,
        metadata: sub.instrument.metadata,
      }),
    );

  if (options?.onUnschedulable) {
    const eligibleIds = new Set(eligible.map((s) => s.id));
    const dropped = subs
      .filter((sub) => !deleted(sub) && !eligibleIds.has(sub.id))
      .map((sub) => ({
        instrumentCode: sub.instrument.code,
        sourceId: sub.sourceId,
        fetchAcquisitionStatus:
          readFetchAcquisition(sub.instrument.metadata)?.status ?? "缺失",
      }))
      // 只报「从没探测过」。`pending` 是探测跑过且明确失败（如世行已停发该指标），
      // 属于已登记状态，probe 报告与 verify-catalog 都看得到；若一并告警，
      // 那几十条永久停更的序列会把这条日志刷成噪音，反而盖住真正的新漏洞。
      .filter((row) => row.fetchAcquisitionStatus === "缺失");
    if (dropped.length > 0) options.onUnschedulable(dropped);
  }

  // 发布包是一个原子工作单元。旧实现按“指标条数”截断：例如固投包 280 条只跑
  // 前 20 条，第一条又会推进整包 nextRunAt，剩余 260 条因此永远错过本期。
  // 这里先按发布包去重选择最多 limit 个工作单元，再把选中的包完整展开。
  const selectedUnits: Array<{ packageId: string | null; firstId: string }> = [];
  const seenPackages = new Set<string>();
  for (const sub of eligible) {
    const packageId = sub.releasePackageId ?? null;
    if (packageId) {
      if (seenPackages.has(packageId)) continue;
      seenPackages.add(packageId);
    }
    selectedUnits.push({ packageId, firstId: sub.id });
    if (selectedUnits.length >= limit) break;
  }
  const packageIds = new Set(
    selectedUnits.flatMap((unit) => (unit.packageId ? [unit.packageId] : [])),
  );
  const standaloneIds = new Set(
    selectedUnits.flatMap((unit) => (!unit.packageId ? [unit.firstId] : [])),
  );
  return eligible.filter(
    (sub) =>
      (sub.releasePackageId && packageIds.has(sub.releasePackageId)) ||
      standaloneIds.has(sub.id),
  );
}
