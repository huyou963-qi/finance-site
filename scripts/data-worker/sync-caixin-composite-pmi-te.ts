/**
 * 从 TE 中国综合 PMI（民间口径）页抓取最新值并写入 mds
 *
 * npm run data:sync-caixin-composite-pmi-te -- --fixture=.data/te-caixin-composite-pmi-sample.html
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import {
  clearTradingEconomicsCaixinCompositePmiHtmlCache,
  fetchAllTradingEconomicsCaixinCompositePmiPoints,
} from "../../src/lib/data/scheduler/adapters/tradingEconomicsCaixinCompositePmiAdapter";
import { CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE } from "../../src/lib/data/scheduler/tradingEconomicsIndicator/caixinCompositePmiCatalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

function argValue(prefix: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${prefix}=`));
  return hit?.split("=").slice(1).join("=");
}

async function main() {
  const fixturePath = argValue("fixture");
  clearTradingEconomicsCaixinCompositePmiHtmlCache();
  const parsed = await fetchAllTradingEconomicsCaixinCompositePmiPoints({ fixturePath });

  console.info(
    `[fetch] headline=${parsed.headline.value} ref=${parsed.headline.referenceText}`,
  );

  const inst = await prisma.instrument.findUnique({
    where: { code: CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE },
    select: { id: true, dataSubscription: { select: { id: true } } },
  });
  if (!inst) {
    console.warn(`[skip] 未找到 ${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}（先 data:seed-caixin-composite-pmi-te）`);
    return;
  }

  const { upserted } = await upsertMacroObservations(prisma, inst.id, [
    { obsDate: parsed.headline.obsDate, value: parsed.headline.value },
  ]);

  if (inst.dataSubscription) {
    await prisma.dataSubscription.update({
      where: { id: inst.dataSubscription.id },
      data: {
        lastObsDate: parsed.headline.obsDate,
        lastSuccessAt: new Date(),
        lastError: null,
      },
    });
  }

  console.info(
    `[ok] ${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE} | ${parsed.headline.value} | obs=${parsed.headline.obsDate.toISOString().slice(0, 10)} | +${upserted}`,
  );
  console.info(`[done] upserted=${upserted}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
