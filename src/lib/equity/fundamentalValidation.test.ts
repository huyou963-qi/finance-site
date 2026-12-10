import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateCompanyFundamentals,
  validateIssuerReports,
  summarizeValidation,
  type QuarterlySnapshotInput,
  type IssuerReportInput,
} from "./fundamentalValidation";

function makeQuarter(overrides: Partial<QuarterlySnapshotInput> = {}): QuarterlySnapshotInput {
  return {
    period: "2025Q1",
    fiscalDate: "2025-03-31",
    fiscalQuarter: 1,
    firstReportedAt: "2025-05-01",
    revenue: 1_000_000_000,
    revenueYoY: null,
    grossMargin: 0.4,
    opMargin: 0.2,
    netIncome: 150_000_000,
    eps: 1.5,
    epsYoY: null,
    ocf: 200_000_000,
    capex: 50_000_000,
    dividendsPaid: 20_000_000,
    buybackPaid: 30_000_000,
    totalAssets: 5_000_000_000,
    totalLiabilities: 3_000_000_000,
    equity: 2_000_000_000,
    longTermDebt: 1_500_000_000,
    cash: 800_000_000,
    sharesOutstanding: 100_000_000,
    lines: {
      costOfRevenue: 600_000_000,
      grossProfit: 400_000_000,
      operatingIncome: 200_000_000,
      pretaxIncome: 190_000_000,
      incomeTax: 40_000_000,
      sharesBasic: 99_000_000,
      sharesDiluted: 100_000_000,
      currentAssets: 1_800_000_000,
      currentLiabilities: 900_000_000,
      liabilitiesAndEquity: 5_000_000_000,
    },
    ...overrides,
  };
}

function makeCleanYear(year = 2025): QuarterlySnapshotInput[] {
  return [
    makeQuarter({ period: `${year}Q1`, fiscalDate: `${year}-03-31`, fiscalQuarter: 1, firstReportedAt: `${year}-05-01` }),
    makeQuarter({ period: `${year}Q2`, fiscalDate: `${year}-06-30`, fiscalQuarter: 2, firstReportedAt: `${year}-08-01` }),
    makeQuarter({ period: `${year}Q3`, fiscalDate: `${year}-09-30`, fiscalQuarter: 3, firstReportedAt: `${year}-11-01` }),
    makeQuarter({ period: `${year}Q4`, fiscalDate: `${year}-12-31`, fiscalQuarter: 4, firstReportedAt: `${year + 1}-02-15` }),
  ];
}

test("正常一般企业、负权益企业与含少数股东/夹层权益企业不误报", () => {
  const clean = validateCompanyFundamentals({
    security: { symbol: "ACME", marketCap: 20_000_000_000, marketCapAsOf: "2026-01-10", isSp500: true },
    quarters: makeCleanYear(2025),
    annuals: [{ period: "2025FY", fiscalDate: "2025-12-31", revenue: 4_000_000_000, netIncome: 600_000_000, ocf: 800_000_000, capex: 200_000_000 }],
    latestPrice: { date: "2026-01-10", close: 200 },
  });
  assert.equal(clean.errorCount, 0);
  assert.equal(clean.warningCount, 0);
  assert.equal(clean.profile, "general");

  // 负股东权益（类似 MCD/SBUX）：totalAssets = 5B, totalLiabilities = 6B, equity = -1B
  const negEquity = validateCompanyFundamentals({
    security: { symbol: "SBUX" },
    quarters: [
      makeQuarter({
        totalAssets: 5_000_000_000,
        totalLiabilities: 6_000_000_000,
        equity: -1_000_000_000,
      }),
    ],
  });
  assert.equal(negEquity.errorCount, 0);
  assert.equal(negEquity.warningCount, 0);

  // 含少数股东权益与夹层权益：Assets = Liab + Equity + NCI + TemporaryEquity
  const withNci = validateCompanyFundamentals({
    security: { symbol: "NCIX" },
    quarters: [
      makeQuarter({
        totalAssets: 5_500_000_000,
        totalLiabilities: 3_000_000_000,
        equity: 2_000_000_000,
        lines: {
          ...makeQuarter().lines,
          noncontrollingInterest: 300_000_000,
          temporaryEquity: 200_000_000,
          liabilitiesAndEquity: 5_500_000_000,
        },
      }),
    ],
  });
  assert.equal(withNci.errorCount, 0);
  assert.equal(withNci.warningCount, 0);
});

test("银行模板正确识别且不因无毛利/流动资产误报", () => {
  const bankQ = makeQuarter({
    grossMargin: null,
    opMargin: null,
    longTermDebt: 40_000_000_000,
    totalAssets: 500_000_000_000,
    totalLiabilities: 450_000_000_000,
    equity: 50_000_000_000,
    cash: 30_000_000_000,
    lines: {
      deposits: 350_000_000_000,
      loansNet: 280_000_000_000,
      netInterestIncome: 800_000_000,
      sharesBasic: 99_000_000,
      sharesDiluted: 100_000_000,
      liabilitiesAndEquity: 500_000_000_000,
    },
  });
  const res = validateCompanyFundamentals({
    security: { symbol: "JPM", isSp500: true },
    quarters: [bankQ],
  });
  assert.equal(res.profile, "bank");
  assert.equal(res.errorCount, 0);
  assert.equal(res.warningCount, 0);
});

test("L1：捕获非正资产、资产负债表不平、子项超合计与毛利恒等式偏差", () => {
  const res = validateCompanyFundamentals({
    security: { symbol: "BAD1" },
    quarters: [
      makeQuarter({
        totalAssets: 5_000_000_000,
        totalLiabilities: 3_000_000_000,
        equity: 1_000_000_000, // 差 1B (20%) -> error
        cash: 6_000_000_000, // 超过 totalAssets -> error
        lines: {
          ...makeQuarter().lines,
          costOfRevenue: 200_000_000, // 1B - 0.2B = 0.8B != 0.4B (40% diff -> error)
          grossProfit: 400_000_000,
          liabilitiesAndEquity: 4_000_000_000, // != 5B -> error
        },
      }),
    ],
  });
  const ruleIds = new Set(res.issues.map((i) => i.ruleId));
  assert.ok(ruleIds.has("L1_BALANCE_SHEET_IDENTITY"));
  assert.ok(ruleIds.has("L1_PART_EXCEEDS_WHOLE"));
  assert.ok(ruleIds.has("L1_GROSS_PROFIT_IDENTITY"));
  assert.ok(res.errorCount >= 3);
});

test("L1：捕获负营收算利润率、headline与lines利润率冲突及毛利率>105%", () => {
  const negRev = validateCompanyFundamentals({
    security: { symbol: "NEGR" },
    quarters: [
      makeQuarter({
        revenue: -50_000_000,
        grossMargin: -0.5,
        opMargin: 0.2,
        lines: { sharesDiluted: 100_000_000 },
      }),
    ],
  });
  assert.ok(negRev.issues.some((i) => i.ruleId === "L1_MARGIN_CONSISTENCY_AND_BOUNDS" && i.severity === "error"));

  const mismatch = validateCompanyFundamentals({
    security: { symbol: "MARG" },
    quarters: [
      makeQuarter({
        revenue: 1_000_000_000,
        grossMargin: 1.25, // >105% 且与 lines.grossProfit/revenue=0.4 冲突
        lines: { ...makeQuarter().lines, grossProfit: 400_000_000 },
      }),
    ],
  });
  const marginErrors = mismatch.issues.filter((i) => i.ruleId === "L1_MARGIN_CONSISTENCY_AND_BOUNDS" && i.severity === "error");
  assert.ok(marginErrors.length >= 2);
});

test("L1：捕获 EPS 与净利润/股本严重偏离、两链股本错位与现金流出符号反转", () => {
  const res = validateCompanyFundamentals({
    security: { symbol: "SPLT" },
    quarters: [
      makeQuarter({
        netIncome: 150_000_000,
        eps: 15.0, // 比预期 1.5 大 10 倍（未按 10:1 拆股归一）
        sharesOutstanding: 10_000_000, // 与 sharesDiluted 100M 差 10 倍
        capex: -40_000_000, // 现金流出误为负数
        lines: {
          ...makeQuarter().lines,
          sharesBasic: 100_000_000,
          sharesDiluted: 100_000_000,
        },
      }),
    ],
  });
  assert.ok(res.issues.some((i) => i.ruleId === "L1_EPS_NET_INCOME_CONSISTENCY" && i.severity === "error"));
  assert.ok(res.issues.some((i) => i.ruleId === "L1_SHARES_HEADLINE_VS_LINES" && i.severity === "error"));
  assert.ok(res.issues.some((i) => i.ruleId === "L1_OUTFLOW_SIGN_ANOMALY" && i.severity === "warning"));
});

test("L2：捕获 PIT 首披露日倒挂、重复财季、近 5 年断档与漏归一股本跳变", () => {
  const quarters = [
    makeQuarter({ period: "2024Q1", fiscalDate: "2024-03-31", firstReportedAt: "2024-03-01", sharesOutstanding: 100_000_000 }), // PIT 早于期末
    makeQuarter({ period: "2024Q2", fiscalDate: "2024-06-30", firstReportedAt: "2024-08-01", sharesOutstanding: 1_000_000_000 }), // 10x 拆股跳变未归一
    // 缺 2024Q3 -> 断档
    makeQuarter({ period: "2024Q4", fiscalDate: "2024-12-31", firstReportedAt: "2025-09-01", sharesOutstanding: 1_000_000_000 }), // 滞后 >180d
  ];
  const res = validateCompanyFundamentals({
    security: { symbol: "PITX" },
    quarters,
    asOfDate: "2025-10-01",
  });
  assert.ok(res.issues.some((i) => i.ruleId === "L2_PIT_DATE_LOGIC" && i.severity === "error"));
  assert.ok(res.issues.some((i) => i.ruleId === "L2_PIT_DATE_LOGIC" && i.severity === "warning"));
  assert.ok(res.issues.some((i) => i.ruleId === "L2_SHARES_JUMP_WITHOUT_SPLIT" && i.severity === "error"));
  assert.ok(res.issues.some((i) => i.ruleId === "L2_QUARTER_SEQUENCE_GAP" && i.severity === "warning"));
});

test("L2：捕获拆股空窗期刻度错位与单股类/多股类市值交叉校验", () => {
  // 场景 A：刚 10 拆 1，日线 close 已拆成 $20，但最新季报仍是拆前 100M 股 -> 计算市值 2B vs 主档 20B (0.1x)
  const splitStale = validateCompanyFundamentals({
    security: { symbol: "NVDA", marketCap: 20_000_000_000, marketCapAsOf: "2025-06-15", isSp500: true },
    quarters: [makeQuarter({ period: "2025Q1", fiscalDate: "2025-03-31", firstReportedAt: "2025-05-01", sharesOutstanding: 100_000_000 })],
    splits: [{ exDate: "2025-06-01", ratio: 10 }],
    latestPrice: { date: "2025-06-15", close: 20 },
  });
  assert.ok(splitStale.issues.some((i) => i.ruleId === "L2_SPLIT_SCALE_STALE_WINDOW" && i.severity === "error"));
  // 已由拆股空窗解释，不重复报 L2_MARKET_CAP_CROSS_CHECK error
  assert.equal(splitStale.issues.filter((i) => i.ruleId === "L2_MARKET_CAP_CROSS_CHECK").length, 0);

  // 场景 B：单股类无拆股但市值差 4 倍 -> L2_MARKET_CAP_CROSS_CHECK error
  const badMcap = validateCompanyFundamentals({
    security: { symbol: "MCAP", marketCap: 80_000_000_000, marketCapAsOf: "2025-06-15" },
    quarters: [makeQuarter({ period: "2025Q1", fiscalDate: "2025-03-31", sharesOutstanding: 100_000_000 })],
    latestPrice: { date: "2025-06-15", close: 200 }, // 20B vs 80B (0.25x)
  });
  assert.ok(badMcap.issues.some((i) => i.ruleId === "L2_MARKET_CAP_CROSS_CHECK" && i.severity === "error"));

  // 场景 C：多股类公司单类股本占总市值 40%（0.4x）不误报
  const multiClass = validateCompanyFundamentals({
    security: { symbol: "GOOGL", marketCap: 50_000_000_000, marketCapAsOf: "2025-06-15", isMultiClass: true },
    quarters: [makeQuarter({ period: "2025Q1", fiscalDate: "2025-03-31", sharesOutstanding: 100_000_000 })],
    latestPrice: { date: "2025-06-15", close: 200 }, // 20B / 50B = 0.4x
  });
  assert.equal(multiClass.issues.filter((i) => i.ruleId === "L2_MARKET_CAP_CROSS_CHECK").length, 0);
});

test("L2：捕获 Q4 差分负营收污染、四季之和与 FY 年报不符、以及存储 YoY 过期", () => {
  const y2024 = makeCleanYear(2024);
  const y2025 = makeCleanYear(2025);
  // 制造 Q4 负营收（典型 FY 重述但 YTD9 未重述）+ 存储的 revenueYoY 与重算不符
  const q4Lines = { ...makeQuarter().lines };
  delete q4Lines.costOfRevenue;
  delete q4Lines.grossProfit;
  delete q4Lines.operatingIncome;
  y2025[3] = makeQuarter({
    period: "2025Q4",
    fiscalDate: "2025-12-31",
    fiscalQuarter: 4,
    firstReportedAt: "2026-02-15",
    revenue: -200_000_000,
    revenueYoY: 0.15, // 真实为 -1.2
    grossMargin: null,
    opMargin: null,
    capex: -80_000_000,
    lines: q4Lines,
  });

  const res = validateCompanyFundamentals({
    security: { symbol: "Q4BD" },
    quarters: [...y2024, ...y2025],
    annuals: [{ period: "2025FY", fiscalDate: "2025-12-31", revenue: 4_000_000_000, netIncome: 600_000_000, ocf: 800_000_000, capex: 200_000_000 }],
  });
  assert.ok(res.issues.some((i) => i.ruleId === "L2_Q4_DIFF_ANOMALY" && i.severity === "error"));
  assert.ok(res.issues.some((i) => i.ruleId === "L2_YOY_CONSISTENCY" && i.severity === "warning"));
});

test("L2：validateIssuerReports 捕获外国发行人频率时长错配、申报日倒挂与资产负债表不平", () => {
  const reports: IssuerReportInput[] = [
    // 同键较旧版本有错，但最新版正常 -> 应只校最新版，不误报
    {
      cik: "1577552",
      symbol: "BABA",
      frequency: "FY",
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      filedAt: "2026-05-20",
      accession: "0001193125-26-000001",
      form: "20-F",
      currency: "CNY",
      taxonomy: "us-gaap",
      fields: { totalAssets: -1 },
    },
    {
      cik: "1577552",
      symbol: "BABA",
      frequency: "FY",
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      filedAt: "2026-06-20",
      accession: "0001193125-26-000002",
      form: "20-F/A",
      currency: "CNY",
      taxonomy: "us-gaap",
      fields: { totalAssets: 1_000_000_000, totalLiabilities: 400_000_000, equity: 600_000_000, capex: 50_000_000 },
    },
    // 错误案例：标记 Q 但时长 180 天 + 申报日早于期末 + 资产负债表不平
    {
      cik: "9999999",
      symbol: "BADF",
      frequency: "Q",
      periodStart: "2025-01-01",
      periodEnd: "2025-06-30",
      filedAt: "2025-06-01",
      accession: "0001193125-25-000003",
      form: "6-K",
      currency: "EUR",
      taxonomy: "ifrs-full",
      fields: { totalAssets: 1_000_000_000, totalLiabilities: 400_000_000, equity: 400_000_000, capex: -20_000_000 },
    },
  ];

  const issues = validateIssuerReports(reports);
  assert.equal(issues.filter((i) => i.symbol === "BABA").length, 0);
  const bad = issues.filter((i) => i.symbol === "BADF");
  assert.ok(bad.length >= 4);
  assert.ok(bad.some((i) => i.severity === "error" && i.message.includes("频率")));
  assert.ok(bad.some((i) => i.severity === "error" && i.message.includes("申报日")));
  assert.ok(bad.some((i) => i.severity === "error" && i.message.includes("资产负债表不平")));
  assert.ok(bad.some((i) => i.severity === "warning" && i.message.includes("资本开支")));

  // 含夹层权益（SPAC LEGO）不误报；IFRS 银行透支负现金降级为 warning；总计平但缺夹层明细（NTES）降级为 warning
  const special: IssuerReportInput[] = [
    {
      cik: "2087450",
      symbol: "LEGO",
      frequency: "FY",
      periodStart: "2025-09-01",
      periodEnd: "2026-08-31",
      filedAt: "2026-10-15",
      accession: "0001829126-26-012928",
      form: "10-K",
      currency: "USD",
      taxonomy: "us-gaap",
      fields: {
        totalAssets: 236_676_290,
        totalLiabilities: 8_050_000,
        equity: -5_771_219,
        temporaryEquity: 234_397_509,
        liabilitiesAndEquity: 236_676_290,
      },
    },
    {
      cik: "733099",
      symbol: "RCI",
      frequency: "FY",
      periodStart: "2016-01-01",
      periodEnd: "2016-12-31",
      filedAt: "2017-03-10",
      accession: "0000733099-18-000006",
      form: "40-F",
      currency: "CAD",
      taxonomy: "ifrs-full",
      fields: { totalAssets: 28_342_000_000, totalLiabilities: 23_073_000_000, cash: -71_000_000 },
    },
  ];
  const spIssues = validateIssuerReports(special);
  assert.equal(spIssues.filter((i) => i.symbol === "LEGO").length, 0);
  const rciIssues = spIssues.filter((i) => i.symbol === "RCI");
  assert.equal(rciIssues.length, 1);
  assert.equal(rciIssues[0]?.severity, "warning");
});

test("summarizeValidation 正确按标普500、规则与报表格式聚合统计", () => {
  const clean = validateCompanyFundamentals({
    security: { symbol: "AAPL", isSp500: true },
    quarters: makeCleanYear(2025),
  });
  const bad = validateCompanyFundamentals({
    security: { symbol: "BADX", isSp500: true },
    quarters: [makeQuarter({ totalAssets: -100 })],
  });
  const summary = summarizeValidation([clean, bad]);
  assert.equal(summary.companiesAudited, 2);
  assert.equal(summary.sp500Audited, 2);
  assert.equal(summary.sp500WithErrors, 1);
  assert.equal(summary.sp500Clean, 1);
  assert.equal(summary.topOffenders[0]?.symbol, "BADX");
  assert.equal(summary.byRule["L1_IMPOSSIBLE_VALUE"]?.errors, 1);
  assert.equal(summary.byRule["L1_IMPOSSIBLE_VALUE"]?.symbols, 1);
});

test("L1：SPAC 负债及权益总计等于资产总计但夹层权益使用自定义标签时降级为 warning", () => {
  const spac = validateCompanyFundamentals({
    security: { symbol: "AACO" },
    quarters: [
      makeQuarter({
        totalAssets: 232_349_324,
        totalLiabilities: 8_242_214,
        equity: -6_721_276,
        cash: 1_324_398,
        longTermDebt: null,
        lines: {
          liabilitiesAndEquity: 232_349_324,
          currentAssets: 1_467_806,
          currentLiabilities: 192_214,
        },
      }),
    ],
  });
  const bsIssues = spac.issues.filter((i) => i.ruleId === "L1_BALANCE_SHEET_IDENTITY");
  assert.equal(bsIssues.length, 1);
  assert.equal(bsIssues[0]?.severity, "warning");
  assert.equal(spac.errorCount, 0);
});
