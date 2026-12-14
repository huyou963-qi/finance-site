# AGENTS.md — AI 与开发者上下文

本文件供 **Cursor / Copilot 等 AI** 与新人快速理解仓库。协作流程见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 项目是什么

本地/内网部署的金融数据站：**宏观仪表盘**（ECharts + PostgreSQL/FMP/FRED）+ **美股 K 线行情**（Lightweight Charts + Yahoo Finance，全美股日线落库 + 精确复权）+ **美股行业**（GICS Sector ETF / 财报 / 经营叙事）+ 用户认证与部分工具页。

## 新功能设计要求

- **新增功能应在设计阶段考虑 MCP 和 AI 调用**。明确外部 AI 可完成的任务、需要的输入和可核验的输出。适合开放的能力应复用现有业务逻辑，并沿用网站的账号、功能权限与发布规则。暂不接入 MCP 时，在功能设计中说明原因。

## 页面设计约束

- **修改单个模板时，严格沿用现有模板框架**：只调整目标模板的指标、运算、布局配置和说明。沿用项目已有的图表、数据提取和导航入口。若需求需要改动共用框架或新增页面、入口或功能，须先单独与用户确认范围。
- 任何新页面或页面改动都必须同时设计、实现并检查电脑版与手机版，包括导航入口、子页面切换、内容布局和交互；不能只在桌面端提供功能入口。
- 使用响应式布局时，隐藏某个端的导航或控件前，必须在该端提供同等可发现、可操作的入口，并遵守相同的功能权限过滤。
- **管理员永远可见全部功能页**：功能页权限配置（`/admin/feature-access`）只管游客/普通用户/Pro 三类身份，不管管理员。每个登记在 `featureCatalog.ts` 的页面都必须有经 `useVisibleFeatures().can(...)` 过滤的导航入口（电脑版+手机版），开发中的页面也一样——过滤后客户看不到、管理员看得到；不加入口会让管理员也找不到页面。详见 [docs/FEATURE_ACCESS.md](./docs/FEATURE_ACCESS.md)。
- **未经用户确认发布（release）的功能，不得出现在客户可见的位置**：顶部导航、页面内按钮/链接/快捷入口、首页卡片、文案里的引导都算。新功能页在 `featureCatalog.ts` 登记为 `IN_DEVELOPMENT`，由管理员在 `/admin/feature-access` 切换上线；页面内指向其他功能的链接同样要用 `useVisibleFeatures().can(...)` 过滤。功能做了一半、或用户没说要上线时，不要顺手加**未经权限过滤**的入口——先问。

## 界面多语言

- 英文版面向海外用户，语言由网址决定：中文无前缀，英文 `/en/...`（middleware 转发到同一页面，页面文件不挪目录）；中文为默认，英文缺键回退中文；开关是功能目录里的 `site-language-en`（开发中，仅管理员可见）。
- 站内链接用 `@/i18n/navigation` 的 `Link` 和 `useLocalePathname()`，不要直接用 `next/link` / `usePathname()`。
- auth 相关报错/提示文字改动或新增时，同步在 `src/i18n/serverMessages.ts` 写英文（有单测扫描）。英文均为 AI 初译 + 人工抽查。
- 海外用户只用邮箱注册：英文站（且英文对该访问者开放）注册可不填手机号，中文站仍必须填中国大陆手机号；规则在 `src/lib/auth/phonePolicy.ts`，接口用 `requestSignupChannel(req)` 判定，勿只看 cookie。
- 外壳（导航、登录、定价、首页）文案放 `src/i18n/messages/zh.json` / `en.json`，已翻译文件登记在 `src/i18n/messages.test.ts`，不得再写硬编码中文。
- 功能页用「中文原文即键」：`tr("中文")`（`useTr()` / `getServerTr()`），英文在 `src/i18n/text/en/*.json`；改中文文案要同步改英文字典，`textCoverage.test.ts` 检查已翻译模块无漏包裹、无缺英文。工具 `scripts/i18n/wrap-cjk.ts`。详见 [docs/I18N.md](./docs/I18N.md)。

## 用户管理

- `/admin/users` 为 P0–P2 后台入口；最高管理员、客服只读、会员运营、订单处理四种后台岗位使用不同权限，全部须密码加 TOTP。会员及积分手工调整、订单确认、批量标签与导出均需原因与审计。
- `/admin/users/analytics` 展示注册、验证、试用、付费、权益流失和标签分群；指标的精确定义与部署迁移见 [docs/ADMIN_USER_MANAGEMENT.md](./docs/ADMIN_USER_MANAGEMENT.md)。

## 仓库结构

```
finance-site/
├── src/app/              # 页面 + API Route Handlers
│   ├── macro/            # 宏观主功能（最大模块）
│   ├── markets/          # K 线
│   ├── equity/           # 美股行业（GICS）
│   ├── api/data/         # 宏观、K 线、目录 BFF
│   ├── api/equity/       # 行业、财报、经营简报 ingest
│   ├── api/auth/         # 登录注册
│   └── api/tools/        # 模板偏好等
├── src/components/       # Macro*、Candlestick*、图表叠加
├── src/lib/data/         # 数据层（K 线 providers、macro、目录）
├── src/lib/equity/       # GICS / 风格篮子 / 行业收益与财报
├── prisma/               # schema + migrations
├── scripts/              # 导入/ETL（tsx）；scripts/equity/*
├── .cursor/rules/        # 团队共享 Cursor 规则（必跟）
└── .github/              # PR 模板、CI
```

## 关键数据流

### 宏观

1. 浏览器 → `GET /api/data/macro?source=unified`（或 observations）
2. 服务端读 `FMP_API_KEY` / DB `mds` 观测表
3. `MacroSection` + `macroChartOption.ts` 渲染 ECharts

### K 线（美股，全部落库）

1. 浏览器 → `GET /api/data/klines?symbol=AAPL&interval=1d&adjust=forward|backward|none`
2. `yahooKlineProvider` → `equityPriceStore`：db-first 读 `mds.equity_daily_bar`，缺口回补 Yahoo；日/周线服务端按 `mds.equity_split` + 分红因子**精确复权**（`priceAdjustment.ts`），盘中 15m/1h/4h 实时取
3. `MarketsClient` / `StockChartWorkspace` 用 Lightweight Charts（客户端不再复权）
4. 符号联想 `GET /api/data/symbol-search` 走 SEC company_tickers（全美股）
5. 批量回填：`npm run equity:sync-prices`（详见 [docs/US_EQUITY_KLINE.md](./docs/US_EQUITY_KLINE.md)）

### 美股行业

1. `equity:seed-sp500` → Wikipedia 成分 + GICS → `mds.equity_security`
2. 浏览器 → `/equity/sectors`；收益 `GET /api/equity/sector-returns`（Yahoo Finance Sector ETF，可选 Tiingo）
3. 财报聚合 / 经营叙事见 [docs/US_EQUITY_SECTOR_ANALYSIS.md](./docs/US_EQUITY_SECTOR_ANALYSIS.md)
4. 个股三张报表：143 个标准化科目（利润表 51、资产负债表 71、现金流量表 21）的并集模板，按披露自动判定银行/保险/券商/REIT/一般企业格式，`equity_fundamental_snapshot.lines` JSONB + 原 13 个独立列；规则见 [docs/STOCK_FINANCIAL_STATEMENTS.md](./docs/STOCK_FINANCIAL_STATEMENTS.md)
5. 机构持仓（SEC Form 13F）：复用 `mds.institutional_holding`（增量 `put_call`）+ `institutional_manager`/`institutional_filing`/`sec_cusip_security`，快轨 `equity:sync-13f-featured` + 慢轨 `quant:sync-13f`，验收 `equity:verify-13f`；页面 `/equity/institutions`、`/equity/data` 5 项 `inst.*` 指标与 `13f:{cik}` 股票池、Research MCP 3 个只读工具均受 `equity-institutions`（默认 `IN_DEVELOPMENT`）门控，详见 [docs/US_EQUITY_13F_INSTITUTIONS.md](./docs/US_EQUITY_13F_INSTITUTIONS.md)

### 用户偏好

- 用户宏观模板 JSON → `UserMacroChartPrefs`
- 系统内置模板（全局）→ `SystemMacroChartPrefs`（admin 写入）
- API：`/api/tools/macro-chart-prefs`

### 功能页权限

- 四类用户：游客 / 普通用户 / Pro（付费或 7 天试用）/ 管理员（永远最高权限）；管理员在 `/admin/feature-access` 配置，落 `public.feature_access_policy` 单例
- **访问漏斗**：游客自首次访问起免费体验 7 天（cookie `finance_guest_started`，到期引导注册）→ 注册送 7 天 Pro 试用 → 试用结束后 Pro 专属功能引导付费升级
- 每页两种状态：**开发中**按游客/普通/Pro 三列控制可见；**已上线**所有人可见，只配「Pro 专属」（游客引导注册送试用、普通用户引导升级）
- 目录与判定：`src/lib/access/featureCatalog.ts`（纯函数，有单测）；游客计时 `src/lib/access/guestTrial.ts`；页面守卫 `<FeatureGate featureId>`；导航过滤 `useVisibleFeatures()`
- 只控制页面入口，页面内部的 Pro 权益仍走 `requireProUser`；新增功能页需同步登记，详见 [docs/FEATURE_ACCESS.md](./docs/FEATURE_ACCESS.md)

## 环境变量

复制 `.env.example` → `.env.local`（**勿提交**）。最少需要：

| 变量 | 用途 |
|------|------|
| `DATABASE_URL` | PostgreSQL |
| `FMP_API_KEY` | 宏观 unified / TTM PE |
| `APP_BASE_URL` | 邮件验证链接 |

可选：`FRED_API_KEY`、`IBKR_*`、`SMTP_*`、`WECHAT_OPEN_APPID`/`WECHAT_OPEN_SECRET`（微信扫码登录，`src/lib/auth/wechat.ts`）。详见 `.env.example` 注释。

## 按计划更新宏观数据（P0）

| 表 | 说明 |
|----|------|
| `mds.statistical_agency` | 各国统计机构 |
| `mds.data_source` | FRED / 世行等连接器 |
| `mds.data_subscription` | 序列更新计划 + `next_run_at` |
| `mds.fetch_run` | 拉取日志 |

```bash
npm run db:migrate          # 先应用 migration
npm run data:seed-p0        # 机构 + 10 条 FRED 试点
npm run data:sync-calendar  # 官方/TE 发布日历 → nextRunAt（中国国家统计局走官网年历）
npm run data:worker         # 跑到期订阅（需 FRED_API_KEY）
npm run data:verify-phase1  # Phase 1 自检（加 --fetch --db）
npm run data:seed-phase2    # Phase 2：FRED 扩展 + usov + BIS debtcap + WB 试点
npm run data:verify-phase2  # Phase 2 自检（加 --live --db）
npm run data:probe-sources         # 探测获取方式 → metadata.fetchAcquisition
npm run data:probe-sources -- --scope=overview   # 仅 overview/debtcap/fred
```

Phase 1 跑通步骤与 cron 示例见 [docs/DATA_SCHEDULER_PHASE1.md](./docs/DATA_SCHEDULER_PHASE1.md)。  
Phase 2 扩展订阅见 [docs/DATA_SCHEDULER_PHASE2.md](./docs/DATA_SCHEDULER_PHASE2.md)。  
Phase 3 管理端调度与 WB 全量见 [docs/DATA_SCHEDULER_PHASE3.md](./docs/DATA_SCHEDULER_PHASE3.md)。  
Phase 4 Overview 重导、滞后告警、日历映射见 [docs/DATA_SCHEDULER_PHASE4.md](./docs/DATA_SCHEDULER_PHASE4.md)。  
Phase 5 usov 补全、e-Stat、Slack 告警见 [docs/DATA_SCHEDULER_PHASE5.md](./docs/DATA_SCHEDULER_PHASE5.md)。

**发布包（Phase B）**：经济日历按官方发布包对齐，而非逐指标匹配。

```bash
npm run data:seed-release-packages   # 写入 mds.release_package + 成员链接
npm run data:sync-calendar           # 包级日历匹配 → fan-out nextRunAt
```

管理端 `GET /api/admin/data-scheduler/release-packages` 查看包状态；指标目录行显示「发布包」列。  
**新指标接入六步清单**见 [docs/DATA_SCHEDULER_ONBOARD.md](./docs/DATA_SCHEDULER_ONBOARD.md)。

**宏观目录树约束**：所有国家使用统一九大顶层主题，指标必须归入业务子层级，末端单组最多 48 条；规则与部署流程见 [docs/DATA_CATALOG_TAXONOMY.md](./docs/DATA_CATALOG_TAXONOMY.md)。新增指标不得只依赖管理端手动拖拽，需补全 metadata 并更新 `globalCatalogTaxonomy.ts`。
日历与发布包配置以 `src/lib/data/scheduler/releasePackageCatalog.ts` 为准（`teEventMap.ts` 中 `TE_CALENDAR_BY_FRED` 仅遗留 fallback）。中国国家统计局发布包必须从 [国家统计局本年发布日程](https://www.stats.gov.cn/sj/fbrc/bnxxfb/) 解析官方北京时间，不得回退为 TradingEconomics 日历；官网临时失败时保留已有未来时刻并低频重试。
统一 seed/verify：`npm run data:seed -- --catalog=cpi`、`npm run data:verify -- --catalog=phase1`；日历覆盖入库：`npm run data:import-calendar-overrides`。

**部署落库**：`npm run data:apply`（幂等编排：migrate + 全 catalog seed + 发布包 + 目录布局 + 日历 + 各域自检；读 registry，新维度自动纳入）。开发库是缓存不是事实来源，云端跑此命令即从 git 代码 + FRED 重建 DB，观测由 worker 自动回填。详见 [docs/DATA_DEPLOY_SYNC.md](./docs/DATA_DEPLOY_SYNC.md)。

Windows 计划任务建议：每小时 `data:sync-calendar`，每 5 分钟 `data:worker`。

## 常用命令

日本 e-Stat API 需服务端 `ESTAT_APP_ID`：`data:seed-jp-estat-cpi` / `data:sync-jp-estat-cpi` / `data:verify-jp-estat-cpi -- --db`；`data:seed-jp-estat-labor` / `data:sync-jp-estat-labor` / `data:verify-jp-estat-labor -- --db`；`data:seed-jp-estat-household` / `data:sync-jp-estat-household` / `data:verify-jp-estat-household -- --db`。CPI 使用 2025 基期官方接续指数；劳动力本批从 2018-01 开始，不能与更早人口基准数据硬拼；家计调查仅保存官方名义、未季调、每户月均金额，日文“实收入”不是实际收入指数。

日本厚生劳动省每月勤劳统计：`data:seed-jp-mhlw-monthly-labour` / `data:sync-jp-mhlw-monthly-labour` / `data:verify-jp-mhlw-monthly-labour -- --db`；走 e-Stat 官方长期时序 Excel，接入调查产业计、5人以上、就业形态计的2020基期工资/工时/常用雇用指数。旧 e-Stat 数据库表已停更，不得用于持续更新；长期表不与最新月速報硬拼。

日本内阁府机械订单：`data:seed-jp-esri-machinery-orders` / `data:sync-jp-esri-machinery-orders` / `data:verify-jp-esri-machinery-orders -- --db`；日本财务省外汇储备：`data:seed-jp-mof-reserves` / `data:sync-jp-mof-reserves` / `data:verify-jp-mof-reserves -- --db`；JNTO访日外客人数：`data:seed-jp-jnto-visitor-arrivals` / `data:sync-jp-jnto-visitor-arrivals` / `data:verify-jp-jnto-visitor-arrivals -- --db`。三域均按24小时探测官方滚动文件并完整回读历史以捕获修订；机械订单从2005-04现行口径开始，外汇储备不拼接2000-03以前旧标准，访日人数保留疫情期真实零值和低值。

**日本官方宏观数据（分批接入）**：`data:seed-jp-boj-macro` / `data:sync-jp-boj-macro` / `data:verify-jp-boj-macro -- --db`（BOJ API）；`data:seed-jp-meti-iip` / `data:sync-jp-meti-iip` / `data:verify-jp-meti-iip -- --db`（e-Stat公开METI历史Excel，无需key）；`data:seed-jp-esri-gdp` / `data:sync-jp-esri-gdp` / `data:verify-jp-esri-gdp -- --db`（ESRI季度GDP官方CSV）；`data:seed-japan-mof-jgb` / `data:sync-japan-mof-jgb` / `data:verify-japan-mof-jgb -- --db`（财务省15期限国债曲线，复用原jpov 2年/10年）。均注册统一seed/verify，配发布包和九主题目录；详细范围、修订口径与进度见 [JAPAN_DATA_ONBOARDING_PROGRESS.md](docs/research/JAPAN_DATA_ONBOARDING_PROGRESS.md)。GDP季调年率不得与旧jpov未折年季度金额拼接；BOJ短观2003Q4/2004Q1有官方口径断点；当前版本账本仅证明抓取时点可见，不是历史首发PIT。

日本后续月频域：`data:seed-jp-esri-consumer-confidence` / `data:sync-jp-esri-consumer-confidence` / `data:verify-jp-esri-consumer-confidence -- --db`；`data:seed-jp-cao-economy-watchers` / `data:sync-jp-cao-economy-watchers` / `data:verify-jp-cao-economy-watchers -- --db`；`data:seed-jp-boj-bop` / `data:sync-jp-boj-bop` / `data:verify-jp-boj-bop -- --db`；`data:seed-jp-meti-retail` / `data:sync-jp-meti-retail` / `data:verify-jp-meti-retail -- --db`。消费者信心和景气观察者使用全国季调指数；BOP只保存BOJ直接公布的净额；METI零售只保存名义未季调金额并保留2020/2025水准断点。当前均按发布包低频探测并完整回读历史以捕获修订。

```bash
npm install
npm run dev              # http://localhost:3000
npm run build            # 生产构建（先停 dev/start）
npm run start            # 生产运行
npm run lint
npm run db:migrate       # 应用他人 migration
npm run db:migrate:dev   # 本地改 schema 后生成 migration
npm run db:studio        # Prisma Studio
```

数据导入示例（需 DB 与 xlsx）：`npm run db:import-japan-overview-xlsx` 等，见 `package.json` 的 `db:*` 脚本。

**统一布局宏观 Excel**（列头 `国家:指标:子维度`）：见 [.cursor/prompts/macro-xlsx-import.md](./.cursor/prompts/macro-xlsx-import.md)。流程：`db:import-macro-xlsx --dry-run` → 加 preset → 正式导入 → `db:verify-macro-import`。

**TradingEconomics 指标页自动更新**（给定 URL，HTML 抓取 + 日历调度）：见 [.cursor/prompts/te-indicator-scrape.md](./.cursor/prompts/te-indicator-scrape.md)。ISM 制造业/服务业现以官网月报为主源：`data:seed-ism-te` / `data:seed-ism-svc-te` → `data:sync-ism-official` → `data:sync-calendar`（发布日跟 ISM 年历；TE 仅校对与失败兜底）；`data:verify-ism-official`（加 `--db`）。2026-09 起 ISM 官网报告页开始把所有月份 302 到 `ecommerce.ismworld.org/SSO/Login.aspx`（`isSsoRedirect` 已识别）——**`ismOfficialAdapter.ts` 的 `fetchIsmOfficialIncremental` 已经自动处理三级兜底**：官网失败 → 先试 PR Newswire 新闻稿（`src/lib/data/scheduler/ismOfficial/prNewswire/`，公开发布不受 SSO 墙影响，正文内嵌与官网相同的 AT A GLANCE/COMPARISON 表，分项覆盖比 TE 更全）→ 该分项配了 `teLabel` 时再退到 TE → 都失败才报 `error:"...（所有兜底均失败）"`。`ISM_OFFICIAL_MFG_SERIES`/`ISM_OFFICIAL_SVC_SERIES` 现在给全部分项都配了 `prNewswireLabel`，此前"该分项无 TE 兜底"的客户库存/新出口订单/进口（制造业）与供应商交货/库存/积压订单/新出口订单/进口/库存情绪（服务业）已随 PR Newswire 接入恢复更新。历史缺口回填：`data:backfill-ism-prnewswire`（翻页遍历 PR Newswire 新闻列表，按"覆盖最差仪器"的最新观测日 resume，`--max-pages`/`--no-resume`/`--fixture-list`/`--fixture-detail` 见脚本头注释）。

**新增宏观分析维度（拆维度 → 定指标 → 入库调度 → 建模板）**：走 Agent 流水线，见 [.cursor/prompts/macro-dimension-pipeline.md](./.cursor/prompts/macro-dimension-pipeline.md)；Spec 模板与已占用指标清单在 `docs/specs/`。
首个完成域「美国货币政策与金融条件」：`data:seed-monetary` / `data:verify-monetary`（加 `--db`）；新 FRED 指标目录归类 `data:sync-catalog-layout -- --keys=fred:<ID>,...`；文档 [docs/US_MONETARY_ANALYSIS.md](./docs/US_MONETARY_ANALYSIS.md)。
「美国消费与居民资产负债」：`data:seed-consumer-balance` / `data:verify-consumer-balance`（加 `--db`）；文档 [docs/US_CONSUMER_BALANCE_ANALYSIS.md](./docs/US_CONSUMER_BALANCE_ANALYSIS.md)。

「美国对外部门与美元」：`data:seed-external-dollar` / `data:verify-external-dollar`（加 `--db`）；文档 [docs/US_EXTERNAL_DOLLAR_ANALYSIS.md](./docs/US_EXTERNAL_DOLLAR_ANALYSIS.md)。

「美国货物贸易商品分项与伙伴国」：`data:seed-us-trade-detail` 建立 Census FT-900 End-Use 明细、选定伙伴国季调及全伙伴国未季调序列并写最新值；`data:sync-us-trade-detail` 完整回填与重读修订；`data:verify-us-trade-detail -- --db` 自检。归入「对外与汇率」的贸易商品/贸易伙伴叶组，复用 `us.census.international_trade` 发布包；详见 [docs/US_TRADE_DETAIL.md](./docs/US_TRADE_DETAIL.md)。

「美国国际收支」：`data:seed-us-balance-of-payments` / `data:verify-us-balance-of-payments -- --db`；BOP现行标准口径108条（本域 seed 107条、复用 `IEABC` 1条）按 `us.bea.international_transactions` 发布日历更新，IIP精选4条按 `us.bea.iip` 每168小时探测；文档 [docs/US_BALANCE_OF_PAYMENTS_ANALYSIS.md](./docs/US_BALANCE_OF_PAYMENTS_ANALYSIS.md)，Spec [docs/specs/us-balance-of-payments.spec.md](./docs/specs/us-balance-of-payments.spec.md)。
「美国制造业与库存周期」：`data:seed-industry-inventory` / `data:verify-industry-inventory`（加 `--db`）；文档 [docs/US_INDUSTRY_INVENTORY_ANALYSIS.md](./docs/US_INDUSTRY_INVENTORY_ANALYSIS.md)。

「中国国家统计局 PMI」：`data:seed-nbs-pmi` → `data:sync-nbs-pmi` / `data:verify-nbs-pmi`（加 `--db`）；制造业、非制造业及分项走新版国家数据 JSON 全历史 + 官方月报 Excel 首发，Spec [docs/specs/cn-nbs-pmi.spec.md](./docs/specs/cn-nbs-pmi.spec.md)。

「中国国家统计局 PPI」：`data:seed-nbs-ppi` → `data:sync-nbs-ppi` / `data:verify-nbs-ppi -- --db`；总项、生产/生活资料及 41 个工业门类走国家数据 JSON，全历史按基期分段回填；上年同月=100 指数同步保存同比，环比取上月=100。

「中国国家统计局规模以上工业增加值」：`data:seed-nbs-industrial` → `data:sync-nbs-industrial` / `data:verify-nbs-industrial -- --db`；总项、经济类型、三大门类与 41 个行业回填当月/累计同比，总项环比取月度发布稿（官方未发布分项环比）。

「中国国家统计局工业企业财务与产能利用率」：`data:seed-nbs-industrial-enterprise` → `data:sync-nbs-industrial-enterprise` / `data:verify-nbs-industrial-enterprise -- --db`；V1 接入利润/营收/产成品存货 headline 与工业/制造/采矿产能利用率，发布包 `cn.nbs.industrial-enterprise-finance` / `cn.nbs.industrial-capacity-utilization`，Spec [docs/specs/cn-industry-inventory.spec.md](./docs/specs/cn-industry-inventory.spec.md)。

「中国国家统计局 GDP」：`data:seed-nbs-gdp` → `data:sync-nbs-gdp` / `data:verify-nbs-gdp -- --db`；季度生产法名义值、实际同比、总项实际环比与三大需求贡献率，年度生产法与支出法名义值及实际同比；仅保留国家统计局公开口径，不推算分项环比。

「中国国家统计局人口」：`data:seed-nbs-population` → `data:sync-nbs-population` / `data:verify-nbs-population -- --db`；年末总人口/男女性/城乡村存量，出生率/死亡率/自然增长率，0–14/15–64/65+ 与抚养比，平均预期寿命；国家数据年度 UUID 接口，发布包 `cn.nbs.population`（168h probe）。官方连续公开的是出生/死亡率而非绝对人数，不推算出生/死亡人口。

「中国国家统计局主要产品产量」：`data:seed-nbs-product-output` → `data:sync-nbs-product-output` / `data:verify-nbs-product-output -- --db`；工业主要产品与能源主要产品**月度当期产量**、主要农产品**年度产量**；国家数据 UUID 接口。发布包 `cn.nbs.industrial-product-output`（对齐规模以上工业生产月报）、`cn.nbs.energy-product-output`（能源生产情况）、`cn.nbs.agriculture-product-output`（年频 168h probe）。国家数据无连续月度农产品实物产量；不入库同比副本、不推算环比。

「中国宏观经济 Overview」：两套四图模板覆盖 GDP 量价与需求贡献、PMI 新订单、工业/社零/固投、固投三大领域、两本账广义财政支出、CPI/PPI 与进出口；基建累计同比扩展既有 `nbs-fai` 发布稿解析，文档 [docs/CN_ECONOMY_OVERVIEW_ANALYSIS.md](./docs/CN_ECONOMY_OVERVIEW_ANALYSIS.md)，Spec [docs/specs/cn-economy-overview.spec.md](./docs/specs/cn-economy-overview.spec.md)。

「中国国家统计局固定资产投资」：`data:seed-nbs-fai` → `data:sync-nbs-fai` / `data:verify-nbs-fai -- --db`；月度累计同比及行业、资金、构成、注册类型分项，年度名义值/同比，月度发布稿总项季调环比；1 月免报，官方未发布的分项环比不推算。

「中国国家统计局房地产开发与70城住房价格」：`data:seed-nbs-realestate` → `data:sync-nbs-realestate` / `data:verify-nbs-realestate -- --db`；房地产开发、施工/新开工/竣工、销售、到位资金及待售面积从官方月报 Excel 表1回填累计/期末值和同比；70城新建、二手住宅的城市级环比/同比/年内平均指数从公开月报表1、表2回填。仅保存官方公布口径，不由累计数推算当月值或环比。

「中国财政部财政收支」：`data:seed-mof-fiscal` → `data:sync-mof-fiscal` / `data:verify-mof-fiscal -- --db`；一般公共预算、政府性基金的累计收入/支出及分项累计额、同比，历史来自国库司月报归档；季度、年度对应月末累计口径，不推算单月值或环比。

「中国财政第三、第四本账」：`data:seed-mof-budget-accounts` / `data:sync-mof-budget-accounts` / `data:verify-mof-budget-accounts -- --db --live --scheduler`；财政部全国财政决算的全国/中央/地方国资与社保原始年度金额，2018年起，不混预算数和月度累计；每168小时发现新年度并回读修订。原财政月报改为官方归档24小时探测，36个月修订窗口；详见 [docs/CN_GOVERNMENT_BUDGET_ACCOUNTS.md](./docs/CN_GOVERNMENT_BUDGET_ACCOUNTS.md)。

「中国人民银行货币与信用」：`data:seed-pbc-monetary` → `data:sync-pbc-monetary` / `data:verify-pbc-monetary -- --db`；月度 M0/M1/M2、人民币贷款/存款、分部门累计增量、社融存量/增量及分项、同业利率和 LPR，历史来自人民银行公开归档；仅保留公告直接披露的余额、同比、累计增量或利率，不推算环比。

「中国金融监管总局银行业监管统计」：`data:seed-nfra-banking` → `data:sync-nfra-banking` / `data:verify-nfra-banking -- --db`；官网统计信息栏目静态 JSON 发现 xls/xlsx，首批接入银行业月度总资产/负债及同比与商业银行季度主要监管指标，共 42 条；两类无固定发布日历，按 24 小时 `probe_interval` 探测，必须区分月表境内口径与季度商业银行法人汇总口径；文档 [docs/specs/cn-nfra-banking.spec.md](./docs/specs/cn-nfra-banking.spec.md)。

「中国外汇与国际收支」：`data:seed-safe-external` → `data:sync-safe-external` / `data:verify-safe-external -- --db`；外汇及黄金储备、银行结售汇、代客涉外收付款、国际收支、国际投资头寸和全口径外债的公开时间序列表；按原表月/季/年频保存，不推算未发布的同比或环比。

「中国外贸与外部部门」：`data:seed-mofcom-trade` → `data:sync-mofcom-trade` / `data:verify-mofcom-trade -- --db`；商务部公开接口转载海关总署货物贸易统计，回填全国进出口、贸易方式、主要国别地区的当月/累计美元值和官方同比；发布包触发日常增量更新，不由累计数倒推非官方值。分商品维度已于 2026-09 迁出（见下条），旧的「外贸：商品构成」894 条序列由 `data:drop-mofcom-composition -- --apply` 一次性下线。

「中国海关主要商品量值」：`data:seed-gacc-commodity` → `data:sync-gacc-commodity` / `data:verify-gacc-commodity -- --db`；抓海关总署英文站统计月报表(13)/(14)（= 中文月报表13/表14 出口/进口主要商品量值表）的静态 HTML，进出口各 25 个重点商品 × 当月数量/当月金额/当月单价共 150 条序列，回填自 2020-01（源站 2018–2019 是另一套商品名录，不可对齐）。中文站 www.customs.gov.cn 与 stats.customs.gov.cn 挂瑞数动态防护恒返回 412，只能走英文站；该站仅有 HTTP，勿改 https。

「中国国家统计局 CPI」：`data:seed-nbs-cpi` → `data:sync-nbs-cpi` / `data:verify-nbs-cpi`（加 `--db`）；全国总项、核心项及八大类的指数、同比、环比走国家数据 UUID 接口全历史 + 官方月报 Excel 首发。

「CBOE VIX9D / VVIX」：`data:seed-cboe-vix9d-vvix` → `data:sync-cboe-vix9d-vvix` / `data:verify-cboe-vix9d-vvix`（加 `--db`）；9 日波动率与 VIX 之 VIX 走 CBOE 官方结构化 CSV 全历史（`cdn.cboe.com/api/global/us_indices/daily_prices/`），非 FRED 序列（已核实），日频 `probe_interval` 探测。

「NY Fed 全球供应链压力指数（GSCPI）」：`data:seed-nyfed-gscpi` → `data:sync-nyfed-gscpi` / `data:verify-nyfed-gscpi`（加 `--db`）；运输成本+制造业指标 PCA 合成的供应链压力标准化指数，走纽约联储官方 `gscpi_data.xlsx` 月度全历史（1998-01 起），非 FRED 序列（已核实），月频 `probe_interval`（72h）探测；归入「国民经济」目录。

「CPI 分项高频代理」（2026-09 为 CPI 分项 nowcast 补齐的底层数据，共 9 条）：① BLS CPI 四条并入 `data:seed-cpi` / 发布包 `us.bls.cpi`：机票 `CUSR0000SETG01`、外宿 `CUSR0000SEHB`、未季调汽油 `CUUR0000SETB01`、未季调核心 `CPILFENS`（`us.bls.cpi` 成员改为按 seed 行 `sourceUpdateNote==="BLS CPI 月报"` 判定，不再用 ID 前缀白名单）；② EIA 能源价格经 FRED：`data:seed-eia-energy-prices` / `data:verify-eia-energy-prices -- --db`，周度零售汽油 `GASREGW`（包 `us.eia.gasoline_diesel`，12h）、亨利港 `DHHNGSP`（包 `us.eia.natural_gas_spot`）、航油 `DJFUELUSGULF` 与取暖油 `DHOILNYH`（并入 `us.eia.spot_prices`，日频 6h），归「通胀与价格 > 通胀预期与能源」；EIA 现货早年本身稀疏（1998–2006 每年仅数十个报价日），不是漏抓；③ Zillow 观测租金指数：`data:seed-zillow-zori` → `data:sync-zillow-zori` / `data:verify-zillow-zori -- --db`，Zillow Research 公开 CSV（`files.zillowstatic.com`，免费公开使用须署名；zillow.com 网页有人机验证，不访问不绕过）取全美平滑季调行，2015-01 起，包 `us.zillow.zori`（probe 72h，每月中旬整表重发并修订历史），归「地产与建筑 > 房价与可负担性」。

「美伊油价与柴油短缺监测」数据底座：Brent/纽约港 ULSD/纽约港常规汽油代理/全美公路 ULSD 零售价随 `data:seed-eia-energy-prices` 接入；BTS 货运 TSI 与卡车货运量随 `data:seed-cass-freight-index` 接入。EIA WPSR 的馏分油总库存、0–15 ppm ULSD 库存、Product Supplied、炼厂利用率和 SPR 走官方完整历史 XLS：`data:seed -- --catalog=eia-wpsr` → `data:sync-eia-wpsr` / `data:verify -- --catalog=eia-wpsr`，发布包 `us.eia.weekly_petroleum_status`，12h probe，归「通胀与价格 > 通胀预期与能源」。ULSD 裂解价差和 4 周均值仅在“原油与柴油短缺监测”模板层计算，不入库；详见 [docs/US_OIL_DIESEL_MONITOR.md](./docs/US_OIL_DIESEL_MONITOR.md)。
「指标预测 · 美国 CPI」：顶栏「指标预测」→ `/forecast/us-cpi`（功能页 `forecast-us-cpi`，`/api/forecast/us-cpi`）；18 个 CPI 分项各用高频代理滚动回归、按 BLS 相对权重加总，页面同时展示 2018 年以来逐月样本外回测。代码 `src/lib/forecast/usCpi/`（纯函数模型有单测），只读既有宏观库序列，页面进程内缓存 30 分钟；独立 cron 在正式发布前一日通过 `npm run db:cpi-forecast-snapshot` 保存当时的分项预测；目标月要等全部 CPI 输入到齐才推进；高频数据按当月已观测天数取数，回测与 80% 区间按同一截止日校准（月末到公布前用全月）。**每年 1 月**在 `relativeImportance.ts` 追加 BLS 新一年相对权重。分项代理、权重和估计方法只在管理员的服务端渲染，页面与 API 对其他用户调用 `toPublicUsCpiPayload`。详见 [docs/research/US_CPI_NOWCAST.md](./docs/research/US_CPI_NOWCAST.md)。
「指标预测 · 美国非农」：`/forecast/us-nfp`（功能页 `forecast-us-nfp`，`/api/forecast/us-nfp`）；预测非农新增就业**首发值**：近 12 个月非农实时均值 + 参考周初请相对过去一年水平（验证期 2006–2015 从 48 组候选选定），按「今天在目标月第几天」同口径真实时点回测，初请每周四入库后自动更新。代码 `src/lib/forecast/usNfp/`；非农/ADP 历次版本读统一版本账本，`data:seed-forecast-vintages` 与 GDP 桥接指标一起自 1991 年回填 ALFRED（幂等、随 `data:apply`），`data:verify-forecast-vintages -- --db` 自检。特征、贡献和估计方法只发给管理员（`toPublicUsNfpPayload`）。第三方对照：ADP（`fred:ADPMNUSNERSA` 并入 `seed-labor`，发布包 `us.adp.ner`）与费城联储 SPF（服务端读取不入库）。一致预期/Kalshi/Revelio/Indeed 均因条款不可用，详见 [docs/research/US_NFP_NOWCAST.md](./docs/research/US_NFP_NOWCAST.md)。
「指标预测 · 美国 GDP Now」：`/forecast/us-gdp`（功能页 `forecast-us-gdp`，`/api/forecast/us-gdp`）；预测实际 GDP 季度环比折年率**首发值**。10 条桥接方程（8 个单指标 + 2 条支出法组合）滚动 40 季 OLS，按过去 8 季样本外误差逆 MSE 加权；季内缺月用近 5 年月度变化外推。验证期 2000–2011 选定，2012 年起为测试期。真实时点回测读统一版本账本（`GDPC1`/`GDP` 与 INDPRO、PCEC96、RSAFS、HOUST、NEWORDER、BOPGSTB、BUSINV；ISM 两个 PMI 非 FRED，按发布滞后取当时可见值）。亚特兰大联储 GDPNow 经 FRED 读历次版本，只作对照、不入库。方程、系数和输入只发给管理员（`toPublicUsGdpPayload`）。页面进程内缓存 30 分钟；GDP 在正式发布前一日通过 `npm run db:forecast-snapshot` 保存预测；非农沿用负责首发对账的 worker 冻结快照。详见 [docs/research/US_GDP_NOWCAST.md](./docs/research/US_GDP_NOWCAST.md)。
「Manheim 二手车批发价指数」：从 Cox Automotive 正式月报的公开 XLSX 自动获取完整历史和月度增量；`MANHEIM_MUVVI_FILE` 仅在空库首次 seed 时作为可选 Wind 历史回填，月中检查点不入库。`data:seed-manheim-muvvi` / `data:sync-manheim-muvvi` / `data:verify-manheim-muvvi -- --db`；目录「通胀与价格 > 二手车批发价格」，发布包 `us.cox.manheim_muvvi`，详见 [docs/US_MANHEIM_MUVVI.md](./docs/US_MANHEIM_MUVVI.md)。克利夫兰联储 inflation nowcast 是第三方模型输出、逐日改写，也不作宏观序列入库。

「TSA 安检口日度旅客通过人数」：`data:seed-tsa-passenger-volumes` → `data:sync-tsa-passenger-volumes` / `data:verify-tsa-passenger-volumes -- --db`；`tsa.gov/travel/passenger-volumes` 当年滚动窗口 + `/travel/passenger-volumes/{year}` 年度归档（2019 起，页面本身无更早归档，回填深度上限即此），非 FRED 序列，日频 `probe_interval` 探测。

「AAR 美国铁路周度装车量/多式联运量」：**已移除（2026-09-21）**。aar.org 对机房 IP 下发人机验证（403 challenge），属反爬、不绕过，上线以来零观测；改用 BTS 月度 `fred:RAILFRTCARLOADSD11` / `fred:RAILFRTINTERMODALD11`（汇总自 AAR 周报，季调，2000 年起，滞后约 2 个月），并入 `cass-freight-index` seed，发布包 `us.bts.rail_freight`。

「Cass 货运指数（Shipments/Expenditures）」：`data:seed-cass-freight-index` / `data:verify-cass-freight-index -- --db`；Cass Information Systems 编制、原生落在 FRED（`FRGSHPUSM649NCIS`/`FRGEXPUSM649NCIS`，Release「Cass Freight Index Report」rid=280，历史起 2016-01），走常规 FRED_API 接入，无需抓取；两条序列同源同批发布，月频 `probe_interval`（72 小时）探测，见 `us.cass.freight_index` 发布包。同一 seed 还管 BTS 铁路货运两条；四条都在 `FRED_US_ITEMS` 里、显式归「国民经济 > 物流与出行」。

「海外PMI（中国制造业/服务业/综合 PMI 民间口径 + 欧元区综合 PMI）」：`data:seed-caixin-pmi-te` / `data:seed-caixin-services-pmi-te` / `data:seed-caixin-composite-pmi-te` / `data:seed-euro-composite-pmi-te` → 对应 `data:sync-*-te` → `data:sync-calendar` / `data:verify-caixin-pmi` / `data:verify-caixin-services-pmi` / `data:verify-caixin-composite-pmi` / `data:verify-euro-composite-pmi`（加 `--db`）；S&P Global 编制（中国序列 TE 页现冠名 RatingDog，2025 年前为 Caixin/财新；FRED 均无镜像，已核实），走 TE 指标页叙述段抓取（页面无 `#calendar`/历史表），归入美国「对外与汇率 · 海外PMI」（比照 CFTC COT 惯例，用于美股外需传导分析），历史仅自接入起累积；发布包 `cn.spglobal.manufacturing-pmi` / `cn.spglobal.services-pmi` / `cn.spglobal.composite-pmi`。

「美国非金融企业公司债存量/净发行（Z.1）」：`data:seed-corporate-bond-financing` → `data:sync-catalog`（常规 FRED_API，走标准调度）/ `data:verify-corporate-bond-financing`（加 `--db`）；`CBLBSNNCB`（存量 Level）+`NCBCBLQ027S`（净发行 Transactions，折年率）两条美联储 Z.1 资金流量表原生 FRED 序列，同一 Release，季度 `probe_interval`（168h）探测；SIFMA 官网"总发债规模"统计需填 HubSpot 表单下载（注册墙），按合规规则拒绝抓取，改用更权威的央行一手数据替代，归入「利率与信用市场 · 公司债市场」。

「FINRA 客户融资余额统计（NYSE 融资余额/杠杆率）」：`data:seed-finra-margin-debt` → `data:sync-finra-margin-debt` / `data:verify-finra-margin-debt`（加 `--db`）；FINRA 官网仅发布一份 `margin-statistics.xlsx`（Rule 4521(d) 会员行月度申报汇总，明确"不提供数据接口"），一次抓取拆出三条分项：Debit Balances（融资余额，即"股市杠杆率"最常引用口径，1997-01 起）、Free Credit Balances in Cash Accounts（现金账户闲置资金，1997-01 起）、Free Credit Balances in Securities Margin Accounts（保证金账户闲置资金，仅 2010-02 起有该分项，规则生效前无此统计），三者共享同一份源文件（client 内 60s 缓存避免重复请求），月频 `probe_interval`（72h）探测，归入「利率与信用市场 · 市场情绪」（与 CBOE VIX9D/VVIX 同组）。

「美股 IPO 月度统计（Ritter）」：`data:seed-ritter-ipo` → `data:sync-ritter-ipo` / `data:verify-ritter-ipo`（加 `--db`）；佛罗里达大学 Jay Ritter 的 `IPOALL.xlsx`（学术界标准公开数据集，FRED 对 IPO 零覆盖已核实，SDC/Dealogic 均付费），一次抓取拆出四条月频分项：首日平均涨幅（1960-01 起 761 点）、发行家数毛口径（1960-01 起 792 点，含 SPAC/直接上市/仙股/单位/封闭式基金）、发行家数净口径（1975-01 起 612 点，剔除上述）、定价高于申报区间中值占比（1980-01 起 534 点）。另接入同文件的 SPAC 两列：SPAC 发行家数（2020-01 起 72 点）、SPAC 首日平均涨幅（69 点，**源用小数记录、入库乘 100 统一为 %**，见 `scaleBy`）。共 6 条，归入「利率与信用市场 · 市场情绪」（与 CBOE VIX9D、FINRA 融资余额同组，同属风险偏好指标）。

⚠ 三个坑（都在 `ritterIpo/catalog.ts` 顶部注释里写全了）：①**源文件没有表头行**，列含义只写在末尾脚注，解析器靠「col0 是 1..12 月份 + col1 是可信年份」锚定数据行；②**年份是两位数**，60–99→19xx、0–59→20xx，另有 [1960, 次年] 兜底，源跨到 2060 会报错而非静默取错；③**四列起始年份各不相同且用字符串哨兵占位**（`"see 1975"`/`"see 1980"`/`"."`/`"na"`），必须逐列独立判断，已知哨兵静默跳过、未知文字计入 `skippedInvalid` 以便发现源改版。
⚠ 还有两列**已被源方弃更**：proceeds-weighted return、avg money left on the table、avg proceeds（col7/8/9，仅 2020-01→2023-02），**故意不接入**——挂上调度就是永不更新的僵尸序列。理由与判据写在 `ritterIpo/catalog.ts` 陷阱 5。
⚠ 这是**年度更新**的研究数据集（上一年数据次年 1 月补齐），"最新观测落后 9–14 个月"是正常状态，verify 的过期阈值因此放到 24 个月；它解决历史统计，不解决当期 IPO 跟踪。

**当期 IPO 跟踪的源调研结论（2026-09 实测，勿重复踩）：**
- **Nasdaq IPO API** — 数据最好（免费 JSON、回溯到 2000-01、含发行价/股数/募资额），但除 robots.txt 全站 Disallow 外，**服务条款明文禁止**："Not access or use the Service, or any process, whether automated or manual, to capture data or content from the Service"，并点名 scraping/data mining，且授权仅限 "personal, non-commercial use"。本项目是商业产品，**不可用**，勿再提。
- **SEC EDGAR** — 合规且权威，但没有"一个表单就等于一次 IPO"的干净信号：①`424B4` 包含增发与转售（实测 WeShop 2026-09-03 那份就是转售而非 IPO），直接计数会严重高估；②`8-A12B` 是交易所注册，实测 2026-07/08 为 136/169 件，而 Ritter 毛口径才约 30/月，**超计约 5 倍**（ETF、信托、封闭式基金、老公司发新证券类别都会报），需按 SIC/是否新注册人/有无并发 S-1·F-1 过滤。
- **EDGAR 结构化募资额确实存在**：S-1/F-1 的 Exhibit 107（`ex107_htm.xml`，ffd 命名空间 XBRL）直接给 `ffd:MaxAggtOfferingPric`、`ffd:AmtSctiesRegd`、`ffd:MaxOfferingPricPerScty`，**无需解析自由文本**。但那是**登记金额而非实际募资额**，且实测 0/12 份 424B4 带费用附件——最终定价只以散文形式存在于招股书封面。
- 做这条路时 Ritter 的月度家数可当**校准基准**验证过滤规则。FMP 的 `/ipos-calendar` 等端点在当前订阅下返回 `Restricted Endpoint`。

「内部人交易 Tier B 全市场底座（SEC DERA）」：`equity:sync-dera-insider` → `equity:verify-dera-insider`（加 `--full` 查季度连续性）；灌 SEC 经济与风险分析司（DERA）发布的 `insider-transactions-data-sets` 季度包，2006q1 起每季一个 zip（~14MB），落 `mds.dera_insider_{filing,transaction,owner}` 三表。实测全量 **81 季 / 721 万笔交易 / 24,011 个 ticker / 73 分钟**；日常增量用 `--latest`（回看最近 2 季，覆盖出版滞后与事后更正），`--cache-dir=.data/dera` 缓存 zip 避免重复下载。

**与 Tier A（`mds.insider_transaction` + 持股监控页）的边界**——两者并存互不覆盖，**不要把 Tier B 当 Tier A 用**：Tier A 是逐份 Form 4 XML 的证据级事实（含原文、SHA-256、脚注、共同申报人与人工裁定），支撑 `/equity/ownership`，成本高只覆盖重点池；Tier B 是 SEC 预解析的表格，**没有原始 XML 与脚注原文**，只能做总量统计、横截面与任意公司的历史查询，不能用于需要人工裁定的场景。全市场底座走 Tier B 是因为逐份抓 XML 要几千万次请求（627 只就跑了 3 天），DERA 只要 81 次。

**Tier A 的两类坑（2026-09 实测，均已处理，勿重走）**：

1. **「发行人非本公司」不是失败**。持股超 10% 的机构须以申报人身份为被投公司提交 Form 4，这些申报同时索引在申报人自己的 CIK 下，按 CIK 拉取必然连带取到。拒绝它们是对的，但曾计入 `coverage.failed`，而 `complete` 的判据含 `failed===0`，导致 BAC/GS/BX/C/BEN 等 162 只**永远无法 complete**，进而让 `ownershipEngine` 的 `supplyRatio90`/`sellingAdv30` 恒为 null、页面显示「覆盖不完整」——而数据其实是全的。现由 `ForeignIssuerFilingError` 归入 `coverage.skipped`。实例：BAC `0000070858-06-000161` 的发行人是 ONEIDA LTD。全量回填中这类占失败总数 90.9%。

2. **日期可能带 XSD 时区后缀**。`xs:date` 允许可选时区，高盛的申报代理输出 `2012-07-27-04:00`，而下游按严格 `YYYY-MM-DD` 校验，整份申报被丢弃（GS 418 份、DG 16 份）。`parseForm4Xml` 已归一化；不匹配完整「日期+时区」形状的值原样返回，畸形日期仍会被下游拒绝。

⚠ **申报人打错的年份只在读取端设界，不要在摄入端修**：有把年份首位打错的（`2025`→`0025`、`2015`→`0015`）。落库刻意保持「一行不合格即整份拒收」的严格语义，而这类坏行分散在原本正常的申报里——按行剔除会连带丢掉同申报的合法行（实测剔 9 行错的要丢约 13 行对的，净亏）。故 `ownershipMonitor.ts` 用 `TRANSACTION_DATE_FLOOR`（1990-01-01）在查询处设下界：全库最早合法交易日是 1994-06-01，1990 年前只有那 5 行首位打错的，界限干净；未来方向的同类错误（2028、2031）已被既有的 `transactionDate<=asOf` 挡住。新增读取路径若要按日期聚合或取 min/max，须同样设界。

⚠ **源端坑（均已实测，解析器已处理）**：①日期是 `DD-MON-YYYY` 不是 ISO；②`AFF10B5ONE` 同列混用 `'0'/'1'/'false'/''` 四种编码；③**各季度列集不同**——`AFF10B5ONE` 自 **2023q1** 起才有（2022q4 及更早整列不存在），故必须按列名而非列位取值、缺失写 null 而非 false，**2023 年之前算不出 10b5-1 占比，跨这条线的时间序列会出现假跳变**；④`RPTOWNER_RELATIONSHIP` 是逗号拼接多值；⑤无 ticker 的发行人写字面量 `NONE` 而不是空串。

⚠ **申报人填错必须靠 `anomaly` 列拦掉**（源保真、只打标不改值，**做金额汇总时必须 `where anomaly is null`**）：实测全量 33,850 笔（0.469%）——`no_ticker` 31,589、`date_after_filed` 1,664（交易日晚于申报日，多为年份手误）、`price_impossible` 542（单价 >$100 万；阈值取此是因 BRK.A 约 $70 万是真实价，不能误杀）、`date_impossible` 55（早于 1934-06-06 证券交易法生效，实测是"世纪打错"：申报日恰为交易日 100 年后）。不加过滤时单条错价即可把全市场月度买入额算成 48 亿亿美元。

⚠ **金额类汇总必须加 `price_check='verified'`**：SEC 原样发布申报人填写的价格，量级错位（×10³/×10⁶）不罕见且不限于冷门票（LLY 2023-08-28 报 `554101`，当日真实约 $554）。实测排除 anomaly 后仍有约 0.022% 的行贡献了 **99.92%** 的金额，不过滤时任何 sum 都只是在读这批错行。`equity:check-dera-prices` 用 `mds.equity_daily_bar` 的实际股价逐笔交叉校验，偏离达 10 倍判 outlier，覆盖率受日线宇宙限制（生产 1,146 只，P/S 交易约 22.6%）。

⚠⚠ **做这类校验时必须先还原复权口径**：`equity_daily_bar` 存的是**向今天复权后**的价格，Form 4 申报的是**当日真实成交价**。不乘上交易日之后的累计拆股比例直接比，会把所有拆股前的交易全部误判——实测误判率 14.3%（AAPL 2020-08-25 申报 499.42 会被拿去和复权后的 124.81 比，差的正是那次 4:1 拆股），还原后降到 0.26%。`check-dera-prices.ts` 已用 `mds.equity_split` 处理，改动时勿去掉这一步。

⚠ 只校验 P/S。`M` 的价是行权价、`A` 是授予价，与市价没有可比性，一并校验会把正常期权行权全部误判，故其余交易码保持 `price_check=null`。

⚠ **查询必须按 `transaction_code` 过滤**：实测 `A`(授予)+`F`(代扣税)+`M`(行权) 合计约六成，全是薪酬机制的机械产物、不含主观判断；有预测力的是 `P`(公开市场买入)/`S`(卖出)，全量比例为 845,038 : 2,610,603。直接算"内部人净买卖"而不筛代码，得到的是薪酬噪音不是信号。

## 模块分工建议（3–5 人）

| 模块 | 主要路径 | 分支前缀示例 |
|------|----------|----------------|
| 宏观 UI/模板 | `src/app/macro/`, `Macro*.tsx` | `feature/macro-*` |
| 美股 K 线 | `src/app/markets/`, `src/lib/data/providers/`, `src/lib/equity/{yahooChart,priceAdjustment,equityPriceStore}` | `feature/markets-*` |
| 认证/管理 | `src/app/auth/`, `api/auth/` | `feature/auth-*` |
| 数据/DB | `prisma/`, `scripts/` | `feature/db-*` |
| 工具页 | `src/app/tools/` | `feature/tools-*` |

**同一时间仅一人** 提交 `prisma/migrations/*` 变更。

## 个股经营里程碑（Skill）

用户可用自己的 AI 按 [`.cursor/skills/company-milestone-ingest/`](.cursor/skills/company-milestone-ingest/) 搜集单票经营里程碑或跨资产专题事件。模板整包：`/templates/company-milestone/company-milestone-pack.zip`（改文件后 `npm run pack:company-milestone`）。在 **行情页** `/markets` 底部展开「事件筛选器」→「导入本地事件」：默认按文件设置范围；`query.importTarget: "all-assets"` 可不绑定 ticker，一次导入后在本机当前账号的全部资产主图与事件栏显示，旧文件仍只保存到当前标的。`assets` 是事实关联标签，不是本地显示白名单；本地专题可引用财报催化，但不得自动写入共享库。Admin 共享入库仍按 SEC 对账与去重规则执行；本地优先于共享库与 SEC。亦可 CLI：

```bash
npm run events:validate-ingest -- <file.json>
npm run events:import-ingest -- <file.json>
```

「美国周度融资余额」：`data:seed-us-financing` / `data:sync-us-financing` / `data:verify-us-financing -- --db --live`；仅新增4条FRED商业票据官方周余额，1发布包每168小时更新，24个月修订回读；本批不新增日频发行、逐笔、期限桶或DTS订阅。余额变化走指标运算。定义与验收见 [docs/specs/us-official-high-frequency-financing.spec.md](./docs/specs/us-official-high-frequency-financing.spec.md)。

## 数据底层复用原则（强制）

所有新功能必须遵守 [数据底层复用与单一事实源设计原则](./docs/DATA_FOUNDATION_REUSE_PRINCIPLES.md)：先复用已有 Source Adapter、scheduler、canonical fact store、统一 writer 和查询/计算服务，再考虑新增底层。不得为宏观、量化、美股行业或单个页面另建同源抓取器、同义事实表、复权/as-of/Regime/因子算法。确需新增表或底层能力时，设计文档必须先说明它表达的新事实、与现有底层的主从关系、上游血缘和重建方式。

## 宏观数据库约束（强制）

宏观数据库（`mds.Instrument` / `MacroObservation`）**只存标准基础数据**：每条指标必须有明确的一手来源（官方机构、已授权数据商或公开许可数据集）和稳定的自动更新方式（`DataSubscription` + 发布包）。

- **二次指标一律不入库**：利差/比值（A−B、A/B）、环比/同比/差分、移动平均、单位换算、多序列合计、占比、模型输出等，统一在「指标运算」中实现——模板 `derivedCalcs`（二元运算，可链式、可 `scale`）或 `seriesCalcConfig`（`fred:X::yoy`、`mds:X::diff` 等单序列变换）。
- 禁止新增库内复合/变换：`usovCompositeFred` / `fiscalCompositeFred` / `fiscalTreasuryComposite` 保持为空，`fredTransform` 恒为 none，不写 xlsx 派生列或 `metadata.derivation`，不把统计汇总结果写成宏观序列。
- 源端本身发布的比率/增速（官方公布的同比、不良率、PMI 等）属于基础数据，可以入库；单位规整（如分数 ×100、盎司→吨）只在 parser 内做一次，不另存换算序列。
- 无合规来源（条款禁止抓取、需授权而未购买、需绕过访问控制）的指标不入库，宁缺勿滥。
- 已退役指标登记在 `src/lib/data/retiredIndicators.ts`，由 `data:seed -- --catalog=retired-indicators` 随部署幂等清理并把模板引用替换为标准指标/指标运算；`data:verify -- --catalog=retired-indicators` 断言库内无复合订阅与派生标记。

美国居民消费压力十项核心输入：`data:seed-consumer-pressure` / `data:sync-consumer-pressure` / `data:verify-consumer-pressure`；三条家庭流动性资产分项、费城联储信用卡使用率百分位及纽约联储余额/额度/逾期，详见 [docs/US_CONSUMER_PRESSURE_DATA.md](./docs/US_CONSUMER_PRESSURE_DATA.md)。流动性资产合计和总余额/总额度走图表运算；纽约联储新转入逾期为官方四季滚动合计，不当作单季值。新适配器部署前用 `--stage-nyfed` 登记、`--backfill-staged` 回填，不提前启用生产订阅。

## 系统模板（强制）

宏观页的系统模板**只有一份：HK 生产库 `SystemMacroChartPrefs`，只能由 admin 在线上界面（gekkotech.cn/macro 模板库）编辑**。所有人（含未登录访客）读的都是这一份。

- 代码里的 `BUILTIN_*_TEMPLATE` / `*Layout.ts` 只是库里缺失时的兜底；37 个内置模板已全部在库里有 admin 版本（2026-09-22 固化），**改代码不会改变线上模板，也不要靠改代码来改模板**。新增的内置模板上线后同样要由 admin 保存一次进库。
- 写入路径：admin 界面（`/api/tools/macro-chart-prefs` PUT，系统部分仅 admin）；`data:seed -- --catalog=retired-indicators` 会自动把库内模板里的退役键替换成标准键（维护这唯一一份，不算第二份）。
- `data/system-macro-chart-prefs.json` 是**镜像**：GitHub Action `sync-system-templates` 每天从 HK 导出并自动提交（不触发部署）。本机提交前先 `git pull`。部署**不会**导入快照。
- `npm run data:import-system-macro-chart-prefs` 会整行覆盖库；若库在快照导出（`.meta.json` 的 `dbUpdatedAt`）之后又被改过会拒绝，除非 `--force`——不要对生产用旧快照 `--force`。
- 改模板前先在 HK 备份：`select prefs from public."SystemMacroChartPrefs" where id='default'` 导出到 `/root/deploy-bak/`。

## AI 工作检查清单

完成任务前确认：

- [ ] 只改了任务相关文件
- [ ] 未提交 `.env.local` 或密钥
- [ ] `useSearchParams` 页面有 `Suspense`
- [ ] 浏览器端 ID 用 `src/lib/randomId.ts`
- [ ] 本地 `npm run build` 通过（或说明为何 CI 会通过）
- [ ] 若改 schema：PR 中写明 `npm run db:migrate` 步骤
- [ ] 若新增服务器运行时要读的顶层目录/文件：已加进 `scripts/deploy-pack.mjs` 打包列表
- [ ] 新功能已列出底层复用项；未新增平行 adapter、事实表、writer 或重复计算链
- [ ] 新增宏观指标是有明确来源 + 稳定更新方式的标准基础数据；二次指标走指标运算，未入库复合/派生序列
- [ ] 客户侧文案/公开 API 未暴露数据商管线、内部 docs、表名或密钥暗示（见 `.cursor/rules/commercial-ui-disclosure.mdc`）
- [ ] 没有为用户未确认发布的功能新增客户可见入口（导航、页内按钮/链接、快捷入口）；新功能页默认 `IN_DEVELOPMENT`
- [ ] 新功能页已加经 `can()` 过滤的导航入口（电脑版+手机版），管理员能从导航进入

## 观测性与安全（摘要）

- 探活：`GET /api/health`（DB `SELECT 1`，响应含 `x-request-id`）
- 请求关联：`src/middleware.ts` 为页面/API 注入 `x-request-id`；错误上报写入 `metadata.requestId`
- 写操作同源：`requireSameOrigin`（`src/lib/http/sameOrigin.ts`）用于 auth/tools 变更接口；billing 仍用 `requirePaymentOrigin`
- 管理端鉴权统一走 `@/lib/auth/requireAdmin`（`eventAuth.requireAdmin` 仅作兼容包装）
- 已移除开放式 `proxy-example`；设计预览页生产默认仅管理员（`ALLOW_DESIGN_PREVIEWS=1` 可临时放开）

## 禁区

- 不要删除或重写已合并的 migration
- 不要把 API Key 写进客户端或提交到 Git
- 不要在未协调时大改 `MacroSection.tsx` 整体结构
- 生产部署密钥不要写进仓库（用服务器 `.env.local` 或 GitHub Secrets）
- 不要重新引入开放式上游代理 Route Handler（SSRF）

## Cursor Cloud specific instructions

- 云端 Agent 用 SSH 隧道连香港 Postgres（`8.218.16.70`，本地 `127.0.0.1:15432`），**不要**把生产 `DATABASE_URL` 直连公网 5432。
- 环境 Secrets：`HK_SSH_USER`、`HK_SSH_PRIVATE_KEY`（OpenSSH 私钥；若面板把换行压成空格，install/start 会自动还原）、`FMP_API_KEY`、`ADMIN_PASSWORD`、`ADMIN_MFA_ENCRYPTION_KEY` 等。`DATABASE_URL` 可不配——install 经 SSH 读香港 `/opt/finance-site/.env.local` 并改写到隧道端口。
- 开机脚本：`bash /home/ubuntu/.cursor/finance-cloud/install.sh` / `exec bash /home/ubuntu/.cursor/finance-cloud/start.sh`（仓库镜像：`scripts/cloud-agent-*.sh`）。install **不会**自动对香港库跑 `prisma migrate`；需要时在对话里显式执行。
- 开发可写香港库（seed/verify/SQL/migrate）须用户在任务中授权；代码发布仍走 GitHub Actions，不要在香港机 `git pull` 改业务代码。

## 生产部署（阿里云 / GitHub Actions）

**代码不走服务器 `git pull`**。`main` push 触发 `.github/workflows/deploy.yml`：

1. GitHub Actions：`npm ci` → `npm run build` → `node scripts/deploy-pack.mjs` → 应用包 `deploy.tar.gz`（不含 `.next/cache`、不含 `node_modules`）
2. rsync 到 `/opt/finance-site-shared/deploy.tar.gz`；依赖包 `deploy-deps.tar.gz` 只在服务器缺该 lockfile 哈希的 `/opt/finance-site-shared/deps/<key>` 时才上传，release 用硬链接取用（详见 [docs/ZERO_DOWNTIME_DEPLOY.md](./docs/ZERO_DOWNTIME_DEPLOY.md)「依赖增量上传」）
3. `scripts/ops/deploy-release.sh`：旁路解压到 `/opt/finance-site-releases/`，migrate + `data:apply`（跳过长任务），空闲端口拉起 → 部署 smoke（`/`、`/api/health`、macro-prefs、`/markets`、`/api/auth/me`、宏观 instruments BFF）→ nginx upstream 切流 → 停旧进程；切流后再 smoke，失败则自动回滚上一 release；`/opt/finance-site` 原子切换为指向新 release 的符号链接

数据库与指标订阅由 deploy 脚本幂等落库，详见 [docs/DATA_DEPLOY_SYNC.md](./docs/DATA_DEPLOY_SYNC.md)；零停机细节见 [docs/ZERO_DOWNTIME_DEPLOY.md](./docs/ZERO_DOWNTIME_DEPLOY.md)。

**部署包约束（改代码时必读）**——部署包分成应用包和依赖包两份，依赖包按 lockfile 哈希在服务器上复用：

- 服务器运行时要读的**新顶层目录或文件**（新的 JSON 数据目录、新配置文件等）必须加进 `scripts/deploy-pack.mjs` 的 `required`/`optional` 列表，否则服务器上缺文件。CI 的 `Deploy package smoke` 只验证 `next start`，不覆盖 tsx 数据脚本和 cron。
- 由仓库文件**生成**、又写进 `node_modules` 的产物（如 `prisma generate` 产出的 `node_modules/.prisma`）只能放应用包，不能进依赖包：依赖包只在 lockfile 变化时才更新，不会跟着代码走。
- 改依赖包的内容规则（排除项、目录布局）时，递增 `deploy-pack.mjs` 里的 `DEPS_FORMAT`，否则服务器继续复用旧依赖。
- 加或升级依赖照常改 `package.json` + `package-lock.json` 即可：哈希自动变，CI 自动打包并上传依赖包，无需手动操作。
- 不要在服务器 release 里 `npm install`、`prisma generate` 或原地改 `node_modules`：各 release 与 `/opt/finance-site-shared/deps/<key>` 用硬链接共享文件，改一处会同时改坏其它 release。
- 不要 `npm ci --omit=dev`，也不要把 `tsx`、`prisma`、`dotenv-cli` 从依赖里删掉：它们虽在 devDependencies，服务器的 `db:migrate`、`data:*`、`equity:*` 和全部 cron 都要用。
- 怀疑服务器共享依赖损坏：Actions → Deploy to production → Run workflow，勾选 `force_deps_upload`。

| 在服务器上 | 不要做 |
|-----------|--------|
| 保留 shared 下 `.env.local`（`DATABASE_URL`、`FRED_API_KEY` 等） | `git pull` / 在服务器改业务代码 |
| 看 Actions 日志与 `pm2 list`（进程名 `finance-site-a|b`） | 用 `git status` 判断是否已部署最新版 |
| deploy 失败时手动 `npm run data:apply` | `pg_dump` 同步开发库 |

**生产库备份到家里群晖**：香港 cron 本机生成（业务表每天、`mds` 核心每周、PG17 物理备份月全量+周增量），群晖（192.168.1.12，容器 `finance-db-backup`，数据在共享文件夹 `db-backup`）只读 rsync 限速拉取并每周/每月自动恢复演练。香港公网出口只有约 1 Mbps：不要跨境直接跑 `pg_dump`，也不要做 WAL 实时流复制。部署与恢复步骤见 [docs/OPS_NAS_BACKUP.md](./docs/OPS_NAS_BACKUP.md)。

**主机卡死排查落盘**（心跳 + 压力现场 + 开机捞 OOM）：见 [docs/OPS_HOST_DIAGNOSTICS.md](./docs/OPS_HOST_DIAGNOSTICS.md)；部署后在服务器装一次 cron（`host-diagnostics-snapshot.sh` 每 2 分钟）。

## 部署参考（内网 Windows）

```bash
npm run build
npm run start   # 默认 3000
```

构建前停止占用 Prisma 引擎的 node 进程。外网访问需自行配置反向代理与 DNS。

「美国 GDP 支出法结构与增长拉动」：`data:seed-us-gdp-expenditure` / `data:sync-us-gdp-expenditure` / `data:verify-us-gdp-expenditure -- --db --live`；四条名义支出金额和四条官方贡献百分点，均季度季调折年，复用 `us.bea.gdp` 发布包，完整回读修订。目录「国民经济 > GDP：支出法名义金额 / GDP：实际增长拉动」。名义金额自 1947Q1、贡献自 1947Q2；占比只在模板以同季度名义 GDP 计算，不以链价金额推算。详见 [docs/US_GDP_EXPENDITURE.md](./docs/US_GDP_EXPENDITURE.md)。
