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

  it("支持 LongTermDebtAndCapitalLeaseObligations、InterestAndDebtExpense、分列折旧+无形资产摊销及股本候选回退", () => {
    const dur = (start: string, end: string, val: number, form = "10-Q", filed = "2025-05-05", accn = "0001000001-25-000001") => ({
      start, end, val, form, filed, accn,
    });
    const inst = (end: string, val: number, form = "10-Q", filed = "2025-05-05", accn = "0001000001-25-000001") => ({
      end, val, form, filed, accn,
    });
    const facts = {
      cik: 1000001,
      facts: {
        dei: {
          // 模拟季后 M&A 增发导致封面 DEI 股本偏高 1.5x，但资产负债表 Issued - Treasury 正常
          EntityCommonStockSharesOutstanding: {
            units: { shares: [inst("2025-04-28", 1_500_000_000)] },
          },
        },
        "us-gaap": {
          Revenues: { units: { USD: [dur("2025-01-01", "2025-03-31", 15_000_000_000)] } },
          NetIncomeLoss: { units: { USD: [dur("2025-01-01", "2025-03-31", 2_000_000_000)] } },
          InterestAndDebtExpense: { units: { USD: [dur("2025-01-01", "2025-03-31", 180_000_000)] } },
          Depreciation: { units: { USD: [dur("2025-01-01", "2025-03-31", 400_000_000)] } },
          AmortizationOfIntangibleAssets: { units: { USD: [dur("2025-01-01", "2025-03-31", 600_000_000)] } },
          LongTermDebtAndCapitalLeaseObligations: { units: { USD: [inst("2025-03-31", 22_000_000_000)] } },
          CommonStockSharesOutstanding: { units: { shares: [inst("2025-03-31", 1_800_000_000)] } }, // 误标 Issued
          CommonStockSharesIssued: { units: { shares: [inst("2025-03-31", 1_800_000_000)] } },
          TreasuryStockCommonShares: { units: { shares: [inst("2025-03-31", 800_000_000)] } },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: { shares: [dur("2025-01-01", "2025-03-31", 1_010_000_000)] },
          },
        },
      },
    };
    const [q] = extractQuarterlyFundamentals(facts, { splits: [] });
    assert.ok(q);
    assert.equal(q.longTermDebt, 22_000_000_000);
    assert.equal(q.lines?.interestExpense, 180_000_000);
    assert.equal(q.lines?.depreciationAmortization, 1_000_000_000);
    // 前两候选均未过交叉校验，自动回退到资产负债表日 Issued - Treasury = 1.0B
    assert.equal(q.sharesOutstanding, 1_000_000_000);
    assert.equal(q.sharesAnomaly, null);
  });

  it("纯折旧公司（从未报无形资产摊销，如 UNP）自动将 Depreciation 映射到 depreciationAmortization", () => {
    const facts = {
      cik: 1000002,
      facts: {
        "us-gaap": {
          Revenues: { units: { USD: [{ start: "2025-01-01", end: "2025-03-31", val: 6_000_000_000, form: "10-Q", filed: "2025-04-25", accn: "0001000002-25-000001" }] } },
          Depreciation: { units: { USD: [{ start: "2025-01-01", end: "2025-03-31", val: 600_000_000, form: "10-Q", filed: "2025-04-25", accn: "0001000002-25-000001" }] } },
        },
      },
    };
    const [q] = extractQuarterlyFundamentals(facts, { splits: [] });
    assert.equal(q?.lines?.depreciationAmortization, 600_000_000);
  });

  it("Wave 2：Depreciation+AdjustmentForAmortization、无重叠换 tag（capex/debt/cash/equity）、非银行保留 interestExpense 与 Q4 拆股对齐", () => {
    const d = (start: string, end: string, val: number, form: string, filed: string, accn: string) => ({
      start, end, val, form, filed, accn,
    });
    const inst = (end: string, val: number, form: string, filed: string, accn: string) => ({
      end, val, form, filed, accn,
    });
    const facts = {
      cik: 1000003,
      facts: {
        dei: {
          EntityCommonStockSharesOutstanding: {
            units: {
              shares: [
                inst("2024-04-20", 40_000_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
                inst("2024-07-20", 40_000_000, "10-Q", "2024-07-25", "0001000003-24-000002"),
                inst("2024-10-20", 40_000_000, "10-Q", "2024-10-25", "0001000003-24-000003"),
                inst("2025-02-15", 40_000_000, "10-K", "2025-02-20", "0001000003-25-000001"),
                inst("2025-04-20", 400_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"), // 10:1 拆股后
              ],
            },
          },
        },
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 1_000_000_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
                d("2024-04-01", "2024-06-30", 1_100_000_000, "10-Q", "2024-07-25", "0001000003-24-000002"),
                d("2024-07-01", "2024-09-30", 1_200_000_000, "10-Q", "2024-10-25", "0001000003-24-000003"),
                d("2024-01-01", "2024-12-31", 4_600_000_000, "10-K", "2025-02-20", "0001000003-25-000001"),
                d("2025-01-01", "2025-03-31", 1_300_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"),
              ],
            },
          },
          // FTNT 场景：10-Q 用 PPE、10-K 用 ProductiveAssets（无重叠跨 tag 差分出 Q4 capex）
          PaymentsToAcquirePropertyPlantAndEquipment: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 50_000_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
                d("2024-01-01", "2024-06-30", 110_000_000, "10-Q", "2024-07-25", "0001000003-24-000002"),
                d("2024-01-01", "2024-09-30", 170_000_000, "10-Q", "2024-10-25", "0001000003-24-000003"),
              ],
            },
          },
          PaymentsToAcquireProductiveAssets: {
            units: {
              USD: [
                d("2024-01-01", "2024-12-31", 250_000_000, "10-K", "2025-02-20", "0001000003-25-000001"),
                d("2025-01-01", "2025-03-31", 70_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"),
              ],
            },
          },
          // GRMN/FTV 场景：Depreciation + AdjustmentForAmortization (>=0)
          Depreciation: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 80_000_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
                d("2025-01-01", "2025-03-31", 90_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"),
              ],
            },
          },
          AdjustmentForAmortization: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 20_000_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
                d("2025-01-01", "2025-03-31", 30_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"),
              ],
            },
          },
          // 非银行企业同时报 InterestIncomeExpenseNet 与 InterestExpense：保留 interestExpense 不被银行规则误删
          InterestIncomeExpenseNet: {
            units: { USD: [d("2025-01-01", "2025-03-31", -15_000_000, "10-Q", "2025-04-25", "0001000003-25-000002")] },
          },
          InterestExpense: {
            units: { USD: [d("2025-01-01", "2025-03-31", 22_000_000, "10-Q", "2025-04-25", "0001000003-25-000002")] },
          },
          // UAL 无重叠换债 tag；SLB Cash；SO 总权益减 NCI 推归母权益
          LongTermDebtNoncurrent: {
            units: { USD: [inst("2024-09-30", 5_000_000_000, "10-Q", "2024-10-25", "0001000003-24-000003")] },
          },
          LongTermDebtAndCapitalLeaseObligations: {
            units: { USD: [inst("2025-03-31", 5_200_000_000, "10-Q", "2025-04-25", "0001000003-25-000002")] },
          },
          Cash: {
            units: { USD: [inst("2024-09-30", 900_000_000, "10-Q", "2024-10-25", "0001000003-24-000003")] },
          },
          CashAndCashEquivalentsAtCarryingValue: {
            units: { USD: [inst("2025-03-31", 950_000_000, "10-Q", "2025-04-25", "0001000003-25-000002")] },
          },
          StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: {
            units: { USD: [inst("2024-09-30", 10_000_000_000, "10-Q", "2024-10-25", "0001000003-24-000003")] },
          },
          MinorityInterest: {
            units: { USD: [inst("2024-09-30", 600_000_000, "10-Q", "2024-10-25", "0001000003-24-000003")] },
          },
          StockholdersEquity: {
            units: { USD: [inst("2025-03-31", 9_800_000_000, "10-Q", "2025-04-25", "0001000003-25-000002")] },
          },
          // GRMN 场景：2024Q1 的 gaap_outstanding 出现千股笔误 (40,000)，应回退到干净的 DEI 封面股本 (40M × 10 = 400M)
          CommonStockSharesOutstanding: {
            units: {
              shares: [
                inst("2024-03-31", 40_000, "10-Q", "2024-04-25", "0001000003-24-000001"),
              ],
            },
          },
          // BKNG 场景：2024Q4 仅报全年加权股数（拆前 40M），2025Q1 拆股 10:1 后不应在 Q4 误报 10x 异常
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                d("2024-04-01", "2024-06-30", 40_100_000, "10-Q", "2024-07-25", "0001000003-24-000002"),
                d("2024-07-01", "2024-09-30", 40_200_000, "10-Q", "2024-10-25", "0001000003-24-000003"),
                d("2024-01-01", "2024-12-31", 40_300_000, "10-K", "2025-02-20", "0001000003-25-000001"),
                d("2025-01-01", "2025-03-31", 401_000_000, "10-Q", "2025-04-25", "0001000003-25-000002"),
              ],
            },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12 });
    const byP = new Map(rows.map((r) => [r.period, r]));
    assert.equal(byP.get("2024Q4")!.capex, 80_000_000);
    assert.equal(byP.get("2025Q1")!.capex, 70_000_000);
    assert.equal(byP.get("2024Q1")!.lines?.depreciationAmortization, 100_000_000);
    assert.equal(byP.get("2025Q1")!.lines?.depreciationAmortization, 120_000_000);
    assert.equal(byP.get("2025Q1")!.lines?.interestExpense, 22_000_000);
    assert.equal(byP.get("2024Q3")!.longTermDebt, 5_000_000_000);
    assert.equal(byP.get("2025Q1")!.longTermDebt, 5_200_000_000);
    assert.equal(byP.get("2024Q3")!.cash, 900_000_000);
    assert.equal(byP.get("2025Q1")!.cash, 950_000_000);
    assert.equal(byP.get("2024Q3")!.equity, 9_400_000_000);
    assert.equal(byP.get("2025Q1")!.equity, 9_800_000_000);
    // GRMN 2024Q1 救援 + BKNG 2024Q4 拆股对齐：全部 5 季无异常且统一为 400M 现刻度
    assert.equal(byP.get("2024Q1")!.sharesAnomaly, null);
    assert.equal(byP.get("2024Q1")!.sharesOutstanding, 400_000_000);
    assert.equal(byP.get("2024Q4")!.sharesAnomaly, null);
    assert.equal(byP.get("2024Q4")!.sharesOutstanding, 400_000_000);
  });

  it("Wave 3: 持续经营/合并基本稀释 EPS、REIT/高级票据债务去重、WAT 单角色 capex 与 COGS 折旧+摊销", () => {
    const d = (start: string, end: string, val: number, form: string, filed: string, accn: string) => ({
      start, end, val, form, filed, accn,
    });
    const inst = (end: string, val: number, form: string, filed: string, accn: string) => ({
      end, val, form, filed, accn,
    });
    const facts = {
      cik: 1000697, // WAT 单角色 verified capex 兼容测试
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 1_000_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                d("2024-04-01", "2024-06-30", 1_100_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
                d("2024-07-01", "2024-09-30", 1_200_000_000, "10-Q", "2024-10-25", "0001000697-24-000003"),
                d("2024-01-01", "2024-12-31", 4_600_000_000, "10-K", "2025-02-20", "0001000697-25-000001"),
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 100_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                d("2024-04-01", "2024-06-30", 110_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
                d("2024-07-01", "2024-09-30", 120_000_000, "10-Q", "2024-10-25", "0001000697-24-000003"),
                d("2024-01-01", "2024-12-31", 460_000_000, "10-K", "2025-02-20", "0001000697-25-000001"),
              ],
            },
          },
          // 2024Q1 用 EarningsPerShareBasicAndDiluted，Q2-Q4 仅报 ContinuingOperations EPS（且无终止经营）
          EarningsPerShareBasicAndDiluted: {
            units: {
              "USD/shares": [
                d("2024-01-01", "2024-03-31", 1.0, "10-Q", "2024-04-25", "0001000697-24-000001"),
              ],
            },
          },
          IncomeLossFromContinuingOperationsPerDilutedShare: {
            units: {
              "USD/shares": [
                d("2024-04-01", "2024-06-30", 1.1, "10-Q", "2024-07-25", "0001000697-24-000002"),
                d("2024-07-01", "2024-09-30", 1.2, "10-Q", "2024-10-25", "0001000697-24-000003"),
                d("2024-01-01", "2024-09-30", 3.3, "10-Q", "2024-10-25", "0001000697-24-000003"),
                d("2024-01-01", "2024-12-31", 4.6, "10-K", "2025-02-20", "0001000697-25-000001"),
              ],
            },
          },
          IncomeLossFromContinuingOperationsPerBasicShare: {
            units: {
              "USD/shares": [
                d("2024-04-01", "2024-06-30", 1.12, "10-Q", "2024-07-25", "0001000697-24-000002"),
              ],
            },
          },
          // 双类股无 sharesOutstanding，且 Q4 仅报全年加权平均股数 → 应由 FY 与 YTD9 按天数反解出 Q4 股本
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                d("2024-01-01", "2024-03-31", 100_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                d("2024-04-01", "2024-06-30", 100_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
                d("2024-07-01", "2024-09-30", 100_000_000, "10-Q", "2024-10-25", "0001000697-24-000003"),
                d("2024-01-01", "2024-09-30", 100_000_000, "10-Q", "2024-10-25", "0001000697-24-000003"),
                // 365 天全年均值 99M，前 273 天均值 100M → Q4(92 天) ≈ (99*365 - 100*273)/92 = 96.03M
                d("2024-01-01", "2024-12-31", 99_000_000, "10-K", "2025-02-20", "0001000697-25-000001"),
              ],
            },
          },
          // TJX 净利息标签 InterestRevenueExpenseNet
          InterestRevenueExpenseNet: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", -25_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
              ],
            },
          },
          // IR 场景：CostOfGoodsAndServicesSoldDepreciation + AmortizationOfIntangibleAssets
          CostOfGoodsAndServicesSoldDepreciation: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 30_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
              ],
            },
          },
          AmortizationOfIntangibleAssets: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 70_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
              ],
            },
          },
          // WAT 单角色 verified capex
          PaymentsForProceedsFromProductiveAssets: {
            units: {
              USD: [
                d("2024-01-01", "2024-03-31", 40_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
              ],
            },
          },
          // 债务兜底：Q1 报 SeniorNotes + 等值 UnsecuredDebt + SecuredDebt（FRT 去重）；Q2 报 NotesPayable === Secured+Unsecured（MAA 去重）
          Liabilities: {
            units: {
              USD: [
                inst("2024-03-31", 6_000_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                inst("2024-06-30", 6_500_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
              ],
            },
          },
          SeniorNotes: {
            units: { USD: [inst("2024-03-31", 3_000_000_000, "10-Q", "2024-04-25", "0001000697-24-000001")] },
          },
          UnsecuredDebt: {
            units: {
              USD: [
                inst("2024-03-31", 3_000_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                inst("2024-06-30", 5_000_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
              ],
            },
          },
          SecuredDebt: {
            units: {
              USD: [
                inst("2024-03-31", 500_000_000, "10-Q", "2024-04-25", "0001000697-24-000001"),
                inst("2024-06-30", 400_000_000, "10-Q", "2024-07-25", "0001000697-24-000002"),
              ],
            },
          },
          NotesPayable: {
            units: { USD: [inst("2024-06-30", 5_400_000_000, "10-Q", "2024-07-25", "0001000697-24-000002")] },
          },
        },
      },
    };
    const rows = extractQuarterlyFundamentals(facts, { maxQuarters: 12 });
    const byP = new Map(rows.map((r) => [r.period, r]));
    // EPS：Q1=1.0, Q2=1.1, Q3=1.2, Q4=1.3
    assert.equal(byP.get("2024Q1")!.eps, 1.0);
    assert.equal(byP.get("2024Q2")!.eps, 1.1);
    assert.equal(byP.get("2024Q2")!.lines?.epsBasic, 1.12);
    assert.equal(byP.get("2024Q3")!.eps, 1.2);
    assert.ok(Math.abs(byP.get("2024Q4")!.eps! - 1.3) < 1e-6);
    // Q4 加权平均股数严禁由 YTD 推导写入明细表，保持 undefined
    assert.equal(byP.get("2024Q4")!.lines?.sharesDiluted, undefined);
    // TJX netInterestIncome & IR COGS dep+amort & WAT capex
    assert.equal(byP.get("2024Q1")!.lines?.netInterestIncome, -25_000_000);
    assert.equal(byP.get("2024Q1")!.lines?.depreciationAmortization, 100_000_000);
    assert.equal(byP.get("2024Q1")!.capex, 40_000_000);
    // 债务去重：Q1 = 3.0B + 0.5B = 3.5B（不重复算等值 UnsecuredDebt）；Q2 = 5.4B（NotesPayable === Unsec+Sec）
    assert.equal(byP.get("2024Q1")!.longTermDebt, 3_500_000_000);
    assert.equal(byP.get("2024Q2")!.longTermDebt, 5_400_000_000);
  });
});
