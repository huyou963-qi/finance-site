/**
 * 中国综合 PMI（民间口径，S&P Global 编制，TE 页当前冠名 RatingDog）——种子
 *
 * npm run data:seed-caixin-composite-pmi-te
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
import { computeNextRunAt, defaultEconomicCalendarRule } from "../../src/lib/data/scheduler/releaseRule";
import { usMetadataCatalogCategory } from "../../src/lib/data/usCatalogTaxonomy";
import {
  CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
  CAIXIN_COMPOSITE_PMI_SCRAPE_PROVIDER,
  CAIXIN_COMPOSITE_PMI_TE_LABEL,
  CAIXIN_COMPOSITE_PMI_TE_SYNC_SCRIPT,
  TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
} from "../../src/lib/data/scheduler/tradingEconomicsIndicator/caixinCompositePmiCatalog";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

const AGENCY_ID = "sp-global-pmi";
const SOURCE_ID = "te-caixin-composite-pmi";

async function main() {
  await prisma.statisticalAgency.upsert({
    where: { id: AGENCY_ID },
    create: {
      id: AGENCY_ID,
      countryCode: "US",
      nameZh: "标准普尔（S&P Global）",
      nameEn: "S&P Global",
      websiteUrl: "https://www.pmi.spglobal.com/public",
    },
    update: {
      nameZh: "标准普尔（S&P Global）",
      nameEn: "S&P Global",
      websiteUrl: "https://www.pmi.spglobal.com/public",
    },
  });

  await prisma.dataSource.upsert({
    where: { id: SOURCE_ID },
    create: {
      id: SOURCE_ID,
      agencyId: AGENCY_ID,
      name: "TradingEconomics · 中国综合 PMI（民间口径）",
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
      termsUrl: "https://tradingeconomics.com/information/terms-and-conditions.aspx",
      rateLimit: { requestsPerMinute: 6, minIntervalMs: 5000 },
    },
    update: {
      agencyId: AGENCY_ID,
      name: "TradingEconomics · 中国综合 PMI（民间口径）",
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
    },
  });

  const releaseRule = defaultEconomicCalendarRule(DataGranularity.MONTHLY);
  const nextRunAt = computeNextRunAt(releaseRule, new Date());
  const probedAt = new Date().toISOString();
  const catalogCategory = usMetadataCatalogCategory({
    code: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
  });

  const existing = await prisma.instrument.findUnique({
    where: { code: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE },
  });
  const prevMd =
    existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
      ? (existing.metadata as Record<string, unknown>)
      : {};

  const metadata = mergeFetchAcquisition(
    {
      ...prevMd,
      bootstrapOnly: false,
      source: "TradingEconomics",
      providerNote: "S&P Global（TE 页当前冠名 RatingDog，2025 年前为 Caixin/财新）",
      sourceUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
      officialUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
      countryCode: "US",
      countryNameZh: "美国",
      displayName: "中国综合PMI（财新/RatingDog，S&P Global编制）",
      catalogCategory,
      catalogKey: `mds:${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}`,
      freqLabel: "月",
      unit: "指数",
      sourceUpdateNote:
        "S&P Global 月度综合采购经理人调查，TE 页无 #calendar 发布表，" +
        "最新值取自页面叙述段；历史仅自本次接入起累积。",
      scrape: {
        provider: CAIXIN_COMPOSITE_PMI_SCRAPE_PROVIDER,
        url: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
        component: "headline",
        teLabel: CAIXIN_COMPOSITE_PMI_TE_LABEL,
        script: CAIXIN_COMPOSITE_PMI_TE_SYNC_SCRIPT,
      },
    },
    {
      status: "known",
      probedAt,
      method: "te_caixin_composite_pmi_scrape",
      methodLabel: CAIXIN_COMPOSITE_PMI_TE_SYNC_SCRIPT,
      fetchUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
      officialUrl: TE_CAIXIN_COMPOSITE_PMI_PAGE_URL,
      message: "TradingEconomics 中国综合 PMI（民间口径）页 HTML 抓取",
    },
  );

  const instrument = await prisma.instrument.upsert({
    where: { code: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE },
    create: {
      code: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
      kind: InstrumentKind.MACRO_SERIES,
      name: "中国：财新/RatingDog综合PMI（民间口径）",
      freqLabel: "月",
      unit: "指数",
      metadata: metadata as object,
      externalRefs: {
        catalogKey: `mds:${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}`,
        agencyId: AGENCY_ID,
        sourceId: SOURCE_ID,
      },
    },
    update: {
      freqLabel: "月",
      unit: existing?.unit?.trim() ? existing.unit : "指数",
      metadata: metadata as object,
      externalRefs: {
        catalogKey: `mds:${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}`,
        agencyId: AGENCY_ID,
        sourceId: SOURCE_ID,
      },
    },
  });

  await prisma.dataSubscription.upsert({
    where: { instrumentId: instrument.id },
    create: {
      instrumentId: instrument.id,
      sourceId: SOURCE_ID,
      sourceSeriesKey: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
      granularity: DataGranularity.MONTHLY,
      fetchMethod: DataFetchMethod.API,
      enabled: true,
      priority: 50,
      releaseRule: releaseRule as object,
      nextRunAt,
    },
    update: {
      sourceId: SOURCE_ID,
      sourceSeriesKey: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
      granularity: DataGranularity.MONTHLY,
      fetchMethod: DataFetchMethod.API,
      enabled: true,
      releaseRule: releaseRule as object,
    },
  });

  console.info(`[done] 已配置 ${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}`);
  console.info("下一步：npm run data:sync-caixin-composite-pmi-te && npm run data:sync-calendar");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
