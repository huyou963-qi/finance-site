/** Isolated PostgreSQL test database; never migrates or writes the configured application DB. */
import assert from "node:assert/strict";
import { randomInt, randomUUID, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { PrismaClient } from "@prisma/client";

async function isolatedDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) throw new Error("Billing integration requires local PostgreSQL");
  const name = `finance_zpay_test_${randomUUID().replaceAll("-", "")}`;
  const adminUrl = new URL(url); adminUrl.pathname = "/postgres";
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  let created = false;
  const schemaDir = mkdtempSync(join(tmpdir(), "zpay-schema-"));
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`); created = true;
    url.pathname = `/${name}`;
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url.toString(), NODE_ENV: "test", APP_BASE_URL: "http://localhost:3000", ZPAY_PID: "123456", ZPAY_KEY: "billing-test-key-never-real", ZPAY_ENABLED: "true", ZPAY_METHODS: "alipay,wxpay" };
    // Reconstruct the pre-payment schema from the working schema, so this also works after merge.
    const added = new Set(["paymentMethod", "merchantId", "idempotencyKey", "providerTradeNo", "fulfilledAt", "lastCheckedAt", "nextCheckAt", "checkAttempts", "lastErrorCode", "events", "pricingSnapshot"]);
    const baseline = readFileSync("prisma/schema.prisma", "utf8").replace(/model PaymentEvent \{[\s\S]*?\n\}/, "").replace(/model BillingConfiguration \{[\s\S]*?\n\}/, "").replace(/model BillingConfigurationAudit \{[\s\S]*?\n\}/, "").replace("amountCny   Float", "amountCny   Int").replace(/model PaymentOrder \{[\s\S]*?\n\}/, block => block.split("\n").filter(line => !added.has(line.trim().split(/\s+/)[0]) && !line.includes("@@unique([userId, idempotencyKey])") && !line.includes("@@index([channel, nextCheckAt])")).join("\n"));
    const schemaPath = join(schemaDir, "schema.prisma"); writeFileSync(schemaPath, baseline);
    const setup = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--schema", schemaPath], { env, encoding: "utf8" });
    if (setup.status !== 0) throw new Error("Could not initialize isolated billing schema");
    const testDb = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const sql = readFileSync("prisma/migrations/20261101090000_zpay_membership/migration.sql", "utf8") + "\n" + readFileSync("prisma/migrations/20261103120000_billing_campaigns/migration.sql", "utf8");
      for (const statement of sql.split(";").filter(v => v.trim())) await testDb.$executeRawUnsafe(statement);
    } finally { await testDb.$disconnect(); }
    const run = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", resolve("scripts/test/zpay.integration.ts"), "--child"], { env, stdio: "inherit" });
    if (run.status !== 0) throw new Error("Billing integration assertions failed");
  } finally {
    if (created) await admin.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.$disconnect();
    const schemaRoot = resolve(tmpdir());
    const cleanupPath = resolve(schemaDir);
    if (!cleanupPath.startsWith(schemaRoot + sep) || !basename(cleanupPath).startsWith("zpay-schema-")) throw new Error("Unsafe temporary schema cleanup path");
    rmSync(cleanupPath, { recursive: true, force: true });
  }
}

async function assertions() {
  (globalThis as typeof globalThis & { prisma?: PrismaClient }).prisma = new PrismaClient({ log: [] });
  const { prisma } = await import("../../src/lib/prisma");
  const { checkoutForUser, fulfillVerifiedOrder, reconcileOrder, reconcileDueOrders } = await import("../../src/lib/billing/zpayService");
  const { signZpay } = await import("../../src/lib/billing/zpay");
  const { activatePaidOrder } = await import("../../src/lib/billing/orders");
  const { POST: checkout } = await import("../../src/app/api/billing/zpay/checkout/route");
  const { GET: notify } = await import("../../src/app/api/billing/zpay/notify/route");
  const { GET: getOrder, POST: checkOrder } = await import("../../src/app/api/billing/orders/[id]/route");
  const { GET: adminEvents, POST: adminRecheck } = await import("../../src/app/api/admin/orders/[id]/events/route");
  const ordersRoute = await import("../../src/app/api/billing/orders/route");
  const { NextRequest } = await import("next/server");
  const userId = randomUUID(), otherId = randomUUID();
  const token = randomUUID(), otherToken = randomUUID();
  const trialEnd = new Date(Date.now() + 2 * 86400000);
  const user = () => prisma.user.findUniqueOrThrow({ where: { id: userId } });
  let gatewayResult: object = {};
  let networkFails = false;
  let queries = 0;
  const fetchBefore = global.fetch;
  global.fetch = async input => {
    assert.equal(new URL(String(input)).origin, "https://zpayz.cn"); queries++;
    if (networkFails) throw new Error("sensitive-url-with-key");
    return Response.json({ code: 1, ...gatewayResult });
  };
  function req(path: string, body?: object, session: string = token, origin = "http://localhost:3000") {
    return new NextRequest(`http://localhost:3000${path}`, { method: body ? "POST" : "GET", headers: { Cookie: `finance_sid=${session}`, Origin: origin, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  }
  function evidence(order: { orderNo: string; amountCny: number; paymentMethod: string | null }, trade = randomUUID()) {
    return { out_trade_no: order.orderNo, trade_no: trade, pid: "123456", money: order.amountCny.toFixed(2), type: order.paymentMethod!, status: 1 };
  }
  function notification(data: ReturnType<typeof evidence>, delta: Record<string, string> = {}) {
    const fields = { pid: data.pid, out_trade_no: data.out_trade_no, trade_no: data.trade_no, money: data.money, type: data.type, trade_status: "TRADE_SUCCESS", sign_type: "MD5", ...delta };
    return new NextRequest(`http://localhost:3000/api/billing/zpay/notify?${new URLSearchParams({ ...fields, sign: signZpay(fields, process.env.ZPAY_KEY!) })}`);
  }
  async function fresh(productType: "pro_month" | "pro_year" = "pro_month", method: "alipay" | "wxpay" = "alipay") {
    return (await checkoutForUser(userId, { productType, method, idempotencyKey: randomUUID() })).order;
  }
  function legacyCreditOrder() {
    return prisma.paymentOrder.create({ data: {
      orderNo: `${Date.now()}${String(randomInt(1e9)).padStart(9, "0")}`, userId, productType: "credits", credits: 10, amountCny: 19,
      channel: "zpay", paymentMethod: "alipay", merchantId: process.env.ZPAY_PID,
      expiresAt: new Date(Date.now() + 300_000),
    } });
  }
  try {
    for (const id of [userId, otherId]) await prisma.user.create({ data: { id, username: `billing-${id}`, role: "user", passHash: "test-disabled", passSalt: "test", trialEndsAt: id === userId ? trialEnd : null, createdAt: new Date() } });
    for (const [id, session] of [[userId, token], [otherId, otherToken]]) await prisma.session.create({ data: { token: session, userId: id, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000) } });
    assert.equal((await checkout(req("/api/billing/zpay/checkout", {}, "invalid"))).status, 401);
    const adminContext = { params: Promise.resolve({ id: "nonexistent" }) };
    assert.equal((await adminEvents(req("/api/admin/orders/nonexistent/events", undefined, "invalid"), adminContext)).status, 401);
    assert.equal((await adminRecheck(req("/api/admin/orders/nonexistent/events", {}, "invalid"), adminContext)).status, 401);
    assert.equal((await adminEvents(req("/api/admin/orders/nonexistent/events"), adminContext)).status, 403);
    assert.equal((await adminRecheck(req("/api/admin/orders/nonexistent/events", {}), adminContext)).status, 403);
    assert.equal("POST" in ordersRoute, false, "the order catalog does not accept manual checkout");
    const catalog = await (await ordersRoute.GET(req("/api/billing/orders"))).json();
    assert.deepEqual(catalog.onlineMethods, ["alipay", "wxpay"]);
    assert.equal("payment" in catalog, false, "no manual payment instructions in the catalog");
    assert.equal((await checkout(req("/api/billing/zpay/checkout", {}, token, "https://evil.example"))).status, 403);
    process.env.ZPAY_ENABLED = "false";
    assert.equal((await checkout(req("/api/billing/zpay/checkout", { productType: "pro_month", method: "alipay", idempotencyKey: randomUUID() }))).status, 503);
    assert.equal(await prisma.paymentOrder.count(), 0); process.env.ZPAY_ENABLED = "true";
    const idempotencyKey = randomUUID();
    const attempts = await Promise.all(Array.from({ length: 4 }, () => checkoutForUser(userId, { productType: "pro_month", method: "alipay", idempotencyKey })));
    const order = attempts[0].order;
    assert.equal(new Set(attempts.map(a => a.order.id)).size, 1);
    assert.equal(await prisma.paymentOrder.count(), 1);
    await assert.rejects(fresh(), /UNPAID_ORDER_EXISTS/);
    assert.equal((await checkoutForUser(userId, { orderId: order.id })).order.id, order.id, "existing checkout resumes explicitly");
    await assert.rejects(checkoutForUser(userId, { orderId: order.id }, "https://evil.example"), /INVALID_ORIGIN/);
    await assert.rejects(checkoutForUser(userId, { productType: "pro_year", method: "alipay", idempotencyKey }), /IDEMPOTENCY_CONFLICT/);
    const context = { params: Promise.resolve({ id: order.id }) };
    assert.equal((await getOrder(req("/x", undefined, otherToken), context)).status, 404);
    assert.equal((await checkOrder(req("/x", {}, token, "https://evil.example"), context)).status, 403);
    assert.equal((await getOrder(req("/x?trade_status=TRADE_SUCCESS"), context)).status, 200);
    assert.equal((await user()).plan, "standard", "browser return cannot grant access");
    const proof = evidence(order);
    const tampered = notification(proof); tampered.nextUrl.searchParams.set("money", "0.01");
    assert.equal((await notify(tampered)).status, 400);
    assert.equal((await notify(notification(proof, { money: "0.01" }))).status, 409);
    assert.equal((await user()).plan, "standard");
    gatewayResult = { ...proof, status: 0 };
    assert.equal((await notify(notification(proof))).status, 503, "signed callback alone is insufficient");
    assert.equal((await user()).plan, "standard");
    await prisma.paymentOrder.update({ where: { id: order.id }, data: { lastCheckedAt: null } });
    gatewayResult = proof;
    assert.equal((await notify(notification(proof))).status, 200);
    const queryCount = queries;
    assert.equal((await notify(notification(proof))).status, 200);
    assert.equal(queries, queryCount, "settled duplicate does not query or grant again");
    assert.equal((await user()).planExpiresAt?.getTime(), trialEnd.getTime() + 30 * 86400000);
    assert.equal(await prisma.paymentEvent.count({ where: { orderId: order.id, kind: "entitlement_granted" } }), 1);
    await assert.rejects(activatePaidOrder(order.id, { id: otherId, username: "test" }, "attempt bypass"), /不能人工确认/);
    console.log("PASS: auth, ownership, CSRF, disabled channel, idempotency, tampering, gateway verification, trial preservation");

    const monthly = await fresh(); const yearly = await fresh("pro_year");
    const before = (await user()).planExpiresAt!.getTime();
    await Promise.all([fulfillVerifiedOrder(monthly.id, evidence(monthly), "test"), fulfillVerifiedOrder(yearly.id, evidence(yearly), "test")]);
    assert.equal((await user()).planExpiresAt?.getTime(), before + 395 * 86400000, "concurrent purchases cannot lose renewal days");
    const newCreditInput = { productType: "credits", method: "alipay", idempotencyKey: randomUUID() };
    assert.equal((await checkout(req("/api/billing/zpay/checkout", newCreditInput))).status, 400);
    const credits = await legacyCreditOrder();
    assert.equal((await checkout(req("/api/billing/zpay/checkout", { orderId: credits.id }))).status, 400);
    const creditProof = evidence(credits);
    await Promise.all(Array.from({ length: 6 }, () => fulfillVerifiedOrder(credits.id, creditProof, "test")));
    assert.equal((await user()).creditBalance, 10);
    assert.equal(await prisma.creditLedgerEntry.count({ where: { orderId: credits.id } }), 1);
    const laterCredits = await legacyCreditOrder();
    await assert.rejects(fulfillVerifiedOrder(laterCredits.id, evidence(laterCredits, creditProof.trade_no), "test"));
    assert.equal((await user()).creditBalance, 10, "reused gateway transaction rolls back the credit ledger and balance");
    assert.equal(await prisma.creditLedgerEntry.count({ where: { orderId: laterCredits.id } }), 0);
    const expired = await fresh("pro_month", "wxpay");
    await prisma.paymentOrder.update({ where: { id: expired.id }, data: { status: "expired", expiresAt: new Date(Date.now() - 60000) } });
    await fulfillVerifiedOrder(expired.id, evidence(expired), "test");
    assert.equal((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: expired.id } })).status, "paid");
    console.log("PASS: simultaneous renewals, duplicate credit callbacks, unique gateway transaction rollback, late payment");

    const suspended = await fresh(); const suspendedProof = evidence(suspended);
    await prisma.user.update({ where: { id: userId }, data: { status: "suspended" } });
    const beforeSuspended = (await user()).planExpiresAt!.getTime();
    const review = await fulfillVerifiedOrder(suspended.id, suspendedProof, "test");
    assert.equal(review.status, "review"); assert.equal(review.providerTradeNo, suspendedProof.trade_no); assert.equal(review.fulfilledAt, null);
    assert.equal((await user()).planExpiresAt!.getTime(), beforeSuspended);
    await prisma.user.update({ where: { id: userId }, data: { status: "active" } });
    await fulfillVerifiedOrder(suspended.id, suspendedProof, "test");
    assert.equal((await user()).planExpiresAt!.getTime(), beforeSuspended + 30 * 86400000);
    const mismatch = await fresh();
    gatewayResult = { ...evidence(mismatch), money: "0.01" };
    assert.equal((await reconcileOrder(mismatch.id, "user")).status, "review");
    assert.equal((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: mismatch.id } })).lastErrorCode, "ORDER_MISMATCH");
    const timeout = await fresh("pro_year", "wxpay");
    networkFails = true;
    await reconcileOrder(timeout.id, "user");
    const failed = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: timeout.id }, include: { events: true } });
    assert.equal(failed.status, "pending"); assert.equal(failed.lastErrorCode, "GATEWAY_UNAVAILABLE");
    assert.equal(JSON.stringify(failed.events).includes("sensitive-url"), false);
    networkFails = false;
    await prisma.paymentOrder.update({ where: { id: timeout.id }, data: { lastCheckedAt: null, nextCheckAt: new Date(0) } });
    gatewayResult = evidence(timeout);
    await reconcileDueOrders(1);
    assert.equal((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: timeout.id } })).status, "paid");
    await prisma.user.update({ where: { id: userId }, data: { plan: "pro", planExpiresAt: null } });
    await assert.rejects(fresh("pro_year"), /PERMANENT_PRO/);
    const manual = await prisma.paymentOrder.create({ data: {
      userId, orderNo: `legacy-${userId.slice(0, 12)}`, productType: "pro_month", period: "month",
      amountCny: 39, channel: "manual", expiresAt: new Date(Date.now() + 3600000),
    } });
    await activatePaidOrder(manual.id, { id: otherId, username: "fixture-admin" }, "integration evidence");
    assert.equal((await user()).planExpiresAt, null, "manual confirmation also preserves permanent membership");
    // Published catalog and transactional price snapshots, using a fresh first-time buyer.
    const { defaultBillingConfig } = await import("../../src/lib/billing/config");
    const { quoteForOrder } = await import("../../src/lib/billing/configStore");
    const { serializable } = await import("../../src/lib/billing/fulfillment");
    const promoUser = randomUUID();
    await prisma.user.create({ data: { id: promoUser, role: "user", username: `promo-${promoUser}`, passHash: "disabled", passSalt: "test", createdAt: new Date() } });
    const live = structuredClone(defaultBillingConfig);
    live.plans[1].enabled = true; live.plans[1].price = 109.99;
    live.campaign = { ...live.campaign, enabled: true, type: "fixed", value: 20.01, start: "2020-01-01", end: "2099-12-31" };
    const { GET: readConfig, PUT: writeConfig } = await import("../../src/app/api/admin/billing-config/route");
    const { encryptTotpSecret, totpCode } = await import("../../src/lib/auth/adminMfa");
    process.env.ADMIN_MFA_ENCRYPTION_KEY = "a".repeat(64);
    const secret = "JBSWY3DPEHPK3PXP";
    const password = "billing-local-test-password";
    const adminReq = (body: object, session = otherToken, origin = "http://localhost:3000") => new NextRequest("http://localhost:3000/api/admin/billing-config", { method: "PUT", headers: { Cookie: `finance_sid=${session}`, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const resetTotpStep = () => prisma.user.update({ where: { id: otherId }, data: { adminTotpLastStep: null } });
    assert.equal((await readConfig(req("/api/admin/billing-config", undefined, otherToken))).status, 403);
    await prisma.user.update({ where: { id: otherId }, data: { role: "admin_orders", adminTotpSecret: encryptTotpSecret(secret), passSalt: "billing-salt", passHash: scryptSync(password, "billing-salt", 64).toString("hex") } });
    const body = { action: "save", revision: 0, config: live, reason: "integration campaign", adminPassword: password, adminTotpCode: totpCode(secret) };
    assert.equal((await writeConfig(adminReq(body))).status, 403, "order handlers cannot edit pricing");
    await prisma.user.update({ where: { id: otherId }, data: { role: "admin_membership" } });
    assert.equal((await writeConfig(adminReq(body, otherToken, "https://evil.example"))).status, 403);
    assert.equal((await writeConfig(adminReq({ ...body, adminPassword: "wrong" }))).status, 403);
    assert.equal((await writeConfig(adminReq({ ...body, reason: "" }))).status, 400);
    assert.equal((await writeConfig(adminReq(body))).status, 200);
    assert.equal((await writeConfig(adminReq({ ...body, action: "publish" }))).status, 403, "replayed TOTP step rejected");
    await resetTotpStep();
    assert.equal((await prisma.billingConfiguration.findUniqueOrThrow({ where: { id: "default" } })).live instanceof Object, true);
    assert.equal((await serializable(tx => quoteForOrder(tx, promoUser, "pro_month"))).amountCents, 3900, "saving a draft never changes live pricing");
    assert.equal((await writeConfig(adminReq({ ...body, action: "publish" }))).status, 409, "stale version rejected");
    await resetTotpStep();
    assert.equal((await writeConfig(adminReq({ ...body, action: "publish", revision: 1 }))).status, 200);
    await resetTotpStep();
    assert.equal(await prisma.billingConfigurationAudit.count(), 2);
    const audits = JSON.stringify(await prisma.billingConfigurationAudit.findMany());
    assert.equal(audits.includes(password), false); assert.equal(audits.includes(secret), false);

    const promo = await checkoutForUser(promoUser, { productType: "pro_quarter", method: "alipay", idempotencyKey: randomUUID() });
    assert.equal(promo.order.amountCny, 89.98); assert.equal(promo.checkout.fields.money, "89.98");
    assert.equal((promo.order.pricingSnapshot as { discountCents: number }).discountCents, 2001);
    const reserved = await serializable(tx => quoteForOrder(tx, promoUser, "pro_month"));
    assert.equal(reserved.discountCents, 0, "pending first purchase reserves the offer");
    // Repricing and disabling campaigns never changes an existing payable order.
    const next = structuredClone(live); next.plans[1].price = 199; next.campaign.enabled = false;
    await prisma.billingConfiguration.update({ where: { id: "default" }, data: { revision: 2, live: next } });
    const resumed = await checkoutForUser(promoUser, { orderId: promo.order.id });
    assert.equal(resumed.checkout.fields.money, "89.98");
    assert.deepEqual(resumed.order.pricingSnapshot, promo.order.pricingSnapshot);
    await assert.rejects(fulfillVerifiedOrder(promo.order.id, { ...evidence(promo.order), money: "199.00" }, "test"), /ORDER_MISMATCH/);
    await fulfillVerifiedOrder(promo.order.id, evidence(promo.order), "test");
    const member = await prisma.user.findUniqueOrThrow({ where: { id: promoUser } });
    assert.ok(Math.abs(member.planExpiresAt!.getTime() - Date.now() - 90 * 86400000) < 5000);
    assert.equal((await serializable(tx => quoteForOrder(tx, promoUser, "pro_quarter"))).amountCents, 19900);
    const hidden = structuredClone(next); hidden.plans[1].enabled = false;
    await prisma.billingConfiguration.update({ where: { id: "default" }, data: { live: hidden } });
    await assert.rejects(serializable(tx => quoteForOrder(tx, promoUser, "pro_quarter")), /PRODUCT_UNAVAILABLE/);
    const configRevision = (await prisma.billingConfiguration.findUniqueOrThrow({ where: { id: "default" } })).revision;
    assert.equal((await writeConfig(adminReq({ ...body, action: "stop", revision: configRevision }))).status, 200);
    assert.equal(((await prisma.billingConfiguration.findUniqueOrThrow({ where: { id: "default" } })).live as typeof live).campaign.enabled, false);
    console.log("PASS: config authorization, CSRF, credential checks, draft/publish/stop, optimistic conflict and audit");
    console.log("PASS: fractional campaign checkout, first-purchase reservation, immutable snapshots, quarterly entitlement, hidden plans");
    console.log("PASS: suspended-account funds tracking/recovery, mismatched evidence quarantine, timeout retry, worker recovery, permanent Pro");

    // Customer end-to-end journeys: real ZPAY unpaid payload (status=0, trade_no=null),
    // delayed payment recovery, abandoned order expiration & first-purchase release,
    // historical false-review self-healing, concurrent notify/check races, and entitlement renewal math.
    const { accessSummary } = await import("../../src/lib/billing/access");
    const realLive = structuredClone(defaultBillingConfig);
    realLive.plans[1].enabled = true;
    realLive.campaign = { enabled: true, name: "新会员专享", type: "percent", value: 30, plan: "all", target: "new", start: "2020-01-01", end: "2099-12-31" };
    await prisma.billingConfiguration.update({ where: { id: "default" }, data: { revision: 10, live: realLive } });

    const buyerId = randomUUID();
    const buyerToken = randomUUID();
    await prisma.user.create({ data: { id: buyerId, username: `buyer-${buyerId}`, role: "user", passHash: "disabled", passSalt: "test", createdAt: new Date() } });
    await prisma.session.create({ data: { token: buyerToken, userId: buyerId, createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000) } });

    // Scenario A: real ZPAY unpaid payload (status=0, trade_no=null) must stay pending, keep worker schedule, allow resuming, and settle when paid later.
    const buyerCheckoutRes = await checkout(req("/api/billing/zpay/checkout", { productType: "pro_month", method: "alipay", idempotencyKey: randomUUID() }, buyerToken));
    assert.equal(buyerCheckoutRes.status, 200);
    const buyerCheckoutBody = await buyerCheckoutRes.json();
    assert.equal(buyerCheckoutBody.order.amountCny, 27.3);
    assert.equal(buyerCheckoutBody.checkout.fields.money, "27.30");
    const unpaidOrder = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: buyerCheckoutBody.order.id } });
    const realUnpaidGateway = {
      status: 0, name: "GekkoTech Pro 月费会员（30天）", money: "27.30",
      out_trade_no: unpaidOrder.orderNo, trade_no: null, type: "alipay",
      param: "", addtime: "2026-12-28 17:14:14", endtime: "2026-12-28 17:14:14", pid: "123456", buyer: null,
    };
    gatewayResult = realUnpaidGateway;
    const userCheckRes = await checkOrder(req(`/api/billing/orders/${unpaidOrder.id}`, {}, buyerToken), { params: Promise.resolve({ id: unpaidOrder.id }) });
    assert.equal(userCheckRes.status, 200);
    const afterUserUnpaid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: unpaidOrder.id } });
    assert.equal(afterUserUnpaid.status, "pending", "unpaid ZPAY order with null trade_no must not become review");
    assert.equal(afterUserUnpaid.lastErrorCode, null, "unpaid ZPAY order must not record INVALID_TRADE");
    assert.notEqual(afterUserUnpaid.nextCheckAt, null, "worker auto-reconcile must remain scheduled");
    // 30s throttle prevents duplicate gateway calls from rapid repeated user clicks.
    const qBeforeThrottle = queries;
    const throttledRes = await checkOrder(req(`/api/billing/orders/${unpaidOrder.id}`, {}, buyerToken), { params: Promise.resolve({ id: unpaidOrder.id }) });
    assert.equal(throttledRes.status, 200);
    assert.equal(queries, qBeforeThrottle, "user poll within 30s cooldown must not hit gateway again");
    // User can still resume checkout for this pending order.
    const resumeRes = await checkout(req("/api/billing/zpay/checkout", { orderId: unpaidOrder.id }, buyerToken));
    assert.equal(resumeRes.status, 200);
    // Worker checks again while still unpaid -> still pending & scheduled.
    await prisma.paymentOrder.update({ where: { id: unpaidOrder.id }, data: { lastCheckedAt: null, nextCheckAt: new Date(0) } });
    const workerUnpaid = await reconcileDueOrders(25);
    assert.equal(workerUnpaid.find(r => r.id === unpaidOrder.id)?.code, "OK");
    const afterWorkerUnpaid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: unpaidOrder.id } });
    assert.equal(afterWorkerUnpaid.status, "pending");
    assert.equal(afterWorkerUnpaid.lastErrorCode, null);
    assert.notEqual(afterWorkerUnpaid.nextCheckAt, null);
    // Customer finishes payment later; even if notify callback is lost, worker settles and activates Pro.
    await prisma.paymentOrder.update({ where: { id: unpaidOrder.id }, data: { lastCheckedAt: null, nextCheckAt: new Date(0) } });
    const paidProofA = evidence(unpaidOrder);
    gatewayResult = paidProofA;
    await reconcileDueOrders(25);
    const settledA = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: unpaidOrder.id } });
    assert.equal(settledA.status, "paid");
    assert.notEqual(settledA.fulfilledAt, null);
    assert.equal(settledA.providerTradeNo, paidProofA.trade_no);
    const buyerAfterA = await prisma.user.findUniqueOrThrow({ where: { id: buyerId } });
    assert.deepEqual(accessSummary(buyerAfterA as Parameters<typeof accessSummary>[0]), { hasProAccess: true, isTrial: false, isPaidPro: true });
    assert.ok(Math.abs(buyerAfterA.planExpiresAt!.getTime() - Date.now() - 30 * 86400000) < 5000);
    // Duplicate callback arriving within 5s after worker already settled must return 200 success without re-granting.
    const qBeforeLateNotify = queries;
    assert.equal((await notify(notification(paidProofA))).status, 200);
    assert.equal(queries, qBeforeLateNotify);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: buyerId } })).planExpiresAt!.getTime(), buyerAfterA.planExpiresAt!.getTime());
    console.log("PASS: real ZPAY unpaid payload (trade_no=null), throttle, resume, delayed worker activation, idempotent notify");

    // Scenario B: abandoned first-purchase order expires cleanly, releases first-purchase promo, yet late payment still settles.
    const abandonUserId = randomUUID();
    await prisma.user.create({ data: { id: abandonUserId, username: `abandon-${abandonUserId}`, role: "user", passHash: "disabled", passSalt: "test", createdAt: new Date() } });
    const abandonOrder = (await checkoutForUser(abandonUserId, { productType: "pro_month", method: "alipay", idempotencyKey: randomUUID() })).order;
    assert.equal(abandonOrder.amountCny, 27.3);
    assert.equal((await serializable(tx => quoteForOrder(tx, abandonUserId, "pro_year"))).discountCents, 0, "unexpired pending order reserves first-purchase discount");
    await prisma.paymentOrder.update({ where: { id: abandonOrder.id }, data: { expiresAt: new Date(Date.now() - 60000), lastCheckedAt: null, nextCheckAt: new Date(0) } });
    gatewayResult = { out_trade_no: abandonOrder.orderNo, pid: "123456", type: "alipay", money: "27.30", status: 0, trade_no: null };
    await reconcileOrder(abandonOrder.id, "worker");
    const expiredAbandon = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: abandonOrder.id } });
    assert.equal(expiredAbandon.status, "expired");
    assert.equal(expiredAbandon.lastErrorCode, null);
    assert.notEqual(expiredAbandon.nextCheckAt, null, "expired unpaid order remains in 7-day late-payment check window");
    // Once expired, first-purchase promo is available again on a fresh checkout.
    const freshQuoteAfterExpire = await serializable(tx => quoteForOrder(tx, abandonUserId, "pro_month"));
    assert.equal(freshQuoteAfterExpire.amountCents, 2730);
    // If customer actually paid late in an old ZPAY tab, gateway check still settles and marks late=true.
    await prisma.paymentOrder.update({ where: { id: abandonOrder.id }, data: { lastCheckedAt: null } });
    const lateProof = evidence(abandonOrder);
    gatewayResult = lateProof;
    await reconcileOrder(abandonOrder.id, "user");
    const lateSettled = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: abandonOrder.id } });
    assert.equal(lateSettled.status, "paid");
    const lateEvent = await prisma.paymentEvent.findFirstOrThrow({ where: { orderId: abandonOrder.id, kind: "entitlement_granted" } });
    assert.equal((lateEvent.details as { late?: boolean }).late, true);
    console.log("PASS: abandoned order expiration, first-purchase promo release, late-payment settlement");

    // Scenario C: historical false INVALID_TRADE review self-heals on admin recheck; genuine anomalies stay quarantined in review.
    await prisma.user.update({ where: { id: otherId }, data: { role: "admin_orders" } });
    const legacyFalseReview = await prisma.paymentOrder.create({ data: {
      orderNo: `${Date.now()}${String(randomInt(1e9)).padStart(9, "0")}${String(randomInt(1e9)).padStart(9, "0")}`,
      userId: abandonUserId, productType: "pro_month", period: "month", amountCny: 27.3,
      channel: "zpay", paymentMethod: "alipay", merchantId: "123456",
      status: "review", lastErrorCode: "INVALID_TRADE", checkAttempts: 3,
      expiresAt: new Date(Date.now() - 3600000), nextCheckAt: null,
    } });
    gatewayResult = { out_trade_no: legacyFalseReview.orderNo, pid: "123456", type: "alipay", money: "27.30", status: 0, trade_no: null };
    const adminRecheckRes = await adminRecheck(req(`/api/admin/orders/${legacyFalseReview.id}/events`, {}, otherToken), { params: Promise.resolve({ id: legacyFalseReview.id }) });
    assert.equal(adminRecheckRes.status, 200);
    const healed = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: legacyFalseReview.id } });
    assert.equal(healed.status, "expired");
    assert.equal(healed.lastErrorCode, null);
    assert.notEqual(healed.nextCheckAt, null);
    const eventsRes = await adminEvents(req(`/api/admin/orders/${legacyFalseReview.id}/events`, undefined, otherToken), { params: Promise.resolve({ id: legacyFalseReview.id }) });
    assert.equal(eventsRes.status, 200);
    assert.equal((await eventsRes.json()).events[0].code, "NOT_PAID");

    // Genuine paid-without-trade_no anomaly MUST still quarantine into review with INVALID_TRADE.
    const genuineInvalidTrade = (await checkoutForUser(buyerId, { productType: "pro_month", method: "alipay", idempotencyKey: randomUUID() })).order;
    gatewayResult = { out_trade_no: genuineInvalidTrade.orderNo, pid: "123456", type: "alipay", money: genuineInvalidTrade.amountCny.toFixed(2), status: 1, trade_no: null };
    await reconcileOrder(genuineInvalidTrade.id, "user");
    const quarantined = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: genuineInvalidTrade.id } });
    assert.equal(quarantined.status, "review");
    assert.equal(quarantined.lastErrorCode, "INVALID_TRADE");
    assert.equal(quarantined.nextCheckAt, null);

    // Genuine ORDER_MISMATCH review must NEVER be cleared by a later NOT_PAID response.
    await prisma.paymentOrder.update({ where: { id: mismatch.id }, data: { lastCheckedAt: null } });
    gatewayResult = { out_trade_no: mismatch.orderNo, pid: "123456", type: mismatch.paymentMethod!, money: mismatch.amountCny.toFixed(2), status: 0, trade_no: null };
    await reconcileOrder(mismatch.id, "admin");
    assert.equal((await prisma.paymentOrder.findUniqueOrThrow({ where: { id: mismatch.id } })).status, "review");
    console.log("PASS: historical INVALID_TRADE self-healing, paid-without-trade_no quarantine, mismatch review preservation");

    // Scenario D: early notify arriving before gateway reflects status=1 returns 503 and keeps order pending; retry succeeds; expired member renewal starts from now.
    const renewOrder = (await checkoutForUser(buyerId, { productType: "pro_quarter", method: "wxpay", idempotencyKey: randomUUID() })).order;
    assert.equal(renewOrder.amountCny, realLive.plans[1].price, "existing paid member does not get new-member-only discount");
    const renewProof = evidence(renewOrder);
    gatewayResult = { out_trade_no: renewOrder.orderNo, pid: "123456", type: "wxpay", money: renewOrder.amountCny.toFixed(2), status: 0, trade_no: null };
    assert.equal((await notify(notification(renewProof))).status, 503, "premature notify retries when gateway still reports unpaid");
    const afterPrematureNotify = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: renewOrder.id } });
    assert.equal(afterPrematureNotify.status, "pending", "premature notify must not mark unpaid order as review");
    assert.equal(afterPrematureNotify.lastErrorCode, null);
    await prisma.paymentOrder.update({ where: { id: renewOrder.id }, data: { lastCheckedAt: null } });
    gatewayResult = renewProof;
    const beforeRenewExp = (await prisma.user.findUniqueOrThrow({ where: { id: buyerId } })).planExpiresAt!.getTime();
    assert.equal((await notify(notification(renewProof))).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: buyerId } })).planExpiresAt!.getTime(), beforeRenewExp + 90 * 86400000);

    // Expired Pro member renewing starts from current time, not the past expiration date.
    const lapsedUserId = randomUUID();
    await prisma.user.create({ data: { id: lapsedUserId, username: `lapsed-${lapsedUserId}`, role: "user", plan: "pro", planExpiresAt: new Date(Date.now() - 10 * 86400000), passHash: "disabled", passSalt: "test", createdAt: new Date() } });
    const lapsedOrder = (await checkoutForUser(lapsedUserId, { productType: "pro_year", method: "alipay", idempotencyKey: randomUUID() })).order;
    await fulfillVerifiedOrder(lapsedOrder.id, evidence(lapsedOrder), "test");
    const lapsedAfter = await prisma.user.findUniqueOrThrow({ where: { id: lapsedUserId } });
    assert.ok(Math.abs(lapsedAfter.planExpiresAt!.getTime() - Date.now() - 365 * 86400000) < 5000, "lapsed member renewal starts from now");
    console.log("PASS: premature notify retry without false review, renewal stacking, lapsed member renewal from now");
  } finally { global.fetch = fetchBefore; await prisma.$disconnect(); }
}

void (process.argv.includes("--child") ? assertions() : isolatedDatabase()).catch(error => { console.error(error instanceof Error ? error.message : "Billing test failed"); process.exitCode = 1; });
