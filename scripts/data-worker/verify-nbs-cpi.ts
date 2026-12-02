import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  NBS_CPI_COMPONENTS,
  NBS_CPI_INSTRUMENT_CODES,
  NBS_CPI_MEASURES,
  nbsCpiCode,
} from "../../src/lib/data/scheduler/nbsCpi/catalog";
import {
  CN_CPI_BASE_WEIGHT_EIGHT_CATEGORY_KEYS,
  CN_CPI_BASE_WEIGHT_KEYS,
  CN_CPI_BASE_WEIGHT_SNAPSHOT,
  cnCpiBaseWeightObsDate,
  nbsCpiBaseWeightCode,
} from "../../src/lib/data/scheduler/nbsCpi/baseWeights";

loadEnvConfig(process.cwd());

async function main() {
  if (new Set(NBS_CPI_INSTRUMENT_CODES).size !== 39) {
    throw new Error("NBS CPI catalog 数量或 code 重复");
  }
  const eightSum = CN_CPI_BASE_WEIGHT_EIGHT_CATEGORY_KEYS.reduce(
    (sum, key) => sum + CN_CPI_BASE_WEIGHT_SNAPSHOT.weights[key]!.weight,
    0,
  );
  if (Math.abs(eightSum - 100) > 1e-9) {
    throw new Error(`CPI 八大类基期权数之和应为 100，实际 ${eightSum}`);
  }
  if (CN_CPI_BASE_WEIGHT_SNAPSHOT.weights.headline?.weight !== 100) {
    throw new Error("CPI 总项基期权数应为 100");
  }

  if (!process.argv.includes("--db")) {
    console.log(
      `[verify-nbs-cpi] catalog 通过：13 分项 × 指数/同比/环比 + ${CN_CPI_BASE_WEIGHT_KEYS.length} 条基期权数快照（加 --db 检查数据库）`,
    );
    return;
  }

  const prisma = new PrismaClient();
  let errors = 0;
  try {
    for (const component of NBS_CPI_COMPONENTS) {
      for (const measure of NBS_CPI_MEASURES) {
        const code = nbsCpiCode(component.key, measure.key);
        const instrument = await prisma.instrument.findUnique({
          where: { code },
          include: { dataSubscription: true },
        });
        if (!instrument) {
          console.error(`  ✗ 缺 Instrument ${code}`);
          errors++;
          continue;
        }
        const metadata = (instrument.metadata ?? {}) as Record<string, unknown>;
        const scrape = metadata.scrape as Record<string, unknown> | undefined;
        const count = await prisma.macroObservation.count({ where: { instrumentId: instrument.id } });
        const dates = await prisma.macroObservation.findMany({
          where: { instrumentId: instrument.id },
          select: { obsDate: true },
        });
        const nonMonthStart = dates.filter((row) => row.obsDate.getUTCDate() !== 1).length;
        const latest = await prisma.macroObservation.findFirst({
          where: { instrumentId: instrument.id },
          orderBy: { obsDate: "desc" },
        });
        if (
          readFetchAcquisition(instrument.metadata)?.status !== "known" ||
          scrape?.provider !== "nbs_cpi" ||
          !instrument.dataSubscription?.enabled ||
          instrument.dataSubscription.sourceId !== "nbs-cpi" ||
          count < 12 ||
          !latest ||
          latest.obsDate.getUTCDate() !== 1 ||
          !Number.isFinite(latest.value) ||
          nonMonthStart > 0
        ) {
          console.error(`  ✗ ${code} metadata/subscription/history 异常`);
          errors++;
        } else {
          console.log(`  ✓ ${code} observations=${count}`);
        }
      }
    }

    const expectedObs = cnCpiBaseWeightObsDate();
    for (const component of CN_CPI_BASE_WEIGHT_KEYS) {
      const code = nbsCpiBaseWeightCode(component);
      const expected = CN_CPI_BASE_WEIGHT_SNAPSHOT.weights[component]!.weight;
      const instrument = await prisma.instrument.findUnique({
        where: { code },
        include: { dataSubscription: true },
      });
      if (!instrument) {
        console.error(`  ✗ 缺 Instrument ${code}`);
        errors++;
        continue;
      }
      const metadata = (instrument.metadata ?? {}) as Record<string, unknown>;
      const scrape = metadata.scrape as Record<string, unknown> | undefined;
      const obs = await prisma.macroObservation.findMany({
        where: { instrumentId: instrument.id },
        orderBy: { obsDate: "asc" },
      });
      const latest = obs[obs.length - 1];
      if (
        readFetchAcquisition(instrument.metadata)?.status !== "known" ||
        scrape?.provider !== "nbs_cpi_base_weight" ||
        instrument.dataSubscription?.enabled !== false ||
        instrument.dataSubscription?.sourceId !== "nbs-cpi" ||
        !latest ||
        latest.obsDate.getTime() !== expectedObs.getTime() ||
        Math.abs(latest.value - expected) > 1e-9
      ) {
        console.error(`  ✗ ${code} 基期权数异常`);
        errors++;
      } else {
        console.log(`  ✓ ${code} weight=${latest.value}`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (errors) throw new Error(`[verify-nbs-cpi] 失败：${errors} 项`);
  console.log("[verify-nbs-cpi] 通过");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
