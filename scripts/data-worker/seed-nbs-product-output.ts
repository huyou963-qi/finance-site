/** 国家统计局中国主要产品产量：工业/能源月度当期值 + 主要农产品年度水平值。 */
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
  defaultReleaseRuleForGranularity,
} from "../../src/lib/data/scheduler/releaseRule";
import {
  NBS_PRODUCT_OUTPUT_DATA_URL,
  NBS_PRODUCT_OUTPUT_RELEASE_URL,
  NBS_PRODUCT_OUTPUT_SERIES,
  NBS_PRODUCT_OUTPUT_SOURCE,
  NBS_PRODUCT_OUTPUT_SYNC_SCRIPT,
  displayNameFor,
  packageIdForDomain,
} from "../../src/lib/data/scheduler/nbsProductOutput/catalog";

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
    where: { id: NBS_PRODUCT_OUTPUT_SOURCE.id },
    create: {
      ...NBS_PRODUCT_OUTPUT_SOURCE,
      adapterKind: SourceAdapterKind.REST_API,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
    update: {
      agencyId: "cn-nbs",
      name: NBS_PRODUCT_OUTPUT_SOURCE.name,
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: NBS_PRODUCT_OUTPUT_SOURCE.baseUrl,
      termsUrl: NBS_PRODUCT_OUTPUT_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
  });

  const probedAt = new Date().toISOString();
  for (const item of NBS_PRODUCT_OUTPUT_SERIES) {
    const granularity =
      item.frequency === "annual" ? DataGranularity.ANNUAL : DataGranularity.MONTHLY;
    const rule =
      item.frequency === "annual"
        ? defaultReleaseRuleForGranularity(granularity)
        : defaultEconomicCalendarRule(granularity);
    const previous = await prisma.instrument.findUnique({ where: { code: item.code } });
    const old =
      previous?.metadata &&
      typeof previous.metadata === "object" &&
      !Array.isArray(previous.metadata)
        ? (previous.metadata as Record<string, unknown>)
        : {};
    const displayName = displayNameFor(item);
    const scrape = {
      provider: "nbs_product_output",
      cid: item.cid,
      indicatorId: item.indicatorId,
      domain: item.domain,
      frequency: item.frequency,
      packageId: packageIdForDomain(item.domain),
      minValue: item.minValue,
      maxValue: item.maxValue,
      script: NBS_PRODUCT_OUTPUT_SYNC_SCRIPT,
    };
    const sourceUpdateNote =
      item.frequency === "annual"
        ? "国家统计局国家数据年度农业公开接口；仅入库官方年度水平值。国家数据无连续月度农产品实物产量目录。"
        : "国家统计局国家数据月度公开接口；仅入库产量当期值，不入库同比副本、不推算环比。";
    const metadata = mergeFetchAcquisition(
      {
        ...old,
        sourceTag: "nbs-product-output-official-data",
        bootstrapOnly: false,
        source: "国家统计局",
        providerNote: "National Bureau of Statistics of China",
        sourceUrl: NBS_PRODUCT_OUTPUT_DATA_URL,
        officialUrl: NBS_PRODUCT_OUTPUT_RELEASE_URL,
        countryCode: "CN",
        countryNameZh: "中国",
        displayName,
        catalogCategory: item.subgroup,
        freqLabel: item.frequency === "annual" ? "年" : "月",
        unit: item.unit,
        sourceUpdateNote,
        scrape,
      },
      {
        status: "known",
        probedAt,
        method: "nbs_product_output_official_data_api",
        methodLabel: NBS_PRODUCT_OUTPUT_SYNC_SCRIPT,
        fetchUrl: NBS_PRODUCT_OUTPUT_DATA_URL,
        officialUrl: NBS_PRODUCT_OUTPUT_RELEASE_URL,
        message: "国家数据产品产量 UUID 接口；工业/能源月度当期值 + 农产品年度水平值。",
      },
    );
    const name = `中国：${displayName}`;
    const instrument = await prisma.instrument.upsert({
      where: { code: item.code },
      create: {
        code: item.code,
        kind: InstrumentKind.MACRO_SERIES,
        name,
        shortName: displayName,
        description: `国家统计局${item.frequency === "annual" ? "年度" : "月度"}${displayName}`,
        freqLabel: item.frequency === "annual" ? "年" : "月",
        unit: item.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${item.code}`,
          agencyId: "cn-nbs",
          sourceId: NBS_PRODUCT_OUTPUT_SOURCE.id,
        },
      },
      update: {
        name,
        shortName: displayName,
        description: `国家统计局${item.frequency === "annual" ? "年度" : "月度"}${displayName}`,
        freqLabel: item.frequency === "annual" ? "年" : "月",
        unit: item.unit,
        metadata: metadata as object,
      },
    });
    const revisionLookback = item.frequency === "annual" ? 1200 : 36;
    const subscription = {
      sourceId: NBS_PRODUCT_OUTPUT_SOURCE.id,
      sourceSeriesKey: `${item.domain}:${item.productKey}:${item.measure}`,
      fetchMethod: DataFetchMethod.API,
      granularity,
      releaseRule: rule as object,
      revisionLookback,
      enabled: true,
      priority: 46,
    };
    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        ...subscription,
        nextRunAt: computeNextRunAt(rule, new Date()) ?? new Date(),
      },
      // 保留 worker/日历推进的 nextRunAt，避免 data:apply 反复推迟探测。
      update: subscription,
    });
  }
  console.log(
    `[data:seed-nbs-product-output] 完成：${NBS_PRODUCT_OUTPUT_SERIES.length} 条产品产量订阅`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
