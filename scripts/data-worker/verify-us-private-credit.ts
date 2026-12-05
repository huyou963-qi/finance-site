import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { fetchFedZ1Series } from "../../src/lib/data/scheduler/adapters/fedZ1Adapter";
import { fetchFredIncremental } from "../../src/lib/data/scheduler/adapters/fredAdapter";
import {
  equivalentZ1FredId, PRIVATE_CREDIT_FRED_SERIES, Z1_PRIVATE_CREDIT_SERIES, Z1_SOURCE_ID,
} from "../../src/lib/data/scheduler/usPrivateCreditCatalog";

loadEnvConfig(process.cwd());
const db = new PrismaClient();
const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

async function main() {
  const checkSource = process.argv.includes("--live");
  const apiKey = process.env.FRED_API_KEY?.trim();
  if (checkSource && !apiKey) throw new Error("--live 需要 FRED_API_KEY");
  const rows = [...Z1_PRIVATE_CREDIT_SERIES, ...PRIVATE_CREDIT_FRED_SERIES];
  const reference = await db.macroObservation.findFirst({
    where: { instrument: { code: "us_z1_la154104005" } }, orderBy: { obsDate: "desc" },
  });
  let errors = 0;
  for (const row of rows) {
    const fredId = "table" in row ? equivalentZ1FredId(row.id) : row.id;
    const instrument = await db.instrument.findFirst({
      where: { OR: [{ code: row.code }, { fredSeriesId: fredId }] },
      include: { dataSubscription: true },
    });
    if (!instrument?.dataSubscription?.enabled || instrument.dataSubscription.granularity !== "QUARTERLY" ||
        instrument.unit !== row.unit || (!instrument.dataSubscription.releasePackageId && instrument.code === row.code)) {
      console.error(`订阅、单位或发布包不符：${row.code}`);
      errors++;
      continue;
    }
    const observations = await db.macroObservation.findMany({
      where: { instrumentId: instrument.id }, orderBy: { obsDate: "asc" },
    });
    const latest = observations.at(-1);
    const anchor = "table" in row || row.group === "私人部门债务" ? reference?.obsDate : latest?.obsDate;
    const values = new Map(observations.map(obs => [iso(obs.obsDate), Number(obs.value)]));
    const missingRecent = anchor ? Array.from({ length: 8 }, (_, index) =>
      iso(new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 3 * index, 1)))!,
    ).filter(date => !values.has(date)) : null;

    if (checkSource) {
      try {
        const official = instrument.dataSubscription.sourceId === Z1_SOURCE_ID
          ? await fetchFedZ1Series(row.id)
          : await fetchFredIncremental(fredId, apiKey!, "1900-01-01");
        const mismatches = official.points.filter(point => values.get(iso(point.obsDate)) !== point.value);
        if (mismatches.length || !official.points.length || observations.length !== official.points.length) {
          errors++;
          console.error(`官方观测与数据库不一致：${row.id}，差异日期 ${mismatches.map(point => iso(point.obsDate)).join(", ")}`);
        }
      } catch (error) {
        errors++;
        console.error(`官方源校验失败：${row.id}，${error instanceof Error ? error.message : "unknown"}`);
      }
    }
    console.log(JSON.stringify({
      id: instrument.id, code: instrument.code, series: "table" in row ? `${row.id}.Q` : row.id,
      start: iso(observations[0]?.obsDate), end: iso(latest?.obsDate), count: observations.length,
      latest: latest ? Number(latest.value) : null, missingRecent,
    }));
  }
  if (errors) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
