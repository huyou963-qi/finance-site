/**
 * 进程内量化重计算任务（回测 / 稳健性分析）并发上限与孤儿任务回收协调器。
 *
 * 1. 有界并发 FIFO 队列：限制同进程同时执行的重计算任务数（默认 2，可通过
 *    `QUANT_RUN_MAX_CONCURRENT` 调整，范围 1–8），防止高并发压垮 Next.js Web 进程。
 * 2. 孤儿 `running` 回收：
 *    - 优雅停机（SIGTERM/SIGINT）时立刻将本进程持有的 active runs 标为 failed；
 *    - 懒触发清理（每次间隔 >= 60s）将超过 15 分钟且不在本进程 active 集合里的
 *      `running` 记录标为 failed，防止进程异常退出或蓝绿重启后永久卡死。
 */

import { AppError } from "@/lib/http/appError";
import { createLogger } from "@/lib/observability/logger";

const quantLog = createLogger("quant:run-guard");

export type QuantRunKind = "backtest" | "robustness" | "factor-research";

export const ORPHAN_RUN_STALE_MS = 15 * 60_000;
export const ORPHAN_REAP_INTERVAL_MS = 60_000;
export const ORPHAN_RUN_ERROR_MESSAGE = "任务执行超时或服务重启中断，请重新发起";

type QueuedJob = {
  kind: QuantRunKind;
  runId: string;
  run: () => Promise<void>;
  resolve: () => void;
};

type ShutdownFlusher = (activeIds: string[]) => Promise<void>;

type CoordinatorState = {
  maxConcurrent: number;
  active: Map<string, { kind: QuantRunKind; runId: string; startedAt: number }>;
  queue: QueuedJob[];
  lastReapAt: Record<QuantRunKind, number>;
  reapInFlight: Partial<Record<QuantRunKind, Promise<number>>>;
  shutdownFlushers: Partial<Record<QuantRunKind, ShutdownFlusher>>;
  shutdownHooksInstalled: boolean;
};

function resolveMaxConcurrent(): number {
  const raw = Number(process.env.QUANT_RUN_MAX_CONCURRENT ?? "2");
  if (!Number.isFinite(raw)) return 2;
  return Math.max(1, Math.min(8, Math.floor(raw)));
}

function keyOf(kind: QuantRunKind, runId: string): string {
  return `${kind}:${runId}`;
}

export class QuantRunCoordinator {
  private readonly state: CoordinatorState;

  constructor(maxConcurrent = resolveMaxConcurrent()) {
    this.state = {
      maxConcurrent: Math.max(1, Math.min(8, Math.floor(maxConcurrent))),
      active: new Map(),
      queue: [],
      lastReapAt: { backtest: 0, robustness: 0, "factor-research": 0 },
      reapInFlight: {},
      shutdownFlushers: {},
      shutdownHooksInstalled: false,
    };
  }

  enqueue(kind: QuantRunKind, runId: string, run: () => Promise<void>): Promise<void> {
    return new Promise<void>((resolve) => {
      this.state.queue.push({ kind, runId, run, resolve });
      this.drain();
    });
  }

  /**
   * 同步等待型重计算任务（如因子研究）：共享进程内并发槽并在排队过长时快速拒绝。
   */
  runTask<T>(
    kind: QuantRunKind,
    runId: string,
    fn: () => Promise<T>,
    options?: { maxQueued?: number },
  ): Promise<T> {
    const maxQueued = options?.maxQueued ?? 8;
    if (this.state.queue.length >= maxQueued) {
      return Promise.reject(
        new AppError("当前量化计算队列繁忙，请稍后重试", {
          code: "QUANT_QUEUE_BUSY",
          status: 429,
          expose: true,
        }),
      );
    }
    return new Promise<T>((resolve, reject) => {
      this.state.queue.push({
        kind,
        runId,
        run: async () => {
          try {
            resolve(await fn());
          } catch (err) {
            reject(err);
          }
        },
        resolve: () => {},
      });
      this.drain();
    });
  }

  private drain(): void {
    while (this.state.active.size < this.state.maxConcurrent && this.state.queue.length > 0) {
      const job = this.state.queue.shift()!;
      const k = keyOf(job.kind, job.runId);
      this.state.active.set(k, { kind: job.kind, runId: job.runId, startedAt: Date.now() });
      void Promise.resolve()
        .then(() => job.run())
        .catch((err) => {
          quantLog.error("quant.run_failed_unhandled", {
            kind: job.kind,
            runId: job.runId,
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          this.state.active.delete(k);
          job.resolve();
          this.drain();
        });
    }
  }

  activeRunIds(kind: QuantRunKind): string[] {
    const out: string[] = [];
    for (const entry of this.state.active.values()) {
      if (entry.kind === kind) out.push(entry.runId);
    }
    return out;
  }

  stats(): { maxConcurrent: number; active: number; queued: number } {
    return {
      maxConcurrent: this.state.maxConcurrent,
      active: this.state.active.size,
      queued: this.state.queue.length,
    };
  }

  /**
   * 节流回收孤儿 running 记录：传入执行实际 DB updateMany 的回调，返回回收条数。
   */
  async maybeReapStale(
    kind: QuantRunKind,
    reap: (cutoff: Date, activeIds: string[]) => Promise<number>,
    options?: { staleMs?: number; intervalMs?: number; now?: number; force?: boolean },
  ): Promise<number> {
    const now = options?.now ?? Date.now();
    const intervalMs = options?.intervalMs ?? ORPHAN_REAP_INTERVAL_MS;
    const staleMs = options?.staleMs ?? ORPHAN_RUN_STALE_MS;

    if (!options?.force && now - this.state.lastReapAt[kind] < intervalMs) {
      return 0;
    }
    if (this.state.reapInFlight[kind]) {
      return this.state.reapInFlight[kind]!;
    }

    this.state.lastReapAt[kind] = now;
    const cutoff = new Date(now - staleMs);
    const activeIds = this.activeRunIds(kind);

    const promise = reap(cutoff, activeIds)
      .then((count) => {
        if (count > 0) {
          quantLog.warn("quant.orphan_runs_reaped", { kind, count, cutoff: cutoff.toISOString() });
        }
        return count;
      })
      .catch((err) => {
        quantLog.warn("quant.orphan_reap_failed", {
          kind,
          error: err instanceof Error ? err.message : String(err),
        });
        return 0;
      })
      .finally(() => {
        delete this.state.reapInFlight[kind];
      });

    this.state.reapInFlight[kind] = promise;
    return promise;
  }

  registerShutdownFlusher(kind: QuantRunKind, flusher: ShutdownFlusher): void {
    this.state.shutdownFlushers[kind] = flusher;
    if (this.state.shutdownHooksInstalled || typeof process === "undefined" || !process.on) return;
    this.state.shutdownHooksInstalled = true;
    const handleSignal = () => {
      void this.flushActiveOnShutdown();
    };
    process.once("SIGTERM", handleSignal);
    process.once("SIGINT", handleSignal);
  }

  async flushActiveOnShutdown(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const kind of ["backtest", "robustness"] as const) {
      const flusher = this.state.shutdownFlushers[kind];
      const ids = this.activeRunIds(kind);
      if (flusher && ids.length > 0) {
        tasks.push(
          flusher(ids).catch((err) => {
            quantLog.warn("quant.shutdown_flush_failed", {
              kind,
              count: ids.length,
              error: err instanceof Error ? err.message : String(err),
            });
          }),
        );
      }
    }
    await Promise.all(tasks);
  }
}

const globalForQuantCoordinator = globalThis as typeof globalThis & {
  __financeQuantRunCoordinator?: QuantRunCoordinator;
};

export function getQuantRunCoordinator(): QuantRunCoordinator {
  return (globalForQuantCoordinator.__financeQuantRunCoordinator ??= new QuantRunCoordinator());
}

export function getQuantRunCoordinatorStats(): {
  maxConcurrent: number;
  active: number;
  queued: number;
} {
  return getQuantRunCoordinator().stats();
}
