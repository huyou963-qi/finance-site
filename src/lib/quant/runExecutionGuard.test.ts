import assert from "node:assert/strict";
import test from "node:test";
import { QuantRunCoordinator } from "./runExecutionGuard";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test("QuantRunCoordinator enforces maxConcurrent and drains queued runs in FIFO order", async () => {
  const coordinator = new QuantRunCoordinator(2);
  const gates = [deferred(), deferred(), deferred(), deferred()];
  const started: string[] = [];
  let maxObserved = 0;

  const jobs = gates.map((gate, i) =>
    coordinator.enqueue("backtest", `run-${i}`, async () => {
      started.push(`run-${i}`);
      maxObserved = Math.max(maxObserved, coordinator.stats().active);
      await gate.promise;
    }),
  );

  await Promise.resolve();
  assert.deepEqual(started, ["run-0", "run-1"]);
  assert.deepEqual(coordinator.stats(), { maxConcurrent: 2, active: 2, queued: 2 });

  gates[0].resolve();
  await jobs[0];
  await Promise.resolve();
  assert.deepEqual(started, ["run-0", "run-1", "run-2"]);
  assert.deepEqual(coordinator.stats(), { maxConcurrent: 2, active: 2, queued: 1 });

  gates[1].resolve();
  gates[2].resolve();
  gates[3].resolve();
  await Promise.all(jobs);

  assert.equal(maxObserved, 2);
  assert.deepEqual(started, ["run-0", "run-1", "run-2", "run-3"]);
  assert.deepEqual(coordinator.stats(), { maxConcurrent: 2, active: 0, queued: 0 });
});

test("maybeReapStale throttles reap calls and excludes currently active run IDs", async () => {
  const coordinator = new QuantRunCoordinator(2);
  const gate = deferred();
  const running = coordinator.enqueue("backtest", "active-1", () => gate.promise);
  await Promise.resolve();

  const calls: Array<{ cutoffMs: number; activeIds: string[] }> = [];
  const reap = async (cutoff: Date, activeIds: string[]) => {
    calls.push({ cutoffMs: cutoff.getTime(), activeIds: [...activeIds] });
    return 3;
  };

  const t0 = 1_700_000_000_000;
  assert.equal(await coordinator.maybeReapStale("backtest", reap, { now: t0, staleMs: 60_000, intervalMs: 30_000 }), 3);
  // Within throttle window -> skipped
  assert.equal(await coordinator.maybeReapStale("backtest", reap, { now: t0 + 10_000, staleMs: 60_000, intervalMs: 30_000 }), 0);
  // After throttle window -> runs again
  assert.equal(await coordinator.maybeReapStale("backtest", reap, { now: t0 + 31_000, staleMs: 60_000, intervalMs: 30_000 }), 3);

  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.cutoffMs, t0 - 60_000);
  assert.deepEqual(calls[0]!.activeIds, ["active-1"]);

  gate.resolve();
  await running;
});

test("flushActiveOnShutdown passes active run IDs per kind to registered flushers", async () => {
  const coordinator = new QuantRunCoordinator(2);
  const gate1 = deferred();
  const gate2 = deferred();
  const flushed: Record<string, string[]> = {};

  coordinator.registerShutdownFlusher("backtest", async (ids) => {
    flushed.backtest = ids;
  });
  coordinator.registerShutdownFlusher("robustness", async (ids) => {
    flushed.robustness = ids;
  });

  const p1 = coordinator.enqueue("backtest", "bt-1", () => gate1.promise);
  const p2 = coordinator.enqueue("robustness", "rb-1", () => gate2.promise);
  await Promise.resolve();

  await coordinator.flushActiveOnShutdown();
  assert.deepEqual(flushed, { backtest: ["bt-1"], robustness: ["rb-1"] });

  gate1.resolve();
  gate2.resolve();
  await Promise.all([p1, p2]);
});

test("runTask limits concurrency, returns task value, and rejects when queue is saturated", async () => {
  const coordinator = new QuantRunCoordinator(1);
  const gate = deferred();

  const p1 = coordinator.runTask("factor-research", "fr-1", async () => {
    await gate.promise;
    return "first";
  });
  const p2 = coordinator.runTask("factor-research", "fr-2", async () => "second", { maxQueued: 1 });

  // Queue already holds 1 item (fr-2), so a third task exceeds maxQueued=1
  await assert.rejects(
    () => coordinator.runTask("factor-research", "fr-3", async () => "third", { maxQueued: 1 }),
    (err: unknown) => {
      const e = err as { status?: number; code?: string };
      return e.status === 429 && e.code === "QUANT_QUEUE_BUSY";
    },
  );

  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2]), ["first", "second"]);
});
