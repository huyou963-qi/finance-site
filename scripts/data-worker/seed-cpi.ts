/**
 * CPI 分析框架 FRED 种子
 *
 * npm run data:seed-cpi
 */
import { loadEnvConfig } from "@next/env";
import {
  DataFetchMethod,
  InstrumentKind,
  PrismaClient,
  SourceAdapterKind,
  Prisma,
} from "@prisma/client";
import { computeNextRunAt } from "../../src/lib/data/scheduler/releaseRule";
import {
  CPI_FRED_IDS_ALREADY_SEEDED,
  CPI_FRED_SERIES,
  buildCpiInstrumentMetadata,
  releaseRuleForCpiFred,
} from "../../src/lib/data/scheduler/cpiFredSeedCatalog";
import { P0_DATA_SOURCE_FRED } from "../../src/lib/data/scheduler/p0SeedCatalog";

loadEnvConfig(process.cwd());

const prisma = new PrismaClient();

async function main() {
  console.log("[data:seed-cpi] 确保 FRED 数据源…");
  await prisma.dataSource.upsert({
    where: { id: P0_DATA_SOURCE_FRED.id },
    create: {
      id: P0_DATA_SOURCE_FRED.id,
      agencyId: P0_DATA_SOURCE_FRED.agencyId,
      name: P0_DATA_SOURCE_FRED.name,
      adapterKind: SourceAdapterKind.FRED_API,
      baseUrl: P0_DATA_SOURCE_FRED.baseUrl,
      termsUrl: P0_DATA_SOURCE_FRED.termsUrl,
      rateLimit: P0_DATA_SOURCE_FRED.rateLimit,
    },
    update: {},
  });

  let created = 0;
  let updated = 0;
  let skippedExisting = 0;

  console.log("[data:seed-cpi] 写入 CPI FRED 序列与订阅…");
  for (const row of CPI_FRED_SERIES) {
    const rule = releaseRuleForCpiFred(row.fredId, row.granularity);
    const nextRunAt = computeNextRunAt(rule, new Date());
    const wasSeeded = CPI_FRED_IDS_ALREADY_SEEDED.has(row.fredId);

    const existing = await prisma.instrument.findUnique({ where: { code: row.code } });
    if (existing) {
      if (wasSeeded) skippedExisting++;
      else updated++;
    } else {
      created++;
    }

    const latestObs = await prisma.macroObservation.findFirst({
      where: { instrument: { code: row.code } },
      orderBy: { obsDate: "desc" },
      select: { obsDate: true },
    });
    const dataLastObsDateIso = latestObs?.obsDate.toISOString().slice(0, 10) ?? null;
    const existingMeta =
      existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
        ? (existing.metadata as Record<string, unknown>)
        : null;
    const metadata = buildCpiInstrumentMetadata(row, {
      dataLastObsDateIso,
      existing: existingMeta,
    });

    const instrument = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        name: row.name,
        freqLabel: row.freqLabel,
        unit: row.unit,
        fredSeriesId: row.fredId,
        metadata: metadata as Prisma.InputJsonValue,
        externalRefs: {
          catalogKey: `fred:${row.fredId}`,
          agencyId: "us-fred",
          sourceId: "fred",
          cpiCategory: row.category,
        },
      },
      update: {
        name: row.name,
        freqLabel: row.freqLabel,
        unit: row.unit,
        fredSeriesId: row.fredId,
        metadata: metadata as Prisma.InputJsonValue,
        externalRefs: {
          catalogKey: `fred:${row.fredId}`,
          agencyId: "us-fred",
          sourceId: "fred",
          cpiCategory: row.category,
        },
      },
    });

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        sourceId: "fred",
        sourceSeriesKey: row.fredId,
        fetchMethod: DataFetchMethod.API,
        granularity: row.granularity,
        releaseRule: rule,
        nextRunAt,
        enabled: true,
        priority: 9,
      },
      update: {
        sourceSeriesKey: row.fredId,
        granularity: row.granularity,
        releaseRule: rule,
        enabled: true,
        ...(nextRunAt ? { nextRunAt } : {}),
      },
    });

    const tag = wasSeeded && existing ? "skipped-existing" : "✓";
    console.log(`  ${tag} ${row.code} (${row.fredId})`);
  }

  const cpiSubs = await prisma.dataSubscription.count({
    where: {
      enabled: true,
      sourceId: "fred",
      instrument: {
        code: { startsWith: "sched_fred_" },
      },
    },
  });

  console.log(
    `[data:seed-cpi] 完成 created=${created} updated=${updated} skipped-existing=${skippedExisting}；FRED 订阅合计 ${cpiSubs}`,
  );
  console.log("  下一步：npm run data:sync-calendar && npm run data:worker");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
