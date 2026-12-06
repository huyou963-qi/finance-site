import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { getFredCatalogCached } from "../../src/lib/data/fredCatalog";
import { fetchFedZ1Series } from "../../src/lib/data/scheduler/adapters/fedZ1Adapter";
import { fetchFredIncremental } from "../../src/lib/data/scheduler/adapters/fredAdapter";
import { effectiveReleaseRule } from "../../src/lib/data/scheduler/releasePackageStore";
import { subscriptionEligibleForSchedule } from "../../src/lib/data/scheduler/subscriptionEligibility";
import { observationValuesMatch } from "../../src/lib/data/scheduler/upsertObservations";
import {
  equivalentZ1FredId, PRIVATE_CREDIT_FRED_SERIES, PRIVATE_CREDIT_RULE, privateCreditFredPackage,
  privateCreditPlacement, Z1_PACKAGE_ID, Z1_PRIVATE_CREDIT_SERIES, Z1_SOURCE_ID,
} from "../../src/lib/data/scheduler/usPrivateCreditCatalog";

loadEnvConfig(process.cwd());
const db = new PrismaClient();
const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

async function main() {
  const checkSource = process.argv.includes("--live");
  const apiKey = process.env.FRED_API_KEY?.trim();
  if (checkSource && !apiKey) throw new Error("--live 需要 FRED_API_KEY");
  const rows = [...Z1_PRIVATE_CREDIT_SERIES, ...PRIVATE_CREDIT_FRED_SERIES];
  const { countries } = await getFredCatalogCached();
  const folders = new Map(countries.find(country => country.code === "US")?.categories.flatMap(category =>
    (category.subgroups ?? []).flatMap(group => group.items.map(item =>
      [item.key, { category: category.name, subgroup: group.name, frequency: item.frequency }] as const))));
  const reference = await db.macroObservation.findFirst({
    where: { instrument: { OR: [{ code: "us_z1_la154104005" }, { fredSeriesId: "CMDEBT" }] } },
    orderBy: { obsDate: "desc" },
  });
  let errors = 0;
  for (const row of rows) {
    const native = "table" in row;
    const fredId = native ? equivalentZ1FredId(row.id) : row.id;
    const include = { dataSubscription: { include: { source: true, releasePackage: true } }, releasePackageMembers: true } as const;
    const instrument = await db.instrument.findUnique({ where: { code: row.code }, include }) ??
      await db.instrument.findFirst({ where: { fredSeriesId: fredId }, orderBy: { code: "asc" }, include });
    const sub = instrument?.dataSubscription;
    const fromFred = !native || instrument?.fredSeriesId === fredId;
    const packageId = native ? Z1_PACKAGE_ID : privateCreditFredPackage(row.id);
    const rule = effectiveReleaseRule(sub?.releaseRule, sub?.releasePackage ?? null);
    const metadata = instrument?.metadata as { seasonalAdjustment?: string } | null | undefined;
    const acquisitionReady = Boolean(sub && subscriptionEligibleForSchedule({
      subscriptionEnabled: sub.enabled, adapterKind: sub.source.adapterKind,
      sourceSeriesKey: sub.sourceSeriesKey, metadata: instrument?.metadata,
    }));
    if (!instrument || !sub || !acquisitionReady || sub.granularity !== "QUARTERLY" || !sub.nextRunAt ||
        instrument.unit !== row.unit || metadata?.seasonalAdjustment !== row.basis ||
        sub.releasePackage?.id !== packageId || !sub.releasePackage.enabled ||
        !instrument.releasePackageMembers.some(member => member.packageId === packageId) ||
        sub.sourceId !== (fromFred ? "fred" : Z1_SOURCE_ID) || sub.sourceSeriesKey !== (fromFred ? fredId : row.id) ||
        sub.source.adapterKind !== (fromFred ? "FRED_API" : "BULK_FILE") ||
        sub.fetchMethod !== (fromFred ? "API" : "BULK_DOWNLOAD") ||
        (packageId === Z1_PACKAGE_ID ? rule.type !== "economic_calendar" :
          rule.type !== "probe_interval" || rule.intervalHours !== PRIVATE_CREDIT_RULE.intervalHours)) {
      console.error(`订阅、获取方式、单位或发布包不符：${row.code}`);
      errors++;
      continue;
    }
    const key = fromFred ? `fred:${fredId}` : `mds:${instrument.code}`;
    const expectedFolder = privateCreditPlacement(key);
    const folder = folders.get(key);
    if (!expectedFolder || !folder || folder.category !== expectedFolder.category || folder.frequency !== "季度" ||
        folder.subgroup.replace(/·\d+$/, "") !== `${expectedFolder.subgroup}（季频）`) {
      console.error(`目录不符：${key}，当前 ${folder?.category ?? "未找到"} / ${folder?.subgroup ?? "未找到"}`);
      errors++;
    }
    const observations = await db.macroObservation.findMany({
      where: { instrumentId: instrument.id }, orderBy: { obsDate: "asc" },
    });
    const latest = observations.at(-1);
    if (!latest || (!native && iso(observations[0]?.obsDate) !== row.start)) {
      console.error(`历史为空或与已知起始日不符：${row.id}`);
      errors++;
    }
    const anchor = packageId === Z1_PACKAGE_ID ? reference?.obsDate : latest?.obsDate;
    const values = new Map(observations.map(obs => [iso(obs.obsDate), Number(obs.value)]));
    const missingRecent = anchor ? Array.from({ length: 8 }, (_, index) =>
      iso(new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 3 * index, 1)))!,
    ).filter(date => !values.has(date)) : null;

    if (checkSource) {
      try {
        const official = fromFred ? await fetchFredIncremental(fredId, apiKey!, "1900-01-01") : await fetchFedZ1Series(row.id);
        const officialDates = new Set(official.points.map(point => iso(point.obsDate)));
        const mismatches = official.points.filter(point => {
          const stored = values.get(iso(point.obsDate));
          return stored == null || !observationValuesMatch(stored, point.value, official.relativeValueTolerance);
        }).map(point => iso(point.obsDate));
        const extra = [...values.keys()].filter(date => !officialDates.has(date));
        if (mismatches.length || extra.length || !official.points.length) {
          errors++;
          console.error(`官方观测与数据库不一致：${row.id}，缺失或数值不同 ${mismatches.length} 条 (${mismatches.slice(0, 8).join(", ")})，库内额外 ${extra.length} 条 (${extra.slice(0, 8).join(", ")})`);
        }
      } catch (error) {
        errors++;
        console.error(`官方源校验失败：${row.id}，${error instanceof Error ? error.message : "unknown"}`);
      }
    }
    console.log(JSON.stringify({
      id: instrument.id, code: instrument.code, series: "table" in row ? `${row.id}.Q` : row.id,
      packageId, nextRunAt: sub.nextRunAt, folder: folder?.subgroup,
      start: iso(observations[0]?.obsDate), end: iso(latest?.obsDate), count: observations.length,
      latest: latest ? Number(latest.value) : null, missingRecent,
    }));
  }
  if (errors) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
