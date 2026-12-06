import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { P0_DATA_SOURCE_FRED, P0_STATISTICAL_AGENCIES } from "../../src/lib/data/scheduler/p0SeedCatalog";
import { parseReleaseRule } from "../../src/lib/data/scheduler/releaseRule";
import {
  equivalentZ1FredId, PRIVATE_CREDIT_FRED_SERIES, PRIVATE_CREDIT_RULE, privateCreditFredPackage,
  privateCreditPlacement, Z1_PACKAGE_ID, Z1_PRIVATE_CREDIT_SERIES, Z1_PROVIDER, Z1_SOURCE_ID, Z1_ZIP_URL,
} from "../../src/lib/data/scheduler/usPrivateCreditCatalog";

loadEnvConfig(process.cwd());
const db = new PrismaClient();

async function main() {
  const { id: fredSourceId, agencyId, name, baseUrl, termsUrl, rateLimit } = P0_DATA_SOURCE_FRED;
  const fredAgency = P0_STATISTICAL_AGENCIES.find(agency => agency.id === agencyId)!;
  await db.statisticalAgency.upsert({ where: { id: agencyId },
    create: { id: agencyId, countryCode: fredAgency.countryCode, nameZh: fredAgency.nameZh,
      nameEn: fredAgency.nameEn, websiteUrl: fredAgency.websiteUrl }, update: {} });
  await db.dataSource.upsert({ where: { id: fredSourceId },
    create: { id: fredSourceId, agencyId, name, baseUrl, termsUrl, rateLimit, adapterKind: "FRED_API" }, update: {} });
  await db.statisticalAgency.upsert({ where: { id: "us-frb" },
    create: { id: "us-frb", countryCode: "US", nameZh: "美国联邦储备委员会", nameEn: "Federal Reserve Board",
      websiteUrl: "https://www.federalreserve.gov/" }, update: {} });
  const source = { agencyId: "us-frb", name: "Federal Reserve Z.1 Financial Accounts",
    adapterKind: "BULK_FILE" as const, baseUrl: Z1_ZIP_URL, rateLimit: { minIntervalMs: 0 } };
  await db.dataSource.upsert({
    where: { id: Z1_SOURCE_ID },
    create: { id: Z1_SOURCE_ID, ...source },
    update: source,
  });
  for (const row of [...Z1_PRIVATE_CREDIT_SERIES, ...PRIVATE_CREDIT_FRED_SERIES]) {
    const native = "table" in row;
    const fredId = native ? equivalentZ1FredId(row.id) : row.id;
    const result = await db.$transaction(async tx => {
      const existing = await tx.instrument.findUnique({ where: { code: row.code } }) ??
        await tx.instrument.findFirst({
          where: { kind: "MACRO_SERIES", fredSeriesId: fredId },
          orderBy: { code: "asc" },
        });
      const code = existing?.code ?? row.code;
      const fred = !native || existing?.fredSeriesId === fredId;
      const catalogKey = fred ? `fred:${fredId}` : `mds:${code}`;
      const placement = privateCreditPlacement(native ? `mds:${row.code}` : catalogKey)!;
      const previous = existing?.metadata;
      const metadata = {
        ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}),
        displayName: row.zh, nameEn: row.en, countryCode: "US", countryNameZh: "美国",
        catalogKey, catalogCategory: placement.category, catalogSubgroup: placement.subgroup, freqLabel: "季度", unit: row.unit,
        unitEn: row.unitEn, seasonalAdjustment: row.basis, sourceSeriesCode: fred ? fredId : `${row.id}.Q`,
        source: fred ? "Federal Reserve Board / FRED" : "Federal Reserve Board / Z.1 Financial Accounts",
        sourceUrl: fred ? `https://fred.stlouisfed.org/series/${fredId}` : row.url, definitionNote: row.en,
        ...(native ? { sourceTable: row.table, downloadUrl: Z1_ZIP_URL,
          ...(fred ? { observationStartDate: "1945-10-01" } : { scrape: { provider: Z1_PROVIDER } }) }
          : { observationStartDate: row.start }),
        fetchAcquisition: { status: "known", method: fred ? "fred_api" : "bulk_download",
          methodLabel: fred ? "FRED API" : "美联储 Z.1 官方 CSV 压缩包", officialUrl: row.url,
          ...(!fred ? { fetchUrl: Z1_ZIP_URL } : {}) },
      };
      const fields = { name: row.zh, nameEn: row.en, description: row.en, kind: "MACRO_SERIES" as const, freqLabel: "季度",
        fredSeriesId: fred ? fredId : null, unit: row.unit, metadata };
      const instrument = await tx.instrument.upsert({
        where: { code }, create: { code, ...fields }, update: fields,
      });
      const settings = {
        sourceId: fred ? fredSourceId : Z1_SOURCE_ID, sourceSeriesKey: fred ? fredId : row.id,
        fetchMethod: fred ? "API" as const : "BULK_DOWNLOAD" as const,
        granularity: "QUARTERLY" as const, enabled: true,
        priority: row.group === "私人部门债务" || row.group === "融资工具" ? 10 : 8,
        revisionLookback: 1200,
      };
      const previousSub = await tx.dataSubscription.findUnique({ where: { instrumentId: instrument.id },
        select: { nextRunAt: true, releaseRule: true } });
      const rule = parseReleaseRule(previousSub?.releaseRule);
      const keepRule = privateCreditFredPackage(fredId) === Z1_PACKAGE_ID && rule.type === "economic_calendar";
      const sameProbe = rule.type === "probe_interval" && rule.intervalHours === PRIVATE_CREDIT_RULE.intervalHours;
      await tx.dataSubscription.upsert({
        where: { instrumentId: instrument.id },
        create: { instrumentId: instrument.id, ...settings, releaseRule: PRIVATE_CREDIT_RULE, nextRunAt: new Date() },
        update: { ...settings, ...(!keepRule && !sameProbe ? { releaseRule: PRIVATE_CREDIT_RULE } : {}),
          ...(!previousSub?.nextRunAt || (!keepRule && !sameProbe) ? { nextRunAt: new Date() } : {}) },
      });
      return { id: instrument.id, code: instrument.code, reused: Boolean(existing) };
    });
    console.log(`${row.id}\t${result.code}\t${result.id}\t${result.reused ? "existing" : "created"}`);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
