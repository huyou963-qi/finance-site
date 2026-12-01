# 中国市场价格与政策利率（金融条件扩展）Spec

> 对应优化清单 P1「补齐中国金融条件」。本文件为 **Agent A draft**：只定框架与官方源候选，**未进入 indicators-approved**。在评审 1 通过前不得新增 seed/adapter/发布包，也不得把 legacy `chov_*` 国债序列接回模板。
> 现有 `cn-financial-liquidity` 模板继续覆盖银行/社融/LPR/月均回购；本维度补的是 **政策走廊、日度资金面、国债曲线、人民币汇率与政府债务融资**。

---

## §0 元信息

| 字段 | 值 |
|------|----|
| dimension id | `cn-market-financial-conditions` |
| 中文名 | 中国市场价格与政策利率 |
| 内置文件夹 id | `folder-builtin-cn-market-financial-conditions` |
| 模板 id 前缀 | `builtin-cn-market-financial-conditions-` |
| 分支 | `feature/macro-cn-market-financial-conditions`（评审后另开） |
| 状态 | `draft` |
| 对应框架页维度 | monetary / financial |
| 评审记录 | 2026-12-01：随中国宏观底座 P1 可靠性 PR 提交 draft，待指标选型评审 |

---

## §1 分析框架

### 1.1 核心问题（L0）

政策利率与资金价格是否同步放松？期限溢价与人民币汇率是否确认增长/外部门定价？政府债券融资是在托底还是在挤出私人信用？

### 1.2 分析层级

| 层级 | 问题 | 主要指标（显示名） | 落到哪个模板/图 |
|------|------|--------------------|-----------------|
| L0 | 政策走廊与日度资金面 | 7 天逆回购利率、DR007/SHIBOR、MLF/RRR | ① 政策走廊 |
| L1 | 国债期限结构 | 中债国债 2Y/10Y、10Y−2Y | ② 国债与利差 |
| L2 | 汇率与外部门交叉 | USDCNY、CFETS 指数 | ③ 人民币条件（引用 BOP） |
| L3 | 政府债务融资 | 国债/地方债/专项债余额或发行 | ④ 财政融资（与财政模板分工） |

### 1.3 与现有模板的分工

| 相邻主题 | 归属 | 本维度不做 |
|----------|------|------------|
| 中国金融流动性 | LPR、月均同业/回购、M1/M2、社融结构 | 不重复银行信用总量故事 |
| 中国国际收支 | SAFE 储备/BOP | 不把汇率行情塞进 BOP 模板 |
| 中国财政 | 两本账收支、四本账决算 | 债务余额/发行另开，不把付息当成债务存量 |

---

## §2 模板规划（草案）

| 顺序 | 模板 id | 名称 | 何时加载 |
|------|---------|------|----------|
| ① | `builtin-cn-market-financial-conditions-policy` | 政策走廊与资金面 | 默认 |
| ② | `builtin-cn-market-financial-conditions-curve-fx` | 国债曲线与人民币 | 政策放松后看定价 |

图槽待评审 1 后锁定；v1 每模板最多四图。

---

## §3 指标清单（候选；全部 `gap_new_source`）

> 入库优先门已查：`pbc-monetary` 仅有 LPR + 月均同业/质押回购；无 DR007/SHIBOR 日度、无逆回购操作利率序列、无中债曲线、无 CFETS/USDCNY 宏观序列。legacy `chov_c20_cn_10y_yield` **禁止复用**。

| # | seriesKey（拟） | 显示名 | 频率 | 单位 | 发布机构 | 获取状态 | 获取方式 kind | 源标识候选 | 历史/核验证据 | 调度方式 | 模板/图槽 | 计算 | 去重 |
|---|-----------|--------|------|------|----------|----------|---------------|--------|---------------|----------|-----------|------|------|
| 1 | `mds:pbc_cn_omo_7d_rate` | 公开市场 7 天逆回购利率 | 日 | % | 人民银行 | `gap_new_source` | `web_scrape` / 公告解析 | PBC 公开市场业务交易公告 | 待 Agent C 探活与 fixture | probe 6–24h | ①-1 | none | ✅ |
| 2 | `mds:pbc_cn_shibor_on` 等 | SHIBOR 隔夜/1W/3M | 日 | % | 交易中心 / 央行转载 | `gap_new_source` | `bulk_file` 优先 | PBC「Shibor 统计表」xls；备选 chinamoney | 待核实 xls 稳定性与条款 | probe 24h | ①-2 | none | ✅ |
| 3 | `mds:cfets_cn_dr007` | DR007 | 日 | % | 交易中心 | `gap_new_source` | `web_scrape` | chinamoney 货币市场行情 | 待合规与反爬评估 | probe 24h | ①-2 | none | ✅ |
| 4 | `mds:pbc_cn_mlf_1y_rate` | 1 年期 MLF 利率 | 月/事件 | % | 人民银行 | `gap_new_source` | `web_scrape` | PBC MLF 操作公告 | 待 Agent C | probe | ①-3 | none | ✅ |
| 5 | `mds:pbc_cn_rrr_large` | 大型银行存款准备金率 | 事件 | % | 人民银行 | `gap_new_source` | `web_scrape` / 利率水平表 | PBC 利率政策 | 阶梯稀疏序列 | probe 168h | ①-3 | none | ✅ |
| 6 | `mds:chinabond_cgb_2y` / `_10y` | 中债国债 2Y/10Y | 日 | % | 中央结算公司 | `gap_new_source` | `web_scrape` / API | yield.chinabond.com.cn 历史查询 | 对标日本 JGB 接入模式；待解析稳定端点 | probe 6–24h | ②-1 | none | ✅ |
| 7 | derived | 10Y−2Y 国债利差 | 日 | ppt | — | `gap_local_derived` | 计算层 | 上两条 | 入库后派生 | — | ②-2 | sub | ✅ |
| 8 | `mds:cfets_usdcny` / CFETS 指数 | 人民币汇率 | 日 | — | 交易中心 / SAFE | `gap_new_source` | 待定 | CFETS / SAFE | 与 BOP 模板交叉引用，不拼进 BOP | probe | ②-3 | none | ✅ |
| 9 | 国债/地方债/专项债余额或发行 | 政府债务融资 | 月 | 亿元 | 财政部 | `gap_new_source` | `web_scrape` | 财政部债务管理 / 国库司 | 见四本账审计 P1；与财政模板分工 | probe 24–72h | ④ | none | ✅ |

**合规备注**：只接官方公开统计或明确允许自动获取的页面；chinamoney / ChinaBond 需在 Agent C 阶段单独写 `fetchAcquisition` 与 robots/条款核验。禁止 Wind/TE 镜像充当一手源。

---

## §4 图表介绍（占位）

评审 1 通过并完成数据接入后再写 `chartIntroNotes`；文案不得暴露数据商管线或内部表名。

---

## §5 数据质量门

- 日度利率/曲线：允许节假日空缺，不得前向填充冒充成交日。
- 逆回购：无操作日若官方公告记录为 0，按源保真入库，不当缺失。
- 国债曲线：期限点必须来自同一曲线名称（中债国债），禁止混 AAA 信用债曲线。

---

## §6 验收勾选

- [ ] 指标选型评审（indicators-approved）
- [ ] 官方源探活 + fixture + seed/verify
- [ ] 模板与 docs 双件套
- [ ] 端到端 verify + 商业披露自检
