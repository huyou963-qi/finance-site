/**
 * 中国国家统计局工业企业财务与产能利用率——自检
 *
 * npm run data:verify-nbs-industrial-enterprise
 * npm run data:verify-nbs-industrial-enterprise -- --db
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  NBS_IE_CODES,
  NBS_IE_SERIES,
  NBS_IE_SOURCE,
} from "../../src/lib/data/scheduler/nbsIndustrialEnterprise/catalog";

loadEnvConfig(process.cwd());

async function main() {
  if (new Set(NBS_IE_CODES).size !== NBS_IE_CODES.length || NBS_IE_CODES.length !== 8) {
    throw new Error(`工业企业 catalog 数量异常：${NBS_IE_CODES.length}`);
  }
  if (!process.argv.includes("--db")) {
    console.log("[verify-nbs-industrial-enterprise] catalog 通过：8 条官方可得序列");
    return;
  }

  const prisma = new PrismaClient();
  let errors = 0;
  try {
    for (const item of NBS_IE_SERIES) {
      const x = await prisma.instrument.findUnique({
        where: { code: item.code },
        include: { dataSubscription: true },
      });
      const count = x
        ? await prisma.macroObservation.count({ where: { instrumentId: x.id } })
        : 0;
      const md = x?.metadata as Record<string, unknown> | undefined;
      const scrape = md?.scrape as Record<string, unknown> | undefined;
      if (
        !x ||
        count === 0 ||
        !x.dataSubscription?.enabled ||
        x.dataSubscription.sourceId !== NBS_IE_SOURCE.id ||
        readFetchAcquisition(md)?.status !== "known" ||
        scrape?.provider !== "nbs_industrial_enterprise"
      ) {
        console.error(`异常 ${item.code}: observations=${count}`);
        errors++;
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  if (errors) throw new Error(`[verify-nbs-industrial-enterprise] 失败：${errors}`);
  console.log("[verify-nbs-industrial-enterprise] 通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
