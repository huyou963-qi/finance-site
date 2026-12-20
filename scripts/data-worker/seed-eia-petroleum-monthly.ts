/**
 * EIA Petroleum Supply Monthly (MCRFPUS2, 1920–present) seed.
 *
 * npm run data:seed-eia-petroleum-monthly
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
import {
  EIA_PETROLEUM_MONTHLY_PROVIDER,
  EIA_PETROLEUM_MONTHLY_SERIES,
  EIA_PETROLEUM_MONTHLY_SOURCE,
  EIA_PETROLEUM_MONTHLY_SYNC_SCRIPT,
  eiaPetroleumMonthlyPageUrl,
  eiaPetroleumMonthlyWorkbookUrl,
} from "../../src/lib/data/scheduler/eiaPetroleumMonthly/catalog";
import { mergeFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import { computeNextRunAt, type ReleaseRule } from "../../src/lib/data/scheduler/releaseRule";

const prisma = new PrismaClient();
const RELEASE_RULE: ReleaseRule = { type: "probe_interval", intervalHours: 72 };

async function main() {
  await prisma.statisticalAgency.upsert({
    where: { id: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId },
    create: {
      id: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId,
      countryCode: "US",
      nameZh: EIA_PETROLEUM_MONTHLY_SOURCE.nameZh,
      nameEn: EIA_PETROLEUM_MONTHLY_SOURCE.nameEn,
      websiteUrl: EIA_PETROLEUM_MONTHLY_SOURCE.websiteUrl,
    },
    update: {
      nameZh: EIA_PETROLEUM_MONTHLY_SOURCE.nameZh,
      nameEn: EIA_PETROLEUM_MONTHLY_SOURCE.nameEn,
      websiteUrl: EIA_PETROLEUM_MONTHLY_SOURCE.websiteUrl,
    },
  });
  await prisma.dataSource.upsert({
    where: { id: EIA_PETROLEUM_MONTHLY_SOURCE.id },
    create: {
      id: EIA_PETROLEUM_MONTHLY_SOURCE.id,
      agencyId: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId,
      name: EIA_PETROLEUM_MONTHLY_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: EIA_PETROLEUM_MONTHLY_SOURCE.baseUrl,
      termsUrl: EIA_PETROLEUM_MONTHLY_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
    update: {
      agencyId: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId,
      name: EIA_PETROLEUM_MONTHLY_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: EIA_PETROLEUM_MONTHLY_SOURCE.baseUrl,
      termsUrl: EIA_PETROLEUM_MONTHLY_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
  });

  for (const row of EIA_PETROLEUM_MONTHLY_SERIES) {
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
    const officialUrl = eiaPetroleumMonthlyPageUrl(row.sourceSeriesKey);
    const fetchUrl = eiaPetroleumMonthlyWorkbookUrl(row.sourceSeriesKey);
    const metadata = mergeFetchAcquisition(
      {
        ...previous,
        sourceTag: "eia-petroleum-monthly-xls",
        bootstrapOnly: false,
        source: "U.S. Energy Information Administration",
        providerNote: "EIA Petroleum Supply Monthly (PSM)",
        sourceUrl: officialUrl,
        officialUrl,
        countryCode: row.countryCode,
        countryNameZh: "美国",
        displayName: row.displayName,
        catalogKey: `mds:${row.code}`,
        catalogCategory: row.category,
        catalogSubcategory: row.subgroup,
        freqLabel: row.freqLabel,
        unit: row.unit,
        sourceUpdateNote: "EIA 月度石油供应报告官方完整历史 XLS（1920 起）；每 72 小时探测并整表重读以捕捉修订",
        dataLastObsDateIso: latestObs?.obsDate.toISOString().slice(0, 10),
        scrape: {
          provider: EIA_PETROLEUM_MONTHLY_PROVIDER,
          seriesId: row.sourceSeriesKey,
          url: fetchUrl,
          script: EIA_PETROLEUM_MONTHLY_SYNC_SCRIPT,
        },
      },
      {
        status: "known",
        probedAt: new Date().toISOString(),
        method: EIA_PETROLEUM_MONTHLY_PROVIDER,
        methodLabel: EIA_PETROLEUM_MONTHLY_SYNC_SCRIPT,
        fetchUrl,
        officialUrl,
        message: "EIA Petroleum Navigator 公开月度完整历史 XLS（1920 起；公有领域）",
      },
    );

    const instrument = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        name: row.name,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId,
          sourceId: EIA_PETROLEUM_MONTHLY_SOURCE.id,
          eiaSeriesId: row.sourceSeriesKey,
        },
      },
      update: {
        name: row.name,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: EIA_PETROLEUM_MONTHLY_SOURCE.agencyId,
          sourceId: EIA_PETROLEUM_MONTHLY_SOURCE.id,
          eiaSeriesId: row.sourceSeriesKey,
        },
      },
    });

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: EIA_PETROLEUM_MONTHLY_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.MONTHLY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 8,
      },
      update: {
        sourceId: EIA_PETROLEUM_MONTHLY_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.MONTHLY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 8,
        retryCount: 0,
        lastError: null,
      },
    });
    console.log(`  ✓ ${row.code} ← ${row.sourceSeriesKey} (${existing ? "updated" : "created"})`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
