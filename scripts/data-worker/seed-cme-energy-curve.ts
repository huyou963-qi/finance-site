/**
 * CME Group official NYMEX energy futures settlements (WTI & Brent M1 / M4) seed.
 *
 * npm run data:seed-cme-energy-curve
 * npm run data:seed-cme-energy-curve -- --dry-run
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
import { fetchCmeEnergyCurveIncremental } from "../../src/lib/data/scheduler/adapters/cmeEnergyCurveAdapter";
import {
  CME_ENERGY_CURVE_PROVIDER,
  CME_ENERGY_CURVE_SERIES,
  CME_ENERGY_CURVE_SOURCE,
  CME_ENERGY_CURVE_SYNC_SCRIPT,
  cmeTradeDatesUrl,
} from "../../src/lib/data/scheduler/cmeEnergyCurve/catalog";
import { mergeFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import { computeNextRunAt, type ReleaseRule } from "../../src/lib/data/scheduler/releaseRule";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

const prisma = new PrismaClient();
const RELEASE_RULE: ReleaseRule = { type: "probe_interval", intervalHours: 6 };

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const definitionsOnly = process.argv.includes("--definitions-only");

  if (!dryRun) {
    await prisma.statisticalAgency.upsert({
      where: { id: CME_ENERGY_CURVE_SOURCE.agencyId },
      create: {
        id: CME_ENERGY_CURVE_SOURCE.agencyId,
        countryCode: "US",
        nameZh: CME_ENERGY_CURVE_SOURCE.nameZh,
        nameEn: CME_ENERGY_CURVE_SOURCE.nameEn,
        websiteUrl: CME_ENERGY_CURVE_SOURCE.websiteUrl,
      },
      update: {
        nameZh: CME_ENERGY_CURVE_SOURCE.nameZh,
        nameEn: CME_ENERGY_CURVE_SOURCE.nameEn,
        websiteUrl: CME_ENERGY_CURVE_SOURCE.websiteUrl,
      },
    });
    await prisma.dataSource.upsert({
      where: { id: CME_ENERGY_CURVE_SOURCE.id },
      create: {
        id: CME_ENERGY_CURVE_SOURCE.id,
        agencyId: CME_ENERGY_CURVE_SOURCE.agencyId,
        name: CME_ENERGY_CURVE_SOURCE.name,
        adapterKind: SourceAdapterKind.REST_API,
        baseUrl: CME_ENERGY_CURVE_SOURCE.baseUrl,
        termsUrl: CME_ENERGY_CURVE_SOURCE.termsUrl,
        rateLimit: { requestsPerMinute: 20, minIntervalMs: 1_500 },
      },
      update: {
        agencyId: CME_ENERGY_CURVE_SOURCE.agencyId,
        name: CME_ENERGY_CURVE_SOURCE.name,
        adapterKind: SourceAdapterKind.REST_API,
        baseUrl: CME_ENERGY_CURVE_SOURCE.baseUrl,
        termsUrl: CME_ENERGY_CURVE_SOURCE.termsUrl,
        rateLimit: { requestsPerMinute: 20, minIntervalMs: 1_500 },
      },
    });
  }

  for (const row of CME_ENERGY_CURVE_SERIES) {
    const existing = await prisma.instrument.findUnique({ where: { code: row.code } });
    const obsCount = existing
      ? await prisma.macroObservation.count({ where: { instrumentId: existing.id } })
      : 0;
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
    const fetchUrl = cmeTradeDatesUrl(row.productId);
    const metadata = mergeFetchAcquisition(
      {
        ...previous,
        sourceTag: "cme-energy-settlements",
        bootstrapOnly: false,
        source: "CME Group (NYMEX)",
        providerNote: row.description,
        sourceUrl: row.officialUrl,
        officialUrl: row.officialUrl,
        countryCode: row.countryCode,
        countryNameZh: "美国",
        displayName: row.displayName,
        catalogKey: `mds:${row.code}`,
        catalogCategory: row.category,
        catalogSubcategory: row.subgroup,
        freqLabel: row.freqLabel,
        unit: row.unit,
        sourceUpdateNote:
          "CME 官方 Final 结算价（近 5 个交易日滚动窗口）；每 6 小时探测并逐日沉淀，不拼接已停更的 EIA RCLC 历史",
        dataLastObsDateIso: latestObs?.obsDate.toISOString().slice(0, 10),
        scrape: {
          provider: CME_ENERGY_CURVE_PROVIDER,
          seriesId: row.sourceSeriesKey,
          productId: String(row.productId),
          contractRank: String(row.contractRank),
          url: fetchUrl,
          script: CME_ENERGY_CURVE_SYNC_SCRIPT,
        },
      },
      {
        status: "known",
        probedAt: new Date().toISOString(),
        method: CME_ENERGY_CURVE_PROVIDER,
        methodLabel: CME_ENERGY_CURVE_SYNC_SCRIPT,
        fetchUrl,
        officialUrl: row.officialUrl,
        message: "CME Group 官方期货最终结算价 JSON（日频；M1/M4 同源同换月）",
      },
    );

    if (dryRun) {
      console.log(`  ~ ${row.code} ← ${row.sourceSeriesKey} (${existing ? `exists, ${obsCount} obs` : "new"})`);
      continue;
    }

    const instrument = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        name: row.name,
        nameEn: row.nameEn,
        shortName: row.displayName,
        description: row.description,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: CME_ENERGY_CURVE_SOURCE.agencyId,
          sourceId: CME_ENERGY_CURVE_SOURCE.id,
          cmeProductId: row.productId,
          cmeContractRank: row.contractRank,
        },
      },
      update: {
        name: row.name,
        nameEn: row.nameEn,
        shortName: row.displayName,
        description: row.description,
        freqLabel: row.freqLabel,
        unit: row.unit,
        metadata: metadata as object,
        externalRefs: {
          catalogKey: `mds:${row.code}`,
          agencyId: CME_ENERGY_CURVE_SOURCE.agencyId,
          sourceId: CME_ENERGY_CURVE_SOURCE.id,
          cmeProductId: row.productId,
          cmeContractRank: row.contractRank,
        },
      },
    });

    let lastDate = latestObs?.obsDate ?? null;
    if (obsCount === 0 && !definitionsOnly) {
      const fetched = await fetchCmeEnergyCurveIncremental(metadata, row.code, "2020-01-01");
      if (fetched.points.length > 0) {
        const res = await upsertMacroObservations(prisma, instrument.id, fetched.points, {
          vintageSource: "cme_energy_settlements",
        });
        lastDate = fetched.sourceLatestObsDate ?? lastDate;
        console.log(
          `  ↓ ${row.code}: initial window ${fetched.points.length} pts (inserted=${res.inserted}, latest=${lastDate?.toISOString().slice(0, 10)})`,
        );
      }
    }

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: CME_ENERGY_CURVE_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.API,
        granularity: DataGranularity.DAILY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        lastObsDate: lastDate,
        enabled: true,
        priority: 8,
      },
      update: {
        sourceId: CME_ENERGY_CURVE_SOURCE.id,
        sourceSeriesKey: row.sourceSeriesKey,
        fetchMethod: DataFetchMethod.API,
        granularity: DataGranularity.DAILY,
        releaseRule: RELEASE_RULE,
        nextRunAt: computeNextRunAt(RELEASE_RULE, new Date()),
        ...(lastDate ? { lastObsDate: lastDate } : {}),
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
