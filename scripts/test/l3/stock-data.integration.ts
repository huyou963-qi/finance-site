/**
 * L2/L3: End-to-end API, PostgreSQL, template-store, and Research MCP integration tests
 * for the Stock Data feature (/equity/data, /api/equity/stock-data/*).
 *
 * Uses an isolated temporary PostgreSQL database via createIsolatedDatabase() and
 * stubs only Nasdaq Trader's external directory fetch for offline determinism.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PrismaClient } from "@prisma/client";
import { createIsolatedDatabase, runPrismaMigrateDeploy } from "./isolatedDb";

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

function assertNoLeak(body: string): void {
  const match = body.match(/passHash|passSalt|adminTotpSecret|BEGIN (RSA )?PRIVATE|DATABASE_URL|"stack"|at Object\./i);
  assert.equal(match, null, `response leaked sensitive content: ${match?.[0] ?? ""}`);
}

const NASDAQ_FIXTURE = [
  "Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares",
  "AAPL|Apple Inc. - Common Stock|Q|N|N|100|N|N",
  "MSFT|Microsoft Corporation - Common Stock|Q|N|N|100|N|N",
  "UNCOV|Uncovered Small Cap Corp.|Q|N|N|100|N|N",
].join("\n");

const OTHER_FIXTURE = [
  "ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol",
  "BRK.B|Berkshire Hathaway Inc. Class B|N|BRK.B|N|100|N|BRK.B",
  "SPY|SPDR S&P 500 ETF Trust|P|SPY|Y|100|N|SPY",
].join("\n");

function installDirectoryFetchStub(): () => void {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt")) {
      return new Response(NASDAQ_FIXTURE, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    if (url.includes("nasdaqtrader.com/dynamic/SymDir/otherlisted.txt")) {
      return new Response(OTHER_FIXTURE, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return origFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = origFetch;
  };
}

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function shiftDaysIso(iso: string, delta: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
}

type SeededUsers = {
  standardToken: string;
  trialToken: string;
  proAToken: string;
  proBToken: string;
  adminToken: string;
  proAId: string;
  proBId: string;
};

async function seedFixture(url: string, todayIso: string): Promise<SeededUsers> {
  const db = new PrismaClient({ datasources: { db: { url } } });
  const salt = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + 3600_000);

  const mkUser = async (
    username: string,
    opts: { role?: "user" | "admin"; plan?: "standard" | "pro"; trialEndsAt?: Date | null; points?: number },
  ) => {
    const id = randomUUID();
    const token = randomUUID();
    await db.user.create({
      data: {
        id,
        username,
        email: `${username}@example.com`,
        emailVerifiedAt: new Date(),
        passHash: hashPassword("StockDataPass1!", salt),
        passSalt: salt,
        role: opts.role ?? "user",
        plan: opts.plan ?? "standard",
        trialEndsAt: opts.trialEndsAt ?? null,
        researchMcpMonthlyPoints: opts.points ?? 200,
        ...(opts.role === "admin" ? { adminTotpSecret: "l3-test-totp-placeholder" } : {}),
        createdAt: new Date(),
      },
    });
    await db.session.create({ data: { token, userId: id, createdAt: new Date(), expiresAt } });
    return { id, token };
  };

  try {
    const standard = await mkUser("sd-standard", { plan: "standard", trialEndsAt: new Date(Date.now() - 86_400_000) });
    const trial = await mkUser("sd-trial", { plan: "standard", trialEndsAt: new Date(Date.now() + 7 * 86_400_000) });
    const proA = await mkUser("sd-pro-a", { plan: "pro", points: 500 });
    const proB = await mkUser("sd-pro-b", { plan: "pro", points: 500 });
    const admin = await mkUser("sd-admin", { role: "admin", plan: "pro" });

    // Securities
    await db.equitySecurity.createMany({
      data: [
        {
          symbol: "AAPL",
          cik: "0000320193",
          name: "Apple Inc.",
          gicsSector: "Information Technology",
          gicsIndustryGroup: "Technology Hardware & Equipment",
          gicsIndustry: "Technology Hardware, Storage & Peripherals",
          gicsSubIndustry: "Technology Hardware, Storage & Peripherals",
          marketCap: 3_500_000_000_000,
          website: "https://www.apple.com",
        },
        {
          symbol: "MSFT",
          cik: "0000789019",
          name: "Microsoft Corporation",
          gicsSector: "Information Technology",
          gicsIndustryGroup: "Software & Services",
          gicsIndustry: "Software",
          gicsSubIndustry: "Systems Software",
          marketCap: 3_100_000_000_000,
          website: "https://www.microsoft.com",
        },
        {
          symbol: "BRK.B",
          cik: "0001067983",
          name: "Berkshire Hathaway Inc.",
          gicsSector: "Financials",
          gicsIndustryGroup: "Financial Services",
          gicsIndustry: "Financial Services",
          gicsSubIndustry: "Multi-Sector Holdings",
          marketCap: 1_000_000_000_000,
          website: "https://www.berkshirehathaway.com",
        },
        {
          symbol: "UNCOV",
          name: "Uncovered Small Cap Corp.",
          marketCap: 50_000_000,
        },
      ],
    });

    // Index constituents
    const asOfIndex = utcDate(todayIso);
    await db.indexConstituent.createMany({
      data: [
        { indexCode: "SP500", symbol: "AAPL", asOfDate: asOfIndex },
        { indexCode: "SP500", symbol: "MSFT", asOfDate: asOfIndex },
        { indexCode: "SP500", symbol: "BRK.B", asOfDate: asOfIndex },
        { indexCode: "US_TOP3000", symbol: "AAPL", asOfDate: asOfIndex },
        { indexCode: "US_TOP3000", symbol: "MSFT", asOfDate: asOfIndex },
        { indexCode: "US_TOP3000", symbol: "BRK.B", asOfDate: asOfIndex },
        { indexCode: "US_TOP3000", symbol: "UNCOV", asOfDate: asOfIndex },
      ],
    });

    // Fundamentals: AAPL (9-month non-calendar FY: 8 quarters), MSFT & BRK.B (4 quarters each)
    const aaplQuarters = [
      { period: "2024Q4", fiscalDate: "2024-12-28", fq: 1, rev: 100e9, ni: 25e9, reported: "2025-01-31" },
      { period: "2025Q1", fiscalDate: "2025-03-29", fq: 2, rev: 95e9, ni: 22e9, reported: "2025-05-02" },
      { period: "2025Q2", fiscalDate: "2025-06-28", fq: 3, rev: 90e9, ni: 21e9, reported: "2025-08-01" },
      { period: "2025Q3", fiscalDate: "2025-09-27", fq: 4, rev: 115e9, ni: 32e9, reported: "2025-11-01" },
      { period: "2025Q4", fiscalDate: "2025-12-27", fq: 1, rev: 120e9, ni: 30e9, reported: "2026-01-30" },
      { period: "2026Q1", fiscalDate: "2026-03-28", fq: 2, rev: 105e9, ni: 26e9, reported: "2026-05-01" },
      { period: "2026Q2", fiscalDate: "2026-06-27", fq: 3, rev: 100e9, ni: 24e9, reported: "2026-07-31" },
      { period: "2026Q3", fiscalDate: "2026-09-26", fq: 4, rev: 125e9, ni: 35e9, reported: "2026-10-30" },
    ];
    await db.equityFundamentalSnapshot.createMany({
      data: [
        ...aaplQuarters.map((q) => ({
          symbol: "AAPL",
          period: q.period,
          periodType: "Q",
          revenue: q.rev,
          revenueYoY: 0.12,
          eps: 1.8,
          epsYoY: 0.15,
          grossMargin: 0.46,
          opMargin: 0.31,
          netIncome: q.ni,
          ocf: q.ni * 1.2,
          capex: 3e9,
          dividendsPaid: 3.8e9,
          buybackPaid: 20e9,
          totalAssets: 360e9,
          totalLiabilities: 290e9,
          equity: 70e9,
          longTermDebt: 95e9,
          cash: 65e9,
          sharesOutstanding: 15e9,
          fiscalDate: utcDate(q.fiscalDate),
          fiscalQuarter: q.fq,
          firstReportedAt: utcDate(q.reported),
          lines: {
            costOfRevenue: q.rev * 0.54,
            grossProfit: q.rev * 0.46,
            operatingIncome: q.rev * 0.31,
            interestExpense: 1e9,
            currentAssets: 150e9,
            currentLiabilities: 120e9,
          },
          asOf: utcDate(q.fiscalDate),
        })),
        ...["2025Q4", "2026Q1", "2026Q2", "2026Q3"].map((period, idx) => {
          const fd = ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"][idx]!;
          const rep = ["2026-01-28", "2026-04-28", "2026-07-28", "2026-10-28"][idx]!;
          return {
            symbol: "BRK.B",
            period,
            periodType: "Q",
            revenue: 90e9,
            revenueYoY: 0.08,
            eps: 5.0,
            epsYoY: 0.1,
            grossMargin: null,
            opMargin: 0.18,
            netIncome: 15e9,
            ocf: 12e9,
            capex: 4e9,
            dividendsPaid: 0,
            buybackPaid: 2e9,
            totalAssets: 1100e9,
            totalLiabilities: 500e9,
            equity: 600e9,
            longTermDebt: 120e9,
            cash: 300e9,
            sharesOutstanding: 2.1e9,
            fiscalDate: utcDate(fd),
            fiscalQuarter: idx + 1,
            firstReportedAt: utcDate(rep),
            lines: { premiumsEarned: 22e9, operatingIncome: 16e9 },
            asOf: utcDate(fd),
          };
        }),
      ],
    });

    // Daily bars: 320 trading-like days ending todayIso for AAPL, MSFT, BRK.B, SPY, UNCOV
    const symbolsForBars = [
      { sym: "AAPL", base: 180, slope: 0.2 },
      { sym: "MSFT", base: 380, slope: 0.3 },
      { sym: "BRK.B", base: 410, slope: 0.15 },
      { sym: "SPY", base: 500, slope: 0.18 },
      { sym: "UNCOV", base: 15, slope: 0.02 },
    ];
    const barDates: string[] = [];
    for (let back = 430; back >= 0; back--) {
      const iso = shiftDaysIso(todayIso, -back);
      const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
      if (dow !== 0 && dow !== 6) barDates.push(iso);
    }
    const barRows = symbolsForBars.flatMap(({ sym, base, slope }) =>
      barDates.map((iso, i) => {
        const close = Number((base + i * slope + Math.sin(i / 5) * 1.5).toFixed(4));
        return {
          symbol: sym,
          date: utcDate(iso),
          open: close,
          high: close + 1,
          low: Math.max(1, close - 1),
          close,
          adjClose: Number((close * 0.98).toFixed(4)),
          volume: 10_000_000,
          source: "yahoo",
        };
      }),
    );
    await db.equityDailyBar.createMany({ data: barRows });
    await db.equityPriceCoverage.createMany({
      data: symbolsForBars.map(({ sym }) => ({
        symbol: sym,
        firstDate: utcDate(barDates[0]!),
        lastDate: utcDate(barDates[barDates.length - 1]!),
        fullHistory: true,
        lastCheckedAt: new Date(),
        notFound: false,
        source: "yahoo",
      })),
    });

    // Split on AAPL 60 days ago so forward vs none differs deterministically
    const splitIso = barDates[barDates.length - 60]!;
    await db.equitySplit.create({
      data: { symbol: "AAPL", exDate: utcDate(splitIso), ratio: 2, numerator: 2, denominator: 1 },
    });

    // DERA insider transactions across TWO separate periods (early 2025 + recent 2026)
    // to directly verify insiderMinMonth uses the earliest requested asOf date.
    const filings = [
      { accession: "0000320193-25-000001", filingDate: "2025-02-15", q: "2025q1" },
      { accession: "0000320193-25-000002", filingDate: "2025-03-10", q: "2025q1" },
      { accession: "0000320193-25-000003", filingDate: "2025-04-12", q: "2025q2" },
      { accession: "0000320193-26-000001", filingDate: "2026-09-10", q: "2026q3" },
      { accession: "0000320193-26-000002", filingDate: "2026-10-12", q: "2026q4" },
      { accession: "0000320193-26-000003", filingDate: "2026-10-20", q: "2026q4" },
    ];
    await db.deraInsiderFiling.createMany({
      data: filings.map((f) => ({
        accession: f.accession,
        filingDate: utcDate(f.filingDate),
        documentType: "4",
        issuerCik: "0000320193",
        issuerName: "Apple Inc.",
        issuerSymbol: "AAPL",
        sourceQuarter: f.q,
      })),
    });
    await db.deraInsiderTransaction.createMany({
      data: [
        // 2025 window: 3 P buys totaling 300 shares (valid P, anomaly null)
        { accession: "0000320193-25-000001", transSk: BigInt(1), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2025-02-13"), filedAt: utcDate("2025-02-15"), transactionCode: "P", acquiredDisposedCode: "A", shares: 100 },
        { accession: "0000320193-25-000002", transSk: BigInt(2), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2025-03-08"), filedAt: utcDate("2025-03-10"), transactionCode: "P", acquiredDisposedCode: "A", shares: 100 },
        { accession: "0000320193-25-000003", transSk: BigInt(3), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2025-04-10"), filedAt: utcDate("2025-04-12"), transactionCode: "P", acquiredDisposedCode: "A", shares: 100 },
        // 2026 window: 2 P buys (500) + 1 S sell (100) + 1 anomaly row (must be excluded!) + 1 grant A (must be excluded!)
        { accession: "0000320193-26-000001", transSk: BigInt(4), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2026-09-08"), filedAt: utcDate("2026-09-10"), transactionCode: "P", acquiredDisposedCode: "A", shares: 200 },
        { accession: "0000320193-26-000002", transSk: BigInt(5), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2026-10-10"), filedAt: utcDate("2026-10-12"), transactionCode: "P", acquiredDisposedCode: "A", shares: 300 },
        { accession: "0000320193-26-000003", transSk: BigInt(6), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2026-10-18"), filedAt: utcDate("2026-10-20"), transactionCode: "S", acquiredDisposedCode: "D", shares: 100 },
        { accession: "0000320193-26-000003", transSk: BigInt(7), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2026-10-25"), filedAt: utcDate("2026-10-20"), transactionCode: "P", acquiredDisposedCode: "A", shares: 999999, anomaly: "date_after_filed" },
        { accession: "0000320193-26-000003", transSk: BigInt(8), issuerCik: "0000320193", issuerSymbol: "AAPL", transactionDate: utcDate("2026-10-18"), filedAt: utcDate("2026-10-20"), transactionCode: "A", acquiredDisposedCode: "A", shares: 888888 },
      ],
    });

    return {
      standardToken: standard.token,
      trialToken: trial.token,
      proAToken: proA.token,
      proBToken: proB.token,
      adminToken: admin.token,
      proAId: proA.id,
      proBId: proB.id,
    };
  } finally {
    await db.$disconnect();
  }
}

async function runSuite(url: string): Promise<void> {
  const restoreFetch = installDirectoryFetchStub();
  const prevRestrict = process.env.NON_PRO_FEATURE_RESTRICTIONS_ENABLED;
  process.env.NON_PRO_FEATURE_RESTRICTIONS_ENABLED = "true";

  const { PrismaClient: PC } = await import("@prisma/client");
  const testPrisma = new PC({ datasources: { db: { url } }, log: [] });
  (globalThis as typeof globalThis & { prisma?: InstanceType<typeof PC> }).prisma = testPrisma;

  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const users = await seedFixture(url, todayIso);

    const { NextRequest } = await import("next/server");
    const { POST: queryRoute } = await import("../../../src/app/api/equity/stock-data/query/route");
    const { GET: poolsRoute } = await import("../../../src/app/api/equity/stock-data/pools/route");
    const {
      GET: getTemplatesRoute,
      POST: postTemplateRoute,
      DELETE: deleteTemplateRoute,
    } = await import("../../../src/app/api/equity/stock-data/templates/route");
    const { queryStockData } = await import("../../../src/lib/equity/stockData/query");
    const { saveStockDataTemplate, TemplateStoreError } = await import("../../../src/lib/equity/stockData/templateStore");
    const { parseTemplateInput, MAX_TEMPLATES } = await import("../../../src/lib/equity/stockData/templates");
    const { createResearchMcpServer } = await import("../../../src/lib/researchMcp/tools");

    function req(
      path: string,
      init?: { method?: string; body?: unknown; rawBody?: string; session?: string; origin?: string },
    ) {
      const headers: Record<string, string> = {
        Origin: init?.origin ?? "http://localhost:3000",
        "Content-Type": "application/json",
      };
      if (init?.session) headers.Cookie = `finance_sid=${init.session}`;
      return new NextRequest(`http://localhost:3000${path}`, {
        method: init?.method ?? (init?.body !== undefined || init?.rawBody !== undefined ? "POST" : "GET"),
        headers,
        ...(init?.rawBody !== undefined
          ? { body: init.rawBody }
          : init?.body !== undefined
            ? { body: JSON.stringify(init.body) }
            : {}),
      });
    }

    const minimalQueryBody = {
      symbols: ["AAPL"],
      columns: [{ key: "c1", indicatorId: "sec.name", params: {} }],
    };

    // ==================== 1. Auth & CSRF matrix ====================
    assert.equal((await queryRoute(req("/api/equity/stock-data/query", { body: minimalQueryBody }))).status, 401);
    const stdQuery = await queryRoute(
      req("/api/equity/stock-data/query", { session: users.standardToken, body: minimalQueryBody }),
    );
    assert.equal(stdQuery.status, 403);
    assert.equal(((await stdQuery.json()) as { code?: string }).code, "NEEDS_PRO");
    assert.equal(
      (await queryRoute(req("/api/equity/stock-data/query", { session: users.proAToken, origin: "https://evil.example", body: minimalQueryBody }))).status,
      403,
      "cross-origin POST /query must be rejected",
    );
    assert.equal((await queryRoute(req("/api/equity/stock-data/query", { session: users.trialToken, body: minimalQueryBody }))).status, 200);
    assert.equal((await queryRoute(req("/api/equity/stock-data/query", { session: users.adminToken, body: minimalQueryBody }))).status, 200);

    // ==================== 2. Validation & quota limits ====================
    assert.equal(
      (await queryRoute(req("/api/equity/stock-data/query", { session: users.proAToken, rawBody: "{bad" }))).status,
      400,
    );
    const badBodies = [
      { symbols: [], columns: minimalQueryBody.columns },
      { symbols: Array.from({ length: 51 }, (_, i) => `S${i}`), columns: minimalQueryBody.columns },
      { symbols: ["AAPL"], columns: [] },
      { symbols: ["AAPL"], columns: Array.from({ length: 51 }, (_, i) => ({ key: `c${i}`, indicatorId: "sec.name", params: {} })) },
      { symbols: ["AAPL"], columns: [{ key: "c1", indicatorId: "unknown.id", params: {} }] },
      { symbols: ["AAPL"], columns: [{ key: "dup", indicatorId: "sec.name", params: {} }, { key: "dup", indicatorId: "fs.revenue", params: {} }] },
      { symbols: ["AAPL"], columns: [{ key: "badDate", indicatorId: "px.close", params: { asOf: { kind: "date", date: "2024-02-30" } } }] },
      { symbols: ["AAPL"], columns: [{ key: "tooLong", indicatorId: "px.rangeReturn", params: { range: { kind: "custom", from: "2010-01-01", to: "2026-01-01" } } }] },
    ];
    for (const body of badBodies) {
      const res = await queryRoute(req("/api/equity/stock-data/query", { session: users.proAToken, body }));
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 100)}`);
      assertNoLeak(await res.text());
    }

    // All non-US tickers -> 200 with empty rows + ignored list
    const onlyNonUs = await queryRoute(
      req("/api/equity/stock-data/query", {
        session: users.proAToken,
        body: { symbols: ["600519.SH", "00700"], columns: minimalQueryBody.columns },
      }),
    );
    assert.equal(onlyNonUs.status, 200);
    const onlyNonUsBody = (await onlyNonUs.json()) as { rows: unknown[]; ignored: string[] };
    assert.deepEqual(onlyNonUsBody.rows, []);
    assert.deepEqual(onlyNonUsBody.ignored, ["600519.SH", "00700"]);

    // ==================== 3. All 8 source kinds + statuses + multi-date insider ====================
    const fullQueryRes = await queryRoute(
      req("/api/equity/stock-data/query", {
        session: users.proAToken,
        body: {
          symbols: ["AAPL", "BRK.B", "SPY", "UNCOV", "600519.SH"],
          columns: [
            { key: "sec_ex", indicatorId: "sec.exchange", params: {} },
            { key: "sec_prof", indicatorId: "sec.statementProfile", params: {} },
            { key: "fs_rev", indicatorId: "fs.revenue", params: { period: { kind: "latestFY" } } },
            { key: "rat_roe", indicatorId: "ratio.roeTtm", params: { period: { kind: "latestQ" } } },
            { key: "gro_yoy", indicatorId: "growth.revenueYoY", params: { period: { kind: "latestFY" } } },
            { key: "val_pe", indicatorId: "val.pe", params: { asOf: { kind: "latest" } } },
            { key: "px_fwd", indicatorId: "px.close", params: { asOf: { kind: "date", date: shiftDaysIso(todayIso, -100) }, adjust: "forward" } },
            { key: "px_raw", indicatorId: "px.close", params: { asOf: { kind: "date", date: shiftDaysIso(todayIso, -100) }, adjust: "none" } },
            { key: "tr_beta", indicatorId: "trend.beta252d", params: { asOf: { kind: "latest" } } },
            { key: "tech_rsi", indicatorId: "tech.rsi14", params: { asOf: { kind: "latest" } } },
            // Two widely separated insider dates -> verifies insiderMinMonth takes earliest date (2025-05-31 - 8m)
            { key: "ins_25", indicatorId: "insider.buyShares", params: { asOf: { kind: "date", date: "2025-05-31" } } },
            { key: "ins_26_buy", indicatorId: "insider.buyShares", params: { asOf: { kind: "date", date: "2026-11-30" } } },
            { key: "ins_26_ratio", indicatorId: "insider.netBuyRatio", params: { asOf: { kind: "date", date: "2026-11-30" } } },
          ],
        },
      }),
    );
    assert.equal(fullQueryRes.status, 200);
    assert.equal(fullQueryRes.headers.get("cache-control"), "private, no-store");
    const fullText = await fullQueryRes.text();
    assertNoLeak(fullText);
    const full = JSON.parse(fullText) as {
      ignored: string[];
      rows: { symbol: string; cells: Record<string, { v: unknown; s: string }> }[];
    };
    assert.deepEqual(full.ignored, ["600519.SH"]);
    const bySym = new Map(full.rows.map((r) => [r.symbol, r.cells]));

    const aapl = bySym.get("AAPL")!;
    assert.equal(aapl.sec_ex!.v, "Nasdaq");
    assert.equal(aapl.sec_prof!.v, "一般企业");
    assert.equal(aapl.fs_rev!.v, 450e9); // 120+105+100+125
    assert.equal(aapl.rat_roe!.s, "ok");
    assert.equal(aapl.gro_yoy!.s, "ok");
    assert.equal(aapl.val_pe!.s, "ok");
    assert.equal(aapl.px_fwd!.s, "ok");
    assert.equal(aapl.px_raw!.s, "ok");
    assert.ok((aapl.px_raw!.v as number) > (aapl.px_fwd!.v as number) * 1.9, "split before exDate doubles unadjusted close");
    assert.equal(aapl.tr_beta!.s, "ok");
    assert.equal(aapl.tech_rsi!.s, "ok");
    // Multi-date insider regression assertion:
    assert.equal(aapl.ins_25!.v, 300, "early 2025 insider window must not be truncated by 2026 asOf");
    assert.equal(aapl.ins_26_buy!.v, 500, "2026 insider buyShares excludes anomaly and grant rows");
    assert.ok(Math.abs((aapl.ins_26_ratio!.v as number) - (500 - 100) / (500 + 100)) < 1e-12);

    // BRK.B normalized to BRK-B & detected as insurer
    const brk = bySym.get("BRK-B")!;
    assert.equal(brk.sec_prof!.v, "保险");
    assert.equal(brk.fs_rev!.v, 360e9);

    // SPY ETF: price/tech ok, statement/valuation/insider notApplicable
    const spy = bySym.get("SPY")!;
    assert.equal(spy.px_fwd!.s, "ok");
    assert.equal(spy.tech_rsi!.s, "ok");
    assert.equal(spy.fs_rev!.s, "notApplicable");
    assert.equal(spy.val_pe!.s, "notApplicable");
    assert.equal(spy.ins_26_buy!.s, "notApplicable");

    // UNCOV: price ok, statement/valuation/insider uncovered
    const uncov = bySym.get("UNCOV")!;
    assert.equal(uncov.px_fwd!.s, "ok");
    assert.equal(uncov.fs_rev!.s, "uncovered");
    assert.equal(uncov.val_pe!.s, "uncovered");
    assert.equal(uncov.ins_26_buy!.s, "uncovered");

    // dbOnly read-only transaction mode (used by Research MCP): ETFs stay notApplicable offline!
    const dbOnlyRes = await queryStockData(
      ["AAPL", "BRK-B", "SPY", "QQQ", "UNCOV"],
      [
        { key: "c1", indicatorId: "fs.revenue", params: { period: { kind: "latestFY" } } },
        { key: "c2", indicatorId: "val.pe", params: { asOf: { kind: "latest" } } },
        { key: "c3", indicatorId: "px.close", params: { asOf: { kind: "latest" } } },
      ],
      [],
      { dbOnly: true },
    );
    assert.equal(dbOnlyRes.rows.length, 5);
    const dbOnlyBy = new Map(dbOnlyRes.rows.map((r) => [r.symbol, r]));
    assert.equal(dbOnlyBy.get("SPY")!.cells.c1!.s, "notApplicable");
    assert.equal(dbOnlyBy.get("SPY")!.cells.c2!.s, "notApplicable");
    assert.equal(dbOnlyBy.get("SPY")!.cells.c3!.s, "ok");
    // QQQ has no daily bars in isolated DB, yet offline ETF catalog keeps it and marks statement notApplicable
    assert.equal(dbOnlyBy.get("QQQ")!.cells.c1!.s, "notApplicable");
    assert.equal(dbOnlyBy.get("QQQ")!.cells.c3!.s, "noPrice");
    // Operating small-cap without fundamentals remains uncovered
    assert.equal(dbOnlyBy.get("UNCOV")!.cells.c1!.s, "uncovered");

    // ==================== 4. System pools API ====================
    assert.equal((await poolsRoute(req("/api/equity/stock-data/pools"))).status, 401);
    assert.equal((await poolsRoute(req("/api/equity/stock-data/pools", { session: users.standardToken }))).status, 403);
    const poolListRes = await poolsRoute(req("/api/equity/stock-data/pools", { session: users.proAToken }));
    assert.equal(poolListRes.status, 200);
    assert.equal(poolListRes.headers.get("cache-control"), "private, max-age=300");
    const poolList = (await poolListRes.json()) as { pools: { id: string; count: number }[] };
    assert.equal(poolList.pools.find((p) => p.id === "sp500")?.count, 3);
    assert.equal(poolList.pools.find((p) => p.id === "us-top3000")?.count, 4);
    assert.equal(poolList.pools.find((p) => p.id === "sector:Information Technology")?.count, 2);

    const spMembersRes = await poolsRoute(req("/api/equity/stock-data/pools?id=sp500", { session: users.proAToken }));
    assert.equal(spMembersRes.status, 200);
    const spMembers = (await spMembersRes.json()) as { members: { symbol: string }[] };
    assert.deepEqual(
      spMembers.members.map((m) => m.symbol),
      ["AAPL", "MSFT", "BRK-B"],
      "sorted by marketCap desc with BRK.B normalized to BRK-B",
    );
    assert.equal(
      (await poolsRoute(req("/api/equity/stock-data/pools?id=does-not-exist", { session: users.proAToken }))).status,
      404,
    );

    // ==================== 5. Templates API & store (CRUD, isolation, 50-cap, create-only) ====================
    assert.equal((await getTemplatesRoute(req("/api/equity/stock-data/templates"))).status, 401);
    assert.equal((await getTemplatesRoute(req("/api/equity/stock-data/templates", { session: users.standardToken }))).status, 403);
    assert.equal(
      (await postTemplateRoute(req("/api/equity/stock-data/templates", {
        session: users.proAToken,
        origin: "https://evil.example",
        body: { name: "bad", columns: minimalQueryBody.columns },
      }))).status,
      403,
    );

    const tplPayload = {
      name: "核心估值模板",
      columns: [
        { key: "c1", indicatorId: "val.pe", params: {} },
        { key: "c2", indicatorId: "fs.revenue", params: { scale: "b" } },
      ],
      symbols: ["aapl", "BRK.B"],
    };
    const createdRes = await postTemplateRoute(req("/api/equity/stock-data/templates", { session: users.proAToken, body: tplPayload }));
    assert.equal(createdRes.status, 200);
    const created = (await createdRes.json()) as { overwritten: boolean; template: { id: string; symbols: string[] } };
    assert.equal(created.overwritten, false);
    assert.deepEqual(created.template.symbols, ["AAPL", "BRK-B"]);

    // Overwrite same name
    const overwriteRes = await postTemplateRoute(
      req("/api/equity/stock-data/templates", {
        session: users.proAToken,
        body: { ...tplPayload, symbols: ["AAPL"] },
      }),
    );
    assert.equal(overwriteRes.status, 200);
    assert.equal(((await overwriteRes.json()) as { overwritten: boolean }).overwritten, true);

    // Cross-user isolation: proB cannot list or delete proA's template
    const proBList = (await (await getTemplatesRoute(req("/api/equity/stock-data/templates", { session: users.proBToken }))).json()) as {
      templates: unknown[];
    };
    assert.equal(proBList.templates.length, 0);
    assert.equal(
      (await deleteTemplateRoute(req(`/api/equity/stock-data/templates?id=${created.template.id}`, { method: "DELETE", session: users.proBToken }))).status,
      404,
    );

    // create-only idempotency and conflict (MCP semantics)
    const sameInput = parseTemplateInput({ ...tplPayload, symbols: ["AAPL"] });
    const idempotent = await saveStockDataTemplate(users.proAId, sameInput, "create-only");
    assert.equal(idempotent.created, false);
    await assert.rejects(
      saveStockDataTemplate(users.proAId, parseTemplateInput({ ...tplPayload, symbols: ["MSFT"] }), "create-only"),
      (err: unknown) => err instanceof TemplateStoreError && err.code === "TEMPLATE_NAME_EXISTS",
    );

    // 50-template capacity enforcement
    for (let i = 2; i <= MAX_TEMPLATES; i++) {
      const r = await postTemplateRoute(
        req("/api/equity/stock-data/templates", {
          session: users.proAToken,
          body: { name: `tpl-${i}`, columns: [{ key: "c1", indicatorId: "val.pe", params: {} }] },
        }),
      );
      assert.equal(r.status, 200, `template #${i} should succeed`);
    }
    const cap51 = await postTemplateRoute(
      req("/api/equity/stock-data/templates", {
        session: users.proAToken,
        body: { name: "tpl-51", columns: [{ key: "c1", indicatorId: "val.pe", params: {} }] },
      }),
    );
    assert.equal(cap51.status, 400);
    // Overwriting an existing template at capacity still succeeds
    const overwriteAtCap = await postTemplateRoute(
      req("/api/equity/stock-data/templates", {
        session: users.proAToken,
        body: { name: "tpl-2", columns: [{ key: "c1", indicatorId: "val.pb", params: {} }] },
      }),
    );
    assert.equal(overwriteAtCap.status, 200);

    // Delete & repeat delete -> 404
    assert.equal(
      (await deleteTemplateRoute(req(`/api/equity/stock-data/templates?id=${created.template.id}`, { method: "DELETE", session: users.proAToken }))).status,
      200,
    );
    assert.equal(
      (await deleteTemplateRoute(req(`/api/equity/stock-data/templates?id=${created.template.id}`, { method: "DELETE", session: users.proAToken }))).status,
      404,
    );

    // ==================== 6. Research MCP stock-data tools ====================
    const mcpServer = createResearchMcpServer({
      id: users.proBId,
      username: "sd-pro-b",
      role: "user",
      plan: "pro",
      planExpiresAt: null,
      trialEndsAt: null,
      creditBalance: 0,
      enabledFeatures: ["equity-stock-data"],
      scopes: ["research:read", "research:personal:read", "research:personal:write"],
    });
    const client = new Client({ name: "l3-stock-data-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const secSearch = (await client.callTool({ name: "search_securities", arguments: { query: "AAPL" } }))
      .structuredContent as { securities: { symbol: string }[] };
    assert.equal(secSearch.securities[0]?.symbol, "AAPL");

    const indSearch = (await client.callTool({ name: "search_stock_indicators", arguments: { query: "上市交易所" } }))
      .structuredContent as { indicators: { id: string }[] };
    assert.equal(indSearch.indicators.some((i) => i.id === "sec.exchange"), false, "sec.exchange must be filtered out in MCP");

    const mcpQuery = (await client.callTool({
      name: "query_stock_data",
      arguments: {
        symbols: ["AAPL", "SPY", "UNCOV"],
        columns: [
          { indicatorId: "fs.revenue", params: { period: { kind: "latestFY" } } },
          { indicatorId: "px.close", params: { asOf: { kind: "latest" } } },
        ],
      },
    })).structuredContent as { rows: { symbol: string; name: string; cells: Record<string, { v: number | null; s: string }> }[] };
    const mcpBy = new Map(mcpQuery.rows.map((r) => [r.symbol, r]));
    assert.equal(mcpBy.get("AAPL")?.cells.c1?.v, 450e9);
    assert.equal(mcpBy.get("SPY")?.cells.c1?.s, "notApplicable");
    assert.equal(mcpBy.get("SPY")?.cells.c2?.s, "ok");
    assert.equal(mcpBy.get("UNCOV")?.cells.c1?.s, "uncovered");

    const mcpSave = (await client.callTool({
      name: "save_my_stock_template",
      arguments: {
        name: "MCP模板",
        columns: [{ indicatorId: "val.pe" }],
        symbols: ["AAPL"],
      },
    })).structuredContent as { created: boolean; template: { id: string } };
    assert.equal(mcpSave.created, true);

    const mcpConflict = await client.callTool({
      name: "save_my_stock_template",
      arguments: {
        name: "MCP模板",
        columns: [{ indicatorId: "val.pb" }],
        symbols: ["AAPL"],
      },
    });
    assert.equal(mcpConflict.isError, true);

    const mcpList = (await client.callTool({ name: "list_my_stock_templates", arguments: {} }))
      .structuredContent as { templates: { id: string; name: string }[] };
    assert.equal(mcpList.templates.length, 1);

    const mcpGet = (await client.callTool({ name: "get_my_stock_template", arguments: { id: mcpSave.template.id } }))
      .structuredContent as { queryColumns: { indicatorId: string }[] };
    assert.equal(mcpGet.queryColumns[0]?.indicatorId, "val.pe");

    await client.close();

    console.log("PASS: stock-data query (8 sources + auth + CSRF + limits + multi-date insider), pools, templates (CRUD + isolation + 50-cap + create-only), and Research MCP tools");
  } finally {
    restoreFetch();
    if (prevRestrict === undefined) delete process.env.NON_PRO_FEATURE_RESTRICTIONS_ENABLED;
    else process.env.NON_PRO_FEATURE_RESTRICTIONS_ENABLED = prevRestrict;
    await testPrisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const isolated = await createIsolatedDatabase("finance_l3_stock_data");
  try {
    runPrismaMigrateDeploy(isolated.url);
    process.env.DATABASE_URL = isolated.url;
    process.env.APP_BASE_URL = process.env.APP_BASE_URL ?? "http://localhost:3000";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    await runSuite(isolated.url);
  } finally {
    await isolated.drop();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
