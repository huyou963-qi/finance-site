/** 国家统计局中国主要产品产量全历史回填。 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { fetchNbsProductOutputHistory } from "../../src/lib/data/scheduler/nbsProductOutput/client";
import { NBS_PRODUCT_OUTPUT_SERIES } from "../../src/lib/data/scheduler/nbsProductOutput/catalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  const history = await fetchNbsProductOutputHistory();
  let upserted = 0;
  for (const item of NBS_PRODUCT_OUTPUT_SERIES) {
    const instrument = await prisma.instrument.findUnique({
      where: { code: item.code },
      select: { id: true },
    });
    if (!instrument) throw new Error(`未找到 ${item.code}，请先 seed`);
    const points = history.get(item.code) ?? [];
    const result = await upsertMacroObservations(prisma, instrument.id, points);
    upserted += result.upserted;
    console.log(`  ${item.code} points=${points.length} upserted=${result.upserted}`);
  }
  console.log(`[data:sync-nbs-product-output] 完成：upserted=${upserted}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
