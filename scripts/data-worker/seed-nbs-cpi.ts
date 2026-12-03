/** 中国 CPI：13 分项 × 指数/同比/环比订阅 + 官方 2025 基期权数快照入库。 */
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
  defaultEconomicCalendarRule,
} from "../../src/lib/data/scheduler/releaseRule";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import {
  NBS_CPI_COMPONENTS,
  NBS_CPI_INDEX_URL,
  NBS_CPI_MEASURES,
  NBS_CPI_SOURCE,
  NBS_CPI_SYNC_SCRIPT,
  nbsCpiCode,
} from "../../src/lib/data/scheduler/nbsCpi/catalog";
import {
  CN_CPI_BASE_WEIGHT_SNAPSHOT,
  CN_CPI_BASE_WEIGHT_KEYS,
  NBS_CPI_BASE_WEIGHT_SOURCE_ID,
  cnCpiBaseWeightObsDate,
  nbsCpiBaseWeightCode,
} from "../../src/lib/data/scheduler/nbsCpi/baseWeights";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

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
    where: { id: NBS_CPI_SOURCE.id },
    create: {
      id: NBS_CPI_SOURCE.id,
      agencyId: NBS_CPI_SOURCE.agencyId,
      name: NBS_CPI_SOURCE.name,
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: NBS_CPI_SOURCE.baseUrl,
      termsUrl: NBS_CPI_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
    update: {
      agencyId: NBS_CPI_SOURCE.agencyId,
      name: NBS_CPI_SOURCE.name,
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: NBS_CPI_SOURCE.baseUrl,
      termsUrl: NBS_CPI_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
  });

  const releaseRule = defaultEconomicCalendarRule(DataGranularity.MONTHLY);
  const nextRunAt = computeNextRunAt(releaseRule, new Date());
  const probedAt = new Date().toISOString();

  for (const component of NBS_CPI_COMPONENTS) {
    for (const measure of NBS_CPI_MEASURES) {
      const code = nbsCpiCode(component.key, measure.key);
      const previous = await prisma.instrument.findUnique({ where: { code } });
      const old =
        previous?.metadata && typeof previous.metadata === "object" && !Array.isArray(previous.metadata)
          ? (previous.metadata as Record<string, unknown>)
          : {};
      const metadata = mergeFetchAcquisition(
        {
          ...old,
          sourceTag: "nbs-cpi-official-xlsx",
          bootstrapOnly: false,
          source: "国家统计局",
          providerNote: "National Bureau of Statistics of China",
          sourceUrl: NBS_CPI_INDEX_URL,
          officialUrl: NBS_CPI_INDEX_URL,
          countryCode: "CN",
          countryNameZh: "中国",
          displayName: `CPI：${component.displayName}${measure.label}`,
          catalogCategory: "价格指数",
          freqLabel: "月",
          unit: measure.unit,
          sourceUpdateNote:
            "国家统计局 CPI 月报 Excel 首发；国家数据 UUID 接口按基期分片回填历史",
          scrape: {
            provider: "nbs_cpi",
            indexUrl: NBS_CPI_INDEX_URL,
            component: component.key,
            measure: measure.key,
            script: NBS_CPI_SYNC_SCRIPT,
          },
        },
        {
          status: "known",
          probedAt,
          method: "nbs_cpi_official_xlsx_and_nbs_data",
          methodLabel: NBS_CPI_SYNC_SCRIPT,
          fetchUrl: NBS_CPI_INDEX_URL,
          officialUrl: NBS_CPI_INDEX_URL,
          message: "国家统计局发布页相关数据表首发 + 国家数据公开 UUID 接口全历史",
        },
      );
      const instrument = await prisma.instrument.upsert({
        where: { code },
        create: {
          code,
          kind: InstrumentKind.MACRO_SERIES,
          name: `中国：CPI：${component.displayName}${measure.label}`,
          shortName: `CPI：${component.displayName}${measure.label}`,
          description: `国家统计局居民消费价格：${component.displayName}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
          externalRefs: {
            catalogKey: `mds:${code}`,
            agencyId: NBS_CPI_SOURCE.agencyId,
            sourceId: NBS_CPI_SOURCE.id,
          },
        },
        update: {
          shortName: `CPI：${component.displayName}${measure.label}`,
          description: `国家统计局居民消费价格：${component.displayName}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
        },
      });
      await prisma.dataSubscription.upsert({
        where: { instrumentId: instrument.id },
        create: {
          instrumentId: instrument.id,
          sourceId: NBS_CPI_SOURCE.id,
          sourceSeriesKey: `${component.key}:${measure.key}`,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: releaseRule as object,
          nextRunAt,
          enabled: true,
          priority: 41,
        },
        update: {
          sourceId: NBS_CPI_SOURCE.id,
          sourceSeriesKey: `${component.key}:${measure.key}`,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: releaseRule as object,
          nextRunAt,
          enabled: true,
          priority: 41,
        },
      });
      console.log(`  ✓ ${code}`);
    }
  }

  const weightSource = {
    agencyId: NBS_CPI_SOURCE.agencyId,
    name: "国家统计局 CPI 基期轮换专访",
    adapterKind: SourceAdapterKind.MANUAL,
    baseUrl: CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl,
    termsUrl: NBS_CPI_SOURCE.termsUrl,
  };
  await prisma.dataSource.upsert({
    where: { id: NBS_CPI_BASE_WEIGHT_SOURCE_ID },
    create: { id: NBS_CPI_BASE_WEIGHT_SOURCE_ID, ...weightSource },
    update: weightSource,
  });

  const weightObsDate = cnCpiBaseWeightObsDate();
  for (const component of CN_CPI_BASE_WEIGHT_KEYS) {
    const row = CN_CPI_BASE_WEIGHT_SNAPSHOT.weights[component]!;
    const code = nbsCpiBaseWeightCode(component);
    const previous = await prisma.instrument.findUnique({ where: { code } });
    const old =
      previous?.metadata && typeof previous.metadata === "object" && !Array.isArray(previous.metadata)
        ? (previous.metadata as Record<string, unknown>)
        : {};
    const displayName = `CPI：${row.item}基期权数`;
    const metadata = mergeFetchAcquisition(
      {
        ...old,
        sourceTag: "nbs-cpi-base-weight-official",
        bootstrapOnly: true,
        source: "国家统计局",
        providerNote: "National Bureau of Statistics of China",
        sourceUrl: CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl,
        officialUrl: CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl,
        countryCode: "CN",
        countryNameZh: "中国",
        displayName,
        catalogCategory: "价格指数",
        freqLabel: "年",
        unit: "%",
        sourceUpdateNote:
          "国家统计局基期轮换专访公布的定基基期权数；五年一轮，JSON 快照 + seed 幂等写入，无月频 worker",
        scrape: {
          provider: "nbs_cpi_base_weight",
          component,
          asOf: CN_CPI_BASE_WEIGHT_SNAPSHOT.asOf,
          parent: row.parent ?? null,
          snapshot: "src/lib/data/cpi/cn-cpi-base-weights-2025.json",
        },
      },
      {
        status: "known",
        probedAt,
        method: "nbs_cpi_base_weight_official_interview",
        methodLabel: "data:seed-nbs-cpi",
        fetchUrl: CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl,
        officialUrl: CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl,
        message: CN_CPI_BASE_WEIGHT_SNAPSHOT.note,
      },
    );
    const instrument = await prisma.instrument.upsert({
      where: { code },
      create: {
        code,
        kind: InstrumentKind.MACRO_SERIES,
        name: `中国：${displayName}`,
        shortName: displayName,
        description: `${CN_CPI_BASE_WEIGHT_SNAPSHOT.source}：${row.item}`,
        freqLabel: "年",
        unit: "%",
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${code}`,
          agencyId: NBS_CPI_SOURCE.agencyId,
          sourceId: NBS_CPI_BASE_WEIGHT_SOURCE_ID,
        },
      },
      update: {
        externalRefs: {
          catalogKey: `mds:${code}`,
          agencyId: NBS_CPI_SOURCE.agencyId,
          sourceId: NBS_CPI_BASE_WEIGHT_SOURCE_ID,
        },
        shortName: displayName,
        description: `${CN_CPI_BASE_WEIGHT_SNAPSHOT.source}：${row.item}`,
        freqLabel: "年",
        unit: "%",
        metadata: metadata as object,
      },
    });
    const { upserted, unchanged } = await upsertMacroObservations(prisma, instrument.id, [
      { obsDate: weightObsDate, value: row.weight },
    ], { vintageSource: "nbs_cpi_official_rebasing_weights" });
    // 更换基期时核对官方快照，再由 seed 写入。
    const weightSubscription = {
      sourceId: NBS_CPI_BASE_WEIGHT_SOURCE_ID,
      sourceSeriesKey: `${component}:base_weight`,
      fetchMethod: DataFetchMethod.MANUAL,
      granularity: DataGranularity.ANNUAL,
      releaseRule: { type: "manual" },
      nextRunAt: null,
      lastObsDate: weightObsDate,
      enabled: false,
      priority: 90,
    };
    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: { instrumentId: instrument.id, ...weightSubscription },
      update: weightSubscription,
    });
    console.log(`  ✓ ${code} weight=${row.weight} upserted=${upserted} unchanged=${unchanged}`);
  }

  console.log(
    `[data:seed-nbs-cpi] 完成：39 条月度订阅 + ${CN_CPI_BASE_WEIGHT_KEYS.length} 条基期权数；下一步 npm run data:sync-nbs-cpi && npm run data:sync-calendar`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
