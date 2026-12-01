import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FetchRunStatus,
  SchedulerInvocationStatus,
  type PrismaClient,
} from "@prisma/client";
import { recoverAbandonedSchedulerRuns } from "./schedulerAudit";

type UpdateCall = { where: Record<string, unknown>; data: Record<string, unknown> };

function mockPrisma(calls: { fetch: UpdateCall[]; inv: UpdateCall[] }) {
  return {
    $transaction: async (ops: Promise<{ count: number }>[]) => Promise.all(ops),
    fetchRun: {
      updateMany: async (input: UpdateCall) => {
        calls.fetch.push(input);
        return { count: 1 };
      },
    },
    schedulerInvocation: {
      updateMany: async (input: UpdateCall) => {
        calls.inv.push(input);
        return { count: 1 };
      },
    },
  } as unknown as PrismaClient;
}

test("recoverAbandonedSchedulerRuns scopes fetch runs by excludeSourceIds and invocations by job", async () => {
  const calls = { fetch: [] as UpdateCall[], inv: [] as UpdateCall[] };
  const prisma = mockPrisma(calls);
  const now = new Date("2026-12-01T04:00:00Z");
  await recoverAbandonedSchedulerRuns(prisma, {
    now,
    staleAfterHours: 6,
    job: "data:worker:macro",
    excludeSourceIds: ["safe-external"],
  });
  assert.deepEqual(calls.fetch[0]?.where.subscription, {
    sourceId: { notIn: ["safe-external"] },
  });
  assert.equal(calls.inv[0]?.where.job, "data:worker:macro");
  assert.equal(calls.inv[0]?.data.status, SchedulerInvocationStatus.FAILED);
  assert.equal(calls.fetch[0]?.data.status, FetchRunStatus.FAILED);
});

test("recoverAbandonedSchedulerRuns scopes fetch runs by sourceId for SAFE queue", async () => {
  const calls = { fetch: [] as UpdateCall[], inv: [] as UpdateCall[] };
  const prisma = mockPrisma(calls);
  await recoverAbandonedSchedulerRuns(prisma, {
    now: new Date("2026-12-01T04:00:00Z"),
    job: "data:worker:safe",
    sourceId: "safe-external",
  });
  assert.deepEqual(calls.fetch[0]?.where.subscription, { sourceId: "safe-external" });
  assert.equal(calls.inv[0]?.where.job, "data:worker:safe");
});

test("recoverAbandonedSchedulerRuns without scope filters reaps all unfinished rows", async () => {
  const calls = { fetch: [] as UpdateCall[], inv: [] as UpdateCall[] };
  const prisma = mockPrisma(calls);
  await recoverAbandonedSchedulerRuns(prisma, {
    now: new Date("2026-12-01T04:00:00Z"),
  });
  assert.equal("subscription" in (calls.fetch[0]?.where ?? {}), false);
  assert.equal("job" in (calls.inv[0]?.where ?? {}), false);
});
