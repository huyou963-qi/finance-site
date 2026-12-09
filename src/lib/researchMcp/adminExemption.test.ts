import assert from "node:assert/strict";
import test from "node:test";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextRequest } from "next/server";
import type { Instrument, PrismaClient } from "@prisma/client";
import type { ResearchPrincipal } from "./oauth";
import type { ResearchMcpAuditRecord } from "./tools";

const prisma = {
  instrument: { findFirst() {}, findMany() {} },
  macroObservation: { findMany() {}, aggregate() {} },
  macroObservationVintage: { findMany() {} },
  user: { findUnique() {}, findMany() {} },
  featureAccessPolicy: { findUnique() {} },
  weeklyOAuthCredential: { findUnique() {} },
  researchMcpUsage: { findUnique() {}, upsert() {} },
  researchMcpCall: { deleteMany() {}, count() {}, findFirst() {}, groupBy() {}, create() {}, updateMany() {} },
  $queryRaw() {},
  $executeRaw() {},
  $transaction() {},
};
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;

const modules = Promise.all([import("./oauth"), import("./tools"), import("./usage")]);

const adminPrincipal: ResearchPrincipal = {
  id: "admin-1",
  username: "superadmin",
  role: "admin",
  plan: "standard",
  planExpiresAt: null,
  trialEndsAt: null,
  creditBalance: 0,
  enabledFeatures: ["macro", "markets", "equity-stock-data"],
  scopes: ["research:read"],
  grantId: "grant-admin-1",
  clientId: "gekkotech-research",
};

const memberPrincipal: ResearchPrincipal = {
  id: "member-1",
  username: "pro_member",
  role: "user",
  plan: "pro",
  planExpiresAt: new Date("2099-01-01"),
  trialEndsAt: null,
  creditBalance: 0,
  enabledFeatures: ["macro", "markets", "equity-stock-data"],
  scopes: ["research:read"],
  grantId: "grant-member-1",
  clientId: "Primary",
};

const sampleIndicator = {
  id: "c79277d3-1091-45a9-acab-52e6999bed1d",
  code: "sched_fred_DGS10",
  fredSeriesId: "DGS10",
  kind: "MACRO_SERIES",
  name: "美国10年期国债收益率",
  nameEn: "10-Year Treasury Yield",
  shortName: "US10Y",
  description: "Daily Treasury yield",
  freqLabel: "日",
  unit: "%",
  tickerSymbol: null,
  metadata: { countryCode: "US" },
  updatedAt: new Date("2026-12-08"),
} as unknown as Instrument;

async function callMcp(
  method: string,
  params: unknown,
  user: ResearchPrincipal,
  audits?: ResearchMcpAuditRecord[],
) {
  const [, { createResearchMcpServer }] = await modules;
  const server = createResearchMcpServer(user, audits ? { onAudit: record => audits.push(record) } : undefined);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(new Request("https://example.com/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    assert.equal(response.status, 200);
    return response.json();
  } finally {
    await server.close();
  }
}

test("isResearchAdminExempt only accepts active MFA-enabled superadmins", async () => {
  const [, , { isResearchAdminExempt }] = await modules;
  assert.equal(isResearchAdminExempt({ role: "admin", status: "active", adminTotpSecret: "enc-secret" }), true);
  assert.equal(isResearchAdminExempt({ role: "admin", status: "active", adminTotpSecret: null }), false);
  assert.equal(isResearchAdminExempt({ role: "admin", status: "suspended", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt({ role: "admin", status: "closed", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt({ role: "admin_support", status: "active", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt({ role: "admin_membership", status: "active", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt({ role: "admin_orders", status: "active", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt({ role: "user", status: "active", adminTotpSecret: "enc-secret" }), false);
  assert.equal(isResearchAdminExempt(null), false);
  assert.equal(isResearchAdminExempt(undefined), false);
});

test("admin bypasses points quota and member rate/concurrency limits, emits audit, and keeps infra guards", async t => {
  const now = new Date("2026-12-08T01:00:00Z");
  let recentCount = 50; // exceeds regular 20/min
  let activeRows: { userId: string; _count: { _all: number } }[] = [{ userId: adminPrincipal.id, _count: { _all: 3 } }]; // exceeds regular 2/account
  let usageUpsertCalls = 0;
  let lockFailuresRemaining = 1; // verify transient lock contention retry works smoothly

  const dbUsers: Record<string, { id: string; role: string; status: string; adminTotpSecret: string | null; researchMcpMonthlyPoints: number | null }> = {
    [adminPrincipal.id]: { id: adminPrincipal.id, role: "admin", status: "active", adminTotpSecret: "totp-ok", researchMcpMonthlyPoints: 0 },
    [memberPrincipal.id]: { id: memberPrincipal.id, role: "user", status: "active", adminTotpSecret: null, researchMcpMonthlyPoints: 1000 },
  };

  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      if (strings[0]?.includes("pg_try_advisory")) {
        if (lockFailuresRemaining > 0) {
          lockFailuresRemaining -= 1;
          return [{ locked: false }];
        }
        return [{ locked: true }];
      }
      return [{ now }];
    },
    $executeRaw: async () => 0,
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => dbUsers[where.id] ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map(id => dbUsers[id]).filter(Boolean),
    },
    researchMcpCall: {
      deleteMany: async () => ({ count: 0 }),
      count: async () => recentCount,
      findFirst: async () => ({ startedAt: new Date(now.getTime() - 40_000) }),
      groupBy: async () => activeRows,
      create: async () => ({}),
    },
    researchMcpUsage: {
      findUnique: async ({ where }: { where: { userId_month: { userId: string } } }) =>
        ({ used: where.userId_month.userId === adminPrincipal.id ? 999 : 0 }),
      upsert: async () => { usageUpsertCalls += 1; return {}; },
    },
    macroObservation: { findMany: async () => [{ obsDate: new Date("2026-12-01"), value: 4.25 }] },
    macroObservationVintage: { findMany: async () => [] },
  };

  t.mock.method(prisma, "$transaction", async (work: (client: typeof tx) => unknown) => work(tx));
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
  t.mock.method(prisma.user, "findUnique", async ({ where }: { where: { id: string } }) => dbUsers[where.id] ?? null);
  t.mock.method(prisma.researchMcpUsage, "findUnique", async () => ({ used: 0 }));
  t.mock.method(prisma.instrument, "findFirst", async () => sampleIndicator);

  const audits: ResearchMcpAuditRecord[] = [];
  const ok = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, adminPrincipal, audits);

  assert.equal(ok.result.isError, false, JSON.stringify(ok.result));
  assert.equal(usageUpsertCalls, 0);
  assert.equal(audits.length, 1);
  assert.equal(audits[0]!.userId, adminPrincipal.id);
  assert.equal(audits[0]!.role, "admin");
  assert.equal(audits[0]!.adminExempt, true);
  assert.equal(audits[0]!.grantId, adminPrincipal.grantId);
  assert.equal(audits[0]!.clientId, adminPrincipal.clientId);
  assert.equal(audits[0]!.toolName, "query_macro_data");
  assert.equal(audits[0]!.status, "ok");
  assert.equal(audits[0]!.errorCode, null);
  assert.ok(audits[0]!.estimatedPoints > 0);
  assert.equal(audits[0]!.chargedPoints, 0);
  assert.ok(audits[0]!.responseBytes > 0);
  assert.ok(audits[0]!.durationMs >= 0);
  assert.match(audits[0]!.calledAt, /^\d{4}-\d{2}-\d{2}T/);

  // get_usage reports admin exemption clearly
  const usageRes = await callMcp("tools/call", { name: "get_usage", arguments: {} }, adminPrincipal, audits);
  assert.equal(usageRes.result.isError, false);
  const usage = usageRes.result.structuredContent;
  assert.equal(usage.exempt, true);
  assert.equal(usage.exemptionReason, "admin_role");
  assert.equal(usage.pointsExempt, true);
  assert.equal(usage.businessRateLimitExempt, true);
  assert.equal(usage.limit, null);
  assert.equal(usage.remaining, null);
  assert.equal(usage.callsPerMinute, null);
  assert.equal(usage.accountConcurrency, null);
  assert.equal(usage.infraProtection.adminMaxConcurrency, 4);
  assert.equal(usage.infraProtection.infraMaxConcurrency, 8);
  assert.equal(usage.infraProtection.adminBurstCallsPerMinute, 300);

  // Concurrent admin calls (4 simultaneous calls) succeed cleanly within adminConcurrency=4
  activeRows = [];
  recentCount = 40;
  const concurrentResults = await Promise.all(
    Array.from({ length: 4 }, () =>
      callMcp("tools/call", {
        name: "query_macro_data",
        arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
      }, adminPrincipal, audits)),
  );
  assert.ok(concurrentResults.every(r => r.result.isError === false));
  assert.equal(usageUpsertCalls, 0);

  // Regular member is NOT starved when admin occupies 4 admin concurrency slots
  recentCount = 0;
  activeRows = [{ userId: adminPrincipal.id, _count: { _all: 4 } }];
  const memberRes = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, memberPrincipal, audits);
  assert.equal(memberRes.result.isError, false, JSON.stringify(memberRes.result));
  assert.equal(usageUpsertCalls, 1);
  assert.equal(audits.at(-1)!.adminExempt, false);
  assert.ok(audits.at(-1)!.chargedPoints > 0);

  // Infrastructure guard still stops admin at adminMaxConcurrency (4)
  const adminInfraConcurrency = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, adminPrincipal, audits);
  assert.equal(adminInfraConcurrency.result.isError, true);
  assert.equal(adminInfraConcurrency.result.structuredContent.error.code, "BUSY");
  assert.equal(adminInfraConcurrency.result.structuredContent.error.reason, "infra_concurrency");
  assert.equal(audits.at(-1)!.status, "rejected_budget");
  assert.equal(audits.at(-1)!.adminExempt, true);
  assert.equal(audits.at(-1)!.chargedPoints, 0);

  // Infrastructure guard still stops runaway burst at 300 calls/min
  activeRows = [];
  recentCount = 300;
  const adminBurst = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, adminPrincipal, audits);
  assert.equal(adminBurst.result.isError, true);
  assert.equal(adminBurst.result.structuredContent.error.code, "BUSY");
  assert.equal(adminBurst.result.structuredContent.error.reason, "infra_burst_protection");
  assert.equal(audits.at(-1)!.budgetReason, "infra_burst_protection");

  // Exemption never bypasses OAuth scopes
  recentCount = 0;
  const deniedScope = await callMcp("tools/call", { name: "get_my_watchlist", arguments: {} }, adminPrincipal, audits);
  assert.equal(deniedScope.result.isError, true);
  assert.equal(deniedScope.result.structuredContent.error.code, "insufficient_scope");
  assert.equal(audits.at(-1)!.status, "denied_scope");
  assert.equal(audits.at(-1)!.errorCode, "insufficient_scope");

  // Verified MFA admin is NOT capped by the 80-year Pro range limit (can run 100+ year macro queries)
  const centuryRange = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "1920-01-01", endDate: "2026-12-08" },
  }, adminPrincipal, audits);
  assert.equal(centuryRange.result.isError, false, JSON.stringify(centuryRange.result));
  assert.equal(centuryRange.result.structuredContent.effectiveMaxPoints, null);
  assert.equal(centuryRange.result.structuredContent.maxTotalPoints, null);

  // Regular Pro member IS capped at 80 years (75y succeeds, >80y rejected)
  const member75y = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "1951-01-01", endDate: "2026-12-08" },
  }, memberPrincipal, audits);
  assert.equal(member75y.result.isError, false, JSON.stringify(member75y.result));

  const memberTooWide = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "1940-01-01", endDate: "2026-12-08" },
  }, memberPrincipal, audits);
  assert.equal(memberTooWide.result.isError, true);
  assert.match(JSON.stringify(memberTooWide.result), /80年|INVALID_INPUT/);
});

test("non-admin cannot spoof admin role via client params, headers, connection name Primary, or forged principal", async t => {
  const [{ authenticateResearch, researchResource }] = await modules;
  const previousClients = process.env.RESEARCH_MCP_OAUTH_CLIENTS;
  process.env.RESEARCH_MCP_OAUTH_CLIENTS = JSON.stringify([
    { clientId: "Primary", name: "Primary", redirectUris: ["https://client.example/cb"] },
  ]);
  t.after(() => {
    if (previousClients === undefined) delete process.env.RESEARCH_MCP_OAUTH_CLIENTS;
    else process.env.RESEARCH_MCP_OAUTH_CLIENTS = previousClients;
  });

  // 1. OAuth authentication ignores spoofed headers and "Primary" clientId; reads authoritative DB user role.
  t.mock.method(prisma.weeklyOAuthCredential, "findUnique", async () => ({
    kind: "access",
    consumedAt: null,
    expiresAt: new Date("2099-01-01"),
    grantId: "grant-primary",
    grant: {
      userId: memberPrincipal.id,
      clientId: "Primary",
      resource: researchResource(),
      scope: "research:read",
      revokedAt: null,
      expiresAt: new Date("2099-01-01"),
    },
  }));
  t.mock.method(prisma.user, "findUnique", async () => ({
    id: memberPrincipal.id,
    username: memberPrincipal.username,
    role: "user",
    status: "active",
    adminTotpSecret: null,
    plan: "pro",
    planExpiresAt: new Date("2099-01-01"),
    trialEndsAt: null,
    creditBalance: 0,
    researchMcpMonthlyPoints: 1000,
  }));
  t.mock.method(prisma.featureAccessPolicy, "findUnique", async () => ({
    policy: { features: { "research-mcp": { status: "released" }, macro: { status: "released" } } },
  }));

  const token = "A".repeat(43);
  const req = new NextRequest("https://example.com/api/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "x-admin": "true",
      "x-role": "admin",
      "x-oauth-connection": "Primary",
      "x-mcp-connection": "Primary",
    },
  });
  const principal = await authenticateResearch(req);
  assert.equal(principal.id, memberPrincipal.id);
  assert.equal(principal.role, "user");
  assert.equal(principal.clientId, "Primary");

  // 2. Spoofed tool arguments are rejected by strict Zod schema.
  const spoofedArgs = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: {
      indicatorIds: [sampleIndicator.id],
      startDate: "2026-11-01",
      endDate: "2026-12-08",
      isAdmin: true,
      role: "admin",
      connectionName: "Primary",
    },
  }, memberPrincipal);
  assert.equal(spoofedArgs.result.isError, true);
  assert.match(JSON.stringify(spoofedArgs.result), /Unrecognized key|INVALID_INPUT/);

  // 3. Even if an in-memory principal claims role: "admin", DB admission re-verifies userId and enforces member rate limit.
  const now = new Date("2026-12-08T01:00:00Z");
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) =>
      strings[0]?.includes("pg_try_advisory") ? [{ locked: true }] : [{ now }],
    user: {
      findUnique: async (): Promise<{ role: string; status: string; adminTotpSecret: string | null; researchMcpMonthlyPoints: number | null }> =>
        ({ role: "user", status: "active", adminTotpSecret: null, researchMcpMonthlyPoints: 1000 }),
      findMany: async () => [],
    },
    researchMcpCall: {
      deleteMany: async () => ({}),
      count: async () => 20, // at member 20/min limit
      findFirst: async () => ({ startedAt: new Date(now.getTime() - 30_000) }),
      groupBy: async () => [],
      create: async () => ({}),
    },
    researchMcpUsage: { findUnique: async () => ({ used: 0 }), upsert: async () => ({}) },
  };
  t.mock.method(prisma, "$transaction", async (work: (client: typeof tx) => unknown) => work(tx));

  const forgedPrincipal: ResearchPrincipal = { ...memberPrincipal, role: "admin", clientId: "Primary" };
  const blocked = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, forgedPrincipal);
  assert.equal(blocked.result.isError, true);
  assert.equal(blocked.result.structuredContent.error.code, "RATE_LIMITED");
  assert.equal(blocked.result.structuredContent.error.reason, "request_rate");

  // 4. Staff role (e.g. admin_support) also does NOT get superadmin exemption.
  tx.user.findUnique = async () => ({ role: "admin_support", status: "active", adminTotpSecret: "totp-ok", researchMcpMonthlyPoints: 1000 });
  const staffBlocked = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "2026-11-01", endDate: "2026-12-08" },
  }, forgedPrincipal);
  assert.equal(staffBlocked.result.isError, true);
  assert.equal(staffBlocked.result.structuredContent.error.code, "RATE_LIMITED");

  // 5. Forged in-memory admin (or admin without MFA) cannot bypass Pro 80-year / 8-indicator data limits even when under rate limit
  t.mock.method(prisma.researchMcpCall, "updateMany", async () => ({ count: 1 }));
  tx.researchMcpCall.count = async () => 0;
  tx.user.findUnique = async () => ({ role: "admin", status: "active", adminTotpSecret: null, researchMcpMonthlyPoints: 1000 });
  const noMfaTooWide = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds: [sampleIndicator.id], startDate: "1920-01-01", endDate: "2026-12-08" },
  }, forgedPrincipal);
  assert.equal(noMfaTooWide.result.isError, true);
  assert.equal(noMfaTooWide.result.structuredContent.error.code, "INVALID_INPUT");
});

test("admin has zero macro query/calc caps (10 indicators, >6000 daily points, rolling window >260) while Pro member is constrained", async t => {
  // Build 10 daily indicators (>8 Pro limit) spanning 2003-01-02 .. 2026-12-07 (~6,244 weekdays)
  const indicatorIds = Array.from({ length: 10 }, (_, idx) => `10000000-0000-4000-8000-0000000000${String(idx + 1).padStart(2, "0")}`);
  const instruments = indicatorIds.map((id, idx) => ({
    ...sampleIndicator,
    id,
    code: `sched_fred_DAILY_${idx + 1}`,
    fredSeriesId: `DAILY_${idx + 1}`,
    name: `Daily Macro ${idx + 1}`,
  }));

  const weekdays: Date[] = [];
  for (let ms = Date.UTC(2003, 0, 2); ms <= Date.UTC(2026, 11, 7); ms += 86_400_000) {
    const d = new Date(ms);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) weekdays.push(d);
  }
  assert.ok(weekdays.length > 6000, `expected >6000 daily observations, got ${weekdays.length}`);

  const seriesByInstrument = new Map<string, { obsDate: Date; value: number }[]>(
    indicatorIds.map((id, idx) => [
      id,
      weekdays.map((obsDate, dayIdx) => ({ obsDate, value: Number((idx + 1 + dayIdx * 0.001).toFixed(4)) })),
    ]),
  );

  // Real in-memory stateful ledger for ResearchMcpCall and ResearchMcpUsage
  const callRows: { id: string; userId: string; startedAt: Date; leaseUntil: Date }[] = [];
  const usageByUser = new Map<string, number>();
  const dbUsers: Record<string, { id: string; role: string; status: string; adminTotpSecret: string | null; researchMcpMonthlyPoints: number | null }> = {
    [adminPrincipal.id]: { id: adminPrincipal.id, role: "admin", status: "active", adminTotpSecret: "totp-ok", researchMcpMonthlyPoints: 1000 },
    [memberPrincipal.id]: { id: memberPrincipal.id, role: "user", status: "active", adminTotpSecret: null, researchMcpMonthlyPoints: 1000 },
  };
  let clockMs = Date.UTC(2026, 11, 8, 1, 0, 0);

  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      if (strings[0]?.includes("pg_try_advisory")) return [{ locked: true }];
      if (strings[0]?.includes("pg_advisory_xact_lock")) return [];
      clockMs += 100;
      return [{ now: new Date(clockMs) }];
    },
    $executeRaw: async () => 0,
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => dbUsers[where.id] ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map(id => dbUsers[id]).filter(Boolean),
    },
    researchMcpCall: {
      deleteMany: async ({ where }: { where: { startedAt: { lt: Date }; leaseUntil: { lte: Date } } }) => {
        for (let i = callRows.length - 1; i >= 0; i -= 1) {
          if (callRows[i]!.startedAt < where.startedAt.lt && callRows[i]!.leaseUntil <= where.leaseUntil.lte) {
            callRows.splice(i, 1);
          }
        }
        return { count: 0 };
      },
      count: async ({ where }: { where: { userId: string; startedAt: { gte: Date } } }) =>
        callRows.filter(r => r.userId === where.userId && r.startedAt >= where.startedAt.gte).length,
      findFirst: async ({ where, skip = 0 }: { where: { userId: string; startedAt: { gte: Date } }; skip?: number }) => {
        const sorted = callRows
          .filter(r => r.userId === where.userId && r.startedAt >= where.startedAt.gte)
          .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
        return sorted[skip] ?? null;
      },
      groupBy: async ({ where }: { where: { leaseUntil: { gt: Date } } }) => {
        const counts = new Map<string, number>();
        for (const r of callRows) {
          if (r.leaseUntil > where.leaseUntil.gt) counts.set(r.userId, (counts.get(r.userId) ?? 0) + 1);
        }
        return [...counts.entries()].map(([userId, count]) => ({ userId, _count: { _all: count } }));
      },
      create: async ({ data }: { data: { id: string; userId: string; startedAt: Date; leaseUntil: Date } }) => {
        callRows.push({ ...data });
        return data;
      },
    },
    researchMcpUsage: {
      findUnique: async ({ where }: { where: { userId_month: { userId: string } } }) => {
        const used = usageByUser.get(where.userId_month.userId);
        return used === undefined ? null : { used };
      },
      upsert: async ({ where, create, update }: {
        where: { userId_month: { userId: string } };
        create: { used: number };
        update: { used: { increment: number } };
      }) => {
        const uid = where.userId_month.userId;
        const prev = usageByUser.get(uid);
        const next = prev === undefined ? create.used : prev + update.used.increment;
        usageByUser.set(uid, next);
        return { used: next };
      },
    },
    macroObservation: {
      findMany: async ({ where, take }: {
        where: { instrumentId: string; obsDate: { gte?: Date; lte?: Date; gt?: Date } };
        take?: number;
      }) => {
        const all = seriesByInstrument.get(where.instrumentId) ?? [];
        const filtered = all.filter(row =>
          (!where.obsDate.gte || row.obsDate >= where.obsDate.gte)
          && (!where.obsDate.lte || row.obsDate <= where.obsDate.lte)
          && (!where.obsDate.gt || row.obsDate > where.obsDate.gt));
        return take != null ? filtered.slice(0, take) : filtered;
      },
    },
    macroObservationVintage: {
      findMany: async () => [],
    },
  };

  t.mock.method(prisma, "$transaction", async (work: (client: typeof tx) => unknown) => work(tx));
  t.mock.method(prisma.researchMcpCall, "updateMany", async ({ where, data }: { where: { id: string }; data: { leaseUntil: Date } }) => {
    const row = callRows.find(r => r.id === where.id);
    if (row) row.leaseUntil = data.leaseUntil;
    return { count: row ? 1 : 0 };
  });
  t.mock.method(prisma.instrument, "findFirst", async ({ where }: { where: { OR: Record<string, unknown>[] } }) =>
    instruments.find(row => where.OR.some(c => c.id === row.id || c.code === row.code || c.fredSeriesId === row.fredSeriesId)) ?? null);

  // 1. Admin pulls ALL 10 daily indicators (>6000 dates) in a SINGLE untruncated call when maxPoints is omitted!
  const audits: ResearchMcpAuditRecord[] = [];
  const fullPull = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: {
      indicatorIds,
      startDate: "2003-01-01",
      endDate: "2026-12-08",
      frequency: "daily",
    },
  }, adminPrincipal, audits);
  assert.equal(fullPull.result.isError, false, JSON.stringify(fullPull.result));
  assert.equal(fullPull.result.structuredContent.series.length, 10);
  assert.equal(fullPull.result.structuredContent.truncated, false);
  assert.equal(fullPull.result.structuredContent.nextCursor, null);
  assert.equal(fullPull.result.structuredContent.effectiveMaxPoints, null);
  assert.equal(fullPull.result.structuredContent.maxTotalPoints, null);
  assert.equal(fullPull.result.structuredContent.series[0].points.length, weekdays.length);
  assert.equal(usageByUser.get(adminPrincipal.id) ?? 0, 0);

  // 2. Admin can also paginate with explicit maxPoints (honored verbatim without 2000/N division)
  const pagedAdmin = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: {
      indicatorIds: indicatorIds.slice(0, 8),
      startDate: "2003-01-01",
      endDate: "2026-12-08",
      frequency: "daily",
      maxPoints: 1500,
    },
  }, adminPrincipal, audits);
  assert.equal(pagedAdmin.result.isError, false);
  assert.equal(pagedAdmin.result.structuredContent.effectiveMaxPoints, 1500);
  assert.equal(pagedAdmin.result.structuredContent.series[0].points.length, 1500);
  assert.equal(pagedAdmin.result.structuredContent.truncated, true);

  // 3. Admin calculate_macro_series bypasses 1000/5000 point cap AND 260 rolling window cap
  const adminRolling = await callMcp("tools/call", {
    name: "calculate_macro_series",
    arguments: {
      operation: "rolling_mean",
      leftIndicatorId: indicatorIds[0],
      startDate: "2003-01-01",
      endDate: "2026-12-08",
      window: 500,
    },
  }, adminPrincipal, audits);
  assert.equal(adminRolling.result.isError, false, JSON.stringify(adminRolling.result));
  assert.equal(adminRolling.result.structuredContent.points.length, weekdays.length);
  assert.equal(adminRolling.result.structuredContent.validSamples, weekdays.length - 499);
  assert.equal(usageByUser.get(adminPrincipal.id) ?? 0, 0);

  // 4. Regular Pro member is still constrained: >8 indicators rejected, window >260 rejected, 2000/8=250 cap & rate/quota enforced
  const member10Ids = await callMcp("tools/call", {
    name: "query_macro_data",
    arguments: { indicatorIds, startDate: "2026-01-01", endDate: "2026-12-08" },
  }, memberPrincipal);
  assert.equal(member10Ids.result.isError, true);

  const memberBigWindow = await callMcp("tools/call", {
    name: "calculate_macro_series",
    arguments: { operation: "rolling_mean", leftIndicatorId: indicatorIds[0], startDate: "2024-01-01", endDate: "2026-12-08", window: 500 },
  }, memberPrincipal);
  assert.equal(memberBigWindow.result.isError, true);

  const member8Ids = indicatorIds.slice(0, 8);
  let memberCursor: string | undefined;
  let memberErrorCode: string | null = null;
  let memberFirstEffectiveMax: number | null = null;
  for (let i = 0; i < 30; i += 1) {
    const res = await callMcp("tools/call", {
      name: "query_macro_data",
      arguments: {
        indicatorIds: member8Ids,
        startDate: "2003-01-01",
        endDate: "2026-12-08",
        frequency: "daily",
        maxPoints: 1000,
        ...(memberCursor ? { cursor: memberCursor } : {}),
      },
    }, memberPrincipal);
    if (res.result.isError) {
      memberErrorCode = res.result.structuredContent.error.code;
      break;
    }
    if (memberFirstEffectiveMax == null) memberFirstEffectiveMax = res.result.structuredContent.effectiveMaxPoints;
    memberCursor = res.result.structuredContent.nextCursor ?? undefined;
    if (!memberCursor) break;
  }
  assert.equal(memberFirstEffectiveMax, 250); // Pro keeps 2000 / 8 = 250 cap
  assert.ok(
    memberErrorCode === "RATE_LIMITED" || memberErrorCode === "QUOTA_EXCEEDED",
    `expected regular member to hit RATE_LIMITED or QUOTA_EXCEEDED, got ${memberErrorCode}`,
  );
  assert.ok((usageByUser.get(memberPrincipal.id) ?? 0) > 0, "regular member points must be deducted");
});
