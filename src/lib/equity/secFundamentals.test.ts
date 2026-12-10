import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractAnnualFundamentals, extractQuarterlyFundamentals } from "./secFundamentals";

describe("secFundamentals", () => {
  it("uses the verified utility operating total even when contract revenue is larger or fresher", () => {
    const point=(start:string,end:string,val:number)=>({start,end,val,filed:'2026-10-30',form:'10-Q',accn:'0000788784-26-000001'});
    const facts={cik:788784,facts:{'us-gaap':{
      Revenues:{units:{USD:[point('2026-01-01','2026-03-31',3848),point('2026-04-01','2026-06-30',2554)]}},
      RevenueFromContractWithCustomerIncludingAssessedTax:{units:{USD:[point('2026-01-01','2026-03-31',4157),point('2026-04-01','2026-06-30',2728),point('2026-07-01','2026-09-30',3233)]}},
    }}};
    const rows=extractQuarterlyFundamentals(facts,{maxQuarters:20});
    assert.equal(rows.find(r=>r.period==='2026Q1')?.revenue,3848);
    assert.equal(rows.find(r=>r.period==='2026Q2')?.revenue,2554);
    assert.equal(rows.find(r=>r.period==='2026Q3')?.revenue??null,null,'a missing total cannot be replaced with a contract component');
    const legacy={cik:4904,facts:{'us-gaap':{RegulatedAndUnregulatedOperatingRevenue:{units:{USD:[point('2026-01-01','2026-03-31',6020)]}}}}};
    assert.equal(extractQuarterlyFundamentals(legacy)[0]?.revenue,6020);
  });
  it("uses the same complete utility total for annual revenue and margins",()=>{
    const annual=(val:number)=>({start:'2025-01-01',end:'2025-12-31',val,filed:'2026-02-20',form:'10-K',fp:'FY'});
    const facts={cik:788784,facts:{'us-gaap':{
      Revenues:{units:{USD:[annual(100)]}},
      RevenueFromContractWithCustomerExcludingAssessedTax:{units:{USD:[annual(140)]}},
      OperatingIncomeLoss:{units:{USD:[annual(20)]}},
    }}};
    const row=extractAnnualFundamentals(facts);assert.equal(row?.revenue,100);assert.equal(row?.opMargin,.2);
  });
  it("extractAnnualFundamentals computes YoY and margins", () => {
    const facts = {
      facts: {
        "us-gaap": {
          RevenueFromContractWithCustomerExcludingAssessedTax: {
            units: {
              USD: [
                { end: "2023-09-30", val: 100, form: "10-K", fp: "FY" },
                { end: "2024-09-28", val: 120, form: "10-K", fp: "FY" },
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              "USD/shares": [
                { end: "2023-09-30", val: 5, form: "10-K", fp: "FY" },
                { end: "2024-09-28", val: 6, form: "10-K", fp: "FY" },
              ],
            },
          },
          GrossProfit: {
            units: {
              USD: [{ end: "2024-09-28", val: 48, form: "10-K", fp: "FY" }],
            },
          },
          OperatingIncomeLoss: {
            units: {
              USD: [{ end: "2024-09-28", val: 36, form: "10-K", fp: "FY" }],
            },
          },
        },
      },
    };

    const snap = extractAnnualFundamentals(facts);
    assert.ok(snap);
    assert.equal(snap!.period, "2024FY");
    assert.equal(snap!.revenue, 120);
    assert.ok(Math.abs((snap!.revenueYoY ?? 0) - 0.2) < 1e-9);
    assert.equal(snap!.eps, 6);
    assert.ok(Math.abs((snap!.epsYoY ?? 0) - 0.2) < 1e-9);
    assert.ok(Math.abs((snap!.grossMargin ?? 0) - 0.4) < 1e-9);
    assert.ok(Math.abs((snap!.opMargin ?? 0) - 0.3) < 1e-9);
  });

  it("uses contemporaneous FY vintage for Q4 diff when subsequent-year 10-K restates FY for discontinued ops", () => {
    const p = (start: string, end: string, val: number, form: string, filed: string) => ({ start, end, val, form, filed });
    // APP 2023 场景：YTD9 仅报到 2024-11-06（剥离前口径 2.33B），2026-02-19 的 10-K 把 2023 FY 重述为 1.84B
    const facts = {
      facts: {
        "us-gaap": {
          RevenueFromContractWithCustomerExcludingAssessedTax: {
            units: {
              USD: [
                p("2023-01-01", "2023-03-31", 715_405_000, "10-Q", "2023-05-10"),
                p("2023-04-01", "2023-06-30", 750_165_000, "10-Q", "2023-08-09"),
                p("2023-07-01", "2023-09-30", 864_256_000, "10-Q", "2023-11-08"),
                p("2023-01-01", "2023-09-30", 2_329_826_000, "10-Q", "2023-11-08"),
                p("2023-01-01", "2023-09-30", 2_329_826_000, "10-Q", "2024-11-06"),
                p("2023-01-01", "2023-12-31", 3_283_087_000, "10-K", "2024-02-26"),
                p("2023-01-01", "2023-12-31", 3_283_087_000, "10-K", "2025-02-27"),
                p("2023-01-01", "2023-12-31", 1_841_762_000, "10-K", "2026-02-19"),
              ],
            },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12 });
    const q4 = rows.find((r) => r.period === "2023Q4");
    assert.ok(q4);
    assert.equal(q4!.revenue, 3_283_087_000 - 2_329_826_000);
  });

  it("drops future-dated SEC filing typos (filed < end), negative-revenue margins, and non-USD fallback", () => {
    const facts = {
      facts: {
        "us-gaap": {
          RevenueFromContractWithCustomerExcludingAssessedTax: {
            units: {
              USD: [
                // BMI 场景：Q1 10-Q (2025-04-18) 误标成 2025Q3 (2025-09-30)
                { start: "2025-07-01", end: "2025-09-30", val: 222_211_000, form: "10-Q", filed: "2025-04-18" },
                { start: "2025-07-01", end: "2025-09-30", val: 235_651_000, form: "10-Q", filed: "2025-10-22" },
                // 负营收季：不得产出毛利率/营业利润率
                { start: "2025-10-01", end: "2025-12-31", val: -50_000_000, form: "10-K", filed: "2026-02-15" },
              ],
            },
          },
          GrossProfit: {
            units: {
              USD: [
                { start: "2025-10-01", end: "2025-12-31", val: 20_000_000, form: "10-K", filed: "2026-02-15" },
              ],
            },
          },
          OperatingIncomeLoss: {
            units: {
              USD: [
                { start: "2025-10-01", end: "2025-12-31", val: -10_000_000, form: "10-K", filed: "2026-02-15" },
              ],
            },
          },
          // 仅外币单位不得混入 USD 快照
          CashAndCashEquivalentsAtCarryingValue: {
            units: {
              CAD: [{ end: "2025-09-30", val: 999_000_000, form: "10-Q", filed: "2025-10-22" }],
            },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12 });
    const q3 = rows.find((r) => r.period === "2025Q3");
    assert.equal(q3?.firstReportedAt, "2025-10-22");
    assert.equal(q3?.cash, null);
    const q4 = rows.find((r) => r.period === "2025Q4");
    assert.equal(q4?.grossMargin, null);
    assert.equal(q4?.opMargin, null);
  });

  it("drops million-scale weighted shares typo (MCD), 1000x EPS typo (BE), and negative derived liabilities (ABTC)", () => {
    // 场景 A：MCD 百万股单位误标为 shares（713.5），不应污染有效 sharesOutstanding，且应剔除脏 lines.sharesDiluted
    const mcdFacts = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [{ start: "2025-01-01", end: "2025-03-31", val: 6_000_000_000, form: "10-Q", filed: "2025-05-01" }],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [{ start: "2025-01-01", end: "2025-03-31", val: 1_800_000_000, form: "10-Q", filed: "2025-05-01" }],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              "USD/shares": [{ start: "2025-01-01", end: "2025-03-31", val: 2.52, form: "10-Q", filed: "2025-05-01" }],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [{ end: "2025-03-31", val: 713_000_000, form: "10-Q", filed: "2025-05-01" }],
            },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [{ start: "2025-01-01", end: "2025-03-31", val: 713.5, form: "10-Q", filed: "2025-05-01" }],
            },
          },
        },
      },
    };
    const mcdQ1 = extractQuarterlyFundamentals(mcdFacts, { maxQuarters: 12, splits: [] })[0]!;
    assert.equal(mcdQ1.sharesOutstanding, 713_000_000);
    assert.equal(mcdQ1.sharesAnomaly, null);
    assert.equal(mcdQ1.lines?.sharesDiluted, undefined);

    // 场景 B：BE 最新季 1000x EPS 笔误（-0.06 写成 -60）+ ABTC 缺负债且 Assets < Equity 不得推导负负债
    const beFacts = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [{ start: "2025-04-01", end: "2025-06-30", val: 320_000_000, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [{ start: "2025-04-01", end: "2025-06-30", val: -14_711_000, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              "USD/shares": [{ start: "2025-04-01", end: "2025-06-30", val: -60, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [{ end: "2025-06-30", val: 228_575_978, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [{ start: "2025-04-01", end: "2025-06-30", val: 228_000_000, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          Assets: {
            units: {
              USD: [{ end: "2025-06-30", val: 7_545_000, form: "10-Q", filed: "2025-08-01" }],
            },
          },
          StockholdersEquity: {
            units: {
              USD: [{ end: "2025-06-30", val: 697_540_000, form: "10-Q", filed: "2025-08-01" }],
            },
          },
        },
      },
    };
    const beQ2 = extractQuarterlyFundamentals(beFacts, { maxQuarters: 12, splits: [] })[0]!;
    assert.equal(beQ2.sharesOutstanding, 228_575_978);
    assert.equal(beQ2.eps, null);
    assert.equal(beQ2.totalLiabilities, null);
  });

  it("prevents a 10-Q date typo from overwriting an audited 10-K full-year figure (FIX 2025Q4)", () => {
    const p = (start: string, end: string, val: number, form: string, filed: string) => ({ start, end, val, form, filed });
    const facts = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                p("2025-01-01", "2025-03-31", 1_831_286_000, "10-Q", "2025-04-24"),
                p("2025-04-01", "2025-06-30", 2_173_319_000, "10-Q", "2025-07-24"),
                p("2025-07-01", "2025-09-30", 2_450_969_000, "10-Q", "2025-10-23"),
                p("2025-01-01", "2025-09-30", 6_455_574_000, "10-Q", "2025-10-23"),
                p("2025-01-01", "2025-12-31", 9_101_641_000, "10-K", "2026-02-19"),
                // 次季 10-Q 把 Q1 营收 1.83B 误标为 2025-01-01~2025-12-31
                p("2025-01-01", "2025-12-31", 1_831_286_000, "10-Q", "2026-04-23"),
              ],
            },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12 });
    const q4 = rows.find((r) => r.period === "2025Q4");
    assert.equal(q4?.revenue, 9_101_641_000 - 6_455_574_000);
  });

  it("aligns cross-vintage restated balance sheets (AFL/DRI), maps HSIC temporaryEquity, and sanitizes MCD Q4 annual shares", () => {
    const inst = (end: string, val: number, form: string, filed: string) => ({ end, val, form, filed });
    const dur = (start: string, end: string, val: number, form: string, filed: string) => ({ start, end, val, form, filed });
    const facts = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                dur("2024-01-01", "2024-03-31", 1_000_000_000, "10-Q", "2024-05-01"),
                dur("2024-04-01", "2024-06-30", 1_000_000_000, "10-Q", "2024-08-01"),
                dur("2024-07-01", "2024-09-30", 1_000_000_000, "10-Q", "2024-11-01"),
                dur("2024-01-01", "2024-09-30", 3_000_000_000, "10-Q", "2024-11-01"),
                dur("2024-01-01", "2024-12-31", 4_000_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                dur("2024-01-01", "2024-09-30", 5_400_000_000, "10-Q", "2024-11-01"),
                dur("2024-01-01", "2024-12-31", 7_200_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              "USD/shares": [
                dur("2024-01-01", "2024-09-30", 7.56, "10-Q", "2024-11-01"),
                dur("2024-01-01", "2024-12-31", 10.08, "10-K", "2025-02-20"),
              ],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [inst("2024-12-31", 713_000_000, "10-K", "2025-02-20")],
            },
          },
          // MCD Q4 场景：10-K 年度加权股数误标为百万股 713.5，且 Q4 EPS 为推导值
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [dur("2024-01-01", "2024-12-31", 713.5, "10-K", "2025-02-20")],
            },
          },
          // AFL/DRI 跨期重述场景（2024Q1）：2025-11 次年 10-Q 单独重述了 Equity，但 Assets/Liabilities 留在 2024-05
          Assets: {
            units: {
              USD: [
                inst("2024-03-31", 100_000_000_000, "10-Q", "2024-05-01"),
                inst("2024-12-31", 10_218_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          Liabilities: {
            units: {
              USD: [
                inst("2024-03-31", 75_000_000_000, "10-Q", "2024-05-01"),
                inst("2024-12-31", 5_381_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          LiabilitiesAndStockholdersEquity: {
            units: {
              USD: [
                inst("2024-03-31", 100_000_000_000, "10-Q", "2024-05-01"),
                inst("2024-12-31", 10_218_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          StockholdersEquity: {
            units: {
              USD: [
                inst("2024-03-31", 25_000_000_000, "10-Q", "2024-05-01"),
                inst("2024-03-31", 15_000_000_000, "10-Q", "2025-11-01"), // 仅权益变动表重述，导致不平
                inst("2024-12-31", 3_393_000_000, "10-K", "2025-02-20"),
              ],
            },
          },
          StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: {
            units: {
              USD: [inst("2024-12-31", 4_031_000_000, "10-K", "2025-02-20")],
            },
          },
          TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests: {
            units: {
              USD: [inst("2024-12-31", 806_000_000, "10-K", "2025-02-20")],
            },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12, splits: [] });
    const q1 = rows.find((r) => r.period === "2024Q1")!;
    assert.equal(q1.totalAssets, 100_000_000_000);
    assert.equal(q1.totalLiabilities, 75_000_000_000);
    assert.equal(q1.equity, 25_000_000_000);

    const q4 = rows.find((r) => r.period === "2024Q4")!;
    assert.equal(q4.sharesOutstanding, 713_000_000);
    assert.equal(q4.sharesAnomaly, null);
    assert.equal(q4.lines?.temporaryEquity, 806_000_000);
  });

  it("深历史独立归一 sharesFlow、拦截跨期利润表错代重述、千股笔误与畸形资产负债表科目", () => {
    const dur = (start: string, end: string, val: number, form: string, filed: string) => ({
      start,
      end,
      val,
      form,
      filed,
    });
    const inst = (end: string, val: number, form: string, filed: string) => ({
      end,
      val,
      form,
      filed,
    });
    const facts = {
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                // 2012Q4: AAPL 场景（7:1 + 4:1 = 28:1 拆股），EPS 已按 7:1 重述，但加权股数停在 2013 原报拆前口径
                dur("2012-10-01", "2012-12-31", 54_000_000_000, "10-Q", "2013-01-24"),
                // 2023Q1: DLTR 跨期重述场景：营收和毛利在 2025-03 大幅重述，成本停在 2024-06
                dur("2023-01-01", "2023-03-31", 7_320_000_000, "10-Q", "2023-05-25"),
                dur("2023-01-01", "2023-03-31", 3_930_000_000, "10-K", "2025-03-26"),
                // 2025Q3: HON 场景 + AIR 局部负债附注 + ABTC 现金超资产
                dur("2025-07-01", "2025-09-30", 10_410_000_000, "10-Q", "2025-10-25"),
                dur("2025-07-01", "2025-09-30", 4_930_000_000, "10-Q", "2026-10-22"),
                // 2025Q4: 拆后锚定季 + 零资产空壳测试放在 2024Q4
                dur("2024-10-01", "2024-12-31", 5_000_000_000, "10-Q", "2025-02-01"),
                dur("2025-10-01", "2025-12-31", 6_000_000_000, "10-Q", "2026-02-01"),
              ],
            },
          },
          CostOfGoodsAndServicesSold: {
            units: {
              USD: [
                dur("2023-01-01", "2023-03-31", 5_090_000_000, "10-Q", "2024-06-05"), // 停留在重述前
                dur("2025-07-01", "2025-09-30", 3_160_000_000, "10-Q", "2026-10-22"), // 已同步重述
              ],
            },
          },
          GrossProfit: {
            units: {
              USD: [
                dur("2023-01-01", "2023-03-31", 1_390_000_000, "10-K", "2025-03-26"), // 已同步重述
                dur("2025-07-01", "2025-09-30", 3_230_000_000, "10-K", "2026-02-17"), // 停留在重述前
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                dur("2012-10-01", "2012-12-31", 13_078_000_000, "10-Q", "2013-01-24"),
                dur("2023-01-01", "2023-03-31", 10_000_000, "10-Q", "2023-05-25"), // 微利（|EPS|<0.05）用于测试 HSY/ARAY 千股笔误
                dur("2024-10-01", "2024-12-31", 1_000_000_000, "10-Q", "2025-02-01"),
                dur("2025-07-01", "2025-09-30", 1_200_000_000, "10-Q", "2025-10-25"),
                dur("2025-10-01", "2025-12-31", 1_500_000_000, "10-Q", "2026-02-01"),
              ],
            },
          },
          EarningsPerShareDiluted: {
            units: {
              "USD/shares": [
                // 2012Q4 的 EPS 已按 7:1 重述（= 13.078B / 6.63B ≈ 1.97），故 epsFactors 只需 ×4 而非 ×28
                dur("2012-10-01", "2012-12-31", 1.97, "10-Q", "2015-01-28"),
                dur("2023-01-01", "2023-03-31", 0.0005, "10-Q", "2023-05-25"),
                dur("2024-10-01", "2024-12-31", 0.05, "10-Q", "2025-02-01"),
                dur("2025-07-01", "2025-09-30", 0.06, "10-Q", "2025-10-25"),
                dur("2025-10-01", "2025-12-31", 0.075, "10-Q", "2026-02-01"),
              ],
            },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                // 2012Q4 仍为 2013 原报拆前 947M，必须独立乘 28 → ~26.5B，而不是乘 epsFactors(4) → 3.79B
                dur("2012-10-01", "2012-12-31", 947_000_000, "10-Q", "2013-01-24"),
                // 2023Q1 千股笔误（20,000,000 股被写成 20,000，且 |EPS|<0.05），必须被剔除
                dur("2023-01-01", "2023-03-31", 20_000_000, "10-Q", "2023-05-25"),
                dur("2024-10-01", "2024-12-31", 20_000_000_000, "10-Q", "2025-02-01"),
                dur("2025-07-01", "2025-09-30", 20_000_000_000, "10-Q", "2025-10-25"),
                dur("2025-10-01", "2025-12-31", 20_000_000_000, "10-Q", "2026-02-01"),
              ],
            },
          },
          CommonStockSharesOutstanding: {
            units: {
              shares: [
                inst("2012-12-31", 939_000_000, "10-Q", "2013-01-24"),
                inst("2023-03-31", 20_000_000_000, "10-Q", "2023-05-25"),
                inst("2024-12-31", 20_000_000_000, "10-Q", "2025-02-01"),
                inst("2025-09-30", 20_000_000_000, "10-Q", "2025-10-25"),
                inst("2025-12-31", 20_000_000_000, "10-Q", "2026-02-01"),
              ],
            },
          },
          Assets: {
            units: {
              USD: [
                inst("2024-12-31", 0, "10-Q", "2025-02-01"), // 零资产空壳
                inst("2025-09-30", 1_673_300_000, "10-Q", "2025-10-25"), // AIR 场景
              ],
            },
          },
          Liabilities: {
            units: {
              USD: [
                inst("2025-09-30", 1_800_000, "10-Q", "2025-10-25"), // 远小于流动负债的局部附注
              ],
            },
          },
          LiabilitiesCurrent: {
            units: {
              USD: [inst("2025-09-30", 331_600_000, "10-Q", "2025-10-25")],
            },
          },
          StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: {
            units: {
              USD: [inst("2025-09-30", 1_067_700_000, "10-Q", "2025-10-25")],
            },
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: {
              USD: [inst("2025-09-30", 5_000_000_000, "10-Q", "2025-10-25")], // 超过总资产 3 倍的错误现金
            },
          },
        },
      },
    };
    const splits = [
      { exDate: "2014-06-09", ratio: 7 },
      { exDate: "2020-08-31", ratio: 4 },
    ];
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 20, splits });
    const q12 = rows.find((r) => r.period === "2012Q4")!;
    assert.equal(q12.sharesOutstanding, 939_000_000 * 28);
    assert.equal(q12.lines?.sharesDiluted, 947_000_000 * 28);
    assert.ok(Math.abs((q12.eps ?? 0) - 1.97 / 4) < 1e-6);

    const q23 = rows.find((r) => r.period === "2023Q1")!;
    assert.equal(q23.lines?.costOfRevenue, undefined); // 过时未重述成本已剔除
    assert.equal(q23.lines?.grossProfit, 1_390_000_000); // 同期重述毛利保留
    assert.equal(q23.lines?.sharesDiluted, undefined); // 千股笔误已剔除

    const q24 = rows.find((r) => r.period === "2024Q4")!;
    assert.equal(q24.totalAssets, null); // 零资产不入库

    const q25 = rows.find((r) => r.period === "2025Q3")!;
    assert.equal(q25.grossMargin, null); // 过时未重述毛利已剔除
    assert.equal(q25.lines?.grossProfit, undefined);
    assert.equal(q25.lines?.costOfRevenue, 3_160_000_000);
    assert.equal(q25.totalLiabilities, 1_673_300_000 - 1_067_700_000); // 由总资产−总权益推回，替换局部附注 1.8M
    assert.equal(q25.cash, null); // 超过总资产的异常现金置空
  });
});
