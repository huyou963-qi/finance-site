import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAdvanceCoverageThrough,
  computeContinuousIndexThrough,
  isSecFederalHoliday,
  syncOwnershipDailyIndex,
  type DailyIndexDayOutcome,
} from "./ownershipDailySync";
import {
  groupSecuritiesByCik,
  needsDailyCatchup,
  needsOwnershipBackfill,
  type OwnershipCikGroup,
} from "./ownershipUniverse";
import { OWNERSHIP_PARSER_VERSION } from "./ownershipSync";
import type { OwnershipCoverage } from "./ownershipTypes";

describe("isSecFederalHoliday 精确匹配 SEC EDGAR 11 个美国联邦法定假日", () => {
  it("识别感恩节、退伍军人节与周末顺延补休日，且不误判耶稣受难日", () => {
    assert.equal(isSecFederalHoliday("2026-11-26"), true); // Thanksgiving
    assert.equal(isSecFederalHoliday("2026-11-11"), true); // Veterans Day
    assert.equal(isSecFederalHoliday("2026-07-03"), true); // July 4 Sat -> Fri observed
    assert.equal(isSecFederalHoliday("2027-07-05"), true); // July 4 Sun -> Mon observed
    assert.equal(isSecFederalHoliday("2027-12-31"), true); // Jan 1, 2028 Sat -> Fri Dec 31 observed
    assert.equal(isSecFederalHoliday("2026-10-12"), true); // Columbus Day (SEC closed)
    // Good Friday: NYSE closed, but SEC EDGAR is open (verified 2,891 Form 4 rows on 2026-04-03)
    assert.equal(isSecFederalHoliday("2026-04-03"), false);
    assert.equal(isSecFederalHoliday("2025-04-18"), false);
    assert.equal(isSecFederalHoliday("2026-12-04"), false);
  });
});

describe("computeContinuousIndexThrough 与 canAdvanceCoverageThrough", () => {
  it("连续正常+周末+假日可推进到窗口末日；遇到失败日立即截断绝不跨越", () => {
    const days = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"];
    const clean = new Map<string, DailyIndexDayOutcome>([
      ["2026-11-24", "ok"],
      ["2026-11-25", "ok"],
      ["2026-11-26", "holiday"],
      ["2026-11-27", "ok"],
      ["2026-11-28", "weekend"],
      ["2026-11-29", "weekend"],
      ["2026-11-30", "ok"],
    ]);
    assert.equal(computeContinuousIndexThrough(days, clean), "2026-11-30");

    const tailFail = new Map(clean);
    tailFail.set("2026-11-30", "failed");
    assert.equal(computeContinuousIndexThrough(days, tailFail), "2026-11-29");

    const headFail = new Map(clean);
    headFail.set("2026-11-24", "failed");
    assert.equal(computeContinuousIndexThrough(days, headFail), null);

    const noOk = new Map<string, DailyIndexDayOutcome>([
      ["2026-11-28", "weekend"],
      ["2026-11-29", "weekend"],
    ]);
    assert.equal(computeContinuousIndexThrough(["2026-11-28", "2026-11-29"], noOk), null);
  });

  it("仅当旧覆盖完整且与窗口前一日衔接时才推进 through", () => {
    const cov: OwnershipCoverage = {
      since: "2006-01-01",
      through: "2026-11-23",
      checkedAt: "2026-11-23T19:20:00Z",
      complete: true,
      discovered: 100,
      parsed: 100,
      failed: 0,
    };
    assert.equal(canAdvanceCoverageThrough(cov, "2026-11-24", "2026-11-30"), true);
    // 存在 1 天缺口（2026-11-22 -> 2026-11-24 漏了 11-23）不能直接推进
    assert.equal(canAdvanceCoverageThrough({ ...cov, through: "2026-11-22" }, "2026-11-24", "2026-11-30"), false);
    // 不完整不能推进
    assert.equal(canAdvanceCoverageThrough({ ...cov, complete: false }, "2026-11-24", "2026-11-30"), false);
    // 已达到或超过目标日无需重复写
    assert.equal(canAdvanceCoverageThrough({ ...cov, through: "2026-11-30" }, "2026-11-24", "2026-11-30"), false);
  });
});

describe("ownershipUniverse 按 CIK 去重、按市值排序与回填/补齐判定", () => {
  it("同 CIK 双代码合并为一组、组间按市值降序并识别缺失兄弟代码与滞后覆盖", () => {
    const covOk: OwnershipCoverage = {
      since: "2025-01-01", through: "2026-12-10", checkedAt: "2026-12-10T19:20:00Z",
      complete: true, discovered: 10, parsed: 10, failed: 0,
    };
    const groups = groupSecuritiesByCik([
      { symbol: "TOL", cik: "794170", marketCap: 13_000_000_000, metadata: null },
      { symbol: "GOOGL", cik: "0001652044", marketCap: 2_100_000_000_000, metadata: null },
      { symbol: "GOOG", cik: "1652044", marketCap: 2_000_000_000_000, metadata: { ownershipCoverage: covOk } },
      { symbol: "RKT", cik: "1805284", marketCap: 30_000_000_000, metadata: null },
    ]);
    assert.deepEqual(groups.map(g => g.primarySymbol), ["GOOGL", "RKT", "TOL"]);
    assert.deepEqual(groups[0]!.symbols, ["GOOGL", "GOOG"]);
    // GOOGL 尚未写 ownershipCoverage，应识别为需要补齐
    assert.equal(needsOwnershipBackfill(groups[0]!, "2025-01-01"), true);
    assert.equal(needsDailyCatchup(groups[0]!, "2026-12-08"), false);
    assert.equal(needsDailyCatchup(groups[0]!, "2026-12-12"), true);
  });
});

describe("syncOwnershipDailyIndex 端到端调度", () => {
  it("按日索引仅抓未解析活跃 CIK、为无新申报标的推进 through、自愈滞后标的并按预算扩充 US_TOP3000", async () => {
    const covDhi: OwnershipCoverage = {
      since: "2006-01-01", through: "2026-12-04", checkedAt: "2026-12-04T19:20:00Z",
      complete: true, discovered: 200, parsed: 200, failed: 0,
    };
    const covLagging: OwnershipCoverage = {
      since: "2025-01-01", through: "2026-11-10", checkedAt: "2026-11-10T19:20:00Z",
      complete: true, discovered: 30, parsed: 30, failed: 0,
    };
    const covActive: OwnershipCoverage = {
      since: "2025-01-01", through: "2026-12-04", checkedAt: "2026-12-04T19:20:00Z",
      complete: true, discovered: 20, parsed: 20, failed: 0,
    };
    const trackedGroups: OwnershipCikGroup[] = [
      { cik: "0000882184", primarySymbol: "DHI", symbols: ["DHI"], marketCap: 40e9, coverages: new Map([["DHI", covDhi]]) },
      { cik: "0001805284", primarySymbol: "RKT", symbols: ["RKT"], marketCap: 30e9, coverages: new Map([["RKT", covActive]]) },
      { cik: "0000906163", primarySymbol: "NVR", symbols: ["NVR"], marketCap: 25e9, coverages: new Map([["NVR", covLagging]]) },
    ];
    const top3000Groups: OwnershipCikGroup[] = [
      ...trackedGroups,
      { cik: "0000794170", primarySymbol: "TOL", symbols: ["TOL"], marketCap: 13e9, coverages: new Map([["TOL", null]]) },
      { cik: "0001111111", primarySymbol: "LOW2", symbols: ["LOW2"], marketCap: 5e9, coverages: new Map([["LOW2", null]]) },
    ];

    const discoverCalls: string[] = [];
    const syncedFilings: string[] = [];
    const advancedWrites: Array<{ symbol: string; coverage: OwnershipCoverage }> = [];
    const fullSyncCalls: Array<{ symbol: string; since: string }> = [];

    const fakePrisma = {
      secFiling: {
        async findMany() {
          return [
            // acc-already 已是最新解析版本，应跳过
            { accession: "0001805284-26-000001", ownershipData: { version: 2, parserVersion: OWNERSHIP_PARSER_VERSION } },
          ];
        },
      },
      async $queryRaw() {
        return [];
      },
    };

    const result = await syncOwnershipDailyIndex(
      {
        days: 5,
        through: "2026-12-08",
        since: "2025-01-01",
        universe: "top3000",
        catchupLimit: 5,
        onboardLimit: 1,
        floatRefreshLimit: 0,
      },
      {
        prisma: fakePrisma as unknown as typeof import("@/lib/prisma").prisma,
        now: () => new Date("2026-12-09T19:20:00Z"),
        loadOwnershipUniverseGroups: async (_db, universe) => (universe === "tracked" ? trackedGroups : top3000Groups),
        fetchSecDailyIndex: async (day) => {
          if (day === "2026-12-04") {
            return [
              { cik: "0001805284", form: "4", filedAt: day, accession: "0001805284-26-000001" },
              { cik: "0001805284", form: "4", filedAt: day, accession: "0000950157-26-001315" },
              // 未跟踪的随机 CIK 应被直接过滤
              { cik: "0009999999", form: "4", filedAt: day, accession: "0009999999-26-000001" },
            ];
          }
          return [];
        },
        discoverSecFilings: async (cik) => {
          discoverCalls.push(cik);
          return [
            { accession: "0000950157-26-001315", form: "4", filedAt: "2026-12-04", primaryDocument: "form4.xml", items: null, description: null },
          ];
        },
        syncOwnershipFilingsForCik: async (_cik, _sym, targets) => {
          syncedFilings.push(...targets.map(t => t.accession));
          return { parsed: targets.length, failed: 0, skipped: 0 };
        },
        writeOwnershipCoverage: async (symbol, coverage) => {
          advancedWrites.push({ symbol, coverage });
        },
        refreshOwnershipFmpFloat: async () => false,
        syncOwnershipSymbol: async (symbol, opts) => {
          fullSyncCalls.push({ symbol, since: opts.since });
          return {
            since: opts.since, through: "2026-12-08", checkedAt: "2026-12-09T19:20:00Z",
            complete: true, discovered: 5, parsed: 5, failed: 0,
          };
        },
      },
    );

    assert.equal(result.continuousThrough, "2026-12-08");
    assert.deepEqual(result.failedIndexDays, []);
    // 只有 RKT 触发了 submissions 请求，DHI 零请求
    assert.deepEqual(discoverCalls, ["0001805284"]);
    assert.deepEqual(syncedFilings, ["0000950157-26-001315"]);
    assert.equal(result.parsedFilings, 1);
    // DHI 与 RKT 都推进到 2026-12-08，且 DHI 保留原 2006-01-01 起点；NVR 落后有缺口未被虚推
    assert.deepEqual(advancedWrites.map(w => [w.symbol, w.coverage.since, w.coverage.through]), [
      ["DHI", "2006-01-01", "2026-12-08"],
      ["RKT", "2025-01-01", "2026-12-08"],
    ]);
    // NVR 触发自愈（从 2026-11-10 接续），TOL 触发按市值优先扩充（onboardLimit=1，故 LOW2 留待下次）
    assert.deepEqual(fullSyncCalls, [
      { symbol: "NVR", since: "2026-11-10" },
      { symbol: "TOL", since: "2025-01-01" },
    ]);
    assert.equal(result.catchupCiks, 1);
    assert.equal(result.onboardedCiks, 1);
    assert.deepEqual(result.failedCiks, []);
  });

  it("解析失败或时间预算耗尽时拒绝虚推对应 CIK 的 through，并显式上报 failedCiks 与 budgetExhausted", async () => {
    const covOk: OwnershipCoverage = {
      since: "2025-01-01", through: "2026-12-04", checkedAt: "2026-12-04T19:20:00Z",
      complete: true, discovered: 10, parsed: 10, failed: 0,
    };
    const trackedGroups: OwnershipCikGroup[] = [
      { cik: "0000882184", primarySymbol: "DHI", symbols: ["DHI"], marketCap: 40e9, coverages: new Map([["DHI", covOk]]) },
      { cik: "0001805284", primarySymbol: "RKT", symbols: ["RKT"], marketCap: 30e9, coverages: new Map([["RKT", covOk]]) },
    ];
    const advancedSymbols: string[] = [];
    let tick = 0;
    const baseMs = Date.parse("2026-12-09T19:20:00Z");
    const fakePrisma = {
      secFiling: { async findMany() { return []; } },
      async $queryRaw() { return []; },
    };
    const result = await syncOwnershipDailyIndex(
      { days: 3, through: "2026-12-08", budgetMinutes: 1, catchupLimit: 0, onboardLimit: 0, floatRefreshLimit: 0 },
      {
        prisma: fakePrisma as unknown as typeof import("@/lib/prisma").prisma,
        // 首次调用返回起始时间，进入第二个活跃 CIK 时推进 2 分钟触发预算耗尽
        now: () => new Date(baseMs + (tick++ >= 2 ? 120_000 : 0)),
        loadOwnershipUniverseGroups: async () => trackedGroups,
        fetchSecDailyIndex: async (day) => (day === "2026-12-07" ? [
          { cik: "0000882184", form: "4", filedAt: day, accession: "0000882184-26-000999" },
          { cik: "0001805284", form: "4", filedAt: day, accession: "0001805284-26-000999" },
        ] : []),
        discoverSecFilings: async (cik) => [
          { accession: `${cik}-26-000999`, form: "4", filedAt: "2026-12-07", primaryDocument: "f4.xml", items: null, description: null },
        ],
        syncOwnershipFilingsForCik: async () => ({ parsed: 0, failed: 1, skipped: 0 }),
        writeOwnershipCoverage: async (symbol) => { advancedSymbols.push(symbol); },
        refreshOwnershipFmpFloat: async () => false,
      },
    );
    assert.equal(result.budgetExhausted, true);
    assert.deepEqual(advancedSymbols, []);
    assert.deepEqual(result.failedCiks, ["0000882184", "0001805284"]);
  });
});
