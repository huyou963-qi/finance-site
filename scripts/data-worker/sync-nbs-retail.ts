/**
 * 国家统计局社会消费品零售 — 全量同步（汇总项 + 登记限上品类）。
 * npm run data:sync-nbs-retail
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { fetchNbsRetailHistory } from "../../src/lib/data/scheduler/nbsRetail/client";
import { NBS_RETAIL_ALL_CODES } from "../../src/lib/data/scheduler/nbsRetail/catalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  const data = await fetchNbsRetailHistory();
  let total = 0;
  for (const code of NBS_RETAIL_ALL_CODES) {
    const instrument = await prisma.instrument.findUnique({ where: { code } });
    if (!instrument) throw new Error(`请先 seed: ${code}`);
    const result = await upsertMacroObservations(
      prisma,
      instrument.id,
      data.points.get(code) ?? [],
    );
    total += result.upserted;
  }
  const removedFuture = await prisma.macroObservation.deleteMany({
    where: {
      obsDate: { gt: data.latest },
      instrument: { code: { startsWith: "nbs_cn_retail_" } },
    },
  });
  console.log(
    `[sync-nbs-retail] 最新 ${data.latest.toISOString().slice(0, 10)} upserted=${total} removedFuture=${removedFuture.count}`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
