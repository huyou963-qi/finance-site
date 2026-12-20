/**
 * OWID / Energy Institute annual oil production, consumption & share verification.
 *
 * npm run data:verify-owid-oil-energy
 * npm run data:verify-owid-oil-energy -- --db
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { resolveGlobalCatalogPlacement } from "../../src/lib/data/globalCatalogTaxonomy";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  OWID_OIL_PACKAGE_ID,
  OWID_OIL_PROVIDER,
  OWID_OIL_SERIES,
  OWID_OIL_SOURCE,
} from "../../src/lib/data/scheduler/owidOilEnergy/catalog";
import { RELEASE_PACKAGE_CATALOG } from "../../src/lib/data/scheduler/releasePackageCatalog";

async function main() {
  let errors = 0;
  const fail = (msg: string) => {
    console.error(`  ✗ ${msg}`);
    errors++;
  };
  const ok = (msg: string) => console.log(`  ✓ ${msg}`);

  const pkg = RELEASE_PACKAGE_CATALOG.find((p) => p.id === OWID_OIL_PACKAGE_ID);
  if (!pkg) fail(`缺少发布包 ${OWID_OIL_PACKAGE_ID}`);

  for (const row of OWID_OIL_SERIES) {
    if (!pkg?.members.instrumentCodes?.includes(row.code)) {
      fail(`${row.code} 不在发布包 ${OWID_OIL_PACKAGE_ID} 成员中`);
    }
    const placement = resolveGlobalCatalogPlacement({
      key: `mds:${row.code}`,
      label: row.displayName,
      frequency: row.freqLabel,
      provider: "mds",
      countryCode: row.countryCode,
      categoryName: row.category,
    });
    if (placement.category !== row.category || placement.subgroup !== row.subgroup) {
      fail(`${row.code} 目录落点异常：${JSON.stringify(placement)}`);
    } else {
      ok(`${row.code} → ${OWID_OIL_PACKAGE_ID} · ${row.countryCode}/${placement.category}/${placement.subgroup}`);
    }
  }

  if (process.argv.includes("--db")) {
    const prisma = new PrismaClient();
    try {
      for (const row of OWID_OIL_SERIES) {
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
          scrape?.provider !== OWID_OIL_PROVIDER ||
          scrape?.seriesId !== row.sourceSeriesKey ||
          acquisition?.status !== "known" ||
          sub?.sourceId !== OWID_OIL_SOURCE.id ||
          sub?.sourceSeriesKey !== row.sourceSeriesKey ||
          !sub.enabled ||
          sub.releasePackageId !== OWID_OIL_PACKAGE_ID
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
    console.error(`[verify-owid-oil-energy] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log(`[verify-owid-oil-energy] 通过：${OWID_OIL_SERIES.length} 条 OWID/EI 年度石油产消序列`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
