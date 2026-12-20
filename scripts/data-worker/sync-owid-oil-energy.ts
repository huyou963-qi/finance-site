/**
 * OWID / Energy Institute annual oil production, consumption & share sync.
 *
 * npm run data:sync-owid-oil-energy
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { OWID_OIL_SERIES } from "../../src/lib/data/scheduler/owidOilEnergy/catalog";
import { fetchOwidOilCsv } from "../../src/lib/data/scheduler/owidOilEnergy/client";
import { parseOwidOilCsv } from "../../src/lib/data/scheduler/owidOilEnergy/parseCsv";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

const prisma = new PrismaClient();

async function main() {
  const { text, url } = await fetchOwidOilCsv();
  console.log(`[sync-owid-oil-energy] csv: ${url} (${text.length} chars)`);
  for (const row of OWID_OIL_SERIES) {
    const parsed = parseOwidOilCsv(text, row);
    const instrument = await prisma.instrument.findUnique({ where: { code: row.code } });
    if (!instrument) throw new Error(`缺 Instrument ${row.code}，请先 seed-owid-oil-energy`);
    const result = await upsertMacroObservations(prisma, instrument.id, parsed.points, {
      vintageSource: "owid_oil_energy_csv",
    });
    console.log(
      `${row.code}: parsed=${parsed.points.length} ${parsed.points[0]!.obsDate.toISOString().slice(0, 10)} → ` +
        `${parsed.latestObsDate.toISOString().slice(0, 10)} upserted=${result.upserted} inserted=${result.inserted} changed=${result.changed}`,
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
