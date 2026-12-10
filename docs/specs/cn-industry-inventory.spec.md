# Spec：中国工业利润、存货与产能利用率（cn-industry-inventory）

## 1. 范围

- 规模以上工业企业财务 headline：利润总额累计同比/累计额、营业收入累计同比、产成品存货同比/月末余额；
- 工业产能利用率季度当季值：全工业、制造业、采矿业；
- 国家数据 UUID/JSON 全历史幂等入库；V1 硬编码 ~8 条序列，不扩行业分项；
- 发布包日历驱动后续更新（财务月报 + 产能利用率季报）。

不包含由累计数倒推的当月利润/环比，也不把工业增加值（`nbs-industrial`）并入本域。

## 2. 指标代码

| code | 口径 | 频 | 单位 | indicator UUID |
|------|------|----|------|----------------|
| `nbs_cn_ie_profit_headline_cyoy` | 利润总额累计增长 | 月 | % | `7f30595d047445e0a3880ab928795892` |
| `nbs_cn_ie_profit_headline_amount` | 利润总额累计值 | 月 | 亿元 | `5d98d24036dd4dbebf7f5c0a80753df6` |
| `nbs_cn_ie_revenue_headline_cyoy` | 营业收入累计增长 | 月 | % | `84117bfe6f1b4a299d0db210deb5ad36` |
| `nbs_cn_ie_fg_inv_headline_yoy` | 产成品存货增减 | 月 | % | `e00c23ba6ffc45ae86757ce81f1c1997` |
| `nbs_cn_ie_fg_inv_headline_level` | 产成品存货本月末 | 月 | 亿元 | `f67df29d7067437f88bcc2dbce9ef677` |
| `nbs_cn_caputil_headline_q` | 工业产能利用率当季值 | 季 | % | `57ae79552303418087eee8f4f35b4368` |
| `nbs_cn_caputil_mfg_q` | 制造业产能利用率当季值 | 季 | % | `b26d4afe7263486a8573e2d4f55b2f65` |
| `nbs_cn_caputil_mining_q` | 采矿业产能利用率当季值 | 季 | % | `f03e03480beb44999f818a3c4e80b946` |

完整定义见 `src/lib/data/scheduler/nbsIndustrialEnterprise/catalog.ts`。

## 3. 获取方案

kind: `rest_api_existing`（国家数据 `queryIndicatorsByCid` + `stream/esData`，复用 `nbsDataApi.ts`）。

### 3.1 调研记录

- 财务目录 cid：`d760d189206642ce8afad57640408e09`（月度）；
- 产能利用率目录 cid：`56a7def4ab0749d8800eab2415f90b54`（季度，`rootId=NBS_QUARTERLY_ROOT_ID`）； // pragma: allowlist secret
- 日期规则：`YYYYMM` → UTC 月首；季度 `YYYY0nSS` → 该季末月 1 日 UTC；
- 回填起点按目录配置执行（财务 2012 年，产能利用率 2013 年），首次调度也不得请求更早口径的数据；
- 数值规则：官方原值入库；% 合法约 `[-100,300]`（财务）或 `[0,100]`（产能）；金额亿元宽界防脏点；
- 合规：国家统计局 Terms 允许下载使用统计数据，使用时注明来源；
- 官方年历标题：`工业经济效益月度报告`、`全国工业产能利用率季度报告`（匹配「规模以上工业企业利润」业务口径与「工业产能利用率」）。

## 4. 历史与更新

- `npm run data:seed-nbs-industrial-enterprise`
- `npm run data:sync-nbs-industrial-enterprise`
- `npm run data:verify-nbs-industrial-enterprise -- --db`
- 发布包：
  - `cn.nbs.industrial-enterprise-finance` → `nbs_cn_ie_*`
  - `cn.nbs.industrial-capacity-utilization` → `nbs_cn_caputil_*`
- worker 走 `scrape.provider=nbs_industrial_enterprise` → `nbsIndustrialEnterpriseAdapter`。

## 5. Metadata

- `source`: 国家统计局
- `fetchAcquisition.method`: `nbs_industrial_enterprise_official_nbs_data`
- `fetchAcquisition.methodLabel`: `scripts/data-worker/sync-nbs-industrial-enterprise.ts`
- `scrape.provider`: `nbs_industrial_enterprise`
- `bootstrapOnly`: `false`

## 6. 验证

- [ ] catalog 固定 8 条、code 唯一；
- [ ] live 回填财务与产能利用率均有观测；
- [ ] 重复同步 `upserted=0`；
- [ ] `data:sync-calendar` 命中官方年历两份标题；
- [ ] `data:sync-one` / worker 命中 `nbs_industrial_enterprise` adapter。

## 7. 关键来源

- 国家数据公开接口（工业企业财务、工业产能利用率）；
- [国家统计局本年发布日程](https://www.stats.gov.cn/sj/fbrc/bnxxfb/)；
- [国家统计局 Terms of Service](https://www.stats.gov.cn/english/nbs/200701/t20070104_59236.html)。
