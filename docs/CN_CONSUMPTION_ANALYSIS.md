# 中国消费专题分析

> 本文档与宏观页内置模板、`cnConsumptionAnalysisLayout.ts`、`.cursor/prompts/cn-consumption-analysis-framework.md` 保持一致。

## 1. 核心问题与边界

本维度回答：中国居民消费动能在加速还是熄火？支撑来自刚需/餐饮还是可选耐用品？家庭信贷与地产财富渠道是在支撑还是拖累支出？

分析链条为：

`商品 vs 餐饮 → 城乡分化 → 限上组织化 → 汽车/家电 → 住户短/中长期贷 → 住户存款 → 商品房销售额 → 按揭脉冲`

社零总项同比只在中国经济 Overview 展示。V1 不接入可支配收入、调查失业率、消费者信心与网上零售；支付能力侧使用已入库的住户存贷款与地产销售/按揭作中国口径代理，不是美国式净财富/偿债比/核销链。

## 2. 分析层级

| 层级 | 问题 | 指标 | 模板/图 |
|------|------|------|---------|
| L1 | 商品冷还是餐饮相对抗跌？ | 商品零售、餐饮收入同比 | ①-1 |
| L1 | 城乡谁拖累？ | 城镇/乡村社零同比 | ①-2 |
| L2 | 限上组织化是否更弱？ | 限上商品/限上餐饮同比 | ①-3 |
| L2 | 可选耐用品是否先掉？ | 限上汽车类/家电类同比 | ①-4 |
| L3 | 消费贷还是房贷在扩张？ | 住户短期/中长期贷款累计增加 | ②-1 |
| L3 | 预防性储蓄是否抬升？ | 住户存款累计增加 | ②-2 |
| L4 | 地产财富渠道方向？ | 新建商品房销售额同比增长 | ②-3 |
| L4 | 按揭脉冲？ | 个人按揭贷款同比增长 | ②-4 |

## 3. 模板链条

| 顺序 | 模板 id | 名称 | 任务 |
|------|---------|------|------|
| ① | `builtin-cn-consumption-spending` | 消费 · 支出结构与景气 | 先看支出冷热与结构 |
| ② | `builtin-cn-consumption-capacity` | 消费 · 支付能力与信用代理 | 再看缓冲与杠杆代理 |

### 模板 ①：消费 · 支出结构与景气

| 图 | 标题 | 序列 | 图型 |
|----|------|------|------|
| 1 | 商品 vs 餐饮 | `mds:nbs_cn_retail_g_yoy`、`mds:nbs_cn_retail_c_yoy` | 折线 |
| 2 | 城乡分化 | `mds:nbs_cn_retail_u_yoy`、`mds:nbs_cn_retail_r_yoy` | 折线 |
| 3 | 限上组织化 | `mds:nbs_cn_retail_alg_yoy`、`mds:nbs_cn_retail_alc_yoy` | 折线 |
| 4 | 可选耐用品 | `mds:nbs_cn_retail_goods_5615be12_yoy`、`mds:nbs_cn_retail_goods_4bc87791_yoy` | 折线 |

### 模板 ②：消费 · 支付能力与信用代理

| 图 | 标题 | 序列 | 图型 |
|----|------|------|------|
| 1 | 住户信贷结构 | `mds:pbc_cn_household_short_loan_cumulative`、`mds:pbc_cn_household_medium_long_loan_cumulative` | 折线 |
| 2 | 住户存款缓冲 | `mds:pbc_cn_household_deposit_cumulative` | 柱 |
| 3 | 地产财富渠道 | `mds:nbs_cn_realestate_c90d590dd6f930c528` | 折线 |
| 4 | 按揭脉冲 | `mds:nbs_cn_realestate_2175047f5c92028793` | 折线 |

①② 的 mds key 零重复；不出现 `nbs_cn_retail_h_yoy`。

## 4. 口径与决策树

| 口径 | 正确用法 | 禁止 |
|------|----------|------|
| 社零餐饮 | 服务性消费高频代理 | 等同全部服务消费 |
| 限上品类 | 限额以上商品零售分项 | 等同乘用车销量/产量 |
| 住户贷款累计增加 | 年内累计增量 | 美国式消费信贷余额同比 |
| 住户存款累计增加 | 预防性储蓄流量代理 | 官方储蓄率 |
| 商品房销售额同比 | 财富/交易渠道 | 家庭净财富 |
| 个人按揭同比 | 住房杠杆脉冲 | 信用核销率 |

决策树：

1. 商品与汽车/家电同弱、餐饮尚可 → 商品/可选承压，服务性餐饮相对支撑。
2. 限上全面弱于城乡结构 → 组织化零售更差。
3. 短贷弱 + 存款强 → 加杠杆意愿弱、预防性储蓄升。
4. 销售额与按揭同弱 → 地产财富/杠杆渠道拖累。
5. 支出结构弱 + 支付能力代理弱 → 动能熄火且缓冲/信用不支持 V 型反转叙事。

## 5. 数据与验证

```bash
npm run data:verify-nbs-retail -- --db
npm run data:verify-pbc-monetary -- --db
npm run data:verify-nbs-realestate -- --db
```

限上汽车/家电已纳入 `nbs-retail` 正式 seed/sync/verify；发布包仍为 `cn.nbs.retail-sales`。

## 6. V2 缺口

居民人均可支配收入、城镇调查失业率、消费者信心、实物商品网上零售：见 `docs/specs/cn-consumption.spec.md` §3.1。
