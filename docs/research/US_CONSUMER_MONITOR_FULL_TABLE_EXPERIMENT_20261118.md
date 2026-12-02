# 历史实验记录：已撤回，不是当前实施方案

以下是上一轮全表展开的实验记录；其自动注册、目录接线、专用发布包和默认预设已撤回。当前方案以 docs/US_CONSUMER_MONITOR.md 为准。

# 美国居民消费监测：架构盘点与 P0

本次落实 P0 长期消费结构及其数据、计算和审核预设；P1—P3实施路线、既有能力和缺口见 [Spec](specs/us-consumer-monitor.spec.md)。不新建消费独立页面，不重写宏观图表，不发布新模板入口。未建立正式消费风险评级或已验证 Nowcast，不能把本批交付当作全部监测体系完成。

## 已实现

- 官方年度113行分类、月度402行底层分类，覆盖多层商品、服务、NPISH与补充口径；保留父子行、扣减符号、重复列示及官方代码。选择器沿用九大主题，以业务分支和口径投影，所有叶组最多31条。
- 名义金额、长期实际数量指数、价格指数与官方实际增长贡献。按频率和官方代码去重后共1,645条有效序列；8个表行整行没有官方指数，保留分类及不可得状态，不生成零值。不是1,645个互不重复的消费类别。
- 月度金额为季调年率，年度金额为全年值；指数2017=100。年度长历史可追溯1929年，月度可追溯1959年；具体分项只取官方有值的区间。实际消费采用官方数量指数，不加总链式美元。
- 名义总量、总价格和核心价格使用既有FRED身份及adapter。已有订阅保留来源、单位、精度、名字和排期，仅追加消费分类元数据；其他新增项复用统一worker和版本writer。
- BEA官方完整历史XLSX：下载/解析缓存、SHA256原文存档、单位和分类漂移拒绝、历史截断拒绝、缺失不补零。新增文件探测包每12/168小时运行，整表回读修订；不把新闻稿公布时间当作底层文件已更新的证明。
- 分类变更必须有新版本；旧父子行与代码映射保存在`consumerPceHistory`。分类文件生成命令只用于人工审核，不在部署时自动接受新分类。
- 名义占比、名义增量贡献、量价对称分解、MoM/YoY与3/5/10年及长期变化、严格截止时点版本选择。派生结果不入原始观测表。
- 两套四图预设：长期/月度结构；实际增长贡献/量价。定义在`src/lib/data/consumerMonitorPresets.ts`，**没有导入默认模板、系统文件夹或公开API**。复用现有公式与图表构建器，桌面/窄屏图表预览已检查；不声称完成了未改动页面的交互端到端测试。

## 本地实测记录（2026-11-18）

开始时当前环境配置数据库的指标、数据源、发布包与持久化目录均为空。本次未连接生产库，未部署、未发布入口，也未提交用户已有工作区改动。

| 检查 | 结果 |
|---|---|
| 全量入库 | 1,645条有效序列，951,972条原始观测，951,972条抓取时点版本 |
| 年度名义总量 | 1929—2025，共97年；7组分割恒等式按各分项实际可比历史检验 |
| 月度名义总量 | 1959-01—2026-09，共813个月；7组分割恒等式按实际可比历史检验 |
| BEA原文名义对账 | 年度最大舍入差2百万美元，月度3百万美元；每个恒等式按组成项数量设置半个最小单位舍入容差 |
| 数据库月度对账 | 既有FRED总量以0.1十亿美元舍入，最大差50百万美元；单独声明该精度容差，不放宽原文检验 |
| 官方实际增长贡献 | 年度96年、月度812个月；商品+服务与总实际增速最大差0.06个百分点，符合总增速0.1%、分项0.01个百分点的舍入口径 |
| 模块测试 | 10项通过：官方fixture、缺失/零/负值、单位漂移、分类、目录、截止时点、贡献、公式预设、分类版本留痕 |
| 重复全量同步 | 新增/修订观测为0；不重复生成版本，排期正常推进 |
| 既有回归 | 宏观公式、派生缩放、目录、发布包与消费压力解析，共31项通过 |
| 现有选择器及数据读取 | 全部1,645条有效序列可发现；年度/月度原生序列及FRED总量经现有unified读取链路通过 |
| 全仓TypeScript | 独立`tsc --noEmit`仅报告既有`secFilingFacts.test.ts`的4处类型错误（101行两处、172和175行）；本域未出现新增类型错误 |
| Lint | 本次涉及的消费模块、脚本及共享接线文件检查通过 |
| 生产构建 | 常规构建在Webpack符号链接目录快照哈希阶段报`WasmHash._updateWithBuffer`异常；从Junction实际目录、仅在诊断进程关闭文件及解析缓存后，完整Next生产构建通过（编译3.6分钟，含类型检查与页面生成）。常规缓存构建的本机异常未改动全局配置规避 |

原始工作簿及抓取证据存`.data/consumer-pce/snapshots/`；SHA256写入FetchRun.sourceMetadata。统一版本账本记录的是首次捕获/修订时点，**不证明1929年以来的历史首发可见性**。历史压力/预测回测须等相应官方ALFRED或其他首发版本核验齐备，不能用本批最新修订数据冒充PIT。

分类版本与映射同样从本次登记开始留痕。长历史是当前官方分类下的回溯数据，未恢复全部历史分类制度与当年发布版本，不能把当前分类树当作1929年当时的分类树。

## 命令与部署

```powershell
npm run data:seed -- --catalog=consumer-pce
npm run data:seed-release-packages -- --packages=us.bea.pce_detail_monthly,us.bea.pce_detail_annual,us.bea.pce,us.bea.personal_income
npm run data:sync-consumer-pce
npm run data:verify -- --catalog=consumer-pce --db
npm run data:verify-consumer-pce -- --live
npx tsx --test src/lib/data/scheduler/consumerPce/consumerPce.test.ts
npm run data:verify-consumer-pce -- --api
npx tsx scripts/data-worker/preview-consumer-pce.ts
```

源定义已注册统一seed/verify和worker，无schema/migration变更。`data:apply`默认历史回填上限150条，本域超过此上限；首次准备环境必须显式执行完整`data:sync-consumer-pce`并等待verify通过，不能把定义发布或尚未填满的worker队列报告为数据就绪。快速部署的`--skip-backfill`不会替代首次数据准备。

复用FRED总项需要环境既有FRED配置；其他PCE详细原文无需BEA key。日常发布后复用现有API数据缓存生命周期，不另建消费API或客户端缓存。

预览命令只在`.codex-artifacts/consumer-monitor/`生成审核JSON和四图PNG，不写用户/系统偏好。两套预设的发布应经用户明确release后再加入现有模板目录。

分类漂移时先核对官方文件，再运行：

```powershell
npx tsx scripts/data-worker/generate-consumer-pce-manifest.ts <标准工作簿.xlsx> <底层工作簿.xlsx> --version=<新的审核版本>
```

审核manifest、中文标签、历史映射及对账结果后再更新定义，不能自动接受不兼容分类或指数基期变化。

## 官方依据

- [BEA NIPA标准第2章工作簿](https://apps.bea.gov/national/Release/XLS/Survey/Section2All_xls.xlsx)
- [BEA NIPA底层明细第2章工作簿](https://apps.bea.gov/national/Release/XLS/Underlying/Section2All_xls.xlsx)
- [BEA关于PCE明细深度的说明](https://www.bea.gov/help/faq/84)

