/** Withdraw only the previous task's bulk expansion, using existing exclusion
 * tombstones. Never delete instruments, observations, vintages or FRED totals.
 * Dry-run by default; --apply writes an undo snapshot before any mutation. */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { sanitizeCatalogLayoutDocument } from "../../src/lib/data/catalogLayout";
import { RELEASE_PACKAGE_CATALOG, instrumentMatchesPackageMember } from "../../src/lib/data/scheduler/releasePackageCatalog";
loadEnvConfig(process.cwd());
const db = new PrismaClient();
const sourceId = "bea-consumer-pce";
const packageIds = ["us.bea.pce_detail_monthly", "us.bea.pce_detail_annual"];
async function main() {
  const rows = await db.instrument.findMany({ where: { code: { startsWith: "bea_pce_" },
    metadata: { path: ["sourceTag"], equals: "bea_consumer_pce" }, dataSubscription: { sourceId } },
    include: { dataSubscription: true } });
  const nominal = await db.instrument.findFirst({ where: { code: "sched_fred_PCE", fredSeriesId: "PCE",
    metadata: { path: ["sourceTag"], equals: "bea_consumer_pce" }, dataSubscription: { sourceId: "fred" } }, include: { dataSubscription: true } });
  // This one monthly total was also created by the previous task. Preserve
  // registered project FRED series; quarantine this unowned identity only if
  // no existing release definition claims it.
  if (nominal && !RELEASE_PACKAGE_CATALOG.some(pkg => instrumentMatchesPackageMember(nominal, pkg.members))) rows.push(nominal);
  const ids = rows.map(row => row.id), keys = rows.flatMap(row => row.fredSeriesId ? [`mds:${row.code}`, `fred:${row.fredSeriesId}`] : [`mds:${row.code}`]);
  const count = async () => ({ observations: await db.macroObservation.count({ where: { instrumentId: { in: ids } } }),
    vintages: await db.macroObservationVintage.count({ where: { instrumentId: { in: ids } } }) });
  const before = await count();
  console.log(JSON.stringify({ mode: process.argv.includes("--apply") ? "apply" : "dry-run", ownedNativeInstruments: rows.length,
    enabledSubscriptions: rows.filter(row => row.dataSubscription?.enabled).length, retained: before, preservedFredIds: ["PCEPI", "PCEPILFE"] }));
  if (!process.argv.includes("--apply")) return;
  const saved = await db.macroCatalogLayout.findUnique({ where: { id: "default" } });
  const packages = await db.releasePackage.findMany({ where: { id: { in: packageIds } } });
  const exclusions = await db.macroCatalogExcludedKey.findMany({ where: { catalogKey: { in: keys } } });
  const directory = path.resolve(".data/consumer-monitor/withdrawal");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${Date.now()}.json`), JSON.stringify({ createdAt: new Date().toISOString(), rows, packages, exclusions, saved, before }, null, 2));
  await db.$transaction(async tx => {
    await tx.dataSubscription.updateMany({ where: { instrumentId: { in: ids }, sourceId: { in: [sourceId, "fred"] } }, data: { enabled: false, nextRunAt: null } });
    await tx.macroCatalogExcludedKey.createMany({ data: keys.map(catalogKey => ({ catalogKey, deletedBy: "consumer-monitor-scope-correction" })), skipDuplicates: true });
    await tx.releasePackage.updateMany({ where: { id: { in: packageIds } }, data: { enabled: false, nextRunAt: null } });
    if (saved) {
      const layout = sanitizeCatalogLayoutDocument(saved.layout);
      if (!layout) throw new Error("Invalid existing layout; nothing changed");
      const removed = new Set(keys);
      for (const country of layout.countries) for (const category of country.categories) {
        category.itemKeys = category.itemKeys.filter(key => !removed.has(key));
        for (const group of category.subgroups) group.itemKeys = group.itemKeys.filter(key => !removed.has(key));
        category.subgroups = category.subgroups.filter(group => !(group.id.startsWith("pce-") && !group.itemKeys.length));
      }
      const changed = await tx.macroCatalogLayout.updateMany({ where: { id: saved.id, updatedAt: saved.updatedAt },
        data: { layout: layout as object, updatedBy: "consumer-monitor-scope-correction" } });
      if (changed.count !== 1) throw new Error("Catalog changed concurrently; nothing changed");
    }
  });
  const after = await count();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Unexpected observation/vintage count change");
  console.log(JSON.stringify({ withdrawn: rows.length, stillEnabled: await db.dataSubscription.count({ where: { instrumentId: { in: ids }, enabled: true } }),
    excluded: await db.macroCatalogExcludedKey.count({ where: { catalogKey: { in: keys } } }), retained: after }));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
