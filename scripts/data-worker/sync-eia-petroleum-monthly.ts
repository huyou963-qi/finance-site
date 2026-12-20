/**
 * EIA Petroleum Supply Monthly complete-history XLS sync.
 *
 * npm run data:sync-eia-petroleum-monthly
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import {
  EIA_PETROLEUM_MONTHLY_SERIES,
  eiaPetroleumMonthlyWorkbookUrl,
} from "../../src/lib/data/scheduler/eiaPetroleumMonthly/catalog";
import { fetchEiaPetroleumMonthlyWorkbook } from "../../src/lib/data/scheduler/eiaPetroleumMonthly/client";
import { parseEiaMonthlyWorkbook } from "../../src/lib/data/scheduler/eiaPetroleumMonthly/parseWorkbook";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

const prisma = new PrismaClient();

async function main() {
  for (const row of EIA_PETROLEUM_MONTHLY_SERIES) {
    const workbook = await fetchEiaPetroleumMonthlyWorkbook(row.sourceSeriesKey, {
      url: eiaPetroleumMonthlyWorkbookUrl(row.sourceSeriesKey),
    });
    const parsed = parseEiaMonthlyWorkbook(workbook, row);
    const instrument = await prisma.instrument.findUnique({ where: { code: row.code } });
    if (!instrument) throw new Error(`缺 Instrument ${row.code}，请先 seed-eia-petroleum-monthly`);
    const result = await upsertMacroObservations(prisma, instrument.id, parsed.points, {
      vintageSource: "eia_psm_monthly",
    });
    console.log(
      `${row.sourceSeriesKey}: parsed=${parsed.points.length} latest=${parsed.latestObsDate.toISOString().slice(0, 10)} ` +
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
