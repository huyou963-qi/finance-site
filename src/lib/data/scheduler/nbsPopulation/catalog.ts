/**
 * 国家统计局中国人口（年度）：年末人口存量、出生/死亡/自然增长率、年龄结构与抚养比、预期寿命。
 *
 * 官方连续公开的是出生率/死亡率/自然增长率（‰），不是出生/死亡绝对人数时间序列。
 * 抽样调查年龄别出生人数与普查点表不作为 V1 连续宏观序列入库；也不由总人口×出生率推算人数。
 */
export const NBS_POPULATION_API_BASE =
  "https://data.stats.gov.cn/dg/website/publicrelease/web/external";
export const NBS_POPULATION_DATA_URL =
  "https://data.stats.gov.cn/dg/website/page.html#/pc/national/yearData";
export const NBS_POPULATION_RELEASE_URL = "https://www.stats.gov.cn/sj/zxfb/";
export const NBS_POPULATION_SYNC_SCRIPT = "scripts/data-worker/sync-nbs-population.ts";
/** 与 GDP 等国家数据域共用的全国目录树 id；年度树 code=3。 */
export const NBS_POPULATION_TREE_ID = "69c574ab128a44e595cc0b24502b771b";
export const NBS_POPULATION_HISTORY_START_YEAR = 1949;

export type PopulationGroup = "stock" | "vital" | "age" | "life_expectancy";
export type PopulationUnit = "万人" | "‰" | "%" | "岁";

export type PopulationSeries = {
  code: string;
  name: string;
  group: PopulationGroup;
  unit: PopulationUnit;
  cid: string;
  indicatorId: string;
  /** 数值合理区间；解析器拒绝越界，避免脏值入库。 */
  minValue: number;
  maxValue: number;
};

export const NBS_POPULATION_SOURCE = {
  id: "nbs-population",
  agencyId: "cn-nbs",
  name: "国家统计局中国人口",
  baseUrl: NBS_POPULATION_DATA_URL,
  termsUrl: "https://www.stats.gov.cn/english/nbs/200701/t20070104_59236.html",
} as const;

const stockCid = "6331ad868e8b4f55b8e9b6e765609ce1";
const vitalCid = "ffed4267bba24830beea5991d4c9bcfc";
const ageCid = "c7743eefda9d44b5ad2ab0b4f29ba969";
const lifeCid = "0f6150cfa670407ab4a81669b9ed9dbc";

const series = (
  key: string,
  name: string,
  group: PopulationGroup,
  unit: PopulationUnit,
  cid: string,
  indicatorId: string,
  minValue: number,
  maxValue: number,
): PopulationSeries => ({
  code: `nbs_cn_pop_${key}`,
  name,
  group,
  unit,
  cid,
  indicatorId,
  minValue,
  maxValue,
});

export const NBS_POPULATION_SERIES: readonly PopulationSeries[] = [
  series("total", "年末总人口", "stock", "万人", stockCid, "806083491dbe46a08995783945a30b9d", 0, 200_000),
  series("male", "男性人口", "stock", "万人", stockCid, "b808a4131bd041c4abc87b52385cd578", 0, 200_000),
  series("female", "女性人口", "stock", "万人", stockCid, "30d59b42875145c696883366172bb3d1", 0, 200_000),
  series("urban", "城镇人口", "stock", "万人", stockCid, "07e1e3444cd34c43b4fd749f060bba5f", 0, 200_000),
  series("rural", "乡村人口", "stock", "万人", stockCid, "2dd9894936d448fcb88605863d90d85c", 0, 200_000),

  series("birth_rate", "人口出生率", "vital", "‰", vitalCid, "3d4006d356d94bdd9d75700b9788e230", 0, 80),
  series("death_rate", "人口死亡率", "vital", "‰", vitalCid, "ee4b8be1ad68498e81d9ecddf4d4f2de", 0, 80),
  series("natural_growth_rate", "人口自然增长率", "vital", "‰", vitalCid, "3969129b26a846968a7dddff5f326f55", -50, 80),

  // 年龄结构表另有「年末总人口」副本，不重复入库；沿用 stock 组总人口。
  series("age_0_14", "0-14岁人口", "age", "万人", ageCid, "067f5f3ec585402e9f31037e5f27eb17", 0, 200_000),
  series("age_15_64", "15-64岁人口", "age", "万人", ageCid, "a6051fc22d394d81b2007dc7c7c761fa", 0, 200_000),
  series("age_65_plus", "65岁及以上人口", "age", "万人", ageCid, "c2627d8e6b5843bfa3372bacdf858804", 0, 200_000),
  series("dependency_total", "总抚养比", "age", "%", ageCid, "0d2db39cd5424f5fbca859052413f4ad", 0, 150),
  series("dependency_youth", "少儿抚养比", "age", "%", ageCid, "93c00898dbeb4aff881fa97723901739", 0, 150),
  series("dependency_old", "老年抚养比", "age", "%", ageCid, "9d77e24ce8c94679937b07188f4e7fbc", 0, 150),

  series("life_expectancy", "平均预期寿命", "life_expectancy", "岁", lifeCid, "d5ebe43c9aa3402299bfc780c40c7cc8", 20, 100),
  series("life_expectancy_male", "男性平均预期寿命", "life_expectancy", "岁", lifeCid, "f9ff7a38ff7a42b79d5565cf52819e1c", 20, 100),
  series("life_expectancy_female", "女性平均预期寿命", "life_expectancy", "岁", lifeCid, "c6c5cfa4e7a743c4af98ba8461a53c1b", 20, 100),
];

export const NBS_POPULATION_CODES = NBS_POPULATION_SERIES.map((x) => x.code);
export const NBS_POPULATION_SERIES_COUNT = NBS_POPULATION_SERIES.length;
