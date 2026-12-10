# 美股底层财报数据完整性与自洽性校验（L1 + L2）

本文定义美股底层财报数据（`mds.equity_fundamental_snapshot`、`mds.issuer_financial_report`，并交叉核对 `mds.equity_split`、`mds.equity_daily_bar`、`mds.equity_security`）的只读校验规则与香港服务器体检流程。

## 为什么需要单独做底层数值校验

与直接落库的官方宏观序列不同，站内美股财报数据在入库前经过多层加工（详见 `src/lib/equity/secFundamentals.ts` 与 `src/lib/equity/issuerFinancialReports.ts`）：

- **累计差分推导单季**：10-Q 现金流 YTD 差分、`Q4 = FY − YTD9` 推导（可能受 10-K 重述但 YTD9 未同步重述污染）；
- **启发式拆股归一化**：`scaleFactorsBackward` 分别对 `sharesOutstanding` 与 `eps` / `lines` 做后向游走，且新拆股后在拆后财报发布前存在刻度空窗；
- **多候选 Tag 择优与跨时代拼接**：含逐公司特例覆盖、`lines`（144 科目）通用提取、缺失 `totalLiabilities` 按 `totalAssets − equity` 推导等。

既有脚本 `equity:verify-fundamentals-coverage`、`equity:audit-overview-coverage`、`equity:verify-first-reported` 关注覆盖深度、新鲜度与首披露日；本模块补齐**“已落库数值是否会计自洽、拆股刻度是否对齐、派生项是否被污染”**的底座体检。

## 架构与实现

- **纯函数校验引擎**：`src/lib/equity/fundamentalValidation.ts`（无数据库依赖，单测位于 `src/lib/equity/fundamentalValidation.test.ts`）
- **只读体检脚本**：`scripts/equity/audit-fundamentals-integrity.ts`（npm 脚本 `equity:audit-fundamentals-integrity`）
- **只读约束**：全程只执行 `SELECT`，分批（200 股/批）读取，不改库、不请求外部接口，适合在香港生产库低峰期运行。

## 规则清单（L1 表内自洽 + L2 跨期/跨表）

所有问题按严重度分为两级：
- **`error`（硬错误）**：会计恒等式严重违背、时间逻辑倒挂、显著拆股错位或确认的差分污染，原则上须排查修复；
- **`warning`（软告警）**：可能由真实业务事件（强季节性、大幅增发、会计重分类、特殊金融结构）触发，需人工复核后决定修复或归档豁免。

### L1：单季表内会计自洽与边界

| 规则 ID | 类别 | 默认级别 | 校验逻辑与豁免说明 |
| :--- | :--- | :--- | :--- |
| `L1_IMPOSSIBLE_VALUE` | `identity` | `error` | 所有数值须有限；`totalAssets`、`sharesOutstanding`、`lines.sharesBasic/Diluted` 须 > 0；`totalLiabilities`、`cash`、`longTermDebt`、`lines.currentAssets/currentLiabilities` 不可为负。**允许负股东权益**（如高回购企业）。 |
| `L1_BALANCE_SHEET_IDENTITY` | `identity` | `error` / `warning` | `totalAssets` 对比 `totalLiabilities + equity`（自动兼容 `noncontrollingInterest`、`temporaryEquity`、`lines.totalEquity` 组合）；同时核对 `lines.liabilitiesAndEquity` 与 `totalAssets`。偏差 >5%（且绝对额 >$1M）为 `error`，1%–5% 为 `warning`；若 `liabilitiesAndEquity` 与 `totalAssets` 相等但 `L+E < Assets` 且无标准 `temporaryEquity`（常见于 SPAC/夹层自定义标签）则降级为 `warning`。 |
| `L1_PART_EXCEEDS_WHOLE` | `identity` | `error` / `warning` | `currentAssets > totalAssets * 1.01`、`cash > totalAssets * 1.01`、`currentLiabilities > totalLiabilities * 1.01` 为 `error`；`longTermDebt > totalLiabilities * 1.05` 为 `warning`（>1.25x 为 `error`）。 |
| `L1_GROSS_PROFIT_IDENTITY` | `identity` | `warning` / `error` | 当营收、营业成本、毛利均存在时，核对 `revenue − costOfRevenue` 与 `grossProfit`；偏差 5%–25% 为 `warning`，>25% 为 `error`（银行/保险无毛利科目自动跳过）。 |
| `L1_MARGIN_CONSISTENCY_AND_BOUNDS` | `derivation` | `error` / `warning` | ① `revenue <= 0` 时存在非空 `grossMargin/opMargin` → `error`；② headline 利润率与 `lines` 金额重算偏差 >1pp → `error`；③ `grossMargin > 105%`（营收 >$1M）→ `error`；④ 极端负利润率 → `warning`。 |
| `L1_EPS_NET_INCOME_CONSISTENCY` | `scale_split` | `error` / `warning` | 用 `netIncomeCommon ?? netIncome` 除以 `sharesDiluted ?? sharesBasic ?? sharesOutstanding` 反推理论 EPS，与存储 `eps` 比对符号与量级（偏离 >1.8x 告警，>3.5x 为 `error`；多股类仅退回单类股本时降级为 `warning`）。 |
| `L1_SHARES_HEADLINE_VS_LINES` | `scale_split` | `error` / `warning` | 核对 `sharesOutstanding`（`shareFactors` 链）与 `lines.sharesBasic/Diluted`（`epsFactors` 链）比值，抓两链拆股归一错位（多股类公司降级为 `warning`）。 |
| `L1_OUTFLOW_SIGN_ANOMALY` | `derivation` | `warning` | 站内约定 `capex`、`dividendsPaid`、`buybackPaid` 为正流出；显著负值（< -$1M）提示符号反转或净额标签风险。 |
| `L1_PRETAX_TAX_NETINCOME_IDENTITY` | `identity` | `warning` | 无终止经营损益时，核对 `pretaxIncome − incomeTax` 与 `netIncomeIncludingNci ?? netIncome`（偏离 >15% 且 >$5M 告警）。 |

### L2：跨期连续性、派生项与跨表交叉校验

| 规则 ID | 类别 | 默认级别 | 校验逻辑与豁免说明 |
| :--- | :--- | :--- | :--- |
| `L2_PIT_DATE_LOGIC` | `continuity` | `error` / `warning` | 缺 `fiscalDate`、重复 `fiscalDate`、`firstReportedAt < fiscalDate` → `error`；`period` 与 `calendarQuarterLabel(fiscalDate)` 不符、或 `firstReportedAt` 滞后 >180 天 → `warning`。 |
| `L2_QUARTER_SEQUENCE_GAP` | `continuity` | `warning` / `error` | 相邻季度间隔 <65 天或 `fiscalQuarter` 越界 → `error`；近 5 年内间隔 >125 天（破坏滚动 TTM）按公司聚合报 1 条 `warning`。 |
| `L2_SPLIT_SCALE_STALE_WINDOW` | `scale_split` | `error` / `warning` | `equity_split` 存在晚于最新财季末的拆股事件时：若 `close × sharesOutstanding` 与主档市值偏差正好匹配拆股倍数 → `error`（确认仍在拆前刻度）；否则若首披露日早于除权日 → `warning`。 |
| `L2_MARKET_CAP_CROSS_CHECK` | `cross_table` | `error` / `warning` | 在最新收盘价与主档市值新鲜的前提下，交叉比对 `close × sharesOutstanding` 与 `EquitySecurity.marketCap`。单股类偏离 `[0.5x, 2.0x]` 为 `error`、`[0.74x, 1.35x]` 为 `warning`；多股类公司放宽下限避免误报。 |
| `L2_SHARES_JUMP_WITHOUT_SPLIT` | `scale_split` | `warning` / `error` | 相邻季 `sharesOutstanding` 跳变 >2.5x 或 <0.4x：若接近常见整数拆股比（±10%）→ `error`（疑似漏归一），否则 `warning`。 |
| `L2_Q4_DIFF_ANOMALY` | `derivation` | `warning` / `error` | ① 若同财季末有 `FY` 快照，核对 `Q1+Q2+Q3+Q4` 与 `FY` 的营收/净利/OCF/CapEx（>5% 告警，>20% 报错）；② Q1–Q3 营收均为正而 Q4 为负 → `error`；相对 Q1–Q3 均值异常突变（且偏离上年 Q4 季节性）或 Q4 CapEx 显著为负 → `warning`。 |
| `L2_YOY_CONSISTENCY` | `derivation` | `warning` | 落库的 `revenueYoY` / `epsYoY` 与序列自身上年同季重算结果偏差 >2pp 时告警。 |
| `L2_ISSUER_REPORT_INTEGRITY` | `cross_table` | `error` / `warning` | 扫描 `mds.issuer_financial_report` 各 `(cik, frequency, periodEnd)` 最新版本：报告时长与频率不匹配、申报日早于期末、资产非正、资产负债表不平（兼容 `temporaryEquity` 与 `noncontrollingInterest`；总计平但缺夹层明细降级为 `warning`）、IFRS 负现金（IAS 7 银行透支）降级为 `warning`、负 CapEx 告警。 |

另外，体检脚本默认附带轻量级 SQL 巡检 `barSanity`，统计 `mds.equity_daily_bar` 中非正收盘/复权价、`high < low` 以及 `mds.equity_split` 非正拆股因子行数。

## 在香港服务器上执行只读体检

先从标普 500 摸底，再跑全覆盖范围（约 3,000+ 家），将完整 JSON 报告落盘后按严重度分批排查：

```bash
# 1. 先查标普 500（近 20 季，耗时通常几秒）
npm run equity:audit-fundamentals-integrity -- --scope=sp500 --out=.data/audit/sp500-integrity.json

# 2. 全覆盖范围摸底（loadFundamentalsCoverage，近 20 季）
npm run equity:audit-fundamentals-integrity -- --out=.data/audit/coverage-integrity.json --top=50

# 3. 针对具体标的打印逐条明细
npm run equity:audit-fundamentals-integrity -- --symbols=AAPL,NVDA,JPM,GOOGL --detail

# 4. 全库全历史深扫（--recent=0 表示不截断历史）
npm run equity:audit-fundamentals-integrity -- --scope=all --recent=0 --out=.data/audit/full-history-integrity.json

# 5. 接入日批/CI 门禁（存在硬错误的公司占比超过阈值时返回退出码 1）
npm run equity:audit-fundamentals-integrity -- --scope=sp500 --fail-on-error-pct=2
```

## 后续推进顺序（L3 抽样对账 & L4 常态化门禁）

1. **已落地 P0 + P1 + 深历史（Round 2）修复**：已在 `secFundamentals.ts`、`statementLineTags.ts`、`quarterlyWritePlan.ts`、`sync-fundamentals.ts` 与 `equityFundamentalsStore.ts` 修复跨年重述 Q4 差分污染、`10-Q` 覆盖 `10-K` 全年数、资产负债表跨期重述对齐、利润表跨期重述（营收重述后丢弃过时未重述毛利/营业利润/成本）、`sharesBasic`/`sharesDiluted` 独立后向拆股归一（脱离 `epsFactors`）、未同步行情标的不传空 `splits: []`、千/百万股及 EPS 量级笔误、零资产空壳/超资产现金/局部附注负债清理、`temporaryEquity` 夹层标签扩展与负营收利润率。
2. **已落地 P2 全历史周度自动化门禁**：`.github/workflows/audit-fundamentals-integrity.yml` 每周日北京时间 11:30（并支持 `workflow_dispatch` 手动触发）自动 SSH 登录香港生产库，执行全历史（`--recent=0`）只读标普 500 + 外国发行人门禁及全市场覆盖遥测，结果落盘于 `.data/audit/sp500-weekly-latest.json` 与 `coverage-weekly-latest.json`。
3. **L3 外部真值抽样对账（可选扩展）**：针对 L1/L2 自洽通过的样本，抽取标普 500 权重前 50 + 五类报表格式代表 + 外国 20-F 发行人，核对 SEC 原始 10-K/10-Q 核心 6–8 项指标，识别“表内自洽但口径错位”。

## MCP / AI 调用设计说明

本功能当前**暂不接入对外 MCP**，原因：
- 它面向内部运维与数据质量治理（扫描全库底层表并返回库级异常统计与诊断指标），不属于面向客户/外部 AI 的公开金融研究能力；
- 但核心校验引擎已抽离为纯函数 `src/lib/equity/fundamentalValidation.ts`，输入/输出结构化且可核验。若后续需要给管理员后台（`/admin/equity-coverage`）或内部运维 Agent 提供“单股财报健康度诊断”，可直接复用 `validateCompanyFundamentals` 并沿用管理员鉴权。
