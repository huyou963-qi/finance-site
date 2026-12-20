/**
 * 美国房地产官方扩展数据源种子（NAHB HMI + FHFA NMDB 存量房贷利率 + HUD 成屋销售长历史）
 *
 * npm run data:seed-us-housing-official
 * npm run data:seed-us-housing-official -- --definitions-only
 */
import { loadEnvConfig } from "@next/env";
import {
  DataFetchMethod,
  InstrumentKind,
  Prisma,
  PrismaClient,
  SourceAdapterKind,
} from "@prisma/client";
import { computeNextRunAt } from "../../src/lib/data/scheduler/releaseRule";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import {
  EXHOS_FRED_INSTRUMENT_CODE,
  FHFA_NMDB_SERIES,
  HUD_EHS_SERIES,
  NAHB_HMI_SERIES,
  US_HOUSING_OFFICIAL_AGENCIES,
  US_HOUSING_OFFICIAL_SERIES,
  US_HOUSING_OFFICIAL_SOURCES,
  buildUsHousingOfficialMetadata,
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

async function main() {
  const definitionsOnly = process.argv.includes("--definitions-only");
  const now = new Date();

  console.log("[seed-us-housing-official] 确保统计机构与数据源…");
  for (const agency of US_HOUSING_OFFICIAL_AGENCIES) {
    await prisma.statisticalAgency.upsert({
      where: { id: agency.id },
      create: { ...agency },
      update: {
        nameZh: agency.nameZh,
        nameEn: agency.nameEn,
        websiteUrl: agency.websiteUrl,
      },
    });
  }
  for (const src of US_HOUSING_OFFICIAL_SOURCES) {
    await prisma.dataSource.upsert({
      where: { id: src.id },
      create: {
        id: src.id,
        agencyId: src.agencyId,
        name: src.name,
        adapterKind: SourceAdapterKind.BULK_FILE,
        baseUrl: src.baseUrl,
        termsUrl: src.termsUrl,
        metadata: { acquisition: src.acquisitionMethod },
      },
      update: {
        agencyId: src.agencyId,
        name: src.name,
        adapterKind: SourceAdapterKind.BULK_FILE,
        baseUrl: src.baseUrl,
        termsUrl: src.termsUrl,
        metadata: { acquisition: src.acquisitionMethod },
      },
    });
  }

  let nahbBundle: Awaited<ReturnType<typeof fetchNahbHmiBundle>> | null = null;
  let fhfaSeries: Awaited<ReturnType<typeof fetchFhfaNmdbOutstandingSeries>> | null = null;
  let hudData: Awaited<ReturnType<typeof fetchHudExistingHomeSales>> | null = null;

  if (!definitionsOnly) {
    try {
      nahbBundle = await fetchNahbHmiBundle();
      console.log(
        `[seed-us-housing-official] NAHB HMI 下载成功: composite=${nahbBundle.series.hmi_composite.length} 月`,
      );
    } catch (e) {
      console.warn(`[seed-us-housing-official] NAHB HMI 暂不可用，后续由 worker 重试: ${String(e)}`);
    }
    try {
      fhfaSeries = await fetchFhfaNmdbOutstandingSeries();
      console.log(
        `[seed-us-housing-official] FHFA NMDB 下载成功: ${fhfaSeries.size} 条序列`,
      );
    } catch (e) {
      console.warn(`[seed-us-housing-official] FHFA NMDB 暂不可用，后续由 worker 重试: ${String(e)}`);
    }
    try {
      hudData = await fetchHudExistingHomeSales();
      console.log(
        `[seed-us-housing-official] HUD HousingDemand 下载成功: monthly=${hudData.monthlyUnits.length} 月, annual=${hudData.annualUnits.length} 年`,
      );
    } catch (e) {
      console.warn(`[seed-us-housing-official] HUD HousingDemand 暂不可用，后续由 worker 重试: ${String(e)}`);
    }
  }

  console.log("[seed-us-housing-official] 写入指标定义、订阅与观测…");
  for (const row of US_HOUSING_OFFICIAL_SERIES) {
    const rule = { type: "probe_interval" as const, intervalHours: row.probeHours };
    const existing = await prisma.instrument.findUnique({
      where: { code: row.code },
      select: { id: true, metadata: true },
    });
    const existingMeta =
      existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
        ? (existing.metadata as Record<string, unknown>)
        : null;

    let points: { obsDate: Date; value: number }[] | null = null;
    let fetchUrl: string | null = null;
    let vintageSource: string = row.provider;

    if (NAHB_HMI_SERIES.some((s) => s.code === row.code) && nahbBundle) {
      points = nahbBundle.series[row.sourceSeriesKey as NahbHmiSeriesKey] ?? null;
      fetchUrl = row.sourceSeriesKey === "hmi_composite" ? nahbBundle.t2Url : nahbBundle.t3Url;
      vintageSource = "nahb_official_xls";
    } else if (FHFA_NMDB_SERIES.some((s) => s.code === row.code) && fhfaSeries) {
      points = fhfaSeries.get(row.sourceSeriesKey) ?? null;
      vintageSource = "fhfa_nmdb_official_zip";
    } else if (HUD_EHS_SERIES.some((s) => s.code === row.code) && hudData) {
      points =
        row.sourceSeriesKey === "Sales_Annual|ExSold_US"
          ? hudData.annualUnits
          : row.sourceSeriesKey === "Prices_Annual|ExPrice_US"
            ? hudData.existingPriceAnnual
            : row.sourceSeriesKey === "HAI_Annual|FIXED_US"
              ? hudData.haiAnnual
              : null;
      vintageSource = "hud_ushmc_housing_demand_xlsx";
    }

    const latestObs = existing
      ? await prisma.macroObservation.findFirst({
          where: { instrumentId: existing.id },
          orderBy: { obsDate: "desc" },
          select: { obsDate: true },
        })
      : null;
    const dataLastObsDateIso =
      points?.at(-1)?.obsDate.toISOString().slice(0, 10) ??
      latestObs?.obsDate.toISOString().slice(0, 10) ??
      null;

    const metadata = buildUsHousingOfficialMetadata(row, {
      dataLastObsDateIso,
      fetchUrl,
      existing: existingMeta,
    });

    const fields = {
      name: row.name,
      nameEn: row.nameEn,
      shortName: row.displayName,
      description: row.description,
      freqLabel: row.freqLabel,
      unit: row.unit,
      metadata: metadata as Prisma.InputJsonValue,
      externalRefs: {
        catalogKey: `mds:${row.code}`,
        agencyId: row.agencyId,
        sourceId: row.sourceId,
      },
    };

    const instrument = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        ...fields,
      },
      update: fields,
    });

    const existingSub = await prisma.dataSubscription.findUnique({
      where: { instrumentId: instrument.id },
      select: { nextRunAt: true },
    });
    const hasObservations = Boolean(points?.length || latestObs);
    const proposedNextRunAt = hasObservations ? computeNextRunAt(rule, now) : now;
    const nextRunAt =
      existingSub?.nextRunAt && proposedNextRunAt && existingSub.nextRunAt < proposedNextRunAt
        ? existingSub.nextRunAt
        : proposedNextRunAt;

    const subFields = {
      sourceId: row.sourceId,
      sourceSeriesKey: row.sourceSeriesKey,
      fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
      granularity: row.granularity,
      timezone: "America/New_York",
      releaseRule: rule,
      revisionLookback: row.revisionLookback,
      enabled: true,
      priority: 8,
    };

    await prisma.dataSubscription.upsert({
      where: { instrumentId: instrument.id },
      create: {
        instrumentId: instrument.id,
        ...subFields,
        nextRunAt,
      },
      update: {
        ...subFields,
        ...(nextRunAt ? { nextRunAt } : {}),
      },
    });

    let upserted = 0;
    if (points?.length) {
      const res = await upsertMacroObservations(prisma, instrument.id, points, {
        vintageSource,
      });
      upserted = res.upserted;
    }
    console.log(
      `  ✓ ${row.code} (${row.granularity}) · fetched=${points?.length ?? 0} upserted=${upserted}`,
    );
  }

  // 补全 fred:EXHOSLUSM495S（成屋销售月度）2012-01 起的长历史（仅回填早于 FRED 窗口的历史期）
  if (hudData) {
    try {
      const exhosInst = await prisma.instrument.findUnique({
        where: { code: EXHOS_FRED_INSTRUMENT_CODE },
        select: { id: true },
      });
      if (exhosInst) {
        const existingObs = await prisma.macroObservation.findMany({
          where: { instrumentId: exhosInst.id },
          orderBy: { obsDate: "asc" },
          select: { obsDate: true, value: true },
        });
        // 用既有观测里最新 13 个月（FRED 滚动窗口）校验口径一致（允许 3% 年度季调修订差），再补历史期
        const recentForCheck = existingObs
          .slice(-13)
          .filter((o) => o.value != null)
          .map((o) => ({ obsDate: o.obsDate, value: Number(o.value) }));
        const { pointsToUpsert, overlapChecked, maxOverlapDiffRatio } =
          selectHudHistoricalBackfillPoints(hudData.monthlyUnits, recentForCheck, 0.03);
        if (pointsToUpsert.length > 0) {
          const res = await upsertMacroObservations(prisma, exhosInst.id, pointsToUpsert, {
            vintageSource: "hud_ushmc_housing_demand_xlsx",
          });
          console.log(
            `[seed-us-housing-official] ✓ ${EXHOS_FRED_INSTRUMENT_CODE} HUD 月度历史补全: candidates=${pointsToUpsert.length} upserted=${res.upserted} overlapChecked=${overlapChecked} maxDiff=${(maxOverlapDiffRatio * 100).toFixed(4)}%`,
          );
        } else {
          console.log(
            `[seed-us-housing-official] · ${EXHOS_FRED_INSTRUMENT_CODE} 无需 HUD 历史回填 (overlapChecked=${overlapChecked})`,
          );
        }
      } else {
        console.log(
          `[seed-us-housing-official] · ${EXHOS_FRED_INSTRUMENT_CODE} 尚未入库，跳过 HUD 月度历史回填（请先执行 data:seed-housing）`,
        );
      }
    } catch (e) {
      console.warn(
        `[seed-us-housing-official] ${EXHOS_FRED_INSTRUMENT_CODE} HUD 月度历史回填跳过（不阻断部署）: ${String(e)}`,
      );
    }
  }

  console.log("[seed-us-housing-official] 完成");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
