import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { backoffFailedPackage } from "./packageFailureBackoff";
import type { SubscriptionWithRelations } from "./runSubscription";

function mockPrisma(options: {
  siblings?: Array<{ id: string; code: string; sourceSeriesKey?: string }>;
  excludedKeys?: string[];
  previousNextRunAt?: Date | null;
}) {
  const siblingWrites: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  const writes: Array<{ nextRunAt?: Date }> = [];
  const siblings = options.siblings ?? [{ id: "sib-1", code: "alive", sourceSeriesKey: "alive" }];
  const p = {
    dataSubscription: {
      update: async (q: { data: { nextRunAt: Date } }) => { writes.push(q.data); },
      findMany: async () => siblings.map((row) => ({
        id: row.id,
        sourceSeriesKey: row.sourceSeriesKey ?? row.code,
        instrument: { code: row.code },
      })),
      updateMany: async (q: { where: unknown; data: Record<string, unknown> }) => {
        siblingWrites.push(q);
        writes.push(q.data as { nextRunAt?: Date });
      },
    },
    releasePackage: {
      findUnique: async () => ({ nextRunAt: options.previousNextRunAt ?? null }),
      update: async (q: { data: { nextRunAt: Date } }) => { writes.push(q.data); },
    },
    $queryRaw: async () => (options.excludedKeys ?? []).map((catalog_key) => ({ catalog_key })),
    $transaction: async (qs: Promise<unknown>[]) => Promise.all(qs),
    scheduleAuditEvent: { create: async () => ({}) },
  } as unknown as PrismaClient;
  return { p, writes, siblingWrites };
}

test("a failed later member cannot fan a preserved past nextRunAt over the package", async () => {
  for (const retryCount of [0, 3, 113]) {
    const { p, writes } = mockPrisma({ previousNextRunAt: new Date("2026-10-20T09:02Z") });
    const now = new Date("2026-10-21T01:00Z");
    const sub = { id: "later-member", releasePackageId: "pkg", retryCount,
      nextRunAt: new Date("2026-10-20T09:02Z"), instrument: { code: "failed" } } as SubscriptionWithRelations;
    const next = await backoffFailedPackage(p, sub, "HTTP403", now);
    assert.ok(next > now);
    assert.ok(next.getTime() <= now.getTime() + 72 * 3600000);
    assert.equal(writes.length, 3);
    assert.ok(writes.every(x => x.nextRunAt?.getTime() === next.getTime()));
  }
});

test("a source-pending member reschedules siblings without stamping them failed", async () => {
  const { p, siblingWrites } = mockPrisma({});
  const sub = { id: "pending", releasePackageId: "pkg", retryCount: 0, instrument: { code: "pending" } } as SubscriptionWithRelations;
  const now = new Date("2026-11-10T10:00Z");
  const next = await backoffFailedPackage(p, sub, "[source_pending until=2026-11-17] lag", now, { sourcePending: true });
  assert.deepEqual(siblingWrites.map((w) => w.data), [{ nextRunAt: next }]);
  await backoffFailedPackage(p, sub, "HTTP 500", now);
  assert.match(String(siblingWrites[1]?.data.lastError), /package member pending failed/);
});

test("catalog-excluded siblings are not stamped with package-member failures", async () => {
  const { p, siblingWrites } = mockPrisma({
    siblings: [
      { id: "alive", code: "nbs_cn_industrial_nonmetal_products_cyoy" },
      { id: "tombstone", code: "nbs_cn_industrial_collective_cyoy" },
    ],
    excludedKeys: ["mds:nbs_cn_industrial_collective_cyoy"],
  });
  const sub = { id: "failed", releasePackageId: "cn.nbs.industrial-production", retryCount: 0,
    instrument: { code: "nbs_cn_industrial_nonmetal_products_cyoy" } } as SubscriptionWithRelations;
  await backoffFailedPackage(p, sub, "HTTP 404", new Date("2026-11-27T12:00Z"));
  assert.equal(siblingWrites.length, 1);
  assert.deepEqual(siblingWrites[0]?.where, { id: { in: ["alive"] } });
  assert.match(String(siblingWrites[0]?.data.lastError), /package member nbs_cn_industrial_nonmetal_products_cyoy failed/);
});

test("fred-tombstoned siblings are not stamped with package-member failures", async () => {
  const { p, siblingWrites } = mockPrisma({
    siblings: [
      { id: "alive", code: "sched_fred_CPIAUCSL", sourceSeriesKey: "CPIAUCSL" },
      { id: "tombstone", code: "sched_fred_TEDRATE", sourceSeriesKey: "TEDRATE" },
    ],
    excludedKeys: ["fred:TEDRATE"],
  });
  const sub = { id: "failed", releasePackageId: "us.bls.cpi", retryCount: 0,
    instrument: { code: "sched_fred_CPIAUCSL" } } as SubscriptionWithRelations;
  await backoffFailedPackage(p, sub, "HTTP 500", new Date("2026-11-27T12:00Z"));
  assert.equal(siblingWrites.length, 1);
  assert.deepEqual(siblingWrites[0]?.where, { id: { in: ["alive"] } });
});
