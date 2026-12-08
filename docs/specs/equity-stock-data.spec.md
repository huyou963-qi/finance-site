# 股票数据（多股 × 多指标取数表）Spec

> 状态：`P3 + UX`（2026-11-17：已上线 Pro；补拼音/英文搜索、左栏拖宽与列宽记忆、系统模板默认标普前 50、导出参数脚注；EBITDA 标签位已挂，SEC frames/抽样证明白名单标签近年无发行人披露，库内 `lines.ebitda` 为 0 属源端缺口而非漏 sync）。参照 Wind「股票分析工具」的交互：左上选指标、左下选股票、右侧按「股票 × 指标列」出表。
>
> 本页只是现有个股底座之上的**查询与展示层**：不新建同源抓取器、不新建事实表、不入库任何计算结果（遵守 [DATA_FOUNDATION_REUSE_PRINCIPLES](../DATA_FOUNDATION_REUSE_PRINCIPLES.md)）。唯一新增的存储是用户的列模板。

---

## §0 元信息

| 字段 | 值 |
|------|----|
| 功能 ID | `equity-stock-data`（`featureCatalog.ts`：`RELEASED_PRO`，已上线 + Pro 专属） |
| 中文名 | 股票数据 |
| 路由 | 页面 `/equity/data`；API `/api/equity/stock-data/*` |
| 代码目录 | `src/app/equity/data/`、`src/components/stockData/`、`src/lib/equity/stockData/` |
| 分支 | `feature/equity-stock-data`（后续 UX：`cursor/equity-stock-data-ux-*`） |
| 前置条件 | 个股基本面底座（三张报表 143 科目、`equity_fundamental_snapshot`/`_vintage`、top-3000 宇宙回填）已完成 |
| 发布约束 | 已上线：顶部导航经 `useVisibleFeatures().can("equity-stock-data")` 过滤；游客/普通用户走 Pro 引导 |

## §1 目标与非目标

**目标**

1. 用户能从树形指标目录里选指标，并为每列设置报告期、口径、截止日等参数。
2. 股票来源：用户的自选股分组、系统股票池、按代码/名称搜索临时加入。
3. 右侧表格一次批量取数，支持排序、删除行列、保存为模板、导出。
4. 电脑版与手机版功能对等。
5. 指标目录可以扩展：以后加趋势/技术指标、内部人指标时，只需在注册表里加条目。

**非目标（本期不做）**

- 只做美股：不支持 A 股、港股及其他市场。股票池和自选股里的非美股代码直接过滤掉，表格上方提示「已忽略 N 只非美股标的」。
- 不提供「按当时披露版本」的历史取数：报表类一律用最新重述值。
- 不做条件选股引擎：已有 `/quant/screener`，本页的「筛选」只是对当前表格结果过滤（P3）。
- 不把任何指标计算结果写入宏观库或新事实表。

## §2 页面结构

### 2.1 电脑版（≥768px）

```
┌────────────────────────── 工具条 ──────────────────────────┐
│ 提取数据 | 修改参数 | 删除列 | 删除行 | 保存模板 | 导出 | 隐藏参数说明 │
├───────────────┬─────────────────────────────────────────────┤
│ 指标库｜我的模板 │ 序号 │ 代码 │ 简称 │ 指标列1 │ 指标列2 │ …     │
│  (树 + 搜索)   │──────┼──────┼──────┼─────────┼─────────┼──      │
├───────────────┤  1   │ AAPL │ 苹果 │   …     │   …     │        │
│ 股票池          │  2   │ MSFT │ 微软 │   …     │   …     │        │
│ (自选分组/系统池)│  …                                          │
│ [搜索代码/名称] │                                             │
└───────────────┴─────────────────────────────────────────────┘
```

- 左栏默认约 248px，电脑版可拖右缘调宽（200–420px，写入 `localStorage`）；上下两块约 3:2。
- **加指标**：双击树节点，或把节点拖到表格上 → 弹出参数编辑器（带默认值）→ 确定后加一列。按住 Ctrl 多选，可以一次加多列，共用同一组参数。指标搜索支持中文、英文与拼音全拼/首字母。
- **加股票**：在股票池里点分组，把该组整组加入（可选替换或追加）；单击某只股票只加这一只。在搜索框回车，把搜到的股票加入表格；也可以一键收藏进自选分组。系统模板可「应用列 + 标普 500 前 50」。
- **表格**：默认可冻结序号、代码、简称三列（可关）；列头分行写出指标名、报告期、口径、单位；点列头排序；拖列头右缘调列宽（按指标记忆）。列头拖动重排与右键菜单不做。
- 「提取数据」触发取数。改动股票或列之后，表头提示「有未刷新改动」。导出 CSV/XLSX 末尾附报告期/复权等业务脚注。

### 2.2 手机版（<768px）

- 顶部三个标签：**股票｜指标｜表格**，用户的选择三个标签之间共享。
- 「指标」标签：树和搜索。点指标后，参数从底部抽屉弹出；确定后提示「已加入第 N 列」，并提供「去表格」按钮。
- 「股票」标签：股票池和搜索框，行为与电脑版一致。
- 「表格」标签：只冻结代码列，其他列横向滑动；工具条收进「⋯」菜单，内容与电脑版相同。
- 验收要求：电脑版能用的每个操作，手机上都有入口（见 AGENTS.md）。

## §3 指标注册表

文件：`src/lib/equity/stockData/indicatorRegistry.ts`。这是一个纯数据和纯函数模块，要有单测。

```ts
type IndicatorDef = {
  id: string;                 // 例：fs.revenue, ratio.roeTtm, px.close
  label: string;              // 中文显示名
  path: string[];             // 树路径，例：["财务分析","利润表","收入"]
  source: SourceKind;         // 决定由哪个 resolver 批量取数
  params: ParamKind[];        // 该指标接受的参数
  unit: "currency" | "pct" | "ratio" | "perShare" | "shares" | "text" | "date" | "number";
  profiles?: StatementProfile[]; // 仅对特定报表格式有意义时标注
};
```

### 3.1 目录与来源（全部复用现有底座）

| 树一级 | 内容 | `source` | 现有实现 |
|------|------|----------|----------|
| 证券信息 | 名称、交易所、GICS 四级、市值、官网、上市状态 | `security` | `equity_security`、`nasdaqSymbolDirectory`、`equity_delisting` |
| 财务分析 › 三张报表 | 143 个标准化科目，按 `STATEMENT_LINES` 的分组生成树 | `statement` | `equity_fundamental_snapshot` 的独立列与 `lines` JSON |
| 财务分析 › 每股指标 | EPS、每股净资产、每股经营现金流、每股 FFO | `statementDerived` | `overviewDimensions`（`computeFfoPerShareTtm` 等） |
| 财务分析 › 盈利与质量 | 毛利率、营业利润率、净利率、ROE、现金含量、应计比率、资产负债率 | `ratio` | `fundamentalRatios.ts`；口径与 `factorRegistry` 质量类一致 |
| 财务分析 › 成长 | 营收同比、EPS 同比、营收加速度 | `ratio` | 同上 |
| 估值指标 | PE/PB/PS(TTM)、盈利/FCF/股息/回购收益率、EV/OCF | `valuation` | 截止日价格 × 基本面，复用 `factorCompute` 的计算函数 |
| 行情指标 | 收盘价、区间涨跌幅、区间成交额、换手率 | `price` | `equityPriceStore` + `priceAdjustment.ts` |
| 趋势与风险（P2） | 1/3/6/12 月收益、12−1 动量、距 52 周高点、60 日波动、Beta、12 月最大回撤 | `factor` | 现场计算与 `factor_snapshot` 二选一，见 §4.3 |
| 技术指标（P3） | 均线、均线偏离、RSI、MACD 等 | `technical` | 日线现场计算，不入库 |
| 内部人（P3） | 近 N 天公开市场买入/卖出金额、笔数、净买卖 | `insider` | DERA 表；强制只取 `P/S` 交易、`anomaly is null`、`price_check='verified'` |

约束：

- 同一个经济口径只登记一次。树里需要在多处出现的，用 `alias` 指向同一个 `id`。
- 科目在报表里的排序，以及某家公司没披露的科目怎么显示，都沿用 `statementTemplate.ts`：这一格显示「未披露」，不隐藏整列。
- 客户端只拿到 `label/path/params/unit`。取数规则和 SEC 标签映射只放在服务端，不发给浏览器。

### 3.2 参数

| `ParamKind` | 取值 | 默认 |
|------|------|------|
| `reportPeriod` | 最新一期（MRQ）／最新年报／指定年份 + 年报·Q1·Q2·Q3·Q4 ／ 多报告期（起止年份 + 期次勾选） | 最新年报 |
| `basis` | 单季／TTM／财年 | 流量类默认 TTM，时点类不适用 |
| `asOfDate` | 日期（行情、估值、趋势类） | 最近交易日 |
| `range` | 区间起止（区间涨跌、区间成交额） | 近 1 年 |
| `adjust` | 前复权／不复权 | 前复权 |
| `scale` | 原值／千／百万／十亿 | 按量级自动 |

> 报表类一律取 `equity_fundamental_snapshot` 的最新重述值，不提供按披露时点取数的开关（已决，§9）。

**多报告期展开**：一个指标选了多报告期，加列时按期次各生成一列（例如 2023、2024、2025 年报三列）。这几列共享同一个 `groupId`，「修改参数」会对整组一起生效。

### 股票图表

「股票数据」页的图表标签与取数表共用股票池。可从所选列或单元格生成图表，也可直接挑选数值指标。图表支持财务时序、行情取样、同一时点或区间的公司对比、双轴与价格共同比较基期。季度标签按公司财年对齐，提示框保留实际报告期截止日。同一图的左右轴必须使用相同时间粒度，缺失观测留空。

图表查询复用股票数据计算和入库行情，并由网站与 MCP 共用；周末取样以周五为截止日，月末和季末按自然日历取样。估值与内部人指标开放月末与季末取样，股票收盘价另支持交易日日线。表格 50 列限制独立于图表，图表模板最多 6 张、同时比较最多 5 只股票。

电脑版提供图表切换与单图右栏，手机版在工作区标签切换，并在当前图表上方显示单图设置。图表为现有页面内的权限开关 `equity-stock-data-charts`，初始开发中。网站查询、图表存取和 MCP 都检查该权限。新迁移给用户模板增加可空 `charts` 字段；已有列模板照常读取，旧客户端省略图表配置时保存会保留原配置。

**批量设置期间**：电脑版工具栏和手机版「更多操作」共用一个编辑器。按当前模板中支持的参数列出候选指标；表格已有选中列时默认只看所选列，可切回整个模板。财务报告期按公司财年逐季展开，保留单季、TTM 与显示单位。同指标、同口径的旧期间作为一个批量目标。估值、收盘价、技术、趋势与风险、内部人支持统一截止日或周五／自然月末／自然季末取样。取样沿用原有计算窗口。区间行情支持统一预设或自定义起止日期。证券信息不进入候选列表。确认前预览影响项与总列数，超过 50 列不能应用。结果保存为现有逐期列，查询及模板接口格式不变。

> 报告期以公司**财年**为准，列头注明「FY2025」。财年不对齐日历年的公司（如 AAPL 9 月年结），在格子提示里写出实际截止日，取自 `fiscalDate`。

## §4 取数 API

### 4.1 `POST /api/equity/stock-data/query`

```jsonc
// 请求
{ "symbols": ["AAPL","MSFT"],
  "columns": [{ "key": "c1", "indicatorId": "fs.revenue", "params": { "reportPeriod": {"fy":2025,"q":"FY"}, "basis":"FY" } }] }
// 响应
{ "asOf": "2026-11-10",
  "rows": [{ "symbol":"AAPL", "name":"苹果", "cells": { "c1": { "v": 4.1e11, "s":"ok", "d":"2025-09-27" } } }] }
```

格子的状态 `s`：

| 状态 | 页面显示 | 含义 |
|------|----------|------|
| `ok` | 数值 | 正常取到 |
| `na` | 未披露 | 公司没有披露该科目 |
| `uncovered` | 未覆盖 | 不在基本面覆盖宇宙内 |
| `noPeriod` | 无此期 | 公司没有所选报告期（或该季凑不齐 TTM 的连续 4 季） |
| `noPrice`（P2） | 无行情 | 没有行情数据 |
| `notApplicable` | 不适用 | 例如 ETF 的报表指标 |

### 4.2 执行方式

1. 先校验：用 `requireSameOrigin` 做同源检查；用 `requireProUser` 校验 Pro 身份；额度检查见 §6。代码去掉后缀后去重，非美股代码在这一步剔除。
2. 按 `source` 给列分组，每个 resolver 拿到全部股票和本组的所有列，**每个来源只发一次批量查询**：
   - `statement`/`ratio`/`statementDerived`：一条 SQL 取 `symbol IN (...) AND period IN (所需期次集合)`，在内存里算 TTM 和比率；
   - `price`/`valuation`/`factor`：按截止日批量读日线，复权统一走 `priceAdjustment`。
3. 各 resolver 是纯函数加一层薄 IO，纯函数部分要有单测。
4. 缓存：同一组（股票集合 + 列）的结果在进程内缓存 10 分钟；报表类按数据的 `updatedAt` 作废缓存。

### 4.3 趋势类因子取哪一份

`factor_snapshot` 是月末快照，只覆盖当月的标普 500 成分。**本页一律现场计算**，调用与快照生成脚本完全相同的函数（`computeTechnicalFactors`、`computeFundamentalFactors`，截止日可见的财报由 `pitCrossSection.buildPitRows` 装配），不读快照表：

- 任意截止日、任意美股都走同一条路径，不会出现「月末读快照、其他日子现场算」两套结果；
- 口径一致由 `npm run equity:verify-stock-data-factors` 证明：用快照的生成方式在同一份库内数据上重算，和页面逐值比较，相对误差须 < 1e-6。另外和已存的快照值比较，仅供参考（快照生成后库里的数据可能又更新过）。

### 4.4 其他接口

| 接口 | 用途 |
|------|------|
| ~~`GET /api/equity/stock-data/indicators`~~ | P0 不做：指标目录不含取数规则、且整页 Pro 专属无需按权益过滤，浏览器直接引用 `indicatorRegistry.ts` |
| `GET /api/equity/stock-data/pools` | 系统股票池列表与成员：标普 500（`IndexConstituent`）、GICS 11 个行业（行业 ETF 没有报表数据，P0 不放进股票池；搜索仍可加入 ETF，报表列显示「不适用」） |
| 自选股 | 复用 `/api/tools/market-watchlist`（GET/POST） |
| 搜索 | 复用 `/api/data/symbol-search` |
| `/api/equity/stock-data/templates` | GET 列表、POST 保存（同名覆盖，每人最多 50 个）、DELETE `?id=`；都经 `requireProUser`，写操作再加 `requireSameOrigin` |
| 导出 | 前端由当前结果直接生成 CSV/XLSX，不再请求服务端 |

## §5 存储

新增一张表（同一时间只允许一人提交 migration）：

```prisma
model UserStockDataTemplate {
  id        String   @id @default(cuid())
  userId    String
  name      String   @db.VarChar(60)
  columns   Json     // ColumnSpec[]，与 query 请求的 columns 结构一致
  symbols   Json?    // 可选：连同股票列表一起保存
  updatedAt DateTime @updatedAt
  createdAt DateTime @default(now())
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([userId, name])
  @@schema("public")
}
```

- 当前未保存的表格状态（股票、列）存 `localStorage`，作为刷新后的恢复草稿，读写都包 try/catch。
- 系统内置模板（如「估值快照」「三年利润表」「质量因子」）P1 先写在代码里；需要线上编辑时，再照 `SystemMacroChartPrefs` 的做法建一份全局模板。

## §6 权限与额度

**整页 Pro 专属**（已决，已落地）：只有 Pro 会员（含 7 天试用）和管理员能用。

- 页面入口：`<FeatureGate featureId="equity-stock-data">`。`featureCatalog` 默认 `RELEASED_PRO`：游客看到注册送试用的引导，普通用户看到升级引导。导航用 `useVisibleFeatures().can(...)` 过滤。
- 所有 `/api/equity/stock-data/*` 接口在服务端用 `requireProUser` 校验，不依赖前端拦截。
- 额度（服务端校验，前端同步提示）：

| 用户 | 单次股票数 | 单次列数 | 导出 | 模板 |
|------|-----------|---------|------|------|
| Pro / 管理员 | 50 | 50 | ✓ | ✓ |

- 多报告期展开出来的每一列都算 1 列。超出额度时，前端禁用「加入」并提示原因，服务端返回 400，不截断后静默返回。

## §7 分期与验收

| 阶段 | 范围 | 验收 |
|------|------|------|
| **P0 骨架** | 电脑版和手机版布局；指标树（证券信息、三张报表、每股、比率、成长）；自选股、系统股票池、搜索（只限美股）；`query` 接口；Pro 校验与 50×50 额度；排序、删除行列；导出 CSV | 50 只 × 50 列报表类取数 < 2 秒；五种格子状态显示正确；非 Pro 用户调用接口返回 403；手机三个标签的操作完整走通 |
| **P1 参数与模板** | 参数编辑器、多报告期展开、单季/TTM/财年口径；`UserStockDataTemplate`；系统内置模板；导出 XLSX | 多报告期列组可以整组修改参数；非日历财年的公司列头和格子提示正确 |
| **P2 估值、行情与趋势** | 估值、行情、趋势与风险指标；截止日、区间、复权参数 | 与 `factor_snapshot` 同月末的抽样值误差 < 1e-6 |
| **P3 进阶** | 对结果的条件过滤；按 GICS 分组统计（中位数、均值）；点格子看时序图（复用基本面概览图表组件）；技术指标；内部人指标 | 内部人金额的过滤条件有单测覆盖 |

每一期都要满足：`npm run build` 通过；电脑版和手机版各截图验收；新代码不暴露数据商名称、表名或内部文档（遵守 `commercial-ui-disclosure.mdc`）。

## §8 风险

- **覆盖面**：基本面只覆盖约 3000 只，行情宇宙更大。必须用 `uncovered` 状态区分「没覆盖」和「没数据」，不能都显示成空白。
- **服务器容量**（香港 2 核 / 4G）：单次最多 50×50，查询仍须按来源走单条 SQL，禁止逐股循环查库；技术指标的现场计算限制回看窗口。
- **口径重复**：比率、估值、因子必须调用已有函数，不在本模块重新实现。评审时检查是否出现同义计算。
- **财年对齐**：「2025 年报」按公司财年取数，与日历年不一致。列头和说明里要写清楚。

## §9 已决事项（2026-11-10）

| # | 问题 | 决定 |
|---|------|------|
| 1 | 市场范围 | 只做美股；非美股代码直接过滤并提示 |
| 2 | 权限、额度与导出 | 整页 Pro 专属；单次最多 50 只股票 × 50 列；Pro 可导出、可存模板 |
| 3 | 历史披露版本 | 不做，报表类一律用最新重述值 |
| 4 | 路由 | `/equity/data` |

## §10 P0 实现记录（2026-11-10）

| 位置 | 内容 |
|------|------|
| `src/lib/equity/stockData/` | `types.ts`（类型与 50×50 上限）、`indicatorRegistry.ts`（目录）、`request.ts`（校验）、`resolve.ts`（纯函数取值）、`query.ts`（服务端批量读取与缓存）、`pools.ts`、`display.ts`（格式化、排序、CSV）、`stockData.test.ts` |
| `src/app/api/equity/stock-data/` | `query`（POST）、`pools`（GET），都经 `requireProUser` |
| `src/components/stockData/` | `StockDataWorkspace`、`IndicatorPanel`、`StockPoolPanel`、`DataGrid`、`ParamEditor` |
| 复用改动 | `fundamentalRatios.ts` 抽出 `aggregateQuarterGroup` / `aggregateTrailingFour` / `withStatementDerived`（财年与 TTM 共用一套合成口径，个股基本面接口改用 `withStatementDerived`）；`equityFundamentalsStore.ts` 新增 `getQuarterlyFundamentalsBatch` |

- 财季归属以 `aggregateFiscalYears` 的财年分组为准，最新完整财年之后的季度依次记为下一财年 Q1–Q3，保证季报列与年报列对齐。
- 实测（本地库）：50 只 × 50 列，目录已缓存时约 0.2 秒；服务刚启动时上市目录首次下载被限制在 1.5 秒内，没等到就不据此剔除代码、也不缓存该次结果。
- P0 曾推迟：左栏拖动调宽、拼音搜索指标 → **2026-11-17 UX 已补**（见 §12）。

## §11 P1 / P2 实现记录（2026-11-10）

范围按用户要求收窄为「主要功能」，不逐个复刻 Wind 的按钮：当时取消左栏拖动调宽、拼音搜索指标、列头拖动排序、右键菜单（前两项已在 §12 补回）。

| 位置 | 内容 |
|------|------|
| `types.ts` / `request.ts` | 新参数 `asOf`（最近交易日或指定日）、`range`（近 1/3/6 月、今年以来、近 1/3/5 年、自定义，最长 10 年）、`adjust`（前复权/不复权）、`scale`（显示单位）；列可带 `groupId` + `multi`（多报告期规则） |
| `columns.ts` | 多报告期展开（财年升序，年内 Q1→Q4→年报）；修改参数时选中列扩到整组，按新参数在原位置重建；单列改单列保留原 key |
| `indicatorRegistry.ts` | 新增「估值指标」9 个（截止日市值、PE/PB/PS、EV/经营现金流、盈利/自由现金流/股息/回购收益率）、「行情指标」4 个（收盘价、区间涨跌幅、区间成交额、区间换手率）、「趋势与风险」9 个 |
| `marketResolve.ts` | 行情、估值、趋势的纯函数取值：复权走 `priceAdjustment`，趋势走 `computeTechnicalFactors`，估值走 `computeFundamentalFactors`，只把收益率换算成倍数；新增状态 `noPrice`（无行情）、`noValue`（无法计算） |
| `query.ts` | 按列算出需要的日线窗口（合并后每个窗口一次读取）和需要截止日可见财报的日期（每个日期一次 `buildPitRows`）；Beta 用标普 500 指数基金日线 |
| 复用改动 | `pitCrossSection.ts` 抽出 `buildPitRows(symbols, t)`，截面构建与本页共用；`minPlausibleMarketCap` 可调（本页 100 万美元，截面仍 1 亿）。`equityPriceStore.ts` 新增 `getRawDailyBarWindowsDbOnly`（批量、只读库） |
| `templates.ts` + 接口 + migration `20261110120000_stock_data_templates` | `public.user_stock_data_template`；系统模板 4 个写在代码里：估值快照、三年利润表、质量与回报、趋势与风险 |
| 页面 | 参数编辑器支持全部参数与多报告期；左上「指标库｜模板」两个标签（手机在「指标」标签里）；工具条加「保存模板」「导出 Excel」（手机在「⋯」里） |

- 区间涨跌幅以区间开始前一交易日收盘为基准；区间内才上市的，以上市首日收盘为基准，格子提示注明「上市以来」。
- 区间换手率 = 区间成交量 / 区间末可见的最新股本；库内成交量和股本都已归一到最新拆股刻度。
- 估值只用截止日之前已披露的财报（与因子快照一致），和「财务报表」类取最新重述值不同；页脚已写明。
- 对账（本地库，2026-07-13，50 只 × 17 列）：与快照口径现场重算 840 个值全部一致；与已存快照有 79 处差异，均来自快照生成后的数据更新（SPY 日线重抓导致 Beta 差 1e-6 量级、回购支出后来补录），不是口径差异。
- 部署需执行 `npm run db:migrate`（新增模板表）。

## §12 UX 补齐（2026-11-17）

| 项 | 落地 |
|----|------|
| Spec / 目录对齐 | `featureCatalog` 已为 `RELEASED_PRO`；本文 §0/§6 与之对齐 |
| 指标搜索 | `indicatorSearch.ts`：中文、英文字典、别名、拼音全拼/首字母（`pinyin-pro`） |
| 左栏拖宽 + 列宽记忆 + 冻结开关 | `layoutPrefs.ts` + Workspace / DataGrid；键 `gekko.stockData.layout.v1` |
| 模板 + 默认池 | 估值/质量/成长/趋势系统模板带 `defaultPool=sp500` 前 50；「应用列 + 标普 500 前 50」运行时拉池 |
| 导出脚注 | `exportFootnoteLines`：报告期/修订/复权业务说明，CSV 与 XLSX 共用 |

