/** 国家统计局中国人口：年末存量、出生/死亡/自然增长率、年龄结构与抚养比、预期寿命。 */
import { loadEnvConfig } from "@next/env";
import {
  DataFetchMethod,
  DataGranularity,
  InstrumentKind,
  PrismaClient,
  SourceAdapterKind,
} from "@prisma/client";
import { mergeFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  computeNextRunAt,
  defaultReleaseRuleForGranularity,
} from "../../src/lib/data/scheduler/releaseRule";
import {
  NBS_POPULATION_DATA_URL,
  NBS_POPULATION_RELEASE_URL,
  NBS_POPULATION_SERIES,
  NBS_POPULATION_SOURCE,
  NBS_POPULATION_SYNC_SCRIPT,
  type PopulationGroup,
} from "../../src/lib/data/scheduler/nbsPopulation/catalog";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

const groupNote: Record<PopulationGroup, string> = {
  stock: "国家统计局国家数据年度人口存量；单位万人。",
  vital:
    "国家统计局国家数据年度人口动态率；官方连续公开出生率/死亡率/自然增长率（‰），不推算出生/死亡绝对人数。",
  age: "国家统计局国家数据年度年龄结构与抚养比；不重复入库年龄表中的年末总人口副本。",
  life_expectancy: "国家统计局国家数据平均预期寿命；多为普查/抽样年份，稀疏属正常。",
};

async function main() {
  await prisma.statisticalAgency.upsert({
    where: { id: "cn-nbs" },
    create: {
      id: "cn-nbs",
      countryCode: "CN",
      nameZh: "国家统计局",
      nameEn: "National Bureau of Statistics of China",
      websiteUrl: "https://www.stats.gov.cn/",
    },
    update: {
      countryCode: "CN",
      nameZh: "国家统计局",
      nameEn: "National Bureau of Statistics of China",
      websiteUrl: "https://www.stats.gov.cn/",
    },
  });
  await prisma.dataSource.upsert({
    where: { id: NBS_POPULATION_SOURCE.id },
    create: {
      ...NBS_POPULATION_SOURCE,
      adapterKind: SourceAdapterKind.REST_API,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
    update: {
      agencyId: "cn-nbs",
      name: NBS_POPULATION_SOURCE.name,
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: NBS_POPULATION_SOURCE.baseUrl,
      termsUrl: NBS_POPULATION_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
  });

  const probedAt = new Date().toISOString();
  const rule = defaultReleaseRuleForGranularity(DataGranularity.ANNUAL);
  const nextRunAt = computeNextRunAt(rule, new Date());

  for (const item of NBS_POPULATION_SERIES) {
    const previous = await prisma.instrument.findUnique({ where: { code: item.code } });
    const old =
      previous?.metadata && typeof previous.metadata === "object" && !Array.isArray(previous.metadata)
        ? (previous.metadata as Record<string, unknown>)
        : {};
    const scrape = {
      provider: "nbs_population",
      cid: item.cid,
      indicatorId: item.indicatorId,
      group: item.group,
      minValue: item.minValue,
      maxValue: item.maxValue,
      script: NBS_POPULATION_SYNC_SCRIPT,
    };
    const metadata = mergeFetchAcquisition(
      {
        ...old,
        sourceTag: "nbs-population-official-data",
        bootstrapOnly: false,
        source: "国家统计局",
        providerNote: "National Bureau of Statistics of China",
        sourceUrl: NBS_POPULATION_DATA_URL,
        officialUrl: NBS_POPULATION_RELEASE_URL,
        countryCode: "CN",
        countryNameZh: "中国",
        displayName: `人口：${item.name}`,
        catalogCategory: "人口",
        freqLabel: "年",
        unit: item.unit,
        sourceUpdateNote: groupNote[item.group],
        scrape,
      },
      {
        status: "known",
        probedAt,
        method: "nbs_population_official_data_api",
        methodLabel: NBS_POPULATION_SYNC_SCRIPT,
        fetchUrl: NBS_POPULATION_DATA_URL,
        officialUrl: NBS_POPULATION_RELEASE_URL,
        message: "国家数据年度人口 UUID 接口；出生/死亡绝对人数无连续官方序列，仅入库率与存量。",
      },
    );
    const name = `中国：人口：${item.name}`;
    const instrument = await prisma.instrument.upsert({
      where: { code: item.code },
      create: {
        code: item.code,
        kind: InstrumentKind.MACRO_SERIES,
        name,
        shortName: `人口：${item.name}`,
        description: `国家统计局年度${item.name}`,
        freqLabel: "年",
        unit: item.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${item.code}`,
          agencyId: "cn-nbs",
          sourceId: NBS_POPULATION_SOURCE.id,
        },
      },
      update: {
        name,
        shortName: `人口：${item.name}`,
        description: `国家统计局年度${item.name}`,
        freqLabel: "年",
        unit: item.unit,
        metadata: metadata as object,
      },
    });
    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: NBS_POPULATION_SOURCE.id,
        sourceSeriesKey: `${item.group}:${item.code}`,
        fetchMethod: DataFetchMethod.API,
        granularity: DataGranularity.ANNUAL,
        releaseRule: rule as object,
        nextRunAt,
        enabled: true,
        priority: 45,
      },
      update: {
        sourceId: NBS_POPULATION_SOURCE.id,
        sourceSeriesKey: `${item.group}:${item.code}`,
        fetchMethod: DataFetchMethod.API,
        granularity: DataGranularity.ANNUAL,
        releaseRule: rule as object,
        nextRunAt,
        enabled: true,
        priority: 45,
      },
    });
  }
  console.log(`[data:seed-nbs-population] 完成：${NBS_POPULATION_SERIES.length} 条官方人口订阅`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
