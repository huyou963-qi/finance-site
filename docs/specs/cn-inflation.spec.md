# 中国通胀专题分析维度 Spec

> 按 Agent A→D→E 流程：全部指标复用既有 NBS CPI / PPI / PMI 官方序列，无新外部数据源（Agent B/C 跳过）。
> Overview 只保留 CPI/PPI 总项同比作名义锚；本维度负责食品 vs 核心、结构与上游传导。

---

## §0 元信息

| 字段 | 值 |
|------|----|
| dimension id | `cn-inflation` |
| 中文名 | 中国通胀专题：食品/核心诊断与上游价格传导 |
| 内置文件夹 id | `folder-builtin-cn-inflation` |
| 模板 id 前缀 | `builtin-cn-inflation-` |
| 分支 | `cursor/cn-inflation-templates-64bc` |
| 状态 | `template-ready` |
| 对应框架页维度 | `inflation` |
| 数据盘点 | 2026-12-01：`data:verify-nbs-cpi -- --db`、`data:verify-nbs-ppi -- --db`、`data:verify-nbs-pmi -- --db` 全部通过。拟用 18 条均为 `reuse_verified`；不重画 `nbs_cn_cpi_headline_yoy` / `nbs_cn_ppi_headline_yoy`。 |
| 评审记录 | 2026-12-01：评审稿确认两套模板（总览 + 传导）、食品 vs 核心作 L0 锚、不做八大类矩阵与新抓源。 |

---

## §1 分析框架

### 1.1 核心问题（L0）

本轮价格压力是食品/能源式边缘冲击，还是核心商品与服务的粘性通胀（或通缩）？上游 PPI 与 PMI 价格是否正在向居民端传导？

判断顺序：

`食品 vs 核心剪刀差 → 食品环比与能源代理 → 消费品/服务/居住结构 → 发布月环比动能 → PPI 生产资料/生活资料 → PMI 价格领先 → 能源上游与非制造端价格`

### 1.2 分析层级

| 层级 | 问题 | 主要指标（显示名） | 落到模板/图 |
|------|------|--------------------|-------------|
| L0 | 是食品冲击还是核心粘性？ | 食品烟酒及在外餐饮同比、不包括食品和能源同比 | ①-1 |
| L1 | 边缘冲击是否消退？能源侧是否同向？ | 食品烟酒环比、交通通信同比、石油煤炭及其他燃料加工业同比 | ①-2 |
| L2 | 粘性落在商品、服务还是居住？ | 消费品同比、服务同比、居住同比 | ①-3 |
| L3 | 发布月动能是否确认趋势？ | 不包括食品和能源环比、非食品环比 | ①-4 |
| L4 | 上游生产资料与生活资料是否分化？ | 生产资料同比、生活资料同比 | ②-1 |
| L4 | PMI 价格是否领先转折？ | 制造业 PMI 投入/出厂价格 | ②-2 |
| L4 | 能源上游与公用事业是否支持居民端代理？ | 油气开采业同比、电力热力同比 | ②-3 |
| L4 | 非制造端价格是否同步？ | 非制造业 PMI 投入品/销售价格 | ②-4 |

### 1.3 与现有模板的分工

| 相邻主题 | 归属 | 本维度不做 |
|----------|------|------------|
| 中国经济 Overview | CPI/PPI 总项同比名义锚 | 不重画 `nbs_cn_cpi_headline_yoy` / `nbs_cn_ppi_headline_yoy`；文案引用 Overview |
| 中国房地产专题 | 70 城房价、开发销售 | 不占用 70 城价格指数；「居住」仅用 CPI 居住 |
| 中国消费专题 | 社零分项 | 不用社零解释通胀 |
| 中国工业/库存专题 | 工业增加值、利润、产能利用率 | 不占用工业量；只用 PPI 与 PMI 价格 |
| 美国 CPI | Headline vs Core、OER、能源分项 | 不照搬美国口径；中国无独立 CPI 能源、无 OER |

### 1.4 口径纪律

| 口径 | 正确用法 | 禁止解释 |
|------|----------|----------|
| 食品烟酒及在外餐饮 | 含在外餐饮与烟酒的官方类 | 不得写成「纯食品篮子」 |
| 不包括食品和能源 | 官方核心 CPI | 不得与「非食品」混用 |
| 交通通信 | 能源最近官方居民端代理 | 不得写成「CPI 能源」 |
| 居住 | 租房/水电等 CPI 居住类 | 不得等同美国 OER 或 70 城房价 |
| PPI 出厂价 | 生产资料/生活资料及行业出厂同比 | 不含购进价；行业同比不是贡献率 |
| PMI 价格分项 | 扩散指数，50 为荣枯线 | 不是同比增速；单月越线不等于 CPI 已拐 |

---

## §2 模板规划

| 顺序 | 模板 id | 名称 | 何时加载 |
|------|---------|------|----------|
| ① | `builtin-cn-inflation-overview` | 通胀诊断 · 总览 | 默认第一步 |
| ② | `builtin-cn-inflation-pass-through` | 通胀传导 · 上游与景气价格 | 总览后看上游是否传导 |
| ③ | `builtin-cn-inflation-subitems` | CPI 分项 · 环比矩阵 | 分项横截面（`cnCpiMomMatrix`，自取数） |

### 模板 ①：通胀诊断 · 总览

| 图 | slotTitle | 序列（显示名） | 轴 | 图型 |
|----|-----------|----------------|----|------|
| 1 | 食品 vs 核心：冲击还是粘性 | 食品烟酒及在外餐饮同比、不包括食品和能源同比 | left | timeSeries/line |
| 2 | 边缘冲击：食品环比与能源代理 | 食品烟酒环比（柱）、交通通信同比、石油煤炭及其他燃料加工业同比 | left | timeSeries/bar+line |
| 3 | 结构：消费品 / 服务 / 居住 | 消费品同比、服务同比、居住同比 | left | timeSeries/line |
| 4 | 发布月动能：核心与非食品环比 | 不包括食品和能源环比、非食品环比 | left | timeSeries/bar |

### 模板 ②：通胀传导 · 上游与景气价格

| 图 | slotTitle | 序列（显示名） | 轴 | 图型 |
|----|-----------|----------------|----|------|
| 1 | PPI 结构：生产资料 vs 生活资料 | 生产资料同比、生活资料同比 | left | timeSeries/line |
| 2 | 景气价格领先：制造业 PMI | 主要原材料购进价格、出厂价格 | left | timeSeries/line |
| 3 | 能源上游：开采与公用事业 | 石油和天然气开采业同比、电力热力生产和供应业同比 | left | timeSeries/line |
| 4 | 非制造端价格确认 | 非制造业投入品价格、销售价格 | left | timeSeries/line |

跨模板零重复：① 用石油煤炭+交通通信看「居民端代理+炼化」；② 用油气开采+电力热力看「开采与公用事业」。③ `selectedKeys` 为空，表格自取官方 `*_mom`/`*_yoy`（13 分项）与 2025 基期权数快照，不占用 selectedKeys 去重账本；同比/环比用官方公布值，禁止由「上年同月=100」指数差分；不编造未公布权数。

### 模板 ③：CPI 分项 · 环比矩阵

| 图 | slotTitle | 序列 | 轴 | 图型 |
|----|-----------|------|----|------|
| 1 | 中国 CPI 分项环比 | 见 `cnCpiMomMatrixCatalog.ts`（总项、八大类、非食品、消费品、服务、核心；权重列=2025 基期定基权数） | — | `cnCpiMomMatrix` |

---

## §3 指标清单

| # | seriesKey | 显示名 | 频率 | 单位 | 发布机构 | 获取状态 | 获取方式 kind | 源标识 | 历史/核验证据 | 调度方式 | 模板/图槽 | 计算 | 去重 |
|---|-----------|--------|------|------|----------|----------|---------------|--------|---------------|----------|-----------|------|------|
| 1 | `mds:nbs_cn_cpi_food_tobacco_yoy` | 食品烟酒及在外餐饮同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify-nbs-cpi 130 点 | `cn.nbs.cpi` | none | ✅ |
| 2 | `mds:nbs_cn_cpi_core_yoy` | 不包括食品和能源同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 70 点 | `cn.nbs.cpi` | none | ✅ |
| 3 | `mds:nbs_cn_cpi_food_tobacco_mom` | 食品烟酒及在外餐饮环比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 130 点 | `cn.nbs.cpi` | none | ✅ |
| 4 | `mds:nbs_cn_cpi_transport_yoy` | 交通通信同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 130 点 | `cn.nbs.cpi` | none | ✅ |
| 5 | `mds:nbs_cn_ppi_petroleum_coal_yoy` | 石油、煤炭及其他燃料加工业同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-ppi | verify-nbs-ppi | `cn.nbs.ppi` | none | ✅ |
| 6 | `mds:nbs_cn_cpi_consumer_goods_yoy` | 消费品同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 70 点 | `cn.nbs.cpi` | none | ✅ |
| 7 | `mds:nbs_cn_cpi_services_yoy` | 服务同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 70 点 | `cn.nbs.cpi` | none | ✅ |
| 8 | `mds:nbs_cn_cpi_residence_yoy` | 居住同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 322 点 | `cn.nbs.cpi` | none | ✅ |
| 9 | `mds:nbs_cn_cpi_core_mom` | 不包括食品和能源环比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 70 点 | `cn.nbs.cpi` | none | ✅ |
| 10 | `mds:nbs_cn_cpi_non_food_mom` | 非食品环比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-cpi | verify 70 点 | `cn.nbs.cpi` | none | ✅ |
| 11 | `mds:nbs_cn_ppi_production_materials_yoy` | 生产资料同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-ppi | verify-nbs-ppi | `cn.nbs.ppi` | none | ✅ |
| 12 | `mds:nbs_cn_ppi_consumer_materials_yoy` | 生活资料同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-ppi | verify-nbs-ppi | `cn.nbs.ppi` | none | ✅ |
| 13 | `mds:nbs_cn_mfg_input_prices` | 制造业PMI：主要原材料购进价格 | 月 | 指数 | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-pmi | verify 263 点 | 既有 PMI 包 | none | ✅ |
| 14 | `mds:nbs_cn_mfg_output_prices` | 制造业PMI：出厂价格 | 月 | 指数 | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-pmi | verify 130 点 | 既有 PMI 包 | none | ✅ |
| 15 | `mds:nbs_cn_ppi_oil_gas_mining_yoy` | 石油和天然气开采业同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-ppi | verify-nbs-ppi | `cn.nbs.ppi` | none | ✅ |
| 16 | `mds:nbs_cn_ppi_power_heat_yoy` | 电力、热力生产和供应业同比 | 月 | % | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-ppi | verify-nbs-ppi | `cn.nbs.ppi` | none | ✅ |
| 17 | `mds:nbs_cn_non_mfg_input_prices` | 非制造业PMI：投入品价格 | 月 | 指数 | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-pmi | verify 239 点 | 既有 PMI 包 | none | ✅ |
| 18 | `mds:nbs_cn_non_mfg_sales_prices` | 非制造业PMI：销售价格 | 月 | 指数 | 国家统计局 | `reuse_verified` | `rest_api_existing` | nbs-pmi | verify 239 点 | 既有 PMI 包 | none | ✅ |

引用但不占用：`nbs_cn_cpi_headline_yoy`、`nbs_cn_ppi_headline_yoy`（Overview ②-3）。

---

## §4 文案

### 4.1 description

- ①：【第一步 · 通胀诊断】从食品 vs 核心剪刀差进入边缘冲击与商品/服务/居住结构，再用核心与非食品环比确认发布月动能。总水平 CPI/PPI 同比见中国经济 Overview；交通通信是能源代理而非官方「CPI 能源」。
- ②：【第二步 · 上游传导】从 PPI 生产资料/生活资料进入制造业 PMI 价格，再交叉验证能源上游与非制造端价格是否同向。PMI 价格是扩散指数（50 荣枯），不是同比。

### 4.2 chartIntroNotes

**①**

- 0：食品烟酒同比明显高于核心，说明 Headline 波动多由食品主导；两者同向上/下才更接近广泛价格压力。总项同比见经济 Overview。
- 1：食品环比单月脉冲后回落，冲击偏短暂；若交通通信与石油煤炭加工同比同向上，能源侧在强化边缘压力——交通通信含通信，不能写成 CPI 能源。
- 2：消费品、服务与居住同比分化时，粘性落在偏强的一段；居住是 CPI 居住类，不是 OER，也不是 70 城房价。
- 3：核心与非食品环比连续偏弱，确认下行动能；单月反弹需结合图 1–2，避免把基数或季节因素写成趋势反转。

**②**

- 0：生产资料深负而生活资料企稳，上游通缩尚未充分传到生活侧；两者同向下探才更接近广泛工业通缩。
- 1：投入价格领先出厂价格；两者持续低于 50，预示出厂与中游价格仍承压。扩散指数不是同比增速。
- 2：油气开采与电力热力同比同向，支持能源链上游压力；与总览图 2 的炼化/交通通信对照，判断是否传到居民端。
- 3：非制造投入与销售价格同步回升，服务/建筑端价格改善；若制造端回升而非制造仍弱，传导偏局部。

### 4.3 决策树

- 食品高、核心稳 → 食品主导的 Headline 波动；核心无趋势压力
- 核心与服务/居住同向上 → 需求侧或住房相关粘性
- 核心低 + 生产资料深负 + PMI 价格 <50 → 上游通缩向中游扩散，居民端仍偏弱
- 生活资料/PMI 出厂回升而核心仍低 → 传导未完成或终端需求不足

---

## §5 验收要点

- 两模板各 4 图；跨模板 mds key 零重复
- 不出现 Headline CPI/PPI 同比序列
- chartIntroNotes 含食品烟酒口径、交通通信代理、居住≠OER、PMI 荣枯线说明
- `USED-INDICATORS.md` 已回写本维度占用表

---

## §6 检查清单

- [x] §3 入库优先盘点完成（全 `reuse_verified`）
- [x] 去重对照 USED-INDICATORS（未占用 Overview 总项同比）
- [x] 模板 layout + 注册 + 文档 + prompt
- [ ] Agent E 页面验收 / admin 冻结生产库模板
