/**
 * L3: minimal API contract checks against an isolated migrated database.
 * Imports Route Handlers directly (same pattern as billing integration).
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createIsolatedDatabase, runPrismaMigrateDeploy } from "./isolatedDb";

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

function assertNoLeak(body: string): void {
  const match = body.match(/passHash|passSalt|adminTotpSecret|BEGIN (RSA )?PRIVATE|DATABASE_URL|"stack"|at Object\./i);
  assert.equal(match, null, `response leaked sensitive content: ${match?.[0] ?? ""}`);
}

async function withMigratedDb<T>(fn: (url: string) => Promise<T>): Promise<T> {
  const isolated = await createIsolatedDatabase("finance_l3_api");
  try {
    runPrismaMigrateDeploy(isolated.url);
    process.env.DATABASE_URL = isolated.url;
    process.env.APP_BASE_URL = process.env.APP_BASE_URL ?? "http://localhost:3000";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    return await fn(isolated.url);
  } finally {
    await isolated.drop();
  }
}

async function seedUsers(url: string): Promise<{ freeToken: string; adminToken: string }> {
  const db = new PrismaClient({ datasources: { db: { url } } });
  const freeId = randomUUID();
  const adminId = randomUUID();
  const freeToken = randomUUID();
  const adminToken = randomUUID();
  const salt = randomBytes(16).toString("hex");
  try {
    await db.user.create({
      data: {
        id: freeId,
        username: "l3-free-user",
        email: "l3-free@example.com",
        emailVerifiedAt: new Date(),
        passHash: hashPassword("L3FreePass1!", salt),
        passSalt: salt,
        role: "user",
        plan: "standard",
        createdAt: new Date(),
      },
    });
    await db.user.create({
      data: {
        id: adminId,
        username: "l3-admin-user",
        email: "l3-admin@example.com",
        emailVerifiedAt: new Date(),
        passHash: hashPassword("L3AdminPass1!", salt),
        passSalt: salt,
        role: "admin",
        // Staff sessions require a bound TOTP secret; value is not decrypted on read paths.
        adminTotpSecret: "l3-test-totp-placeholder",
        plan: "pro",
        createdAt: new Date(),
      },
    });
    const expiresAt = new Date(Date.now() + 3600_000);
    await db.session.create({
      data: { token: freeToken, userId: freeId, createdAt: new Date(), expiresAt },
    });
    await db.session.create({
      data: { token: adminToken, userId: adminId, createdAt: new Date(), expiresAt },
    });
    await db.systemMacroChartPrefs.upsert({
      where: { id: "default" },
      create: { id: "default", prefs: { version: 1, templates: [] } },
      update: {},
    });
  } finally {
    await db.$disconnect();
  }
  return { freeToken, adminToken };
}

async function assertions(url: string): Promise<void> {
  // Point the shared prisma singleton at the isolated DB before importing routes.
  const { PrismaClient: PC } = await import("@prisma/client");
  (globalThis as typeof globalThis & { prisma?: InstanceType<typeof PC> }).prisma = new PC({
    datasources: { db: { url } },
    log: [],
  });

  const { freeToken, adminToken } = await seedUsers(url);
  const { NextRequest } = await import("next/server");
  const { GET: health } = await import("../../../src/app/api/health/route");
  const { GET: me } = await import("../../../src/app/api/auth/me/route");
  const { GET: adminFeatureAccess } = await import("../../../src/app/api/admin/feature-access/route");
  const { GET: macroPrefs, PUT: putMacroPrefs } = await import(
    "../../../src/app/api/tools/macro-chart-prefs/route"
  );
  const { GET: klines } = await import("../../../src/app/api/data/klines/route");
  const { GET: accessFeatures } = await import("../../../src/app/api/access/features/route");
  const { invalidateFeatureAccessCache } = await import("@/lib/access/featureAccess");
  const { registerOrReplaceKlineProvider } = await import(
    "@/lib/data/providers/klineProviderRegistry"
  );

  function req(path: string, init?: { method?: string; body?: unknown; session?: string }) {
    const headers: Record<string, string> = {
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    };
    if (init?.session) headers.Cookie = `finance_sid=${init.session}`;
    return new NextRequest(`http://localhost:3000${path}`, {
      method: init?.method ?? (init?.body ? "POST" : "GET"),
      headers,
      ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
    });
  }

  const healthRes = await health(req("/api/health"));
  assert.equal(healthRes.status, 200);
  const healthBody = (await healthRes.json()) as {
    ok: boolean; db: boolean; ts: string; requestId?: string;
  };
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.db, true);
  assert.ok(typeof healthBody.ts === "string" && healthBody.ts.length > 0);
  assert.ok(typeof healthBody.requestId === "string" && healthBody.requestId.length >= 8);
  assert.equal(healthRes.headers.get("x-request-id"), healthBody.requestId);
  assertNoLeak(JSON.stringify(healthBody));

  const anonMe = await me(req("/api/auth/me"));
  assert.equal(anonMe.status, 401);
  const anonBody = (await anonMe.json()) as { user: null };
  assert.equal(anonBody.user, null);
  assertNoLeak(JSON.stringify(anonBody));

  const freeMe = await me(req("/api/auth/me", { session: freeToken }));
  assert.equal(freeMe.status, 200);
  const freeBody = (await freeMe.json()) as { user: { username: string; role: string } };
  assert.equal(freeBody.user.username, "l3-free-user");
  assert.equal(freeBody.user.role, "user");
  assertNoLeak(JSON.stringify(freeBody));

  const { prisma } = await import("../../../src/lib/prisma");
  const { POST: backtest } = await import("../../../src/app/api/equity/backtest/route");
  const { POST: robustness } = await import("../../../src/app/api/equity/robustness/route");
  const { createBacktestWithAccess } = await import("../../../src/lib/auth/requirePro");
  const { getMemberUsage } = await import("../../../src/lib/billing/memberUsage");
  const { withResearchBudget } = await import("../../../src/lib/researchMcp/usage");
  const { userId } = await prisma.session.findUniqueOrThrow({ where: { token: freeToken } });
  await prisma.user.update({ where: { id: userId }, data: { plan: "pro", researchMcpMonthlyPoints: 2 } });

  assert.equal((await backtest(req("/api/equity/backtest", { session: freeToken, body: { config: {} } }))).status, 400);
  assert.equal((await robustness(req("/api/equity/robustness", { session: freeToken, body: { config: {}, spec: {} } }))).status, 400);
  assert.equal((await getMemberUsage(userId)).used, 0, "invalid requests cannot spend the shared quota");

  // Simulate downstream work after admission without launching background market-data jobs.
  const queued = async () => "queued";
  const [web, ai] = await Promise.all([
    createBacktestWithAccess(userId, queued),
    withResearchBudget(userId, 1, queued),
  ]);
  assert.equal(web.usedCredit, false);
  assert.equal(ai, "queued");
  assert.equal((await getMemberUsage(userId)).used, 2, "web and AI spend from the same account balance");
  const memberProfile = await (await me(req("/api/auth/me", { session: freeToken }))).json();
  assert.equal(memberProfile.user.memberUsage.remaining, 0);

  await prisma.user.update({ where: { id: userId }, data: { researchMcpMonthlyPoints: 3 } });
  const lastPoint = await Promise.allSettled([
    createBacktestWithAccess(userId, queued),
    withResearchBudget(userId, 1, queued),
  ]);
  assert.equal(lastPoint.filter(result => result.status === "fulfilled").length, 1, "only one request can spend the last point");
  assert.equal((await getMemberUsage(userId)).used, 3);
  await assert.rejects(createBacktestWithAccess(userId, queued), { code: "MEMBER_QUOTA_EXCEEDED" });
  await assert.rejects(withResearchBudget(userId, 1, queued), { code: "QUOTA_EXCEEDED" });
  await prisma.user.update({ where: { id: userId }, data: { creditBalance: 1 } });
  await assert.rejects(createBacktestWithAccess(userId, async () => { throw new Error("failed to queue"); }), /failed to queue/);
  assert.equal((await createBacktestWithAccess(userId, queued)).usedCredit, true);
  assert.equal(await prisma.creditLedgerEntry.count({ where: { userId, reason: "consume_backtest", delta: -1 } }), 1);
  await prisma.user.update({ where: { id: userId }, data: { plan: "standard", trialEndsAt: new Date(Date.now() + 60_000) } });
  assert.equal((await createBacktestWithAccess(userId, queued)).usedCredit, false, "trial backtests stay included");
  await prisma.user.update({ where: { id: userId }, data: { trialEndsAt: null } });

  assert.equal((await adminFeatureAccess(req("/api/admin/feature-access"))).status, 401);
  assert.equal(
    (await adminFeatureAccess(req("/api/admin/feature-access", { session: freeToken }))).status,
    403,
  );
  const adminOk = await adminFeatureAccess(req("/api/admin/feature-access", { session: adminToken }));
  assert.equal(adminOk.status, 200);
  const adminPayload = (await adminOk.json()) as { features: unknown[]; policy: unknown };
  assert.ok(Array.isArray(adminPayload.features));
  assert.ok(adminPayload.policy && typeof adminPayload.policy === "object");
  assertNoLeak(JSON.stringify(adminPayload));

  const prefsGet = await macroPrefs(req("/api/tools/macro-chart-prefs"));
  assert.equal(prefsGet.status, 200);
  const prefsBody = (await prefsGet.json()) as { prefs: null; user: null };
  assert.equal(prefsBody.prefs, null);
  assert.equal(prefsBody.user, null);

  const prefsPutAnon = await putMacroPrefs(
    req("/api/tools/macro-chart-prefs", { method: "PUT", body: { prefs: { version: 1 } } }),
  );
  assert.equal(prefsPutAnon.status, 401);

  const prefsPutFree = await putMacroPrefs(
    req("/api/tools/macro-chart-prefs", {
      method: "PUT",
      session: freeToken,
      body: { prefs: { layoutMode: 1, selectedKeys: ["fred:CPIAUCSL"] } },
    }),
  );
  assert.equal(prefsPutFree.status, 200);

  const prefsPutSystemAsFree = await putMacroPrefs(
    req("/api/tools/macro-chart-prefs", {
      method: "PUT",
      session: freeToken,
      body: { systemMacroChartPrefs: { version: 1, builtinTemplateOverrides: {} } },
    }),
  );
  assert.equal(prefsPutSystemAsFree.status, 403);

  invalidateFeatureAccessCache();
  const anonFeatures = await accessFeatures(req("/api/access/features"));
  assert.equal(anonFeatures.status, 200);
  assert.equal(anonFeatures.headers.get("cache-control"), "no-store");
  const anonFeaturesBody = (await anonFeatures.json()) as {
    features: string[];
    locked: string[];
  };
  assert.ok(Array.isArray(anonFeaturesBody.features));
  assert.ok(Array.isArray(anonFeaturesBody.locked));
  assert.ok(anonFeaturesBody.features.includes("macro"));
  assert.ok(anonFeaturesBody.features.includes("markets"));
  assertNoLeak(JSON.stringify(anonFeaturesBody));

  invalidateFeatureAccessCache();
  // Prisma model delegates expose methods via Proxy; node:test mock.method sees an
  // own property with value undefined. Override the own property for this assertion
  // and restore the original delegate method in finally.
  const origFindUnique = prisma.featureAccessPolicy.findUnique;
  Object.defineProperty(prisma.featureAccessPolicy, "findUnique", {
    configurable: true,
    writable: true,
    value: async () => {
      throw Object.assign(new Error("pool timed out"), { code: "P2024" });
    },
  });
  try {
    const unavailable = await accessFeatures(req("/api/access/features"));
    assert.equal(unavailable.status, 503);
    const unavailableBody = (await unavailable.json()) as { error: string; features?: unknown };
    assert.equal(unavailableBody.error, "功能权限暂时无法读取，请稍后重试");
    assert.equal(unavailableBody.features, undefined, "fail-closed must not return default catalog");
    assertNoLeak(JSON.stringify(unavailableBody));
  } finally {
    Object.defineProperty(prisma.featureAccessPolicy, "findUnique", {
      configurable: true,
      writable: true,
      value: origFindUnique,
    });
    invalidateFeatureAccessCache();
  }

  assert.equal(
    (await klines(req("/api/data/klines?fromSec=100&symbol=AAPL"))).status,
    400,
  );
  assert.equal(
    (await klines(req("/api/data/klines?before=1&fromSec=1&toSec=2&symbol=AAPL"))).status,
    400,
  );
  assert.equal((await klines(req("/api/data/klines?source=nope&symbol=AAPL"))).status, 400);
  const badSource = await klines(req("/api/data/klines?source=nope&symbol=AAPL"));
  const badSourceBody = await badSource.text();
  assertNoLeak(badSourceBody);

  // Happy path without live Yahoo: replace the yahoo provider with a deterministic fixture.
  const day = 86_400;
  const start = 1_700_000_000;
  registerOrReplaceKlineProvider({
    id: "yahoo",
    capabilities: {
      label: "L3 fixture",
      supportsExplicitTimeRange: true,
      supportsBeforePagination: true,
      honorsPriceAdjustment: true,
    },
    isAvailable: () => true,
    async fetch(fetchReq) {
      const candles = Array.from({ length: 5 }, (_, i) => ({
        time: (start + i * day) as import("lightweight-charts").UTCTimestamp,
        open: 100 + i,
        high: 101 + i,
        low: 99 + i,
        close: 100.5 + i,
      }));
      return {
        source: "yahoo",
        symbol: fetchReq.symbol,
        interval: fetchReq.interval,
        candles,
        volumes: candles.map(() => 1_000),
        hasMoreOlder: false,
        attribution: "l3-fixture",
      };
    },
  });

  const happy = await klines(req("/api/data/klines?symbol=AAPL&interval=1d&limit=5&adjust=forward"));
  assert.equal(happy.status, 200);
  const happyBody = (await happy.json()) as {
    source: string;
    symbol: string;
    interval: string;
    candles: { time: number; open: number; high: number; low: number; close: number }[];
    volumes?: number[];
    hasMoreOlder?: boolean;
  };
  assert.equal(happyBody.source, "yahoo");
  assert.equal(happyBody.symbol, "AAPL");
  assert.equal(happyBody.interval, "1d");
  assert.equal(happyBody.candles.length, 5);
  assert.equal(happyBody.volumes?.length, 5);
  assert.equal(happyBody.hasMoreOlder, false);
  for (const candle of happyBody.candles) {
    assert.ok(candle.high >= candle.low);
    assert.ok(candle.open > 0 && candle.close > 0);
  }
  assertNoLeak(JSON.stringify(happyBody));

  const { queryMarketData } = await import("@/lib/market/data");
  const partner = await prisma.instrument.create({
    data: { code: "census_us_trade_imports_country_nsa_2410", name: "Census partner fixture", kind: "MACRO_SERIES", freqLabel: "月", unit: "百万美元" },
  });
  const october = new Date("2024-10-01"), november = new Date("2024-11-01");
  const census = { instrumentId: partner.id, source: "us_census_ft900_seed" };
  await prisma.macroObservation.createMany({ data: [
    { instrumentId: partner.id, obsDate: october, value: 42 },
    { instrumentId: partner.id, obsDate: november, value: 0 },
  ] });
  await prisma.macroObservationVintage.createMany({ data: [
    { ...census, obsDate: october, value: 0, availableAt: new Date("2024-09-24") },
    { ...census, obsDate: november, value: 0, availableAt: new Date("2024-09-24") },
    { ...census, obsDate: october, value: 42, availableAt: new Date("2024-12-10") },
    { ...census, obsDate: november, value: 0, availableAt: new Date("2025-01-10") },
  ] });
  const marketInput = { indicatorIds: [partner.id], startDate: "2024-10-01", endDate: "2024-12-31" };
  const before = { ...marketInput, dataCutoff: "2024-12-01T00:00:00Z" };
  assert.deepEqual((await queryMarketData(before)).series[0].points, []);
  assert.deepEqual((await queryMarketData({ ...before, resample: "quarterly_last" })).series[0].points, []);
  const verified = await queryMarketData({ ...marketInput, dataCutoff: "2025-02-01T00:00:00Z" });
  assert.deepEqual(verified.series[0].points.map(p => p.value), [42, 0]);
  assert.deepEqual(verified.series[0].points.map(p => p.revised), [null, null]);

  console.log(
    "PASS: health, auth/me, admin feature-access, access/features, macro-chart-prefs, klines validation+happy",
  );
  console.log("PASS: Census market data excludes pre-period placeholders and retains a released zero");
}

async function main(): Promise<void> {
  await withMigratedDb(assertions);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
