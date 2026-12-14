# 美股 13F 机构持仓底座与产品集成（Phase 1–3）

基于 SEC Form 13F（季度 Data Set 慢轨底座 + EDGAR 原生 XML 快轨直抓），在不产生冗余持仓事实表与派生宽表的前提下，建立「买方机构主档 → 申报头 → 持仓明细 → CUSIP 证券主字典」四表模型，兼容并反哺既有的 Phase 5 资金面量化因子。

## 数据模型与单一事实源（`mds` schema）

| 表名 | 定位 | 主/唯一键 | 体量估算 | 说明 |
|---|---|---|---|---|
| `mds.institutional_holding`（复用演进） | 唯一持仓明细事实表 | `(accession, cusip, put_call)` | 百万~千万行 | 原 Phase 5 表增量加 `put_call`（`""`=正股 / `"CALL"` / `"PUT"`）；量化因子过滤 `putCall=""` 保持 100% 兼容。 |
| `mds.institutional_manager`（新增） | 13F 买方机构主档 | `cik`（10 位补零） | ~8,000–12,000 行（< 5 MB） | 严格按 SEC 原始 `filer_cik` 一一落库，不跨实体人工合并；集团关联（如伯克希尔+NEAM、高瓴新旧主体、贝莱德新旧主体）仅保存在 `metadata.groupKey/relatedCiks` 供搜索与页面提示。 |
| `mds.institutional_filing`（新增） | 13F 申报头 | `accession` | ~30 万行（< 80 MB） | 独立于 `mds.sec_filing`（发行人公告表）；保存 `amendment_type`（`RESTATEMENT` / `NEW HOLDINGS`）、`is_confidential_omitted`、`table_value_total`（真实组合权重权威分母）与 SEC 原文链接。 |
| `mds.sec_cusip_security`（新增） | CUSIP 证券主字典 | `cusip` | ~2–4 万行（< 5 MB） | 避免在持仓明细表冗余存 `nameOfIssuer`/`titleOfClass`；支持多历史 CUSIP → 当前 `symbol`、精选 ETF 映射（不污染 `equity_security`）与未入库标的展示。 |

## 核心业务口径

1. **修正报归并（`src/lib/equity/institutional/effectivePortfolio.ts`）**：
   - `RESTATEMENT`：整份替换同报告期此前的原报或更早重述；
   - `NEW HOLDINGS`：增补持仓（典型场景：SEC 获批保密持仓事后解密），**追加合并**到基座申报，绝不覆盖原报；
   - **研究视图 vs PIT 视图同源**：传 `asOf` 时严格截断 `filedAt <= asOf`（无前视）；不传时返回截至当前最终生效组合，并在来自修正报的行上标出 `fromAmendment` 与实际 `filedAt`。
2. **金额单位归一**：沿用 `scaleValueToUsd`（`filedAt < 2023-01-03` 按千元 ×1000 归一为美元；`>= 2023-01-03` 为元），并叠加 `valueScale.ts` 季末收盘价一致性校验（自动检测并修正 2023 年后仍按千元错报或千倍多乘的个别机构申报，涵盖入库、读时兜底与历史修复脚本 `equity:fix-13f-quality`）。
3. **跨季对比、同机构匹配与异常隔离**：
   - `diffPortfoliosQoQ` 与 `reconcileStockHoldersQoQ` 将上期持股数按 `(prevPeriodEnd, curPeriodEnd]` 区间内 `mds.equity_split` 乘数调整到当期刻度；
   - 个股股东视图与机构组合共用同一套 `effectiveAccessions` 语义（`RESTATEMENT` 彻底作废原报，`NEW HOLDINGS` 追加合并）；
   - 官方总市值 > 0 但正持仓为 0 的空解析/全表保密占位申报（如 NBIM 保密占位）自动打标隔离，不参与环比；
   - 仅当机构在当期存在有效非隔离申报且持股为 0 时才标 `sold`，尚未同步当期的机构排除出减仓统计（`unfiledPrevHolderCount`）；上期缺失有效申报的机构标为 `reappeared` 且不计入 `new`/净变动；
   - 个股接口透出无偏同机构匹配口径（`matchedFilerCount`/`matchedNetSharesDelta`/`matchedNetSharesDeltaPct`）、排除被动巨头的主动机构汇总块（`activeSummary`，含期末价估算净流入）与每期 `history[].marketFilerCount`；多类股流通股本沿用 `resolveValuationSharesFromHistory` 补齐 `ownershipPct` 与 `sharesBasis`。
4. **分层保留与重点机构池**：
   - 重点机构池 = 代码精选明星名单（`src/lib/equity/institutional/featuredManagers.ts`，84 家经 SEC 核验的明星大师/对冲/华人/被动/主权机构，含 2026 先锋领航拆分实体组）∪ 每季全市场 AUM Top 100（去重约 150 家）；
   - 重点机构享有**每日 EDGAR XML 快轨直抓**与**全历史 100% 全部持仓行（含 `symbol=null` 与期权）保留**；
   - 其余非精选机构：近 12 季保留全美股（~7,700 只）+ 精选 ETF 已映射行，更早历史保留 SP500 历史宇宙行（兼容量化回测且控制 2–3.4GB 生产机磁盘占用）。

## 常用运维与同步命令

```bash
# 1. 应用数据库迁移（生产部署先跑）
npm run db:migrate

# 2. 更新全美股 + 精选 ETF CUSIP 主字典并回填 equity_security.cusip
npm run quant:build-cusip-bridge -- --datasets=2

# 3. 慢轨全市场季度同步（默认 --scope=tiered，近 12 季全美股+ETF，更早 SP500；重点机构全量）
npm run quant:sync-13f -- --datasets=2

# 4. 快轨直抓重点机构 EDGAR XML（披露日当天直出，与慢轨同 accession 幂等去重）
npm run equity:sync-13f-featured -- --latest
npm run equity:sync-13f-featured -- --ciks=0001067983,0001759760 --since=2024-01-01

# 5. 存量质量巡检与修复（默认 --dry-run，加 --apply 正式修正千倍单位偏差与空占位隔离）
npm run equity:fix-13f-quality
npm run equity:fix-13f-quality -- --apply

# 6. 数据质量验收（四表覆盖、伯克希尔官方权重 sanity、跨季拆股调仓、CIK 规范、空占位与千倍单位校验）
npm run equity:verify-13f
```

生产定时任务见 `scripts/ops/finance-site-13f.cron`（每日 08:30 快轨巡检 + 每周日 11:20 慢轨校准）。

## 页面、API 与联动（Phase 2–3）

- **功能权限门控**：`featureCatalog.ts` 登记 `equity-institutions`（默认 `IN_DEVELOPMENT`），仅管理员可见，发布前对普通/Pro/游客完全隐藏；所有页面、站内跨链、API、股票池 `13f:*` 与 MCP 工具均走同一权限策略。
- **核心页面与组件**（桌面端 + 手机端 + 中英文 `src/i18n/text/en/institutions.json`）：
  - `/equity/institutions`：明星机构卡片 + 全市场检索（支持中文别名/基金经理名/CIK）、最新 13F 申报流水、季度机构共识与 GICS 板块资金流向（默认落在最新全市场覆盖充分的报告期，早鸟期可手动切换）；
  - `/equity/institutions/[cik]`：4 项核心 KPI、历史 AUM 趋势与 GICS 板块占比图、拆股对齐的环比调仓明细（行内展开单股跨季持仓演变图）、关联集团实体互链、SEC 申报原文链接，以及一键跳转 `/equity/data?pool=13f:{cik}`；
  - `/equity/stocks/[symbol]`：受 `equity-institutions` 门控的第 5 个 Tab「机构持仓」（持股比例/机构家数趋势 + 重仓/增持/减持/精选机构切换 + 仅看主动管理过滤）。
- **只读 API**（均带 `requireInstitutionalAccess` fail-closed 权限校验）：
  - `GET /api/equity/institutions`（`tab=managers|filings|consensus`）
  - `GET /api/equity/institutions/[cik]`（支持 `periodEnd`、`asOf`、`action`、`assetKind`、`q`、分页）
  - `GET /api/equity/institutions/[cik]/history`（单只标的跨季持仓演变）
  - `GET /api/equity/stocks/[symbol]/institutions`（个股 13F 股东与趋势）
- **股票数据工作台（`/equity/data`）联动**：
  - 指标目录新增「机构持仓」分类共 5 项严格 PIT 指标：`inst.ownershipPct`、`inst.ownershipChgQoQ`、`inst.holderCount`、`inst.hhi`、`inst.totalValue`（底层复用 `computeFundingFactors` 与 `loadFundingPeriods`/`loadAdequatePeriods`，`asOf="latest"` 自动跳过早鸟稀疏期，显式历史日期严格按 PIT 门控）；
  - 系统股票池支持 `13f:{cik}`（受 `equity-institutions` 权限门控），机构详情页一键携带前 30 大已映射美股重仓进入 `/equity/data` 对比基本面与估值。
- **Research MCP（`/api/mcp`）集成**：
  - 新增 3 个只读工具：`search_13f_managers`、`get_13f_manager_portfolio`、`get_stock_13f_holders`，受 `equity-institutions` 权限门控并沿用既有 OAuth、积分预算与审计日志；
  - `search_stock_indicators` 与 `query_stock_data` 自动支持 5 项 `inst.*` 指标。
