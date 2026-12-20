/**
 * World Bank Pink Sheet CMO Monthly Crude Oil (Avg / Brent / WTI / Dubai) seed.
 *
 * npm run data:seed-wb-cmo-crude
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import {
  DataFetchMethod,
  DataGranularity,
  InstrumentKind,
  PrismaClient,
  SourceAdapterKind,
} from "@prisma/client";
import { mergeFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import { computeNextRunAt, type ReleaseRule } from "../../src/lib/data/scheduler/releaseRule";
import {
  WB_CMO_CRUDE_SERIES,
  WB_CMO_PAGE_URL,
  WB_CMO_PROVIDER,
  WB_CMO_SOURCE,
  WB_CMO_SYNC_SCRIPT,
} from "../../src/lib/data/scheduler/wbCmoCrude/catalog";

const prisma = new PrismaClient();
const RELEASE_RULE: ReleaseRule = { type: "probe_interval", intervalHours: 72 };

async function main() {
  await prisma.statisticalAgency.upsert({
    where: { id: WB_CMO_SOURCE.agencyId },
    create: {
      id: WB_CMO_SOURCE.agencyId,
      countryCode: "IM",
      nameZh: WB_CMO_SOURCE.nameZh,
      nameEn: WB_CMO_SOURCE.nameEn,
      websiteUrl: WB_CMO_SOURCE.websiteUrl,
    },
    update: {
      nameZh: WB_CMO_SOURCE.nameZh,
      nameEn: WB_CMO_SOURCE.nameEn,
      websiteUrl: WB_CMO_SOURCE.websiteUrl,
    },
  });
  await prisma.dataSource.upsert({
    where: { id: WB_CMO_SOURCE.id },
    create: {
      id: WB_CMO_SOURCE.id,
      agencyId: WB_CMO_SOURCE.agencyId,
      name: WB_CMO_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: WB_CMO_SOURCE.baseUrl,
      termsUrl: WB_CMO_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
    update: {
      agencyId: WB_CMO_SOURCE.agencyId,
      name: WB_CMO_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: WB_CMO_SOURCE.baseUrl,
      termsUrl: WB_CMO_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
  });

  for (const row of WB_CMO_CRUDE_SERIES) {
    const existing = await prisma.instrument.findUnique({ where: { code: row.code } });
    const latestObs = existing
      ? await prisma.macroObservation.findFirst({
          where: { instrumentId: existing.id },
          orderBy: { obsDate: "desc" },
          select: { obsDate: true },
        })
      : null;
    const previous =
      existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
        ? (existing.metadata as Record<string, unknown>)
        : {};
    const metadata = mergeFetchAcquisition(
      {
        ...previous,
        sourceTag: "wb-cmo-pink-sheet",
        bootstrapOnly: false,
        source: "World Bank Commodity Markets (Pink Sheet)",
        providerNote: "World Bank Pink Sheet monthly nominal USD/bbl prices (1960–present)",
        sourceUrl: WB_CMO_PAGE_URL,
        officialUrl: WB_CMO_PAGE_URL,
        countryCode: row.countryCode,
        countryNameZh: "世界银行",
        displayName: row.displayName,
        catalogKey: `mds:${row.code}`,
        catalogCategory: row.category,
        catalogSubcategory: row.subgroup,
        freqLabel: row.freqLabel,
        unit: row.unit,
        sourceUpdateNote: "世界银行 Pink Sheet 月度 XLSX（自动发现官网最新链接）；每 72 小时探测并整表重读",
        dataLastObsDateIso: latestObs?.obsDate.toISOString().slice(0, 10),
        scrape: {
          provider: WB_CMO_PROVIDER,
          seriesId: row.sourceSeriesKey,
          columnHeader: row.columnHeader,
          url: WB_CMO_PAGE_URL,
          script: WB_CMO_SYNC_SCRIPT,
        },
      },
      {
        status: "known",
        probedAt: new Date().toISOString(),
        method: WB_CMO_PROVIDER,
        methodLabel: WB_CMO_SYNC_SCRIPT,
        fetchUrl: WB_CMO_PAGE_URL,
        officialUrl: WB_CMO_PAGE_URL,
        message: "世界银行 Pink Sheet 公开月度大宗商品价格 XLSX（1960 起；CC BY 4.0）",
      },
    );

    const instrument = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        name: row.name,
        nameEn: row.nameEn,
        shortName: row.displayName,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: WB_CMO_SOURCE.agencyId,
          sourceId: WB_CMO_SOURCE.id,
          wbCmoColumn: row.columnHeader,
        },
      },
      update: {
        name: row.name,
        nameEn: row.nameEn,
        shortName: row.displayName,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: WB_CMO_SOURCE.agencyId,
          sourceId: WB_CMO_SOURCE.id,
          wbCmoColumn: row.columnHeader,
        },
      },
    });

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: WB_CMO_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.MONTHLY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 7,
      },
      update: {
        sourceId: WB_CMO_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.MONTHLY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 7,
        retryCount: 0,
        lastError: null,
      },
    });
    console.log(`  ✓ ${row.code} ← ${row.columnHeader} (${existing ? "updated" : "created"})`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
