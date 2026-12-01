/**
 * 退役不合规 / 计算型指标（幂等；部署时随 data:apply 执行）
 *
 * npm run data:seed -- --catalog=retired-indicators [-- --dry-run]
 *
 * 宏观数据库约束：库里只存有明确来源、稳定更新方式的标准基础数据；二次计算指标在指标运算中实现。
 * 对 RETIRED_INDICATOR_CODES 逐条执行与管理端「删除指标」（/api/admin/catalog-layout/item）相同的清理：
 * 写 tombstone → 删抓取记录、发布包成员、订阅、仪器（级联删除观测与版本账本）→ 布局去幽灵引用。
 * 另把系统模板覆盖与用户工作区/模板里的旧键替换为标准指标或指标运算（retiredIndicators.ts）。
 *
 * 第二类：SOURCE_ENDED_HIDDEN_CODES —— 源端已停更但历史真实有效的序列，
 * **只写 tombstone、不删数据**（从目录隐藏 + 停用订阅并清空 lastError，删掉 tombstone 即可恢复）。
 *
 * 第三类：SUPERSEDED_KEEP_HISTORY_CODES —— 被标准序列取代的旧 xlsx 列（如黄金现货/期货）：
 * 模板键替换为标准键，仪器与观测同第二类只隐藏不删，订阅同样停用。
 *
 */
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());

import { Prisma, PrismaClient } from "@prisma/client";
import {
  RETIRED_INDICATOR_CODES,
  SOURCE_ENDED_HIDDEN_CODES,
  SUPERSEDED_KEEP_HISTORY_CODES,
  rewriteRetiredKeys,
} from "../../src/lib/data/retiredIndicators";
import {
  buildBaseCatalogCountries,
  clearFredCatalogCache,
  WORLD_BANK_INDICATOR_IDS,
} from "../../src/lib/data/fredCatalog";
import { parseSchedWbInstrumentCode } from "../../src/lib/data/scheduler/catalogKeyResolve";
import {
  loadMacroCatalogLayout,
  reconcileCatalogLayoutWithBase,
  saveMacroCatalogLayout,
} from "../../src/lib/data/catalogLayout";

const prisma = new PrismaClient();
const ACTOR = "data:seed-retired-indicators";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function retireInstruments(dryRun: boolean) {
  for (const code of RETIRED_INDICATOR_CODES) {
    const key = `mds:${code}`;
    const instrument = await prisma.instrument.findUnique({ where: { code }, select: { id: true } });
    const obs = instrument
      ? await prisma.macroObservation.count({ where: { instrumentId: instrument.id } })
      : 0;
    if (dryRun) {
      if (instrument) console.log(`  ~ ${code}（${obs} 条观测）`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      await tx.macroCatalogExcludedKey.upsert({
        where: { catalogKey: key },
        create: { catalogKey: key, deletedBy: ACTOR },
        update: {},
      });
      if (!instrument) return;
      await tx.fetchRun.deleteMany({ where: { subscription: { instrumentId: instrument.id } } });
      await tx.releasePackageMember.deleteMany({ where: { instrumentId: instrument.id } });
      await tx.dataSubscription.deleteMany({ where: { instrumentId: instrument.id } });
      await tx.instrument.delete({ where: { id: instrument.id } });
    });
    if (instrument) console.log(`  ✓ 已退役并删除 ${code}（${obs} 条观测）`);
  }
}

/**
 * 源端已停更但历史有效：**只写 tombstone，不删任何东西**。
 *
 * 与 retireInstruments() 的关键区别——那边是硬删除（连 Instrument 带观测一起删）。
 * 这里只往 macro_catalog_excluded_key 写一行，同时达到两个效果：
 *   1. loadExcludedCatalogKeys() 把它从宏观目录滤掉（用户不再看到一条停更序列
 *      混在活跃指标里）；
 *   2. runDataSubscription() 开头的 isCatalogKeyExcluded() 让调度器跳过，
 *      不再每轮对早已停更的序列做无用请求。
 * 恢复方式：删掉该 tombstone 行，数据与订阅都还在。
 */
function wbAliasForCode(code: string, sourceSeriesKey?: string | null): string | null {
  if (sourceSeriesKey?.includes(":")) return `wb:${sourceSeriesKey}`;
  const parsed = parseSchedWbInstrumentCode(code, WORLD_BANK_INDICATOR_IDS);
  return parsed ? `wb:${parsed.countryCode}:${parsed.indicatorId}` : null;
}

async function upsertExclusion(catalogKey: string, dryRun: boolean): Promise<boolean> {
  const already = await prisma.macroCatalogExcludedKey.findUnique({
    where: { catalogKey },
    select: { catalogKey: true },
  });
  if (already) return false;
  if (dryRun) return true;
  await prisma.macroCatalogExcludedKey.upsert({
    where: { catalogKey },
    create: { catalogKey, deletedBy: ACTOR },
    update: {},
  });
  return true;
}

async function hideSourceEndedInstruments(dryRun: boolean) {
  // 被标准序列取代的旧列同样只隐藏不删（模板键由 rewriteTemplates 替换）
  for (const code of [...SOURCE_ENDED_HIDDEN_CODES, ...SUPERSEDED_KEEP_HISTORY_CODES]) {
    const key = `mds:${code}`;
    const instrument = await prisma.instrument.findUnique({
      where: { code },
      select: { id: true, dataSubscription: {select:{sourceId:true,sourceSeriesKey:true}} },
    });
    const obs = instrument
      ? await prisma.macroObservation.count({ where: { instrumentId: instrument.id } })
      : 0;
    const alias = wbAliasForCode(code, instrument?.dataSubscription?.sourceSeriesKey);
    if (dryRun) {
      console.log(
        `  ~ ${code}（${instrument ? `保留 ${obs} 条观测` : "库中无仪器"}；将确保 mds${alias ? "+wb" : ""} tombstone）`,
      );
      continue;
    }
    await upsertExclusion(key, false);
    // WDI base catalog uses wb:CC:ID. Always write the alias even when the
    // instrument was never seeded / already deleted, otherwise the static WB
    // directory keeps showing an empty “待确定” row.
    if (alias) await upsertExclusion(alias, false);
    // SOURCE_ENDED / SUPERSEDED 都停用订阅并清掉粘着的 lastError。
    // tombstone 已让调度器跳过抓取，但 enabled=true 的成员仍会被
    // packageFailureBackoff 写成「package member X failed」，污染审计。
    if (instrument) {
      await prisma.dataSubscription.updateMany({
        where: { instrumentId: instrument.id },
        data: { enabled: false, nextRunAt: null, lastError: null, retryCount: 0 },
      });
    }
    console.log(
      `  ✓ ${code} 已从目录隐藏${instrument ? `并停止抓取，保留 ${obs} 条观测` : "（无仪器，仅写 tombstone）"}`,
    );
  }
}

/** Ensure every mds:sched_wb_* tombstone also hides the matching wb:CC:ID catalog key. */
async function syncWorldBankAliasTombstones(dryRun: boolean) {
  const rows = await prisma.macroCatalogExcludedKey.findMany({
    where: { catalogKey: { startsWith: "mds:sched_wb_" } },
    select: { catalogKey: true },
  });
  let written = 0;
  for (const row of rows) {
    const code = row.catalogKey.slice("mds:".length);
    const alias = wbAliasForCode(code);
    if (!alias) continue;
    const created = await upsertExclusion(alias, dryRun);
    if (created) {
      written += 1;
      console.log(`  ${dryRun ? "~" : "✓"} ${row.catalogKey} → ${alias}`);
    }
  }
  console.log(`[sync-wb-aliases] ${dryRun ? "将补" : "已补"} ${written} 条 wb: tombstone`);
}

function rewriteTemplateList(list: unknown): { value: unknown; changed: boolean } {
  if (!Array.isArray(list)) return { value: list, changed: false };
  let changed = false;
  const value = list.map((tpl) => {
    if (!isObject(tpl)) return tpl;
    const r = rewriteRetiredKeys(tpl);
    changed ||= r.changed;
    return r.value;
  });
  return { value, changed };
}

async function rewriteTemplates(dryRun: boolean) {
  const system = await prisma.systemMacroChartPrefs.findUnique({ where: { id: "default" } });
  if (system && isObject(system.prefs)) {
    const prefs = { ...(system.prefs as JsonObject) };
    let changed = false;
    if (isObject(prefs.builtinTemplateOverrides)) {
      const overrides: JsonObject = {};
      for (const [id, tpl] of Object.entries(prefs.builtinTemplateOverrides)) {
        if (!isObject(tpl)) {
          overrides[id] = tpl;
          continue;
        }
        const r = rewriteRetiredKeys(tpl);
        if (r.changed) console.log(`  ✓ 系统模板覆盖 ${id} 已替换退役键`);
        changed ||= r.changed;
        overrides[id] = r.value;
      }
      prefs.builtinTemplateOverrides = overrides;
    }
    const custom = rewriteTemplateList(prefs.customBuiltinTemplates);
    if (custom.changed) console.log("  ✓ 自定义系统模板已替换退役键");
    changed ||= custom.changed;
    prefs.customBuiltinTemplates = custom.value;
    if (changed && !dryRun) {
      await prisma.systemMacroChartPrefs.update({
        where: { id: "default" },
        data: { prefs: prefs as Prisma.InputJsonValue },
      });
    }
  }

  const users = await prisma.userMacroChartPrefs.findMany();
  for (const row of users) {
    if (!isObject(row.prefs)) continue;
    const top = rewriteRetiredKeys(row.prefs as JsonObject);
    const prefs = { ...top.value };
    const templates = rewriteTemplateList(prefs.templates);
    prefs.templates = templates.value;
    if (!top.changed && !templates.changed) continue;
    console.log(`  ✓ 用户 ${row.userId} 工作区/模板已替换退役键`);
    if (!dryRun) {
      await prisma.userMacroChartPrefs.update({
        where: { userId: row.userId },
        data: { prefs: prefs as Prisma.InputJsonValue },
      });
    }
  }
}

async function reconcileLayout(dryRun: boolean) {
  const layout = await loadMacroCatalogLayout();
  if (!layout || dryRun) return;
  const base = await buildBaseCatalogCountries();
  await saveMacroCatalogLayout(reconcileCatalogLayoutWithBase(layout, base), ACTOR);
  clearFredCatalogCache();
  console.log("  ✓ 目录布局已清理退役键");
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  console.log(`[data:seed-retired-indicators] 退役 ${RETIRED_INDICATOR_CODES.length} 条指标${dryRun ? "（dry-run）" : ""}…`);
  await retireInstruments(dryRun);
  console.log(
    `[data:seed-retired-indicators] 源端停更 ${SOURCE_ENDED_HIDDEN_CODES.length} 条 + 被标准序列取代 ${SUPERSEDED_KEEP_HISTORY_CODES.length} 条：从目录隐藏、保留观测…`,
  );
  await hideSourceEndedInstruments(dryRun);
  console.log("[data:seed-retired-indicators] 同步 mds:sched_wb_* → wb:CC:ID tombstone 别名…");
  await syncWorldBankAliasTombstones(dryRun);
  console.log("[data:seed-retired-indicators] 模板替换为标准指标 / 指标运算…");
  await rewriteTemplates(dryRun);
  await reconcileLayout(dryRun);
  console.log("[data:seed-retired-indicators] 完成");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
