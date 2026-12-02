import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { PrismaClient } from "@prisma/client";

/**
 * Mirror market/researchMcp tests: install a lightweight prisma stub on
 * globalThis before importing featureAccess so loadFeatureAccessPolicy never
 * opens a real DB connection in unit tests.
 */
const prisma = {
  featureAccessPolicy: {
    findUnique() {
      return Promise.resolve(null);
    },
  },
};
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;

const accessModule = import("./featureAccess");
const catalogModule = import("./featureCatalog");

async function loadModule(t: TestContext) {
  const mod = await accessModule;
  mod.invalidateFeatureAccessCache();
  t.after(() => mod.invalidateFeatureAccessCache());
  return mod;
}

test("missing policy row uses catalog defaults and caches the result", async (t) => {
  const { loadFeatureAccessPolicy, invalidateFeatureAccessCache } = await loadModule(t);
  const { defaultFeatureAccessPolicy } = await catalogModule;
  let calls = 0;
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => {
    calls += 1;
    return null;
  });

  const first = await loadFeatureAccessPolicy();
  const second = await loadFeatureAccessPolicy();
  assert.deepEqual(first, defaultFeatureAccessPolicy());
  assert.equal(first, second);
  assert.equal(calls, 1);

  invalidateFeatureAccessCache();
  await loadFeatureAccessPolicy();
  assert.equal(calls, 2);
});

test("temporary database errors fail closed and are not cached", async (t) => {
  const { loadFeatureAccessPolicy, invalidateFeatureAccessCache } = await loadModule(t);
  const { defaultFeatureAccessPolicy } = await catalogModule;

  for (const code of ["P1001", "P1002", "P1017", "P2024"]) {
    invalidateFeatureAccessCache();
    // Initialization errors use errorCode; pool timed-out requests use code.
    const fields = code === "P2024" ? { code } : { errorCode: code };
    t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => {
      throw Object.assign(new Error(`db ${code}`), fields);
    });
    await assert.rejects(
      () => loadFeatureAccessPolicy(),
      (error: unknown) => {
        if (!(error instanceof Error)) return false;
        const record = error as { code?: string; errorCode?: string };
        return record.code === code || record.errorCode === code;
      },
    );
  }

  invalidateFeatureAccessCache();
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => null);
  assert.deepEqual(await loadFeatureAccessPolicy(), defaultFeatureAccessPolicy());
});

test("stored policy is normalized and does not fall back on read success", async (t) => {
  const { loadFeatureAccessPolicy } = await loadModule(t);
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => ({
    policy: {
      version: 2,
      features: {
        macro: { status: "released", proOnly: true, preview: { visitor: false, standard: false, pro: false } },
      },
    },
  }));

  const policy = await loadFeatureAccessPolicy();
  assert.equal(policy.features.macro?.proOnly, true);
  assert.equal(policy.features.macro?.status, "released");
  assert.ok(policy.features.articles, "missing catalog ids are filled from defaults");
});
