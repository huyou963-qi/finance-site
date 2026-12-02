import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { defaultEconomicCalendarRule } from "../../src/lib/data/scheduler/releaseRule";
import { US_GDP_EXPENDITURE_PACKAGE, US_GDP_EXPENDITURE_SERIES, US_GDP_EXPENDITURE_REFERENCES, gdpExpenditureDefinition } from "../../src/lib/data/scheduler/usGdpExpenditureCatalog";
loadEnvConfig(process.cwd());
const db = new PrismaClient();
async function main() {
  // Reuse the existing source and package without replacing their calendar state.
  if (!await db.dataSource.findUnique({ where: { id: "fred" } })) throw new Error("先执行 data:seed-p0");
  const pkg = await db.releasePackage.findUnique({ where: { id: US_GDP_EXPENDITURE_PACKAGE } });
  for (const row of US_GDP_EXPENDITURE_SERIES) {
    const existing = await db.instrument.findUnique({ where: { fredSeriesId: row.fredId } })
      ?? await db.instrument.findUnique({ where: { code: row.code } });
    const old = existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata) ? existing.metadata as Record<string, unknown> : {};
    const metadata = { ...old, countryCode: "US", countryNameZh: "美国", catalogCategory: "国民经济", catalogSubcategory: row.group,
      catalogKey: `fred:${row.fredId}`, displayName: row.name, unit: row.unit, freqLabel: "季", source: "BEA/FRED",
      sourceTag: "us-gdp-expenditure", onboardingStatus: "complete", sourceUrl: `https://fred.stlouisfed.org/series/${row.fredId}`,
      officialUrl: "https://www.bea.gov/data/gdp/gross-domestic-product", seasonalAdjustment: "SAAR",
      observationStartDate: row.start, definitionNote: gdpExpenditureDefinition(row),
      sourceUpdateNote: `BEA GDP季度发布及修订；NIPA ${row.kind === "nominal" ? "1.1.5" : "1.1.2"}；整表回读历史以捕获年度及基准修订`,
      fetchAcquisition: { status: "known", method: "api", methodLabel: "FRED API", verifiedAt: "2026-11-17",
        note: "FRED官方元数据已核对：季度、季调折年、原始名义金额或官方贡献百分点" } };
    const fields = { name: row.name, kind: "MACRO_SERIES" as const, fredSeriesId: row.fredId, freqLabel: "季", unit: row.unit, metadata };
    const inst = await db.instrument.upsert({ where: existing ? { id: existing.id } : { code: row.code },
      create: { code: row.code, ...fields }, update: fields });
    // A quarterly history contains only ~320 points. Re-read all history on each release,
    // including benchmark revisions, using the standard writer and vintage ledger.
    const plan = { sourceId: "fred", sourceSeriesKey: row.fredId, fetchMethod: "API" as const, granularity: "QUARTERLY" as const,
      enabled: true, priority: 45, revisionLookback: 2400, releaseRule: defaultEconomicCalendarRule("QUARTERLY") as object,
      ...(pkg ? { releasePackageId: pkg.id } : {}) };
    await db.dataSubscription.upsert({ where: { instrumentId: inst.id },
      create: { instrumentId: inst.id, ...plan, nextRunAt: pkg?.nextRunAt ?? new Date() }, update: plan });
    if (pkg) await db.releasePackageMember.upsert({ where: { instrumentId: inst.id },
      create: { instrumentId: inst.id, packageId: pkg.id }, update: { packageId: pkg.id } });
    console.log(`[seed-us-gdp-expenditure] ${row.fredId} ${row.group}`);
  }
  for (const row of US_GDP_EXPENDITURE_REFERENCES) {
    const inst = await db.instrument.findUniqueOrThrow({ where: { fredSeriesId: row.fredId } });
    const old = inst.metadata && typeof inst.metadata === "object" && !Array.isArray(inst.metadata) ? inst.metadata as Record<string, unknown> : {};
    await db.instrument.update({ where: { id: inst.id }, data: { metadata: { ...old, observationStartDate: row.start } } });
    // Preserve the canonical identity, labels, role, calendar, and fetch state.
    await db.dataSubscription.update({ where: { instrumentId: inst.id }, data: { revisionLookback: 2400 } });
    console.log(`[seed-us-gdp-expenditure] reuse ${row.fredId}: full revision readback`);
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
