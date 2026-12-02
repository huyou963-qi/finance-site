/**
 * 中国综合 PMI（民间口径，TE 抓取）——自检
 *
 * npm run data:verify-caixin-composite-pmi
 * npm run data:verify-caixin-composite-pmi -- --db
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { PrismaClient } from "@prisma/client";
import { readFetchAcquisition } from "../../src/lib/data/scheduler/fetchAcquisition";
import {
  CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE,
  CAIXIN_COMPOSITE_PMI_SCRAPE_PROVIDER,
} from "../../src/lib/data/scheduler/tradingEconomicsIndicator/caixinCompositePmiCatalog";

async function main() {
  let errors = 0;
  const useDb = process.argv.includes("--db");
  console.log(`[verify-caixin-composite-pmi] 目标仪器 ${CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE}`);

  if (!useDb) {
    console.log("[verify-caixin-composite-pmi] 通过（加 --db 检查数据库）");
    return;
  }

  const prisma = new PrismaClient();
  try {
    const code = CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE;
    const inst = await prisma.instrument.findUnique({ where: { code } });
    if (!inst) {
      console.error(`  ✗ 缺 Instrument ${code}（先 data:seed-caixin-composite-pmi-te）`);
      errors++;
    } else {
      const acq = readFetchAcquisition(inst.metadata);
      if (acq?.status !== "known") {
        console.error(`  ✗ fetchAcquisition.status=${acq?.status ?? "无"}（应 known）`);
        errors++;
      }
      const md = (inst.metadata ?? {}) as Record<string, unknown>;
      const scrape = md.scrape as Record<string, unknown> | undefined;
      if (scrape?.provider !== CAIXIN_COMPOSITE_PMI_SCRAPE_PROVIDER) {
        console.error(`  ✗ scrape.provider=${scrape?.provider ?? "无"}`);
        errors++;
      }
      if (md.catalogCategory !== "对外与汇率") {
        console.error(`  ✗ catalogCategory=${md.catalogCategory ?? "无"}（应 对外与汇率）`);
        errors++;
      }
      const sub = await prisma.dataSubscription.findUnique({ where: { instrumentId: inst.id } });
      if (!sub?.enabled) {
        console.error("  ✗ 订阅未启用");
        errors++;
      }
      const count = await prisma.macroObservation.count({ where: { instrumentId: inst.id } });
      if (count < 1) {
        console.error(`  ✗ 观测 0 条（先 data:sync-caixin-composite-pmi-te）`);
        errors++;
      }
    }
  } catch (e) {
    console.error(`  ✗ DB: ${e instanceof Error ? e.message : e}`);
    errors++;
  } finally {
    await prisma.$disconnect();
  }

  if (errors > 0) {
    console.error(`[verify-caixin-composite-pmi] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log("[verify-caixin-composite-pmi] 通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
