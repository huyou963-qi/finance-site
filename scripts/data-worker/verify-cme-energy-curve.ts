/**
 * CME official NYMEX energy futures settlements (WTI & Brent M1/M4) verification.
 *
 * npm run data:verify-cme-energy-curve
 * npm run data:verify-cme-energy-curve -- --db
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import {
  CME_ENERGY_CURVE_PACKAGE_ID,
  CME_ENERGY_CURVE_PROVIDER,
  CME_ENERGY_CURVE_SERIES,
  CME_ENERGY_CURVE_SOURCE,
} from "../../src/lib/data/scheduler/cmeEnergyCurve/catalog";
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

  const pkg = RELEASE_PACKAGE_CATALOG.find((p) => p.id === CME_ENERGY_CURVE_PACKAGE_ID);
  if (!pkg) fail(`缺少发布包 ${CME_ENERGY_CURVE_PACKAGE_ID}`);

  const codes = new Set<string>();
  for (const row of CME_ENERGY_CURVE_SERIES) {
    if (codes.has(row.code)) fail(`重复 code：${row.code}`);
    codes.add(row.code);
    if (!pkg?.members.instrumentCodes?.includes(row.code)) {
      fail(`${row.code} 不在发布包 ${CME_ENERGY_CURVE_PACKAGE_ID} 成员中`);
    }
    const placement = resolveUsCatalogPlacement({ key: `mds:${row.code}` });
    if (placement.category !== "通胀与价格" || placement.subgroup !== "通胀预期与能源") {
      fail(`${row.code} 目录落点异常：${JSON.stringify(placement)}`);
    } else {
      ok(`${row.code} → ${CME_ENERGY_CURVE_PACKAGE_ID} · 通胀与价格/通胀预期与能源`);
    }
  }

  if (process.argv.includes("--db")) {
    const prisma = new PrismaClient();
    try {
      for (const row of CME_ENERGY_CURVE_SERIES) {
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
          scrape?.provider !== CME_ENERGY_CURVE_PROVIDER ||
          scrape?.seriesId !== row.sourceSeriesKey ||
          acquisition?.status !== "known" ||
          sub?.sourceId !== CME_ENERGY_CURVE_SOURCE.id ||
          sub?.sourceSeriesKey !== row.sourceSeriesKey ||
          !sub.enabled ||
          sub.releasePackageId !== CME_ENERGY_CURVE_PACKAGE_ID
        ) {
          fail(`${row.code} metadata/subscription/package 不完整`);
        }
        const count = await prisma.macroObservation.count({ where: { instrumentId: inst.id } });
        const latest = await prisma.macroObservation.findFirst({
          where: { instrumentId: inst.id },
          orderBy: { obsDate: "desc" },
        });
        const lagDays = latest ? (Date.now() - latest.obsDate.getTime()) / 86_400_000 : Infinity;
        if (count < 1 || !latest) {
          fail(`${row.code} 无观测数据`);
        } else if (lagDays > 7) {
          fail(`${row.code} 最新观测 ${latest.obsDate.toISOString().slice(0, 10)} 滞后 ${Math.round(lagDays)} 天`);
        } else if (latest.value < row.minValue || latest.value > row.maxValue) {
          fail(`${row.code} 最新值 ${latest.value} 超出 [${row.minValue}, ${row.maxValue}]`);
        } else {
          ok(`DB ${row.code}: ${count} 点，最新 ${latest.obsDate.toISOString().slice(0, 10)}=${latest.value}`);
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  }

  if (errors > 0) {
    console.error(`[verify-cme-energy-curve] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log(`[verify-cme-energy-curve] 通过：${CME_ENERGY_CURVE_SERIES.length} 条 CME 能源曲线结算价`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
