/**
 * 发布包 Phase B 种子：写入 mds.release_package / member，并链接 DataSubscription
 *
 * npm run data:seed-release-packages
 */
import { loadEnvConfig } from "@next/env";
import { Prisma, PrismaClient } from "@prisma/client";
import { stripCalendarStateFromSubscriptionRule } from "../../src/lib/data/scheduler/applyCalendarSchedules";
import {
  RELEASE_PACKAGE_CATALOG,
  RETIRED_RELEASE_PACKAGE_IDS,
  instrumentMatchesPackageMember,
} from "../../src/lib/data/scheduler/releasePackageCatalog";
import { parseReleaseRule } from "../../src/lib/data/scheduler/releaseRule";
import { calendarToProbeReset } from "../../src/lib/data/scheduler/releasePackageSeedPolicy";

loadEnvConfig(process.cwd());

const prisma = new PrismaClient();

async function main() {
  const selected = process.argv.find((a) => a.startsWith("--packages="))?.slice(11).split(",");
  if (selected?.some((id) => !RELEASE_PACKAGE_CATALOG.some((p) => p.id === id))) throw new Error("Unknown release package");
  const definitions = selected ? RELEASE_PACKAGE_CATALOG.filter((p) => selected.includes(p.id)) : RELEASE_PACKAGE_CATALOG;
  const instruments = await prisma.instrument.findMany({
    select: {
      id: true,
      code: true,
      fredSeriesId: true,
      dataSubscription: { select: { sourceSeriesKey: true } },
    },
  });
  const instrumentRows = instruments.map((inst) => ({
    id: inst.id,
    code: inst.code,
    fredSeriesId: inst.fredSeriesId,
    sourceSeriesKey: inst.dataSubscription?.sourceSeriesKey ?? null,
  }));

  const claimedInstrument = new Set<string>();
  let memberLinks = 0;
  let subsLinked = 0;

  console.log("[data:seed-release-packages] 写入发布包…");
  for (const def of definitions) {
    const previousPackage = await prisma.releasePackage.findUnique({
      where: { id: def.id }, select: { releaseTemplate: true },
    });
    const scheduleReset = previousPackage
      ? calendarToProbeReset(previousPackage.releaseTemplate, def.release) : null;
    const enabled = def.enabled ?? true;
    await prisma.releasePackage.upsert({
      where: { id: def.id },
      create: {
        id: def.id,
        labelZh: def.labelZh,
        labelEn: def.labelEn ?? null,
        countryCode: def.countryCode,
        agencyId: def.agencyId ?? null,
        granularity: def.granularity,
        calendarSpec: def.calendar as object,
        releaseTemplate: def.release as object,
        sortOrder: def.sortOrder ?? 0,
        enabled,
      },
      update: {
        ...(scheduleReset ?? {}),
        ...(!enabled ? { nextRunAt: null, scheduleState: Prisma.DbNull } : {}),
        labelZh: def.labelZh,
        labelEn: def.labelEn ?? null,
        countryCode: def.countryCode,
        agencyId: def.agencyId ?? null,
        granularity: def.granularity,
        calendarSpec: def.calendar as object,
        releaseTemplate: def.release as object,
        sortOrder: def.sortOrder ?? 0,
        enabled,
      },
    });

    const matched = instrumentRows.filter(
      (inst) =>
        !claimedInstrument.has(inst.id) &&
        instrumentMatchesPackageMember(inst, def.members),
    );

    for (const inst of matched) {
      await prisma.releasePackageMember.upsert({
        where: { instrumentId: inst.id },
        create: {
          packageId: def.id,
          instrumentId: inst.id,
        },
        update: {
          packageId: def.id,
        },
      });
      claimedInstrument.add(inst.id);
      memberLinks += 1;

      const sub = await prisma.dataSubscription.findUnique({
        where: { instrumentId: inst.id },
      });
      if (!sub) continue;

      const stripped = stripCalendarStateFromSubscriptionRule(
        parseReleaseRule(scheduleReset ? def.release : sub.releaseRule),
      );
      await prisma.dataSubscription.update({
        where: { id: sub.id },
        data: {
          releasePackageId: def.id,
          releaseRule: stripped as object,
          ...(scheduleReset ? { nextRunAt: null } : {}),
        },
      });
      subsLinked += 1;
    }

    console.log(`  ✓ ${def.id} (${def.labelZh}) members=${matched.length}`);
  }

  const retired = await prisma.releasePackage.deleteMany({
    where: { id: { in: selected ? [] : [...RETIRED_RELEASE_PACKAGE_IDS] } },
  });
  if (retired.count > 0) {
    console.log(
      `  ✓ 已删除合并后的旧发布包：${RETIRED_RELEASE_PACKAGE_IDS.join(", ")}`,
    );
  }

  console.log(
    `[data:seed-release-packages] 完成：${definitions.length} 包，${memberLinks} 成员，${subsLinked} 订阅已链接`,
  );
  console.log("  下一步：npm run data:sync-calendar");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
