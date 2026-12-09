import test from "node:test";
import assert from "node:assert/strict";
import { extractQuarterlyFundamentals } from "./secFundamentals";
import { planQuarterlyWrite } from "./quarterlyWritePlan";
import {
  checkSharesAgainstReferences,
  formatSharesAnomalySummary,
  readSharesAnomaly,
  resolveValuationShares,
} from "./sharesValidation";
import { createMarketResolver } from "./stockData/marketResolve";
import type { PitEquityRow } from "@/lib/quant/pitCrossSection";

const dur = (start: string, end: string, val: number, form = "10-Q", filed = "2026-10-30") => ({
  start,
  end,
  val,
  form,
  filed,
});

const inst = (end: string, val: number, form = "10-Q", filed = "2026-10-30") => ({
  end,
  val,
  form,
  filed,
});

test("extractQuarterlyFundamentals：NVR 场景忽略裸 CommonStockSharesIssued，优先取 dei 封面流通股", () => {
  const facts = {
    facts: {
      dei: {
        EntityCommonStockSharesOutstanding: {
          units: { shares: [inst("2026-10-20", 2_660_000, "10-Q", "2026-10-25")] },
        },
      },
      "us-gaap": {
        Revenues: { units: { USD: [dur("2026-07-01", "2026-09-30", 2_500_000_000)] } },
        NetIncomeLoss: { units: { USD: [dur("2026-07-01", "2026-09-30", 300_000_000)] } },
        CommonStockSharesIssued: { units: { shares: [inst("2026-09-30", 20_555_330)] } },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: { shares: [dur("2026-07-01", "2026-09-30", 2_779_402)] },
        },
        WeightedAverageNumberOfSharesOutstandingBasic: {
          units: { shares: [dur("2026-07-01", "2026-09-30", 2_659_137)] },
        },
      },
    },
  };

  const rows = extractQuarterlyFundamentals(facts, { splits: [] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.sharesOutstanding, 2_660_000);
  assert.equal(rows[0]!.sharesAnomaly, null);
});

test("extractQuarterlyFundamentals：无 GAAP/DEI 流通股时仅允许 Issued − Treasury，禁止裸用 Issued", () => {
  const withTreasury = {
    facts: {
      "us-gaap": {
        Revenues: { units: { USD: [dur("2026-07-01", "2026-09-30", 2_500_000_000)] } },
        CommonStockSharesIssued: { units: { shares: [inst("2026-09-30", 20_555_330)] } },
        TreasuryStockCommonShares: { units: { shares: [inst("2026-09-30", 17_895_330)] } },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: { shares: [dur("2026-07-01", "2026-09-30", 2_779_402)] },
        },
      },
    },
  };
  const r1 = extractQuarterlyFundamentals(withTreasury, { splits: [] })[0]!;
  assert.equal(r1.sharesOutstanding, 2_660_000);
  assert.equal(r1.sharesAnomaly, null);

  const issuedOnly = {
    facts: {
      "us-gaap": {
        Revenues: { units: { USD: [dur("2026-07-01", "2026-09-30", 2_500_000_000)] } },
        CommonStockSharesIssued: { units: { shares: [inst("2026-09-30", 20_555_330)] } },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: { shares: [dur("2026-07-01", "2026-09-30", 2_779_402)] },
        },
      },
    },
  };
  const r2 = extractQuarterlyFundamentals(issuedOnly, { splits: [] })[0]!;
  assert.equal(r2.sharesOutstanding, null);
  assert.equal(r2.sharesAnomaly, null);
  assert.equal(r2.lines?.sharesDiluted, 2_779_402);
});

test("extractQuarterlyFundamentals：入库交叉校验拦截异常流通股本并落 sharesAnomaly，且不污染推导 Q4 EPS", () => {
  const facts = {
    facts: {
      "us-gaap": {
        Revenues: {
          units: {
            USD: [
              dur("2026-01-01", "2026-03-31", 1_000_000_000),
              dur("2026-04-01", "2026-06-30", 1_000_000_000),
              dur("2026-07-01", "2026-09-30", 1_000_000_000),
              dur("2026-01-01", "2026-09-30", 3_000_000_000),
              dur("2026-01-01", "2026-12-31", 4_000_000_000, "10-K", "2027-02-15"),
            ],
          },
        },
        NetIncomeLoss: {
          units: {
            USD: [
              dur("2026-01-01", "2026-03-31", 200_000_000),
              dur("2026-04-01", "2026-06-30", 200_000_000),
              dur("2026-07-01", "2026-09-30", 200_000_000),
              dur("2026-01-01", "2026-09-30", 600_000_000),
              dur("2026-01-01", "2026-12-31", 800_000_000, "10-K", "2027-02-15"),
            ],
          },
        },
        EarningsPerShareDiluted: {
          units: {
            "USD/shares": [
              dur("2026-01-01", "2026-03-31", 100),
              dur("2026-04-01", "2026-06-30", 100),
              dur("2026-07-01", "2026-09-30", 100),
              dur("2026-01-01", "2026-09-30", 300),
              dur("2026-01-01", "2026-12-31", 400, "10-K", "2027-02-15"),
            ],
          },
        },
        // 脏值：报成 20M（实际 ~2M，偏离 10 倍）
        CommonStockSharesOutstanding: {
          units: {
            shares: [
              inst("2026-03-31", 2_000_000),
              inst("2026-06-30", 2_000_000),
              inst("2026-09-30", 2_000_000),
              inst("2026-12-31", 20_000_000, "10-K", "2027-02-15"),
            ],
          },
        },
        WeightedAverageNumberOfDilutedSharesOutstanding: {
          units: {
            shares: [
              dur("2026-01-01", "2026-03-31", 2_050_000),
              dur("2026-04-01", "2026-06-30", 2_050_000),
              dur("2026-07-01", "2026-09-30", 2_050_000),
              dur("2026-01-01", "2026-09-30", 2_050_000),
              dur("2026-01-01", "2026-12-31", 2_050_000, "10-K", "2027-02-15"),
            ],
          },
        },
      },
    },
  };

  const rows = extractQuarterlyFundamentals(facts, { splits: [] });
  const q4 = rows.find((r) => r.period === "2026Q4")!;
  assert.equal(q4.sharesOutstanding, null);
  assert.equal(q4.sharesAnomaly?.code, "shares_reference_mismatch");
  assert.equal(q4.sharesAnomaly?.referenceSource, "sharesDiluted");
  assert.ok((q4.sharesAnomaly?.ratio ?? 0) > 9);
  // 未被脏股本反向覆盖，Q4 推导 EPS 保持 100
  assert.equal(q4.eps, 100);
  // 前三季正常，且不会被错误的 Q4 脏值触发 10:1 伪拆股放大
  assert.equal(rows.find((r) => r.period === "2026Q3")!.sharesOutstanding, 2_000_000);
});

test("extractQuarterlyFundamentals：传入真实拆股表时仅按真实拆股倍数归一，无拆股不伪造 6:1", () => {
  const facts = {
    facts: {
      "us-gaap": {
        Revenues: {
          units: {
            USD: [
              dur("2026-04-01", "2026-06-30", 1_000_000_000),
              dur("2026-07-01", "2026-09-30", 1_000_000_000),
            ],
          },
        },
        CommonStockSharesOutstanding: {
          units: {
            shares: [inst("2026-06-30", 3_000_000), inst("2026-09-30", 18_000_000)],
          },
        },
      },
    },
  };
  // 无真实拆股记录：不能把 Q2 的 3M 伪造成 6:1 乘成 18M
  const noSplit = extractQuarterlyFundamentals(facts, { splits: [] });
  assert.equal(noSplit.find((r) => r.period === "2026Q2")!.sharesOutstanding, 3_000_000);

  // 有真实 6:1 拆股事件：允许归一到 18M
  const withSplit = extractQuarterlyFundamentals(facts, {
    splits: [{ exDate: "2026-08-15", ratio: 6 }],
  });
  assert.equal(withSplit.find((r) => r.period === "2026Q2")!.sharesOutstanding, 18_000_000);
});

test("resolveValuationShares：天然缺失（多类股）回退 diluted/basic；命中异常拦截严禁静默回退", () => {
  // LEN 多类股：无 sharesOutstanding、无异常 → 回退 diluted
  const len = resolveValuationShares({
    sharesOutstanding: null,
    sharesAnomaly: null,
    lines: { sharesDiluted: 237_756_000, sharesBasic: 237_756_000 },
  });
  assert.equal(len.shares, 237_756_000);
  assert.equal(len.basis, "diluted");
  assert.equal(len.anomaly, null);

  // 入库已拦截异常：即使 lines.sharesDiluted 有值，也必须报异常、严禁回退
  const persistedAnomaly = readSharesAnomaly({
    code: "shares_reference_mismatch",
    candidate: 20_555_330,
    source: "gaap_outstanding",
    reference: 2_779_402,
    referenceSource: "sharesDiluted",
    ratio: 7.3956,
  });
  assert.ok(persistedAnomaly);
  const blocked = resolveValuationShares({
    sharesOutstanding: null,
    sharesAnomaly: persistedAnomaly,
    lines: { sharesDiluted: 2_779_402 },
  });
  assert.equal(blocked.shares, null);
  assert.equal(blocked.basis, null);
  assert.equal(blocked.anomaly?.code, "shares_reference_mismatch");

  // 尚未重导的存量脏行（如旧 NVR）：实时交叉校验拦截，同样不回退
  const legacyNvr = resolveValuationShares({
    sharesOutstanding: 20_555_330,
    sharesAnomaly: null,
    lines: { sharesDiluted: 2_779_402, sharesBasic: 2_659_137 },
  });
  assert.equal(legacyNvr.shares, null);
  assert.equal(legacyNvr.basis, null);
  assert.equal(legacyNvr.anomaly?.code, "shares_reference_mismatch");
  assert.equal(legacyNvr.anomaly?.source, "stored");
});

test("planQuarterlyWrite：普通重导时用 null 覆盖旧脏 sharesOutstanding 并写入 sharesAnomaly", () => {
  const existing = [
    {
      period: "2026Q3",
      fiscalDate: "2026-09-30",
      firstReportedAt: "2026-10-25",
      revenue: 2_500_000_000,
      sharesOutstanding: 20_555_330,
      lines: { sharesDiluted: 2_779_402 },
      sharesAnomaly: null,
    },
  ];
  const anomaly = checkSharesAgainstReferences(20_555_330, "gaap_outstanding", {
    sharesDiluted: 2_779_402,
  })!;
  const incoming = [
    {
      period: "2026Q3",
      fiscalDate: "2026-09-30",
      fiscalQuarter: 3,
      revenue: 2_500_000_000,
      revenueYoY: null,
      grossMargin: null,
      opMargin: null,
      netIncome: 300_000_000,
      eps: 108,
      epsYoY: null,
      ocf: null,
      capex: null,
      dividendsPaid: null,
      buybackPaid: null,
      totalAssets: null,
      totalLiabilities: null,
      equity: null,
      longTermDebt: null,
      cash: null,
      sharesOutstanding: null,
      firstReportedAt: "2026-10-25",
      lines: { sharesDiluted: 2_779_402 },
      sharesAnomaly: anomaly,
    },
  ];

  const plan = planQuarterlyWrite(incoming, existing, false);
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0]!.sharesOutstanding, null);
  assert.equal(plan.rows[0]!.sharesAnomaly?.code, "shares_reference_mismatch");
});

test("createMarketResolver：股本异常返回 dataAnomaly 状态；多类股兜底透出 sharesBasis", () => {
  const anomaly = checkSharesAgainstReferences(20_555_330, "stored", {
    sharesDiluted: 2_779_402,
  })!;
  const anomalyPit = {
    symbol: "NVR",
    quarters: [{}],
    latestQuarter: {},
    close: 5868.8,
    closeDate: "2026-11-24",
    sharesCurrent: null,
    sharesBasis: null,
    sharesAnomaly: anomaly,
    marketCap: null,
  } as unknown as PitEquityRow;

  const resolverAnomaly = createMarketResolver(
    {
      bars: [{ time: Date.parse("2026-11-24T00:00:00Z") / 1000, open: 5868.8, high: 5868.8, low: 5868.8, close: 5868.8, adjClose: 5868.8, volume: 1000 }],
      splits: [],
      pitByDate: new Map([["2026-11-24", anomalyPit]]),
      isFund: false,
    },
    { today: "2026-11-24", benchmark: null },
  );
  const mcCell = resolverAnomaly.valuation("marketCap", { asOf: { kind: "date", date: "2026-11-24" } });
  const peCell = resolverAnomaly.valuation("pe", { asOf: { kind: "date", date: "2026-11-24" } });
  assert.equal(mcCell.s, "dataAnomaly");
  assert.equal(peCell.s, "dataAnomaly");
  assert.equal(mcCell.anomaly, formatSharesAnomalySummary(anomaly));

  const dilutedPit = {
    symbol: "LEN",
    quarters: [{}],
    latestQuarter: {},
    close: 85,
    closeDate: "2026-11-24",
    sharesCurrent: 237_756_000,
    sharesBasis: "diluted",
    sharesAnomaly: null,
    marketCap: 85 * 237_756_000,
  } as unknown as PitEquityRow;

  const resolverDiluted = createMarketResolver(
    {
      bars: [],
      splits: [],
      pitByDate: new Map([["2026-11-24", dilutedPit]]),
      isFund: false,
    },
    { today: "2026-11-24", benchmark: null },
  );
  const lenMc = resolverDiluted.valuation("marketCap", { asOf: { kind: "date", date: "2026-11-24" } });
  assert.equal(lenMc.s, "ok");
  assert.equal(lenMc.sharesBasis, "diluted");
  assert.equal(lenMc.v, 85 * 237_756_000);
});
