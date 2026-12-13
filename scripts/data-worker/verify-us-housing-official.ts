/**
 * 美国房地产官方扩展数据源自检（NAHB HMI + FHFA NMDB + HUD 成屋销售长历史）
 *
 * npm run data:verify-us-housing-official
 * npm run data:verify-us-housing-official -- --db
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient, type DataGranularity } from "@prisma/client";
import {
  EXHOS_FRED_INSTRUMENT_CODE,
  US_HOUSING_OFFICIAL_SERIES,
} from "../../src/lib/data/scheduler/usHousingOfficial/catalog";

loadEnvConfig(process.cwd());

function obsCutoffIso(granularity: DataGranularity, now = new Date()): string {
  if (granularity === "ANNUAL") {
    return `${now.getUTCFullYear() - 2}-01-01`;
  }
  if (granularity === "QUARTERLY") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 9, 1))
      .toISOString()
      .slice(0, 10);
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1))
    .toISOString()
    .slice(0, 10);
}

async function main() {
  let errors = 0;
  const useDb = process.argv.includes("--db");
  console.log(
    `[verify-us-housing-official] 目录 ${US_HOUSING_OFFICIAL_SERIES.length} 条序列（NAHB HMI / FHFA NMDB / HUD EHS）`,
  );

  if (!useDb) {
    console.log("[verify-us-housing-official] 静态检查通过（加 --db 检查数据库）");
    return;
  }

  const prisma = new PrismaClient();
  try {
    for (const row of US_HOUSING_OFFICIAL_SERIES) {
      const inst = await prisma.instrument.findUnique({ where: { code: row.code } });
      if (!inst) {
        console.error(`  ✗ 缺 Instrument ${row.code}`);
        errors++;
        continue;
      }
      const sub = await prisma.dataSubscription.findUnique({
        where: { instrumentId: inst.id },
      });
      const rule = sub?.releaseRule as { type?: string; intervalHours?: number } | null;
      if (
        !sub?.enabled ||
        rule?.type !== "probe_interval" ||
        rule.intervalHours !== row.probeHours ||
        sub.releasePackageId !== row.packageId
      ) {
        console.error(
          `  ✗ ${row.code} 订阅/发布包不符 enabled=${sub?.enabled} rule=${JSON.stringify(rule)} package=${sub?.releasePackageId}（应 ${row.packageId}）`,
        );
        errors++;
      }

      const [first, latest] = await Promise.all([
        prisma.macroObservation.findFirst({
          where: { instrumentId: inst.id },
          orderBy: { obsDate: "asc" },
        }),
        prisma.macroObservation.findFirst({
          where: { instrumentId: inst.id },
          orderBy: { obsDate: "desc" },
        }),
      ]);
      if (!first || !latest) {
        console.error(`  ✗ ${row.code} 无观测数据（运行 data:sync-us-housing-official）`);
        errors++;
        continue;
      }
      const firstYear = first.obsDate.getUTCFullYear();
      if (firstYear > row.expectedMaxFirstYear) {
        console.error(
          `  ✗ ${row.code} 首观测年份 ${firstYear} 晚于预期 ≤${row.expectedMaxFirstYear}`,
        );
        errors++;
      }
      const latestIso = latest.obsDate.toISOString().slice(0, 10);
      const cutoff = obsCutoffIso(row.granularity);
      if (latestIso < cutoff) {
        console.error(`  ✗ ${row.code} 最新观测 ${latestIso} 早于阈值 ${cutoff}`);
        errors++;
      }
    }

    // 检查 EXHOSLUSM495S 是否已由 HUD 补齐 2012 起长历史
    const exhos = await prisma.instrument.findUnique({
      where: { code: EXHOS_FRED_INSTRUMENT_CODE },
      select: { id: true },
    });
    if (exhos) {
      const firstExhos = await prisma.macroObservation.findFirst({
        where: { instrumentId: exhos.id },
        orderBy: { obsDate: "asc" },
      });
      const firstYear = firstExhos?.obsDate.getUTCFullYear() ?? 9999;
      if (firstYear > 2012) {
        console.error(
          `  ✗ ${EXHOS_FRED_INSTRUMENT_CODE} 首观测 ${firstExhos?.obsDate.toISOString().slice(0, 10) ?? "无"} 晚于 2012（请运行 data:sync-us-housing-official）`,
        );
        errors++;
      } else {
        console.log(
          `  ✓ ${EXHOS_FRED_INSTRUMENT_CODE} 已具备长历史（首观测 ${firstExhos!.obsDate.toISOString().slice(0, 10)}）`,
        );
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  if (errors > 0) {
    console.error(`[verify-us-housing-official] 失败：${errors} 项`);
    process.exit(1);
  }
  console.log("[verify-us-housing-official] 通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
