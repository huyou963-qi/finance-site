/**
 * OWID / Energy Institute annual oil production, consumption & share seed.
 *
 * npm run data:seed-owid-oil-energy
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
import {
  OWID_OIL_OFFICIAL_URL,
  OWID_OIL_PRIMARY_CSV_URL,
  OWID_OIL_PROVIDER,
  OWID_OIL_SERIES,
  OWID_OIL_SOURCE,
  OWID_OIL_SYNC_SCRIPT,
} from "../../src/lib/data/scheduler/owidOilEnergy/catalog";
import { computeNextRunAt, type ReleaseRule } from "../../src/lib/data/scheduler/releaseRule";

const prisma = new PrismaClient();
const RELEASE_RULE: ReleaseRule = { type: "probe_interval", intervalHours: 168 };

async function main() {
  await prisma.statisticalAgency.upsert({
    where: { id: OWID_OIL_SOURCE.agencyId },
    create: {
      id: OWID_OIL_SOURCE.agencyId,
      countryCode: "IM",
      nameZh: OWID_OIL_SOURCE.nameZh,
      nameEn: OWID_OIL_SOURCE.nameEn,
      websiteUrl: OWID_OIL_SOURCE.websiteUrl,
    },
    update: {
      nameZh: OWID_OIL_SOURCE.nameZh,
      nameEn: OWID_OIL_SOURCE.nameEn,
      websiteUrl: OWID_OIL_SOURCE.websiteUrl,
    },
  });
  await prisma.dataSource.upsert({
    where: { id: OWID_OIL_SOURCE.id },
    create: {
      id: OWID_OIL_SOURCE.id,
      agencyId: OWID_OIL_SOURCE.agencyId,
      name: OWID_OIL_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: OWID_OIL_SOURCE.baseUrl,
      termsUrl: OWID_OIL_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
    update: {
      agencyId: OWID_OIL_SOURCE.agencyId,
      name: OWID_OIL_SOURCE.name,
      adapterKind: SourceAdapterKind.BULK_FILE,
      baseUrl: OWID_OIL_SOURCE.baseUrl,
      termsUrl: OWID_OIL_SOURCE.termsUrl,
      rateLimit: { requestsPerMinute: 10, minIntervalMs: 2_000 },
    },
  });

  for (const row of OWID_OIL_SERIES) {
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
        sourceTag: "owid-oil-energy-csv",
        bootstrapOnly: false,
        source: "Our World in Data / Energy Institute Statistical Review",
        providerNote: `OWID Energy Dataset (${row.entity} / ${row.column})`,
        sourceUrl: OWID_OIL_OFFICIAL_URL,
        officialUrl: OWID_OIL_OFFICIAL_URL,
        countryCode: row.countryCode,
        countryNameZh: "世界能源统计（OWID / EI）",
        displayName: row.displayName,
        catalogKey: `mds:${row.code}`,
        catalogCategory: row.category,
        catalogSubcategory: row.subgroup,
        freqLabel: row.freqLabel,
        unit: row.unit,
        sourceUpdateNote: "OWID / Energy Institute 年度公开 CSV（CC BY 4.0）；每 168 小时探测并整表重读",
        dataLastObsDateIso: latestObs?.obsDate.toISOString().slice(0, 10),
        scrape: {
          provider: OWID_OIL_PROVIDER,
          seriesId: row.sourceSeriesKey,
          entity: row.entity,
          column: row.column,
          url: OWID_OIL_PRIMARY_CSV_URL,
          script: OWID_OIL_SYNC_SCRIPT,
        },
      },
      {
        status: "known",
        probedAt: new Date().toISOString(),
        method: OWID_OIL_PROVIDER,
        methodLabel: OWID_OIL_SYNC_SCRIPT,
        fetchUrl: OWID_OIL_PRIMARY_CSV_URL,
        officialUrl: OWID_OIL_OFFICIAL_URL,
        message: "OWID / Energy Institute 年度公开能源数据集 CSV（CC BY 4.0）",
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
          agencyId: OWID_OIL_SOURCE.agencyId,
          sourceId: OWID_OIL_SOURCE.id,
          owidEntity: row.entity,
          owidColumn: row.column,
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
          agencyId: OWID_OIL_SOURCE.agencyId,
          sourceId: OWID_OIL_SOURCE.id,
          owidEntity: row.entity,
          owidColumn: row.column,
        },
      },
    });

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: OWID_OIL_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.ANNUAL,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 6,
      },
      update: {
        sourceId: OWID_OIL_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: DataGranularity.ANNUAL,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        enabled: true,
        priority: 6,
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
