/**
 * 美国房地产高频/领先指标手动同步（NAR PHSI + MBA 抵押贷款申请指数）
 *
 * npm run data:sync-us-housing-te
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import { loadTradingEconomicsIndicatorHtml } from "../../src/lib/data/scheduler/tradingEconomicsIndicator/client";
import { US_HOUSING_TE_SERIES } from "../../src/lib/data/scheduler/usHousingTe/catalog";
import { parseTeCalendarActuals } from "../../src/lib/data/scheduler/usHousingTe/parseTeCalendarTable";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  for (const row of US_HOUSING_TE_SERIES) {
    const inst = await prisma.instrument.findUnique({ where: { code: row.code }, select: { id: true } });
    if (!inst) {
      console.warn(`  ⚠ 缺 Instrument ${row.code}，请先运行 npm run data:seed-us-housing-te`);
      continue;
    }
    const html = await loadTradingEconomicsIndicatorHtml({ url: row.teUrl });
    const points = parseTeCalendarActuals(html, row.referenceKind);
    const res = await upsertMacroObservations(prisma, inst.id, points, {
      vintageSource: "te_us_housing_calendar",
    });
    console.log(
      `  ✓ ${row.code}: total=${points.length} upserted=${res.upserted} inserted=${res.inserted} latest=${points.at(-1)?.obsDate.toISOString().slice(0, 10)} (${points.at(-1)?.value})`,
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
