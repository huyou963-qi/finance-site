import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  NBS_POPULATION_CODES,
  NBS_POPULATION_SERIES,
  NBS_POPULATION_SERIES_COUNT,
  NBS_POPULATION_SOURCE,
} from "../../src/lib/data/scheduler/nbsPopulation/catalog";

loadEnvConfig(process.cwd());

async function main() {
  if (
    new Set(NBS_POPULATION_CODES).size !== NBS_POPULATION_CODES.length ||
    NBS_POPULATION_CODES.length !== NBS_POPULATION_SERIES_COUNT ||
    NBS_POPULATION_SERIES_COUNT !== 17
  ) {
    throw new Error(`人口 catalog 数量异常：${NBS_POPULATION_CODES.length}`);
  }
  if (!process.argv.includes("--db")) {
    console.log(`[verify-nbs-population] catalog 通过：${NBS_POPULATION_SERIES_COUNT} 条官方可得序列`);
    return;
  }
  const p = new PrismaClient();
  let errors = 0;
  try {
    for (const item of NBS_POPULATION_SERIES) {
      const x = await p.instrument.findUnique({
        where: { code: item.code },
        include: { dataSubscription: true },
      });
      const count = x ? await p.macroObservation.count({ where: { instrumentId: x.id } }) : 0;
      const md = x?.metadata as Record<string, unknown> | undefined;
      const scrape = md?.scrape as Record<string, unknown> | undefined;
      const ok =
        x &&
        count > 0 &&
        x.dataSubscription?.enabled &&
        x.dataSubscription.sourceId === NBS_POPULATION_SOURCE.id &&
        readFetchAcquisition(md)?.status === "known" &&
        scrape?.provider === "nbs_population" &&
        scrape?.indicatorId === item.indicatorId;
      if (!ok) {
        console.error(`异常 ${item.code}: observations=${count}`);
        errors++;
      } else {
        const latest = await p.macroObservation.findFirst({
          where: { instrumentId: x!.id },
          orderBy: { obsDate: "desc" },
          select: { obsDate: true, value: true },
        });
        console.log(
          `  ${item.code} observations=${count} latest=${latest?.obsDate.toISOString().slice(0, 10)} value=${latest?.value}`,
        );
      }
    }
  } finally {
    await p.$disconnect();
  }
  if (errors) throw new Error(`[verify-nbs-population] 失败：${errors}`);
  console.log("[verify-nbs-population] 通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
