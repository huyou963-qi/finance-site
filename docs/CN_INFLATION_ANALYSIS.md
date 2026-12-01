# 中国通胀专题分析

> 本文档与宏观页内置模板、`cnInflationAnalysisLayout.ts`、`.cursor/prompts/cn-inflation-analysis-framework.md` 保持一致。

## 1. 核心问题与边界

本维度回答：本轮价格压力是食品/能源式边缘冲击，还是核心商品与服务的粘性通胀（或通缩）？上游 PPI 与 PMI 价格是否正在向居民端传导？

分析链条为：

`食品 vs 核心 → 边缘冲击（食品环比 + 能源代理） → 消费品/服务/居住 → 发布月环比 → PPI 结构 → PMI 价格 → 能源上游与非制造端`

总水平 CPI/PPI 同比只在中国经济 Overview 展示；本专题不重画这两条。中国官方没有独立「CPI 能源」和 OER，因此用交通通信 + PPI 炼化/开采作能源代理，用 CPI 居住代替美国 OER 叙事。

## 2. 分析层级

| 层级 | 问题 | 指标 | 模板/图 |
|------|------|------|---------|
| L0 | 食品冲击还是核心粘性？ | 食品烟酒同比、不包括食品和能源同比 | ①-1 |
| L1 | 边缘冲击是否消退？ | 食品环比、交通通信同比、石油煤炭加工同比 | ①-2 |
| L2 | 粘性在商品、服务还是居住？ | 消费品、服务、居住同比 | ①-3 |
| L3 | 发布月动能 | 核心环比、非食品环比 | ①-4 |
| L4 | 上游是否分化/传导？ | PPI 生产资料/生活资料、制造业与非制造业 PMI 价格、油气开采与电力热力 | ② 全部 |

## 3. 模板链条

| 顺序 | 模板 id | 名称 | 任务 |
|------|---------|------|------|
| ① | `builtin-cn-inflation-overview` | 通胀诊断 · 总览 | 先判断冲击来源与结构粘性 |
| ② | `builtin-cn-inflation-pass-through` | 通胀传导 · 上游与景气价格 | 再判断上游与景气价格是否同向 |
| ③ | `builtin-cn-inflation-subitems` | CPI 分项 · 环比矩阵 | 分项官方环比横截面（未季调） |

### 模板 ①：通胀诊断 · 总览

| 图 | 标题 | 序列 | 图型 |
|----|------|------|------|
| 1 | 食品 vs 核心 | `mds:nbs_cn_cpi_food_tobacco_yoy`、`mds:nbs_cn_cpi_core_yoy` | 折线 |
| 2 | 边缘冲击 | `mds:nbs_cn_cpi_food_tobacco_mom`（柱）、`mds:nbs_cn_cpi_transport_yoy`、`mds:nbs_cn_ppi_petroleum_coal_yoy` | 柱+折线 |
| 3 | 结构 | `mds:nbs_cn_cpi_consumer_goods_yoy`、`mds:nbs_cn_cpi_services_yoy`、`mds:nbs_cn_cpi_residence_yoy` | 折线 |
| 4 | 发布月动能 | `mds:nbs_cn_cpi_core_mom`、`mds:nbs_cn_cpi_non_food_mom` | 柱 |

### 模板 ②：通胀传导 · 上游与景气价格

| 图 | 标题 | 序列 | 图型 |
|----|------|------|------|
| 1 | PPI 结构 | `mds:nbs_cn_ppi_production_materials_yoy`、`mds:nbs_cn_ppi_consumer_materials_yoy` | 折线 |
| 2 | 制造业 PMI 价格 | `mds:nbs_cn_mfg_input_prices`、`mds:nbs_cn_mfg_output_prices` | 折线（水平，50 荣枯） |
| 3 | 能源上游 | `mds:nbs_cn_ppi_oil_gas_mining_yoy`、`mds:nbs_cn_ppi_power_heat_yoy` | 折线 |
| 4 | 非制造端价格 | `mds:nbs_cn_non_mfg_input_prices`、`mds:nbs_cn_non_mfg_sales_prices` | 折线（水平，50 荣枯） |

①② 的 mds key 零重复：① 看炼化与交通通信，② 看开采与电力热力。③ 为自取数表格（`selectedKeys` 为空），行集见 `cnCpiMomMatrixCatalog.ts`，直接读官方 `*_mom` / `*_yoy`，不由「上年同月=100」指数推算环比。

### 模板 ③：CPI 分项 · 环比矩阵

| 图 | 标题 | 内容 |
|----|------|------|
| 1 | 中国 CPI 分项环比 | 总项 → 八大类 → 非食品/消费品/服务 → 核心；列=近月环比 + 结束月同比 + 2025 基期定基权数（结构项无官方权数处留空）。 |

## 4. 口径与决策树

| 口径 | 正确用法 | 禁止 |
|------|----------|------|
| 食品烟酒 | 含在外餐饮与烟酒 | 写成纯食品 |
| 交通通信 | 能源最近居民端代理 | 写成 CPI 能源 |
| 居住 | CPI 居住类 | 等同 OER / 70 城房价 |
| PMI 价格 | 扩散指数 | 当作同比增速 |

决策树：

1. 食品高、核心稳 → 食品主导的 Headline 波动；核心无趋势压力。
2. 核心与服务/居住同向上 → 需求侧或住房相关粘性。
3. 核心低 + 生产资料深负 + PMI 价格 <50 → 上游通缩向中游扩散，居民端仍偏弱。
4. 生活资料/PMI 出厂回升而核心仍低 → 传导未完成或终端需求不足。

## 5. 数据与验证

```bash
npm run data:verify-nbs-cpi -- --db
npm run data:verify-nbs-ppi -- --db
npm run data:verify-nbs-pmi -- --db
```

完整图槽与占用表见 [docs/specs/cn-inflation.spec.md](./specs/cn-inflation.spec.md)。生产库系统模板仍需 admin 在宏观页模板库保存后写入 `SystemMacroChartPrefs`。
