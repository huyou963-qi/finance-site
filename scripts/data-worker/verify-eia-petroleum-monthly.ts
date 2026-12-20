/**
 * EIA Petroleum Supply Monthly verification.
 *
 * npm run data:verify-eia-petroleum-monthly
 * npm run data:verify-eia-petroleum-monthly -- --db
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import {
  EIA_PETROLEUM_MONTHLY_PACKAGE_ID,
  EIA_PETROLEUM_MONTHLY_PROVIDER,
  EIA_PETROLEUM_MONTHLY_SERIES,
  EIA_PETROLEUM_MONTHLY_SOURCE,
} from "../../src/lib/data/scheduler/eiaPetroleumMonthly/catalog";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import { RELEASE_PACKAGE_CATALOG } from "../../src/lib/data/scheduler/releasePackageCatalog";
import { resolveUsCatalogPlacement } from "../../src/lib/data/usCatalogTaxonomy";

async function main() {
  let errors = 0;
  const fail = (msg: string) => {
    console.error(`  ✗ ${msg}`);
    errors++;
  };
  const ok = (msg: string) => console.log(`  ✓ ${msg}`);

  const pkg = RELEASE_PACKAGE_CATALOG.find((p) => p.id === EIA_PETROLEUM_MONTHLY_PACKAGE_ID);
  if (!pkg) fail(`缺少发布包 ${EIA_PETROLEUM_MONTHLY_PACKAGE_ID}`);

  for (const row of EIA_PETROLEUM_MONTHLY_SERIES) {
    if (!pkg?.members.instrumentCodes?.includes(row.code)) {
      fail(`${row.code} 不在发布包 ${EIA_PETROLEUM_MONTHLY_PACKAGE_ID} 成员中`);
    }
    const placement = resolveUsCatalogPlacement({ key: `mds:${row.code}` });
    if (placement.category !== "通胀与价格" || placement.subgroup !== "通胀预期与能源") {
      fail(`${row.code} 目录落点异常：${JSON.stringify(placement)}`);
    } else {
      ok(`${row.code} → ${EIA_PETROLEUM_MONTHLY_PACKAGE_ID} · 通胀与价格/通胀预期与能源`);
    }
  }

  if (process.argv.includes("--db")) {
    const prisma = new PrismaClient();
    try {
      for (const row of EIA_PETROLEUM_MONTHLY_SERIES) {
        const inst = await prisma.instrument.findUnique({
          where: { code: row.code },
          include: { dataSubscription: true },
        });
        if (!inst) {
          fail(`缺 Instrument ${row.code}`);
          continue;
        }
        const metadata = (inst.metadata ?? {}) as Record<string, unknown>;
        const scrape = metadata.scrape as Record<string, unknown> | undefined;
        const acquisition = readFetchAcquisition(inst.metadata);
        const sub = inst.dataSubscription;
        if (
          metadata.catalogKey !== `mds:${row.code}` ||
          scrape?.provider !== EIA_PETROLEUM_MONTHLY_PROVIDER ||
          scrape?.seriesId !== row.sourceSeriesKey ||
          acquisition?.status !== "known" ||
          sub?.sourceId !== EIA_PETROLEUM_MONTHLY_SOURCE.id ||
          sub?.sourceSeriesKey !== row.sourceSeriesKey ||
          !sub.enabled ||
          sub.releasePackageId !== EIA_PETROLEUM_MONTHLY_PACKAGE_ID
        ) {
          fail(`${row.code} metadata/subscription/package 不完整`);
        }
        const count = await prisma.macroObservation.count({ where: { instrumentId: inst.id } });
        const first = await prisma.macroObservation.findFirst({
          where: { instrumentId: inst.id },
          orderBy: { obsDate: "asc" },
        });
        const latest = await prisma.macroObservation.findFirst({
          where: { instrumentId: inst.id },
          orderBy: { obsDate: "desc" },
        });
        if (count < row.minimumHistoryPoints || !first || !latest) {
          fail(`${row.code} 观测仅 ${count}`);
        } else {
          ok(
            `DB ${row.code}: ${count} 点，${first.obsDate.toISOString().slice(0, 10)} → ${latest.obsDate.toISOString().slice(0, 10)}=${latest.value}`,
          );
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  }

  if (errors > 0) {
    console.error(`[verify-eia-petroleum-monthly] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log(`[verify-eia-petroleum-monthly] 通过：${EIA_PETROLEUM_MONTHLY_SERIES.length} 条月度石油供应序列`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
