/**
 * 美国房地产高频/领先指标种子（NAR PHSI 待过户成屋销售 + MBA 抵押贷款申请指数）
 *
 * npm run data:seed-us-housing-te
 * npm run data:seed-us-housing-te -- --definitions-only
 */
import { loadEnvConfig } from "@next/env";
import {
  DataFetchMethod,
  InstrumentKind,
  Prisma,
  PrismaClient,
  SourceAdapterKind,
} from "@prisma/client";
import { defaultEconomicCalendarRule } from "../../src/lib/data/scheduler/releaseRule";
import { upsertMacroObservations } from "../../src/lib/data/scheduler/upsertObservations";
import { loadTradingEconomicsIndicatorHtml } from "../../src/lib/data/scheduler/tradingEconomicsIndicator/client";
import {
  US_HOUSING_TE_AGENCIES,
  US_HOUSING_TE_SERIES,
  US_HOUSING_TE_SOURCE_ID,
  US_NAR_AGENCY_ID,
  buildUsHousingTeMetadata,
} from "../../src/lib/data/scheduler/usHousingTe/catalog";
import { parseTeCalendarActuals } from "../../src/lib/data/scheduler/usHousingTe/parseTeCalendarTable";

loadEnvConfig(process.cwd());
const prisma = new PrismaClient();

async function main() {
  const definitionsOnly = process.argv.includes("--definitions-only");
  const now = new Date();

  console.log("[seed-us-housing-te] 确保统计机构与数据源…");
  for (const agency of US_HOUSING_TE_AGENCIES) {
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

  await prisma.dataSource.upsert({
    where: { id: US_HOUSING_TE_SOURCE_ID },
    create: {
      id: US_HOUSING_TE_SOURCE_ID,
      agencyId: US_NAR_AGENCY_ID,
      name: "TradingEconomics 美国房地产指标页（NAR PHSI / MBA 抵押申请）",
      adapterKind: SourceAdapterKind.REST_API,
      baseUrl: "https://tradingeconomics.com/united-states/",
      termsUrl: "https://tradingeconomics.com/about-te.aspx",
      metadata: { acquisition: "tradingeconomics_indicator_calendar_html" },
    },
    update: {
      name: "TradingEconomics 美国房地产指标页（NAR PHSI / MBA 抵押申请）",
      adapterKind: SourceAdapterKind.REST_API,
    },
  });

  console.log("[seed-us-housing-te] 写入指标定义、订阅与初始观测…");
  for (const row of US_HOUSING_TE_SERIES) {
    const rule = defaultEconomicCalendarRule(row.granularity);
    const existing = await prisma.instrument.findUnique({
      where: { code: row.code },
      select: { id: true, metadata: true },
    });
    const existingMeta =
      existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
        ? (existing.metadata as Record<string, unknown>)
        : null;

    let points: { obsDate: Date; value: number }[] | null = null;
    if (!definitionsOnly) {
      try {
        const html = await loadTradingEconomicsIndicatorHtml({ url: row.teUrl });
        points = parseTeCalendarActuals(html, row.referenceKind);
      } catch (e) {
        console.warn(`  ⚠ ${row.code} 初始抓取失败，后续由 worker 重试: ${String(e)}`);
      }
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

    const metadata = buildUsHousingTeMetadata(row, {
      dataLastObsDateIso,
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
        sourceId: US_HOUSING_TE_SOURCE_ID,
      },
    };

    const inst = await prisma.instrument.upsert({
      where: { code: row.code },
      create: {
        code: row.code,
        kind: InstrumentKind.MACRO_SERIES,
        ...fields,
      },
      update: fields,
    });

    if (points && points.length > 0) {
      await upsertMacroObservations(prisma, inst.id, points, {
        vintageSource: "te_us_housing_calendar",
      });
    }

    await prisma.dataSubscription.upsert({
      where: { instrumentId: inst.id },
      create: {
        instrumentId: inst.id,
        sourceId: US_HOUSING_TE_SOURCE_ID,
        sourceSeriesKey: row.code,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: row.granularity,
        releaseRule: rule,
        nextRunAt: points?.length ? null : now,
        enabled: true,
        priority: 8,
      },
      update: {
        sourceId: US_HOUSING_TE_SOURCE_ID,
        sourceSeriesKey: row.code,
        fetchMethod: DataFetchMethod.BULK_DOWNLOAD,
        granularity: row.granularity,
        releaseRule: rule,
        enabled: true,
      },
    });

    console.log(
      `  ✓ ${row.code} (${row.granularity}) · pts=${points?.length ?? 0} latest=${dataLastObsDateIso ?? "none"}`,
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
