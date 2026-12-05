import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import {
  equivalentZ1FredId, PRIVATE_CREDIT_FRED_SERIES, PRIVATE_CREDIT_RULE, Z1_PRIVATE_CREDIT_SERIES, Z1_SOURCE_ID, Z1_ZIP_URL,
} from "../../src/lib/data/scheduler/usPrivateCreditCatalog";

loadEnvConfig(process.cwd());
const db = new PrismaClient();

async function main() {
  await db.dataSource.upsert({
    where: { id: Z1_SOURCE_ID },
    create: { id: Z1_SOURCE_ID, name: "Federal Reserve Z.1 Financial Accounts", adapterKind: "REST_API",
      baseUrl: Z1_ZIP_URL, rateLimit: { minIntervalMs: 0 } },
    update: {},
  });
  for (const row of [...Z1_PRIVATE_CREDIT_SERIES, ...PRIVATE_CREDIT_FRED_SERIES]) {
    const fred = !("table" in row);
    const fredId = fred ? row.id : equivalentZ1FredId(row.id);
    const result = await db.$transaction(async tx => {
      const existing = await tx.instrument.findUnique({ where: { code: row.code } });
      if (!existing) {
        const reuse = await tx.instrument.findFirst({
          where: { kind: "MACRO_SERIES", OR: [{ fredSeriesId: fredId }, { dataSubscription: {
            sourceId: fred ? "fred" : Z1_SOURCE_ID, sourceSeriesKey: row.id,
          } }] },
          select: { id: true, code: true },
        });
        if (reuse) return { ...reuse, reused: true };
      }

      const catalogKey = fred ? `fred:${row.id}` : `mds:${row.code}`;
      const previous = existing?.metadata;
      const metadata = {
        ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}),
        displayName: row.zh, nameEn: row.en, countryCode: "US", countryNameZh: "美国",
        catalogKey, catalogCategory: "金融条件与银行", freqLabel: "季度", unit: row.unit,
        unitEn: row.unitEn, seasonalAdjustment: row.basis, sourceSeriesCode: fred ? row.id : `${row.id}.Q`,
        source: fred ? "Federal Reserve Board / FRED" : "Federal Reserve Board / Z.1 Financial Accounts",
        sourceUrl: row.url, definitionNote: row.en,
        ...(fred ? { observationStartDate: row.start } : { sourceTable: row.table, downloadUrl: Z1_ZIP_URL }),
        fetchAcquisition: { status: "known", method: "api", note: "Federal Reserve official series" },
      };
      const fields = { name: row.zh, nameEn: row.en, description: row.en, kind: "MACRO_SERIES" as const, freqLabel: "季度",
        fredSeriesId: fred ? row.id : null, unit: row.unit, metadata };
      const instrument = await tx.instrument.upsert({
        where: { code: row.code }, create: { code: row.code, ...fields }, update: fields,
      });
      const settings = {
        sourceId: fred ? "fred" : Z1_SOURCE_ID, sourceSeriesKey: row.id, fetchMethod: "API" as const,
        granularity: "QUARTERLY" as const, enabled: true, releaseRule: PRIVATE_CREDIT_RULE,
        priority: row.group === "私人部门债务" || row.group === "融资工具" ? 10 : 8,
        revisionLookback: 1200,
      };
      await tx.dataSubscription.upsert({
        where: { instrumentId: instrument.id },
        create: { instrumentId: instrument.id, ...settings, nextRunAt: new Date() },
        update: settings,
      });
      return { id: instrument.id, code: instrument.code, reused: Boolean(existing) };
    });
    console.log(`${row.id}\t${result.code}\t${result.id}\t${result.reused ? "existing" : "created"}`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
