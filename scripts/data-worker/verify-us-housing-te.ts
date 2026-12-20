/**
 * 美国房地产高频/领先指标自检（NAR PHSI + MBA 抵押贷款申请指数）
 *
 * npm run data:verify-us-housing-te -- --db
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { US_HOUSING_TE_SERIES } from "../../src/lib/data/scheduler/usHousingTe/catalog";

loadEnvConfig(process.cwd());

async function main() {
  let errors = 0;
  const useDb = process.argv.includes("--db");
  console.log(`[verify-us-housing-te] 目录共 ${US_HOUSING_TE_SERIES.length} 条序列`);
  if (!useDb) {
    console.log("[verify-us-housing-te] 通过（加 --db 检查数据库与观测）");
    return;
  }

  const prisma = new PrismaClient();
  try {
    for (const row of US_HOUSING_TE_SERIES) {
      const inst = await prisma.instrument.findUnique({ where: { code: row.code } });
      if (!inst) {
        console.error(`  ✗ 缺 Instrument ${row.code}`);
        errors++;
        continue;
      }
      const sub = await prisma.dataSubscription.findUnique({ where: { instrumentId: inst.id } });
      if (!sub?.enabled) {
        console.error(`  ✗ 未启用订阅 ${row.code}`);
        errors++;
      } else if (sub.releasePackageId !== row.packageId) {
        console.error(`  ✗ ${row.code} 发布包应为 ${row.packageId}，实际 ${sub.releasePackageId ?? "无"}`);
        errors++;
      }
      const latest = await prisma.macroObservation.findFirst({
        where: { instrumentId: inst.id },
        orderBy: { obsDate: "desc" },
        select: { obsDate: true, value: true },
      });
      if (!latest) {
        console.error(`  ✗ ${row.code} 无观测数据`);
        errors++;
      } else {
        console.log(
          `  ✓ ${row.code}: pkg=${sub?.releasePackageId} latest=${latest.obsDate.toISOString().slice(0, 10)} val=${latest.value}`,
        );
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (errors > 0) {
    console.error(`[verify-us-housing-te] 失败：${errors} 项错误`);
    process.exit(1);
  }
  console.log("[verify-us-housing-te] 全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
