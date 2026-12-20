/**
 * World Bank Pink Sheet CMO Monthly Crude Oil complete-history sync.
 *
 * npm run data:sync-wb-cmo-crude
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import { WB_CMO_CRUDE_SERIES } from "../../src/lib/data/scheduler/wbCmoCrude/catalog";
import { fetchWbCmoWorkbook } from "../../src/lib/data/scheduler/wbCmoCrude/client";
import { parseWbCmoWorkbook } from "../../src/lib/data/scheduler/wbCmoCrude/parseWorkbook";

const prisma = new PrismaClient();

async function main() {
  const { workbook, url } = await fetchWbCmoWorkbook();
  console.log(`[sync-wb-cmo-crude] workbook: ${url}`);
  for (const row of WB_CMO_CRUDE_SERIES) {
    const parsed = parseWbCmoWorkbook(workbook, row);
    const instrument = await prisma.instrument.findUnique({ where: { code: row.code } });
    if (!instrument) throw new Error(`缺 Instrument ${row.code}，请先 seed-wb-cmo-crude`);
    const result = await upsertMacroObservations(prisma, instrument.id, parsed.points, {
      vintageSource: "wb_cmo_pink_sheet",
    });
    console.log(
      `${row.code}: parsed=${parsed.points.length} first=${parsed.points[0]!.obsDate.toISOString().slice(0, 10)} ` +
        `latest=${parsed.latestObsDate.toISOString().slice(0, 10)} upserted=${result.upserted} inserted=${result.inserted} changed=${result.changed}`,
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
