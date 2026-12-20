/**
 * 美国房地产官方扩展数据源手动同步（NAHB HMI + FHFA NMDB + HUD 成屋销售历史）
 *
 * npm run data:sync-us-housing-official
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import {
  EXHOS_FRED_INSTRUMENT_CODE,
  FHFA_NMDB_SERIES,
  FIXHAI_FRED_INSTRUMENT_CODE,
  HOSMED_FRED_INSTRUMENT_CODE,
  HUD_EHS_SERIES,
  NAHB_HMI_SERIES,
} from "../../src/lib/data/scheduler/usHousingOfficial/catalog";
import { fetchFhfaNmdbOutstandingSeries } from "../../src/lib/data/scheduler/usHousingOfficial/fhfaNmdb";
import {
  fetchHudExistingHomeSales,
  selectHudHistoricalBackfillPoints,
} from "../../src/lib/data/scheduler/usHousingOfficial/hudExistingHomeSales";
import {
  fetchNahbHmiBundle,
  type NahbHmiSeriesKey,
} from "../../src/lib/data/scheduler/usHousingOfficial/nahbHmi";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function syncCode(
  code: string,
  points: { obsDate: Date; value: number }[],
  vintageSource: string,
) {
  const inst = await prisma.instrument.findUnique({ where: { code }, select: { id: true } });
  if (!inst) {
    console.warn(`  ⚠ 缺 Instrument ${code}，请先运行 npm run data:seed-us-housing-official`);
    return;
  }
  const res = await upsertMacroObservations(prisma, inst.id, points, { vintageSource });
  console.log(
    `  ✓ ${code}: total=${points.length} upserted=${res.upserted} inserted=${res.inserted} changed=${res.changed} latest=${points.at(-1)?.obsDate.toISOString().slice(0, 10)}`,
  );
}

async function main() {
  console.log("[sync-us-housing-official] 同步 NAHB HMI…");
  const nahb = await fetchNahbHmiBundle();
  for (const row of NAHB_HMI_SERIES) {
    const pts = nahb.series[row.sourceSeriesKey as NahbHmiSeriesKey];
    await syncCode(row.code, pts, "nahb_official_xls");
  }

  console.log("[sync-us-housing-official] 同步 FHFA NMDB 存量房贷利率与分布…");
  const fhfa = await fetchFhfaNmdbOutstandingSeries();
  for (const row of FHFA_NMDB_SERIES) {
    const pts = fhfa.get(row.sourceSeriesKey) ?? [];
    await syncCode(row.code, pts, "fhfa_nmdb_official_zip");
  }

  console.log("[sync-us-housing-official] 同步 HUD 成屋销售/中位价/HAI（年频 + 月频历史回填）…");
  const hud = await fetchHudExistingHomeSales();
  for (const row of HUD_EHS_SERIES) {
    const pts =
      row.sourceSeriesKey === "Sales_Annual|ExSold_US"
        ? hud.annualUnits
        : row.sourceSeriesKey === "Prices_Annual|ExPrice_US"
          ? hud.existingPriceAnnual
          : row.sourceSeriesKey === "HAI_Annual|FIXED_US"
            ? hud.haiAnnual
            : [];
    if (pts.length > 0) {
      await syncCode(row.code, pts, "hud_ushmc_housing_demand_xlsx");
    }
  }

  async function backfillMonthlyFromHud(
    fredCode: string,
    hudMonthly: { obsDate: Date; value: number }[],
    toleranceRatio = 0.02,
  ) {
    if (!hudMonthly.length) return;
    const inst = await prisma.instrument.findUnique({
      where: { code: fredCode },
      select: { id: true },
    });
    if (!inst) return;
    const existingObs = await prisma.macroObservation.findMany({
      where: { instrumentId: inst.id },
      orderBy: { obsDate: "asc" },
      select: { obsDate: true, value: true },
    });
    const recentFred = existingObs
      .slice(-13)
      .filter((o) => o.value != null)
      .map((o) => ({ obsDate: o.obsDate, value: Number(o.value) }));
    const { pointsToUpsert, overlapChecked, maxOverlapDiffRatio } =
      selectHudHistoricalBackfillPoints(hudMonthly, recentFred, toleranceRatio);
    if (pointsToUpsert.length > 0) {
      const res = await upsertMacroObservations(prisma, inst.id, pointsToUpsert, {
        vintageSource: "hud_ushmc_housing_demand_xlsx",
      });
      console.log(
        `  ✓ ${fredCode} (HUD historical backfill): candidates=${pointsToUpsert.length} upserted=${res.upserted} overlapChecked=${overlapChecked} maxDiff=${(maxOverlapDiffRatio * 100).toFixed(4)}%`,
      );
    } else {
      console.log(
        `  · ${fredCode}: 历史已对齐 (overlapChecked=${overlapChecked})`,
      );
    }
  }

  await backfillMonthlyFromHud(EXHOS_FRED_INSTRUMENT_CODE, hud.monthlyUnits, 0.01);
  await backfillMonthlyFromHud(HOSMED_FRED_INSTRUMENT_CODE, hud.existingPriceMonthly, 0.02);
  await backfillMonthlyFromHud(FIXHAI_FRED_INSTRUMENT_CODE, hud.haiMonthly, 0.02);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
