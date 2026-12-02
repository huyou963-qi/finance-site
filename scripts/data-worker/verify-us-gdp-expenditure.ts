import assert from "node:assert/strict";
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { US_GDP_EXPENDITURE_PACKAGE, US_GDP_EXPENDITURE_SERIES } from "../../src/lib/data/scheduler/usGdpExpenditureCatalog";
import { RELEASE_PACKAGE_CATALOG, instrumentMatchesPackageMember } from "../../src/lib/data/scheduler/releasePackageCatalog";
import { resolveUsCatalogPlacement } from "../../src/lib/data/usCatalogTaxonomy";
loadEnvConfig(process.cwd());
const db = new PrismaClient();
async function main() {
  const series = new Map<string, Map<string, number>>();
  for (const row of US_GDP_EXPENDITURE_SERIES) {
    assert.deepEqual(RELEASE_PACKAGE_CATALOG.filter(p => instrumentMatchesPackageMember({ code: row.code, fredSeriesId: row.fredId }, p.members)).map(p => p.id), [US_GDP_EXPENDITURE_PACKAGE]);
    assert.deepEqual(resolveUsCatalogPlacement({ key: `fred:${row.fredId}`, label: row.name }), { category: "国民经济", subgroup: row.group });
    if (!process.argv.includes("--db")) continue;
    const inst = await db.instrument.findUniqueOrThrow({ where: { fredSeriesId: row.fredId }, include: { dataSubscription: true, releasePackageMembers: true } });
    const sub = inst.dataSubscription!;
    assert.ok(sub?.enabled); assert.equal(sub.sourceId, "fred"); assert.equal(sub.sourceSeriesKey, row.fredId);
    assert.equal(sub.granularity, "QUARTERLY"); assert.equal(sub.releasePackageId, US_GDP_EXPENDITURE_PACKAGE);
    assert.ok(sub.nextRunAt); assert.ok(sub.lastSuccessAt); assert.ok(sub.revisionLookback >= 1200);
    assert.equal((sub.releaseRule as { type?: string }).type, "economic_calendar");
    assert.equal(inst.unit, row.unit); assert.equal(inst.freqLabel, "季");
    assert.equal((inst.metadata as { onboardingStatus?: string }).onboardingStatus, "complete");
    assert.ok(inst.releasePackageMembers.some(m => m.packageId === US_GDP_EXPENDITURE_PACKAGE));
    const observations = await db.macroObservation.findMany({ where: { instrumentId: inst.id }, orderBy: { obsDate: "asc" } });
    assert.ok(observations.length > 0); assert.equal(observations[0].obsDate.toISOString().slice(0, 10), row.start);
    observations.forEach((point, i) => {
      assert.ok(Number.isFinite(point.value));
      const expected = new Date(`${row.start}T00:00:00Z`); expected.setUTCMonth(expected.getUTCMonth() + 3 * i);
      assert.equal(point.obsDate.toISOString(), expected.toISOString(), `${row.fredId}: missing quarter`);
    });
    if (process.argv.includes("--live")) {
      const url = new URL("https://api.stlouisfed.org/fred/series/observations");
      url.search = new URLSearchParams({ series_id: row.fredId, api_key: process.env.FRED_API_KEY!, file_type: "json", observation_start: row.start }).toString();
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }); assert.ok(response.ok);
      const payload = await response.json() as { observations: { date: string; value: string }[] };
      const expected = payload.observations.filter(o => o.value !== "." && Number.isFinite(Number(o.value)));
      assert.equal(observations.length, expected.length, `${row.fredId}: source history count`);
      observations.forEach((point, i) => { assert.equal(point.obsDate.toISOString().slice(0, 10), expected[i].date);
        assert.ok(Math.abs(point.value - Number(expected[i].value)) < 1e-8, `${row.fredId}: source mismatch ${expected[i].date}`); });
    }
    const vintages = await db.macroObservationVintage.count({ where: { instrumentId: inst.id } });
    assert.ok(vintages >= observations.length, `${row.fredId}: missing vintage ledger`);
    series.set(row.fredId, new Map(observations.map(o => [o.obsDate.toISOString().slice(0, 10), o.value])));
    console.log(`[verified] ${row.fredId} count=${observations.length} ${row.start}..${observations.at(-1)!.obsDate.toISOString().slice(0, 10)} vintages=${vintages}`);
  }
  if (process.argv.includes("--db")) {
    for (const [reference, kind, tolerance] of [["GDP", "nominal", 0.01], ["A191RL1Q225SBEA", "contribution", 0.11]] as const) {
      const inst = await db.instrument.findUniqueOrThrow({ where: { fredSeriesId: reference } });
      const observations = await db.macroObservation.findMany({ where: { instrumentId: inst.id }, orderBy: { obsDate: "asc" } });
      const components = US_GDP_EXPENDITURE_SERIES.filter(r => r.kind === kind).map(r => series.get(r.fredId)!);
      let compared = 0, maxError = 0;
      for (const point of observations) {
        const date = point.obsDate.toISOString().slice(0, 10);
        if (!components.every(c => c.has(date))) continue;
        const sum = components.reduce((total, c) => total + c.get(date)!, 0);
        const error = Math.abs(sum - point.value); maxError = Math.max(maxError, error);
        assert.ok(error <= tolerance, `${date}: ${reference}=${point.value}, component sum=${sum}`); compared++;
      }
      assert.ok(compared >= 300, `${reference}: insufficient comparable history`);
      const latest = observations.at(-1)!.obsDate.toISOString().slice(0, 10);
      assert.ok(components.every(c => [...c.keys()].at(-1) === latest), `${reference}: latest quarter mismatch`);
      console.log(`[identity] ${reference}: quarters=${compared} maxError=${maxError.toFixed(6)}`);
    }
    const pkg = await db.releasePackage.findUniqueOrThrow({ where: { id: US_GDP_EXPENDITURE_PACKAGE } });
    assert.ok(pkg.enabled && pkg.nextRunAt); assert.ok(pkg.scheduleState, "GDP calendar state missing");
  }
  console.log("[verify-us-gdp-expenditure] PASS");
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
