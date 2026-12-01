/** 国家统计局中国人口全历史回填；按 cid 分组请求。 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { fetchNbsPopulationGroup } from "../../src/lib/data/scheduler/nbsPopulation/client";
import {
  NBS_POPULATION_HISTORY_START_YEAR,
  NBS_POPULATION_SERIES,
  type PopulationSeries,
} from "../../src/lib/data/scheduler/nbsPopulation/catalog";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  const groups = new Map<string, PopulationSeries[]>();
  for (const item of NBS_POPULATION_SERIES) {
    groups.set(item.cid, [...(groups.get(item.cid) ?? []), item]);
  }
  const history = new Map<string, Awaited<ReturnType<typeof fetchNbsPopulationGroup>>>();
  for (const [cid, items] of groups) {
    history.set(cid, await fetchNbsPopulationGroup(items, NBS_POPULATION_HISTORY_START_YEAR));
  }
  let upserted = 0;
  for (const item of NBS_POPULATION_SERIES) {
    const instrument = await prisma.instrument.findUnique({
      where: { code: item.code },
      select: { id: true },
    });
    if (!instrument) throw new Error(`未找到 ${item.code}，请先 seed`);
    const points = history.get(item.cid)?.get(item.indicatorId) ?? [];
    const result = await upsertMacroObservations(prisma, instrument.id, points);
    upserted += result.upserted;
    console.log(`  ${item.code} points=${points.length} upserted=${result.upserted}`);
  }
  console.log(`[data:sync-nbs-population] 完成：upserted=${upserted}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
