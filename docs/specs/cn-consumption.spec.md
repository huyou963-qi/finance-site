# Spec：中国消费专题（cn-consumption）

> V1：支出结构复用社零（避开 Overview 社零总项），支付能力侧复用住户信贷/存款与商品房销售代理。
> 居民可支配收入、调查失业率、消费者信心、网上零售标为 `gap_new_source`，本批次不新抓源。

---

## §0 元信息

| 字段 | 值 |
|------|----|
| dimension id | `cn-consumption` |
| 中文名 | 中国消费：支出结构与支付能力代理 |
| 内置文件夹 id | `folder-builtin-cn-consumption` |
| 模板 id 前缀 | `builtin-cn-consumption-` |
| 分支 | `cursor/macro-cn-consumption-e89b` |
| 状态 | `template-ready` |
| 对应框架页维度 | `consumption` |
| 数据盘点 | 2026-12-01：社零结构 6 条同比、汽车/家电限上品类同比、PBC 住户短/中长期贷与住户存款累计、新建商品房销售额同比、个人按揭贷款同比均在库且有观测；限上品类纳入 `nbs-retail` 正式 seed/sync/verify。 |
| 评审记录 | 2026-12-01：确认 V1 选项 2（零售结构 + 已入库支付能力代理；收入/信心缺口文档化）。2026-12-01：与 `cn-housing` 划界——本维保留销售额总项与个人按揭代理，住宅分项/70 城/定金贷款自筹归住房模板。 |

---

## §1 分析框架

### 1.1 核心问题（L0）

中国居民消费动能在加速还是熄火？支撑来自刚需/餐饮还是可选耐用品？家庭信贷与地产财富渠道是在支撑还是拖累支出？收入与信心是否跟上销售（V2）？

**带着问题设计（对标美国消费双模板，改写中国口径）**：

| 问题 | 美国对应 | 中国 V1 答案 | 差异 |
|------|----------|--------------|------|
| 支出冷热？ | RSXFS 零售贸易 | 商品 vs 餐饮同比（不用 Overview 社零总项） | 无 RSXFS；用结构而非总项 |
| 结构谁驱动？ | PCE 耐用品/服务 | 限上汽车/家电 + 城乡社零 | 名义社零，非实际 PCE |
| 意愿领先？ | 密歇根信心 | **缺口**（消费者信心） | V2；不硬凑 PMI 冒充信心 |
| 储蓄缓冲？ | 个人储蓄率 | 住户存款累计增加 | 流量≠储蓄率 |
| 财富效应？ | 家庭净财富 | 新建商品房销售额总项同比 | 交易渠道代理，非净财富 |
| 消费信贷？ | TOTALSL/REVOLSL | 住户短期贷款累计 | 累计增量≠余额同比 |
| 偿债/核销？ | TDSP / CORCCACBS | **缺口** | 不做假对应 |
| 收入能力？ | （周期域收入） | **缺口** 人均可支配收入 | Overview 已标明 v2 |

判断顺序：

`商品 vs 餐饮 → 城乡分化 → 限上组织化零售 → 汽车/家电可选消费 → 住户短贷/中长期贷 → 住户存款缓冲 → 商品房销售财富渠道 → 按揭脉冲`

### 1.2 分析层级

| 层级 | 问题 | 主要指标（显示名） | 落到模板/图 |
|------|------|--------------------|-------------|
| L1 | 商品冷、餐饮热，还是全面走弱？ | 商品零售 / 餐饮收入当月同比 | ①-1 |
| L1 | 城镇与乡村谁在拖累？ | 城镇 / 乡村社零同比 | ①-2 |
| L2 | 限上（组织化）是否更弱？ | 限上商品 / 限上餐饮同比 | ①-3 |
| L2 | 可选耐用品是否先掉？ | 限上汽车类 / 家电类同比 | ①-4 |
| L3 | 消费贷还是房贷在扩张？ | 住户短期 / 中长期贷款累计增加 | ②-1 |
| L3 | 预防性储蓄是否抬升？ | 住户存款累计增加 | ②-2 |
| L4 | 地产销售财富渠道方向？ | 新建商品房销售额累计同比 | ②-3 |
| L4 | 居民按揭脉冲？ | 个人按揭贷款累计同比 | ②-4 |

### 1.3 与现有模板的分工

| 相邻主题 | 归属 | 本维度不做 |
|----------|------|------------|
| 中国经济 Overview | 社零总项当月同比 `nbs_cn_retail_h_yoy` | 不重画社零总项；不以社零代表全部服务消费或收入 |
| 中国通胀专题 | CPI 消费品/服务/居住 | 不用价格结构解释支出动能 |
| 中国财政 | 个人所得税累计同比 | 不占用 PIT 作收入代理 |
| 中国金融条件与流动性 | M1/M2、社融、贷款总项 | 只占用住户短/中长期贷与住户存款分项；不重画总量货币信贷 |
| 中国住房与地产（`cn-housing`） | 住宅开竣工/销售分项、70 城价格、定金/国内贷款/自筹与到位资金 | 本维只占用销售额**总项**同比与个人按揭同比作消费侧代理；不占用住宅分项、70 城或开发商资金结构 |
| 中国劳动力与收入（未来） | 可支配收入、失业率、工资 | V1 明示缺口，不填 legacy |

### 1.4 口径纪律

| 口径 | 正确用法 | 禁止解释 |
|------|----------|----------|
| 社零餐饮 | 近似服务消费的高频代理 | 等同全部服务消费 / PCE 服务 |
| 限上品类 | 限额以上单位商品零售分项金额同比 | 等同全国乘用车销量或产量 |
| 住户贷款累计增加 | 人民银行公布的年内累计增量（亿元） | 写成美国式消费信贷余额同比或偿债比率 |
| 住户存款累计增加 | 预防性储蓄/缓冲的流量代理 | 写成个人储蓄率 |
| 新建商品房销售额同比 | 地产财富/交易渠道方向 | 写成家庭净财富 |
| 个人按揭贷款同比 | 居民住房杠杆脉冲 | 写成信用质量/核销率 |

---

## §2 模板规划

| 顺序 | 模板 id | 名称 | 何时加载 |
|------|---------|------|----------|
| ① | `builtin-cn-consumption-spending` | 消费 · 支出结构与景气 | 默认第一步 |
| ② | `builtin-cn-consumption-capacity` | 消费 · 支付能力与信用代理 | 支出结构后看缓冲与杠杆 |

### 模板 ①：消费 · 支出结构与景气

| 图 | slotTitle | 序列（显示名） | 轴 | 图型 |
|----|-----------|----------------|----|------|
| 1 | 商品 vs 餐饮 | 商品零售同比、餐饮收入同比 | left | timeSeries/line |
| 2 | 城乡分化 | 城镇社零同比、乡村社零同比 | left | timeSeries/line |
| 3 | 限上组织化：商品 vs 餐饮 | 限上商品零售同比、限上餐饮收入同比 | left | timeSeries/line |
| 4 | 可选耐用品：汽车 vs 家电 | 限上汽车类同比、限上家电类同比 | left | timeSeries/line |

### 模板 ②：消费 · 支付能力与信用代理

| 图 | slotTitle | 序列（显示名） | 轴 | 图型 |
|----|-----------|----------------|----|------|
| 1 | 住户信贷结构：短期 vs 中长期 | 住户短期贷款累计增加、住户中长期贷款累计增加 | left | timeSeries/line |
| 2 | 住户存款缓冲 | 住户存款累计增加 | left | timeSeries/bar |
| 3 | 地产财富渠道：销售额 | 新建商品房销售额同比增长 | left | timeSeries/line |
| 4 | 按揭脉冲 | 个人按揭贷款同比增长 | left | timeSeries/line |

跨模板零重复。不出现 `nbs_cn_retail_h_yoy`。

---

## §3 指标清单

| # | seriesKey | 显示名 | 频率 | 单位 | 发布机构 | 获取状态 | 获取方式 kind | 源标识 | 历史/核验证据 | 调度方式 | 模板/图槽 | 计算 | 去重 |
|---|-----------|--------|------|------|----------|----------|---------------|--------|---------------|----------|-----------|------|------|
| 1 | `mds:nbs_cn_retail_g_yoy` | 商品零售同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 172 点→2026-10 | `cn.nbs.retail-sales` | ①-1 | none | ✅ |
| 2 | `mds:nbs_cn_retail_c_yoy` | 餐饮收入同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 172 点→2026-10 | `cn.nbs.retail-sales` | ①-1 | none | ✅ |
| 3 | `mds:nbs_cn_retail_u_yoy` | 城镇社零同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 172 点→2026-10 | `cn.nbs.retail-sales` | ①-2 | none | ✅ |
| 4 | `mds:nbs_cn_retail_r_yoy` | 乡村社零同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 172 点→2026-10 | `cn.nbs.retail-sales` | ①-2 | none | ✅ |
| 5 | `mds:nbs_cn_retail_alg_yoy` | 限上商品零售同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 172 点→2026-10 | `cn.nbs.retail-sales` | ①-3 | none | ✅ |
| 6 | `mds:nbs_cn_retail_alc_yoy` | 限上餐饮收入同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-retail | 160 点→2026-10 | `cn.nbs.retail-sales` | ①-3 | none | ✅ |
| 7 | `mds:nbs_cn_retail_goods_5615be12_yoy` | 限上汽车类同比 | 月 | % | 国家统计局 | `reuse_needs_repair`→正式化 | `rest_api_existing` | nbs-retail goods | 322 点→2026-10 | `cn.nbs.retail-sales` | ①-4 | none | ✅ |
| 8 | `mds:nbs_cn_retail_goods_4bc87791_yoy` | 限上家电类同比 | 月 | % | 国家统计局 | `reuse_needs_repair`→正式化 | `rest_api_existing` | nbs-retail goods | 322 点→2026-10 | `cn.nbs.retail-sales` | ①-4 | none | ✅ |
| 9 | `mds:pbc_cn_household_short_loan_cumulative` | 住户短期贷款累计增加 | 月 | 亿元 | 中国人民银行 | `reuse_verified` | `web_scrape_existing` | pbc-monetary | 109 点→2026-10 | `cn.pbc.monetary-credit` | ②-1 | none | ✅ |
| 10 | `mds:pbc_cn_household_medium_long_loan_cumulative` | 住户中长期贷款累计增加 | 月 | 亿元 | 中国人民银行 | `reuse_verified` | `web_scrape_existing` | pbc-monetary | 109 点→2026-10 | `cn.pbc.monetary-credit` | ②-1 | none | ✅ |
| 11 | `mds:pbc_cn_household_deposit_cumulative` | 住户存款累计增加 | 月 | 亿元 | 中国人民银行 | `reuse_verified` | `web_scrape_existing` | pbc-monetary | 155 点→2026-10 | `cn.pbc.monetary-credit` | ②-2 | none | ✅ |
| 12 | `mds:nbs_cn_realestate_c90d590dd6f930c528` | 新建商品房销售额同比增长 | 月 | % | 国家统计局 | `reuse_verified` | `web_scrape_existing` | nbs-realestate | 31 点→2026-10 | `cn.nbs.real-estate-property` | ②-3 | none | ✅ |
| 13 | `mds:nbs_cn_realestate_2175047f5c92028793` | 个人按揭贷款同比增长 | 月 | % | 国家统计局 | `reuse_verified` | `web_scrape_existing` | nbs-realestate | 41 点→2026-10 | `cn.nbs.real-estate-property` | ②-4 | none | ✅ |

### §3.1 明示缺口（本任务不接入）

| 候选 | 用途 | 状态 |
|------|------|------|
| 居民人均可支配收入（名义/实际） | 购买力 | `gap_new_source` → 劳动力与收入维度 |
| 城镇调查失业率 | 就业缓冲 | `gap_new_source` |
| 消费者信心指数 | 意愿领先 | `gap_new_source`（需合规官方源） |
| 实物商品网上零售 | 渠道结构 | `gap_new_source` |

引用但不占用：`nbs_cn_retail_h_yoy`（Overview ①-4）。

---

## §4 文案

### 4.1 description

- ①：【第一步 · 支出结构】按商品/餐饮 → 城乡 → 限上组织化 → 汽车/家电，判断消费冷热与结构。社零总项见中国经济 Overview。
- ②：【第二步 · 支付能力代理】用住户短/中长期贷、住户存款、商品房销售额与按揭同比观察缓冲与杠杆。这是中国口径代理，不是美国式净财富/偿债比/核销链。

### 4.2 chartIntroNotes

**①**

- 0：商品与餐饮同比同向下探=全面走弱；餐饮明显好于商品=商品承压、服务性餐饮相对抗跌。
- 1：城镇弱于乡村或反之，提示区域/收入分层；单月季节因素需对照图 1。
- 2：限上弱于整体结构时，组织化零售更差；限上餐饮与限上商品剪刀差看企业端景气。
- 3：汽车/家电同比领先走弱，常标志可选耐用品收缩；不等同乘用车销量或产量。

**②**

- 0：短贷偏消费、中长期偏房贷/经营；短贷收缩而中长期仍高，不等于消费信贷改善。
- 1：住户存款累计增加抬升=预防性储蓄倾向；不是官方储蓄率。
- 2：销售额同比转负削弱财富/交易渠道；不是家庭净财富。
- 3：按揭同比回升需对照图 1 中长期贷与图 3 销售，避免把政策脉冲写成消费复苏。

### 4.3 决策树

| 观察 | 图 | 结论倾向 |
|------|----|----------|
| 商品与汽车/家电同弱、餐饮尚可 | ①1+①4 | 商品/可选承压，服务性餐饮相对支撑 |
| 限上全面弱于城乡结构 | ①2+①3 | 组织化零售更差 |
| 短贷弱 + 存款强 | ②1+②2 | 加杠杆意愿弱、预防性储蓄升 |
| 销售额与按揭同弱 | ②3+②4 | 地产财富/杠杆渠道拖累 |
| 支出结构弱 + 支付能力代理弱 | ①+② | 动能熄火且缓冲/信用不支持 V 型反转叙事 |

---

## §5 交付路径

| 产物 | 路径 |
|------|------|
| Layout | `src/lib/data/cnConsumptionAnalysisLayout.ts` |
| Goods catalog | `src/lib/data/scheduler/nbsRetail/catalog.ts` |
| 分析文档 | `docs/CN_CONSUMPTION_ANALYSIS.md` |
| Framework prompt | `.cursor/prompts/cn-consumption-analysis-framework.md` |
| 负面清单 | `docs/specs/USED-INDICATORS.md` |

---

## §6 检查清单

- [x] §3 入库优先盘点（13 条复用；4 条缺口仅文档）
- [x] 去重对照 USED-INDICATORS（未占用社零总项 / PIT / CPI 结构）
- [x] 限上品类正式化进 nbs-retail seed/sync/verify
- [x] 模板 layout + 注册 + 文档 + prompt
- [ ] Agent E 页面验收 / admin 冻结生产库模板
