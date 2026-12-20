/**
 * CME official NYMEX energy futures settlements (WTI & Brent M1/M4) sync.
 *
 * npm run data:sync-cme-energy-curve
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { fetchCmeEnergyCurveIncremental } from "../../src/lib/data/scheduler/adapters/cmeEnergyCurveAdapter";
import { CME_ENERGY_CURVE_SERIES } from "../../src/lib/data/scheduler/cmeEnergyCurve/catalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

const prisma = new PrismaClient();

async function main() {
  for (const row of CME_ENERGY_CURVE_SERIES) {
    const instrument = await prisma.instrument.findUnique({ where: { code: row.code } });
    if (!instrument) throw new Error(`缺 Instrument ${row.code}，请先 seed-cme-energy-curve`);
    const fetched = await fetchCmeEnergyCurveIncremental(instrument.metadata, row.code, "2020-01-01");
    const result = await upsertMacroObservations(prisma, instrument.id, fetched.points, {
      vintageSource: "cme_energy_settlements",
    });
    console.log(
      `${row.code} (${row.sourceSeriesKey}): fetched=${fetched.points.length} latest=${fetched.sourceLatestObsDate?.toISOString().slice(0, 10) ?? "-"} ` +
        `upserted=${result.upserted} inserted=${result.inserted} changed=${result.changed} unchanged=${result.unchanged}`,
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
