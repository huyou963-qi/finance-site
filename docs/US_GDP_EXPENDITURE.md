# 美国 GDP 支出法结构与增长拉动

## 范围与口径

新增八条 BEA 官方序列，经 FRED 原始 API 获取，不抓取第三方估计，不在库中保存占比或预测结果。

| 成分 | 名义金额：NIPA 1.1.5 | 实际增长拉动：NIPA 1.1.2 |
|---|---|---|
| 消费 C | PCEC | DPCERY2Q224SBEA |
| 私人投资 I | GPDI | A006RY2Q224SBEA |
| 政府 G | GCE | A822RY2Q224SBEA |
| 净出口 NX | NETEXP | A019RY2Q224SBEA |

金额是当期价格、季调折年十亿美元，始于 1947Q1；拉动是对实际 GDP 环比折年增速的贡献百分点，始于 1947Q2。I 包含住宅、非住宅固定投资和私人库存变动；G 包括联邦、州和地方政府消费及总投资，不是财政总支出或赤字。NX 保留负值。PNFIC1 仅为非住宅固定投资，不能替代 I。

结构占比在模板中按同季度 `分项名义金额 / GDP * 100` 计算，不能使用链价金额相除；四项占比合计约 100%。增长贡献直接绘制官方数值，不再次同比、环比或折年。贡献率与贡献百分点分开；GDP 增速接近零时不推荐展示贡献率。八条全部是季度数据，不能插值后称为月度官方贡献。

来源：[BEA GDP](https://www.bea.gov/data/gdp/gross-domestic-product)、[FRED NIPA 1.1.2](https://fred.stlouisfed.org/release/tables?rid=53&eid=12914)。2026-11-17 在生产环境逐条核对官方 API 元数据：Quarterly、Seasonally Adjusted Annual Rate；金额 Billions of Dollars，贡献 Percentage Points at Annual Rate。

## 接入与持续更新

目录定义：`src/lib/data/scheduler/usGdpExpenditureCatalog.ts`。幂等 seed 复用 FRED 数据源，登记 Instrument、已知获取方式和启用订阅；复用 `us.bea.gdp` 发布包及已匹配官方日历，不覆盖发布包当前排期。统一 seed/verify registry 已登记 `us-gdp-expenditure`，部署 `data:apply` 自动纳入。

按季度发布触发，沿用发布包的发布后探测与失败重试；修订回读窗口为 2400 个月，以覆盖全部现代 GDP 历史（每条约 320 个点），捕获年度与基准修订。历史及增量写入均使用标准 `runDataSubscription`、统一观测 writer 和版本账本。当前版本捕获时间不是历史首发 PIT。

同时复用现有 `GDP` 和 `A191RL1Q225SBEA` 总量仪器，将两条的修订回读窗口调整为 2400 个月，并从官方起点完整回读；保留原名称、目录、角色和排期。接入时发现现有 GDP 的部分历史仍为旧修订值，不能将不同版本总量和分项混算占比或增长分解。统一 writer 会记录修订前后版本，禁止人为按恒等式配平数据。

美国目录归入统一九主题中的「国民经济」，分为「GDP：支出法名义金额」「GDP：实际增长拉动」两个季度业务叶组，各四条；fredCatalog、usCatalogTaxonomy 和 globalCatalogTaxonomy 同步登记。部署重建布局可恢复这两个业务分组。

元数据标记 `onboardingStatus: complete`，使现有生产版本的动态目录也能读取完整接入的指标；两组目录布局只追加八个新 key，保留其他国家、分类与已有指标。无需为数据接入发布新页面。

```powershell
npm run data:seed-us-gdp-expenditure
npm run data:seed-release-packages -- --packages=us.bea.gdp
npm run data:sync-calendar -- --code=sched_fred_PCEC
npm run data:sync-us-gdp-expenditure
npm run data:verify-us-gdp-expenditure -- --db --live
```

首次空开发库须先按项目流程准备机构和 FRED 数据源。已有生产包时 seed 直接链接成员；统一部署仍再次执行包 seed。全历史 sync 保留原包级及成员排期，避免提前回填改变其他 GDP 成员的发布计划。

自检覆盖：唯一发布包归属、两套目录归类、订阅及单位、1947 年起逐季无缺口、与源端历史逐点一致、版本账本，以及与既有 GDP 和 GDP 增速的共同季度恒等式。容差分别为 0.01 十亿美元和 0.11 个百分点，允许官方四舍五入。未新增 schema 或迁移；本域不改模板，也不新增客户页面入口。

## 2026-11-17 生产验收

- 香港生产库新增 2,548 条官方观测及对应版本记录：四条名义金额各 319 点，四条增长贡献各 318 点，均至 2026Q3。
- 现有名义 GDP 补入 1947–1949 年 12 个季度并接受 20 个官方历史修订；现有 GDP 增速补入 11 个季度并接受 17 个官方修订。保留统一 writer 的修订账本，不按恒等式构造数值。
- 逐点对照 FRED 全历史通过；319 季金额恒等式最大误差 0.002 十亿美元，318 季增长贡献恒等式最大误差 0.07 个百分点。
- 重复 seed 和回填验证幂等，八条新序列第二次同步写入 0 行。官方 FRED 日历匹配成功，`us.bea.gdp` 共 14 个成员，保留既有待发布探测排期。
- 已通过运行中的网站 `/api/data/fmp-catalog` 验证八条指标全部在上述两个季度叶组中可用，无需网站重启。
- 相关 11 项测试及变更范围 ESLint / TypeScript 检查通过；全仓 TypeScript 检查另有既有 `secFilingFacts.test.ts` 类型错误。全站构建首次触及默认 2GB 堆上限，4GB 重试出现构建器 `Cannot read properties of undefined (reading 'length')`，未取得完整生产构建通过结果，未发布应用代码。

本次生产执行使用隔离的数据脚本工作目录，复用服务器现有环境和统一数据写入流程，没有覆盖正在运行的网站或 cron 源码；长期配置变更保存在仓库，后续按正常代码发布流程部署。
