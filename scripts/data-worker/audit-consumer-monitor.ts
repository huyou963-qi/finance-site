/** Read-only: inspect existing identities, real picker locations and effective
 * subscription rules. Missing rows in a local DB never mean a new-source gap. */
import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CONSUMER_BALANCE_FRED_SERIES, CONSUMER_BALANCE_FRED_REUSED } from "../../src/lib/data/scheduler/consumerBalanceFredSeedCatalog";
import { US_RETAIL_SALES_FRED_SERIES } from "../../src/lib/data/scheduler/usRetailSalesFredSeedCatalog";
import { CONSUMER_PRESSURE_FRED, NYFED_HHDC_SERIES, NYFED_HHDC_PACKAGE } from "../../src/lib/data/scheduler/consumerPressure/catalog";
import { RELEASE_PACKAGE_CATALOG, instrumentMatchesPackageMember } from "../../src/lib/data/scheduler/releasePackageCatalog";
import { effectiveReleaseRule } from "../../src/lib/data/scheduler/releasePackageStore";
import { buildGlobalCatalogLayout } from "../../src/lib/data/globalCatalogTaxonomy";
import { buildBaseCatalogCountries, getFredCatalogCached, fredCatalogBaseKey } from "../../src/lib/data/fredCatalog";
import type { CatalogLayoutCountry } from "../../src/lib/data/catalogLayout";
import { SEED_CATALOG_REGISTRY } from "../../src/lib/data/scheduler/seedCatalogRegistry";
loadEnvConfig(process.cwd());
const db = new PrismaClient();
type Candidate = { key: string; code: string; fredId: string | null; owners: string[] };
function locations(countries: CatalogLayoutCountry[]) {
  const result = new Map<string, string[]>();
  for (const country of countries) for (const category of country.categories) {
    const add = (key: string, suffix: string) => {
      const base = fredCatalogBaseKey(key);
      result.set(base, [...(result.get(base) ?? []), `${country.countryCode} > ${category.name}${suffix}`]);
    };
    category.itemKeys.forEach(key => add(key, ""));
    category.subgroups.forEach(group => group.itemKeys.forEach(key => add(key, ` > ${group.name}`)));
  }
  return result;
}
async function main() {
  const candidates = new Map<string, Candidate>();
  const addFred = (fredId: string, owner: string) => {
    const key = `fred:${fredId}`, existing = candidates.get(key);
    if (existing) { if (!existing.owners.includes(owner)) existing.owners.push(owner); return; }
    candidates.set(key, { key, code: `sched_fred_${fredId}`, fredId, owners: [owner] });
  };
  CONSUMER_BALANCE_FRED_SERIES.forEach(row => addFred(row.fredId, "consumer-balance"));
  CONSUMER_BALANCE_FRED_REUSED.forEach(row => addFred(row.fredId, row.seededBy));
  US_RETAIL_SALES_FRED_SERIES.forEach(row => addFred(row.fredId, "us-retail-sales"));
  CONSUMER_PRESSURE_FRED.forEach(row => addFred(row.fredId, "consumer-pressure"));
  for (const row of NYFED_HHDC_SERIES) candidates.set(`mds:${row.code}`, { key: `mds:${row.code}`, code: row.code, fredId: null, owners: ["consumer-pressure"] });
  for (const [id, owner] of [["DSPIC96", "cycle-risk"], ["PCEC96", "overview"], ["RSAFS", "overview"], ["PCEPI", "cpi"], ["PCEPILFE", "cpi"],
    ["DRCCLACBS", "monetary"], ["PAYEMS", "labor"], ["UNRATE", "labor"], ["CES0500000003", "labor"], ["AWHNONAG", "labor"], ["ICSA", "labor"], ["CCSA", "labor"]]) addFred(id, owner);
  // The unowned monthly PCE total from the withdrawn work is not a candidate.
  // Use the already registered quarterly nominal PCEC only at its own frequency.
  addFred("PCEC", "us-gdp-expenditure");
  const items = [...candidates.values()];
  const instruments = await db.instrument.findMany({ where: { OR: [{ code: { in: items.map(row => row.code) } },
    { fredSeriesId: { in: items.flatMap(row => row.fredId ? [row.fredId] : []) } }] },
    include: { dataSubscription: { include: { source: true, releasePackage: true } }, _count: { select: { macroPoints: true, macroPointVintages: true } } } });
  const ranges = await db.macroObservation.groupBy({ by: ["instrumentId"], where: { instrumentId: { in: instruments.map(row => row.id) } }, _min: { obsDate: true }, _max: { obsDate: true } });
  const base = await buildBaseCatalogCountries();
  // NY Fed already has an explicit project catalog, but no static FRED entry.
  // A missing local instrument must not erase its declared directory rule.
  // These descriptors are only inputs to the existing pure layout builder;
  // they are never written to Instrument, the picker or a subscription.
  const existingKeys = new Set(base.flatMap(country => country.categories.flatMap(category => [
    ...category.items.map(item => item.key), ...(category.subgroups ?? []).flatMap(group => group.items.map(item => item.key)),
  ])));
  const declaredNyFed = NYFED_HHDC_SERIES.filter(row => !existingKeys.has(`mds:${row.code}`)).map(row => ({
    key: `mds:${row.code}`, label: row.name, frequency: "季度" as const, provider: "mds" as const, countryCode: "US", categoryName: "金融条件与银行",
  }));
  const us = base.find(country => country.code === "US");
  if (us && declaredNyFed.length) us.categories.push({ name: "已登记NY Fed目录定义（只读推导）", items: declaredNyFed });
  const ruleLocations = locations(buildGlobalCatalogLayout(base));
  const actual = await getFredCatalogCached();
  const pickerLocations = new Map<string, string[]>();
  for (const country of actual.countries) for (const category of country.categories) {
    const add = (key: string, suffix: string) => { const normalized = fredCatalogBaseKey(key);
      pickerLocations.set(normalized, [...(pickerLocations.get(normalized) ?? []), `${country.code} > ${category.name}${suffix}`]); };
    category.items.forEach(item => add(item.key, ""));
    category.subgroups?.forEach(group => group.items.forEach(item => add(item.key, ` > ${group.name}`)));
  }
  const used = await readFile("docs/specs/USED-INDICATORS.md", "utf8");
  type OnlineRow = { catalogKey: string; observations: number; availableFrom: string | null; availableTo: string | null; frequency: string; nativeUnit: string | null; provider: string | null };
  const online: { asOf: string; source: string; indicators: OnlineRow[] } | null = await readFile(".data/consumer-monitor/online-evidence-current.json", "utf8")
    .then(text => JSON.parse(text)).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  const onlineByKey = new Map(online?.indicators.map(row => [row.catalogKey, row]) ?? []);
  const rows = items.map(candidate => {
    const instrument = instruments.find(row => candidate.fredId ? row.fredSeriesId === candidate.fredId : row.code === candidate.code);
    const sub = instrument?.dataSubscription;
    const packages = RELEASE_PACKAGE_CATALOG.filter(pkg => instrumentMatchesPackageMember({ code: instrument?.code ?? candidate.code, fredSeriesId: candidate.fredId }, pkg.members));
    const effective = sub ? effectiveReleaseRule(sub.releaseRule, sub.releasePackage) : null;
    const expectedPaths = ruleLocations.get(candidate.key) ?? [], actualPaths = pickerLocations.get(candidate.key) ?? [];
    const issues: string[] = [];
    if (!instrument) issues.push("当前配置库缺指标；已有代码定义不能视为新源缺口");
    if (instrument && !instrument._count.macroPoints) issues.push("当前配置库无观测");
    if (!sub) issues.push("当前配置库缺订阅");
    else {
      if (!sub.enabled) issues.push("订阅停用（含部署前暂存），不能报告自动更新已启用");
      if (sub.sourceId !== (candidate.fredId ? "fred" : "nyfed-hhdc")) issues.push("实际数据源不符合既有归属");
      if (!packages.some(pkg => pkg.id === sub.releasePackageId)) issues.push("实际发布包与代码归属不一致");
      if (!sub.nextRunAt) issues.push("未排下次更新");
    }
    if (!expectedPaths.length) issues.push("目录规则无明确位置，必须修复既有归类后再引用");
    if (!actualPaths.length) issues.push("当前选择器无入口");
    if (expectedPaths.length && !expectedPaths.some(expected => actualPaths.includes(expected))) issues.push("当前目录与九主题重建规则不一致");
    const range = ranges.find(row => row.instrumentId === instrument?.id);
    const remote = onlineByKey.get(candidate.key);
    return { ...candidate, registeredOwners: candidate.owners.filter(owner => Boolean(SEED_CATALOG_REGISTRY[owner])),
      status: issues.length ? "reuse_needs_repair" : "reuse_verified", issues, ruleDirectory: expectedPaths, actualDirectory: actualPaths,
      onlineObservationEvidence: remote ?? null, onlineSubscriptionState: "not_exposed_by_connector_not_certified",
      expectedPackages: packages.map(pkg => ({ id: pkg.id, rule: pkg.release })), actualSubscription: sub ? {
        sourceId: sub.sourceId, adapter: sub.source.adapterKind, sourceSeriesKey: sub.sourceSeriesKey, enabled: sub.enabled,
        packageId: sub.releasePackageId, granularity: sub.granularity, effectiveType: effective?.type,
        intervalHours: effective?.type === "probe_interval" ? effective.intervalHours : null, nextRunAt: sub.nextRunAt, lastSuccessAt: sub.lastSuccessAt } : null,
      observations: instrument?._count.macroPoints ?? 0, vintages: instrument?._count.macroPointVintages ?? 0,
      first: range?._min.obsDate?.toISOString().slice(0, 10) ?? null, latest: range?._max.obsDate?.toISOString().slice(0, 10) ?? null,
      templateAction: candidate.fredId && new RegExp(`(^|[^A-Z0-9_])${candidate.fredId}([^A-Z0-9_]|$)`).test(used) ? "引用已有模板，禁止新内置模板重复占用" : "候选复用；尚未新增模板" };
  });
  const retiredActive = await db.dataSubscription.count({ where: { sourceId: "bea-consumer-pce", enabled: true } });
  const leaked = [...pickerLocations.keys()].filter(key => key.startsWith("mds:bea_pce_"));
  if (retiredActive || leaked.length) throw new Error(`Withdrawn expansion still active: subscriptions=${retiredActive}, picker=${leaked.length}`);
  const directory = path.resolve(".data/consumer-monitor");
  await mkdir(directory, { recursive: true });
  const counts = { candidates: rows.length, reuse_verified: rows.filter(row => row.status === "reuse_verified").length,
    reuse_needs_repair: rows.filter(row => row.status === "reuse_needs_repair").length, onlineWithObservations: rows.filter(row => (row.onlineObservationEvidence?.observations ?? 0) > 0).length,
    newIndicatorsCreated: 0, retiredActive, retiredVisible: leaked.length };
  await writeFile(path.join(directory, "foundation-audit.json"), JSON.stringify({ asOf: new Date().toISOString(), scope: "local-readonly-audit-plus-connector-observation-evidence-not-live-schedule-certification", onlineAsOf: online?.asOf ?? null, counts, nyFedPackage: NYFED_HHDC_PACKAGE,
    excludedPriorExperiment: { key: "fred:PCE", reason: "此前任务创建，常规seed/发布包未声明；已暂存，不纳入框架" }, rows }, null, 2));
  const clean = (value: string) => value.replace(/\|/g, "/").replace(/\n/g, " ");
  const md = ["# 消费框架：既有底座只读核验", "", "范围：当前环境配置库。当前库缺记录不代表生产缺失，不据此重新seed或创建新源。", "",
    "目录位置直接运行既有 buildGlobalCatalogLayout；实际位置读取既有 getFredCatalogCached。经济日历按包级 effectiveReleaseRule；probe 按既有成员规则。", "",
    `线上存量由已连接GekkoTech MCP只读核查，${online?.asOf ?? "未提供线上证据"}。线上有观测的候选${counts.onlineWithObservations}条；这是盘点范围，不是新增数量或模板指标数量。线上订阅启用、排期和实际目录路径未由连接器暴露，不能冒称已核验。`, "",
    "| 指标键 | 已有seed | 九主题规则位置 | 当前本地选择器位置 | 既有发布包/更新规则 | 本地订阅 | 线上原始观测 | 本地核验 |", "|---|---|---|---|---|---|---|---|",
    ...rows.map(row => `| ${row.key} | ${row.owners.join(" / ")} | ${clean(row.ruleDirectory.join("；") || "未确认")} | ${clean(row.actualDirectory.join("；") || "当前无入口")} | ${clean(row.expectedPackages.map(pkg => `${pkg.id}: ${pkg.rule.type}${pkg.rule.type === "probe_interval" ? ` ${pkg.rule.intervalHours}h` : "（包级日历）"}`).join("；") || "未匹配")} | ${row.actualSubscription ? `${row.actualSubscription.sourceId}/${row.actualSubscription.enabled ? "启用" : "停用"}/${row.actualSubscription.effectiveType}` : "当前库无订阅"} | ${row.onlineObservationEvidence ? `${row.onlineObservationEvidence.observations}条 / ${row.onlineObservationEvidence.availableTo}` : "本次未命中，不能据此新建"} | ${row.status}：${clean(row.issues.join("；") || "已核验")} |`),
    "", "模板分工及逐项观测日期、数量、排期详见同目录foundation-audit.json；不包含任何新指标写入。", ""];
  await writeFile(path.join(directory, "foundation-audit.md"), md.join("\n"));
  console.log(JSON.stringify(counts));
  console.log(`Read-only audit: ${directory}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await db.$disconnect();
  const { prisma } = await import("../../src/lib/prisma"); await prisma.$disconnect();
});
