/**
 * 国家统计局社会消费品零售 — 正式 seed（汇总项 + 消费模板用限上品类）。
 * npm run data:seed-nbs-retail
 */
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
  NBS_RETAIL_COMPONENTS,
  NBS_RETAIL_GOODS_LEAVES,
  NBS_RETAIL_SOURCE,
  NBS_RETAIL_SYNC_SCRIPT,
  RETAIL_GOODS_MEASURES,
  RETAIL_MEASURES,
  retailCode,
  retailGoodsCode,
} from "../../src/lib/data/scheduler/nbsRetail/catalog";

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
    update: {},
  });
  await prisma.dataSource.upsert({
    where: { id: NBS_RETAIL_SOURCE.id },
    create: {
      ...NBS_RETAIL_SOURCE,
      adapterKind: SourceAdapterKind.REST_API,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
    update: {
      adapterKind: SourceAdapterKind.REST_API,
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 1000 },
    },
  });

  const rule = defaultEconomicCalendarRule(DataGranularity.MONTHLY);
  let created = 0;
  let updated = 0;

  for (const component of NBS_RETAIL_COMPONENTS) {
    for (const measure of RETAIL_MEASURES) {
      const code = retailCode(component.key, measure.key);
      const metadata = mergeFetchAcquisition(
        {
          source: "国家统计局",
          officialUrl: "https://data.stats.gov.cn/",
          countryCode: "CN",
          countryNameZh: "中国",
          displayName: `社零：${component.label}${measure.label}`,
          catalogCategory: "国内贸易与消费",
          freqLabel: "月",
          unit: measure.unit,
          scrape: {
            provider: "nbs_retail",
            component: component.key,
            measure: measure.key,
            script: NBS_RETAIL_SYNC_SCRIPT,
          },
        },
        {
          status: "known",
          probedAt: new Date().toISOString(),
          method: "nbs_public_data_api",
          methodLabel: NBS_RETAIL_SYNC_SCRIPT,
          fetchUrl: "https://data.stats.gov.cn/",
          officialUrl: "https://data.stats.gov.cn/",
          message: "国家统计局公开国家数据接口",
        },
      );
      const existing = await prisma.instrument.findUnique({ where: { code } });
      const instrument = await prisma.instrument.upsert({
        where: { code },
        create: {
          code,
          kind: InstrumentKind.MACRO_SERIES,
          name: `中国：社零：${component.label}${measure.label}`,
          shortName: `社零：${component.label}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
          externalRefs: {
            catalogKey: `mds:${code}`,
            agencyId: "cn-nbs",
            sourceId: NBS_RETAIL_SOURCE.id,
          },
        },
        update: {
          shortName: `社零：${component.label}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
        },
      });
      if (existing) updated++;
      else created++;
      await prisma.dataSubscription.upsert({
        where: { instrumentId: instrument.id },
        create: {
          instrumentId: instrument.id,
          sourceId: NBS_RETAIL_SOURCE.id,
          sourceSeriesKey: `${component.key}:${measure.key}`,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: rule as object,
          nextRunAt: computeNextRunAt(rule, new Date()),
          enabled: true,
          priority: 42,
        },
        update: {
          sourceId: NBS_RETAIL_SOURCE.id,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: rule as object,
          enabled: true,
          priority: 42,
        },
      });
    }
  }

  for (const leaf of NBS_RETAIL_GOODS_LEAVES) {
    for (const measure of RETAIL_GOODS_MEASURES) {
      const code = retailGoodsCode(leaf, measure.key);
      const metadata = mergeFetchAcquisition(
        {
          source: "国家统计局",
          officialUrl: "https://data.stats.gov.cn/",
          countryCode: "CN",
          countryNameZh: "中国",
          displayName: `限上商品零售：${leaf.label}${measure.label}`,
          catalogCategory: "国内贸易与消费",
          freqLabel: "月",
          unit: measure.unit,
          scrape: {
            provider: "nbs_retail",
            cid: leaf.cid,
            indicatorId: leaf.ids[measure.key],
            goodsKey: leaf.key,
            measure: measure.key,
            script: NBS_RETAIL_SYNC_SCRIPT,
          },
        },
        {
          status: "known",
          probedAt: new Date().toISOString(),
          method: "nbs_public_data_api",
          methodLabel: NBS_RETAIL_SYNC_SCRIPT,
          fetchUrl: "https://data.stats.gov.cn/",
          officialUrl: "https://data.stats.gov.cn/",
          message: "国家统计局公开国家数据接口（限上品类）",
        },
      );
      const existing = await prisma.instrument.findUnique({ where: { code } });
      const instrument = await prisma.instrument.upsert({
        where: { code },
        create: {
          code,
          kind: InstrumentKind.MACRO_SERIES,
          name: `中国：限上商品零售：${leaf.label}${measure.label}`,
          shortName: `社零：${leaf.label}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
          externalRefs: {
            catalogKey: `mds:${code}`,
            agencyId: "cn-nbs",
            sourceId: NBS_RETAIL_SOURCE.id,
          },
        },
        update: {
          shortName: `社零：${leaf.label}${measure.label}`,
          freqLabel: "月",
          unit: measure.unit,
          metadata: metadata as object,
        },
      });
      if (existing) updated++;
      else created++;
      await prisma.dataSubscription.upsert({
        where: { instrumentId: instrument.id },
        create: {
          instrumentId: instrument.id,
          sourceId: NBS_RETAIL_SOURCE.id,
          sourceSeriesKey: `${leaf.cid}:${leaf.ids[measure.key]}`,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: rule as object,
          nextRunAt: computeNextRunAt(rule, new Date()),
          enabled: true,
          priority: 42,
        },
        update: {
          sourceId: NBS_RETAIL_SOURCE.id,
          sourceSeriesKey: `${leaf.cid}:${leaf.ids[measure.key]}`,
          fetchMethod: DataFetchMethod.API,
          granularity: DataGranularity.MONTHLY,
          releaseRule: rule as object,
          enabled: true,
          priority: 42,
        },
      });
    }
  }

  console.log(`[seed-nbs-retail] 完成 created=${created} updated=${updated}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
