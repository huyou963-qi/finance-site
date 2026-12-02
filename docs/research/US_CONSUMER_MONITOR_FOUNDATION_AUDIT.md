> 历史盘点范围说明：本文件是此前56条候选的本地/线上观测审计。最终选用22条的生产库实际目录、订阅与数据验收已完成，见[22条验收记录](US_CONSUMER_MONITOR_SELECTED_22.md)。不要将本文件的本地缺失状态解释为当前生产缺口。

# 消费框架：既有底座只读核验

范围：当前环境配置库。当前库缺记录不代表生产缺失，不据此重新seed或创建新源。

目录位置直接运行既有 buildGlobalCatalogLayout；实际位置读取既有 getFredCatalogCached。经济日历按包级 effectiveReleaseRule；probe 按既有成员规则。

线上存量由已连接GekkoTech MCP只读核查，2026-11-18T09:12:21.186Z。线上有观测的候选56条；这是盘点范围，不是新增数量或模板指标数量。线上订阅启用、排期和实际目录路径未由连接器暴露，不能冒称已核验。

| 指标键 | 已有seed | 九主题规则位置 | 当前本地选择器位置 | 既有发布包/更新规则 | 本地订阅 | 线上原始观测 | 本地核验 |
|---|---|---|---|---|---|---|---|
| fred:RSXFS | consumer-balance | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PCEDGC96 | consumer-balance | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bea.personal_income: economic_calendar（包级日历） | 当前库无订阅 | 237条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PCESC96 | consumer-balance | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bea.personal_income: economic_calendar（包级日历） | 当前库无订阅 | 237条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PSAVERT | consumer-balance | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bea.personal_income: economic_calendar（包级日历） | 当前库无订阅 | 813条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:TNWBSHNO | consumer-balance | US > 金融条件与银行 > 居民资产负债与偿债（季频） | US > 金融条件与银行 | us.frb.z1_household: probe_interval 168h | 当前库无订阅 | 300条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:TDSP | consumer-balance | US > 金融条件与银行 > 居民资产负债与偿债（季频） | US > 金融条件与银行 | us.frb.household_dsr: probe_interval 168h | 当前库无订阅 | 86条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:TOTALSL | consumer-balance | US > 金融条件与银行 > 居民消费信贷（月频） | US > 金融条件与银行 | us.frb.g19_consumer_credit: probe_interval 72h | 当前库无订阅 | 921条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:REVOLSL | consumer-balance | US > 金融条件与银行 > 居民消费信贷（月频） | US > 金融条件与银行 | us.frb.g19_consumer_credit: probe_interval 72h | 当前库无订阅 | 705条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:CORCCACBS | consumer-balance | US > 金融条件与银行 > 资产质量（季频） | US > 金融条件与银行 | us.frb.chargeoff_delinquency: probe_interval 168h | 当前库无订阅 | 166条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:UMCSENT | phase2 | US > 国民经济 > 景气综合（月频） | US > 国民经济 | us.umich.sentiment: probe_interval 1h | 当前库无订阅 | 679条 / 2026-11-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSFSXMV | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:MARTSSM44Z72USS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:MARTSSM44W72USS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSMVPD | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSFHFS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSEAS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSBMGESD | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSDBS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSHPCS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSGASS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSCCAS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSSGHBMS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSGMS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSMSR | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSNSR | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSFSDP | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSGCS | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSAOMV | us-retail-sales | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:BOGZ1FL193020005Q | consumer-pressure | US > 金融条件与银行 > 居民流动性资产（季频） | US > 金融条件与银行 | us.frb.z1_household: probe_interval 168h | 当前库无订阅 | 155条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:BOGZ1FL193030205Q | consumer-pressure | US > 金融条件与银行 > 居民流动性资产（季频） | US > 金融条件与银行 | us.frb.z1_household: probe_interval 168h | 当前库无订阅 | 155条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:BOGZ1FL193034005Q | consumer-pressure | US > 金融条件与银行 > 居民流动性资产（季频） | US > 金融条件与银行 | us.frb.z1_household: probe_interval 168h | 当前库无订阅 | 305条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RCCCBACTIVEUTILPCT50 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | US > 金融条件与银行 | us.philadelphiafed.consumer_credit: probe_interval 168h | 当前库无订阅 | 56条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RCCCBACTIVEUTILPCT75 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | US > 金融条件与银行 | us.philadelphiafed.consumer_credit: probe_interval 168h | 当前库无订阅 | 56条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RCCCBACTIVEUTILPCT90 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | US > 金融条件与银行 | us.philadelphiafed.consumer_credit: probe_interval 168h | 当前库无订阅 | 56条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_credit_card_balance | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_credit_card_limit | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_auto_balance | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_auto_delinquent_90 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_auto_new_delinquent_30 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_auto_new_delinquent_90 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_credit_card_delinquent_90 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_credit_card_new_delinquent_30 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| mds:nyfed_hhdc_credit_card_new_delinquent_90 | consumer-pressure | US > 金融条件与银行 > 居民消费信贷（季频） | 当前无入口 | us.nyfed.household_credit: probe_interval 168h | 当前库无订阅 | 95条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前选择器无入口；当前目录与九主题重建规则不一致 |
| fred:DSPIC96 | cycle-risk | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bea.personal_income: economic_calendar（包级日历） | 当前库无订阅 | 813条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PCEC96 | overview | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bea.personal_income: economic_calendar（包级日历） | 当前库无订阅 | 237条 / 2026-09-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:RSAFS | overview | US > 国民经济 > 消费与国内需求（月频） | US > 国民经济 | us.bls.retail_sales: economic_calendar（包级日历） | 当前库无订阅 | 418条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PCEPI | cpi | US > 通胀与价格 > PCE与PPI（月频） | US > 通胀与价格 | us.bea.pce: economic_calendar（包级日历） | fred/启用/economic_calendar | 813条 / 2026-09-01 | reuse_needs_repair：当前目录与九主题重建规则不一致 |
| fred:PCEPILFE | cpi | US > 通胀与价格 > PCE与PPI（月频） | US > 通胀与价格 | us.bea.pce: economic_calendar（包级日历） | fred/启用/economic_calendar | 813条 / 2026-09-01 | reuse_needs_repair：当前目录与九主题重建规则不一致 |
| fred:DRCCLACBS | monetary | US > 金融条件与银行 > 资产质量（季频） | US > 金融条件与银行 | us.frb.chargeoff_delinquency: probe_interval 168h | 当前库无订阅 | 142条 / 2026-04-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PAYEMS | labor | US > 劳动力市场 > 就业与工资（月频） | US > 劳动力市场 | us.bls.employment_situation: economic_calendar（包级日历） | 当前库无订阅 | 922条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:UNRATE | labor | US > 劳动力市场 > 失业率与参与（月频） | US > 劳动力市场 | us.bls.employment_situation: economic_calendar（包级日历） | 当前库无订阅 | 921条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:CES0500000003 | labor | US > 劳动力市场 > 就业与工资（月频） | US > 劳动力市场 | us.bls.employment_situation: economic_calendar（包级日历） | 当前库无订阅 | 248条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:AWHNONAG | labor | US > 劳动力市场 > 就业与工资（月频） | US > 劳动力市场 | us.bls.employment_situation: economic_calendar（包级日历） | 当前库无订阅 | 754条 / 2026-10-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:ICSA | labor | US > 劳动力市场 > 周度申领（周频） | US > 劳动力市场 | us.dol.weekly_claims: economic_calendar（包级日历） | 当前库无订阅 | 3123条 / 2026-11-07 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:CCSA | labor | US > 劳动力市场 > 周度申领（周频） | US > 劳动力市场 | us.dol.continuing_claims: economic_calendar（包级日历） | 当前库无订阅 | 3122条 / 2026-10-31 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |
| fred:PCEC | us-gdp-expenditure | US > 国民经济 > GDP：支出法名义金额（季频） | US > 国民经济 | us.bea.gdp: economic_calendar（包级日历） | 当前库无订阅 | 319条 / 2026-07-01 | reuse_needs_repair：当前配置库缺指标；已有代码定义不能视为新源缺口；当前配置库缺订阅；当前目录与九主题重建规则不一致 |

模板分工及逐项观测日期、数量、排期详见同目录foundation-audit.json；不包含任何新指标写入。
