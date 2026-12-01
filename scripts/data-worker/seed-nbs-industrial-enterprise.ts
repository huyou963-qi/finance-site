/** 国家统计局工业企业财务（利润/营收/存货）与工业产能利用率 V1。 */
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
import {
  NBS_IE_DATA_URL,
  NBS_IE_RELEASE_URL,
  NBS_IE_SERIES,
  NBS_IE_SOURCE,
  NBS_IE_SYNC_SCRIPT,
} from "../../src/lib/data/scheduler/nbsIndustrialEnterprise/catalog";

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
    where: { id: NBS_IE_SOURCE.id },
    create: {
      ...NBS_IE_SOURCE,
      adapterKind: SourceAdapterKind.REST_API,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
    update: {
      agencyId: "cn-nbs",
      name: NBS_IE_SOURCE.name,
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: NBS_IE_SOURCE.baseUrl,
      termsUrl: NBS_IE_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
  });

  const probedAt = new Date().toISOString();
  for (const item of NBS_IE_SERIES) {
    const granularity =
      item.frequency === "quarterly"
        ? DataGranularity.QUARTERLY
        : DataGranularity.MONTHLY;
    const rule = defaultEconomicCalendarRule(granularity);
    const nextRunAt = computeNextRunAt(rule, new Date());
    const previous = await prisma.instrument.findUnique({ where: { code: item.code } });
    const old =
      previous?.metadata &&
      typeof previous.metadata === "object" &&
      !Array.isArray(previous.metadata)
        ? (previous.metadata as Record<string, unknown>)
        : {};
    const catalogCategory = "工业";
    const scrape = {
      provider: "nbs_industrial_enterprise",
      cid: item.cid,
      indicatorId: item.indicatorId,
      frequency: item.frequency,
      packageId: item.packageId,
      script: NBS_IE_SYNC_SCRIPT,
    };
    const sourceUpdateNote =
      item.frequency === "quarterly"
        ? "国家统计局国家数据公开接口；工业产能利用率按季度当季值入库，不推算月度。"
        : "国家统计局国家数据公开接口；工业企业财务按官方累计值/累计同比/存货同比入库，不推算单月利润或环比。";
    const metadata = mergeFetchAcquisition(
      {
        ...old,
        sourceTag: "nbs-industrial-enterprise-official-data",
        bootstrapOnly: false,
        source: "国家统计局",
        providerNote: "National Bureau of Statistics of China",
        sourceUrl: NBS_IE_DATA_URL,
        officialUrl: NBS_IE_RELEASE_URL,
        countryCode: "CN",
        countryNameZh: "中国",
        displayName: item.displayName,
        catalogCategory,
        freqLabel: item.frequency === "quarterly" ? "季" : "月",
        unit: item.unit,
        sourceUpdateNote,
        scrape,
      },
      {
        status: "known",
        probedAt,
        method: "nbs_industrial_enterprise_official_nbs_data",
        methodLabel: NBS_IE_SYNC_SCRIPT,
        fetchUrl: NBS_IE_DATA_URL,
        officialUrl: NBS_IE_RELEASE_URL,
        message:
          "国家数据 UUID 接口回填工业企业财务与产能利用率；发布包跟官方年历。",
      },
    );
    const name = `中国：${item.displayName}`;
    const instrument = await prisma.instrument.upsert({
      where: { code: item.code },
      create: {
        code: item.code,
        kind: InstrumentKind.MACRO_SERIES,
        name,
        shortName: item.shortName,
        description: `国家统计局${item.displayName}`,
        freqLabel: item.frequency === "quarterly" ? "季" : "月",
        unit: item.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${item.code}`,
          agencyId: "cn-nbs",
          sourceId: NBS_IE_SOURCE.id,
        },
      },
      update: {
        name,
        shortName: item.shortName,
        description: `国家统计局${item.displayName}`,
        freqLabel: item.frequency === "quarterly" ? "季" : "月",
        unit: item.unit,
        metadata: metadata as object,
      },
    });
    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: NBS_IE_SOURCE.id,
        sourceSeriesKey: `${item.frequency}:${item.code}`,
        fetchMethod: DataFetchMethod.API,
        granularity,
        releaseRule: rule as object,
        nextRunAt,
        enabled: true,
        priority: 41,
      },
      update: {
        sourceId: NBS_IE_SOURCE.id,
        sourceSeriesKey: `${item.frequency}:${item.code}`,
        fetchMethod: DataFetchMethod.API,
        granularity,
        releaseRule: rule as object,
        nextRunAt,
        enabled: true,
        priority: 41,
      },
    });
  }
  console.log(
    `[data:seed-nbs-industrial-enterprise] 完成：${NBS_IE_SERIES.length} 条（财务 5 + 产能利用率 3）`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
