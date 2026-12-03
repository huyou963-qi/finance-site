import type { ReleasePackageDef, ReleasePackageMemberRule } from "./releasePackageTypes";
import type { CalendarMatchSpec } from "./teEventMap";
import { EU_RELEASE_PACKAGES } from "./releasePackages/eu";
import { JP_RELEASE_PACKAGES } from "./releasePackages/jp";
import { CN_RELEASE_PACKAGES } from "./releasePackages/cn";
import { US_RELEASE_PACKAGES } from "./releasePackages/us";
import { INTL_RELEASE_PACKAGES } from "./releasePackages/intl";

/**
 * 内置全球发布包目录（seed → mds.release_package）。
 * 按国家/区域分文件维护于 `releasePackages/{eu,jp,cn,us,intl}.ts`，避免新增指标时多人冲突。
 *
 * **新指标日历**：只在对应区域包的 `calendar` 字段维护关键词；
 * 勿在 `teEventMap.ts` 的 `TE_CALENDAR_BY_FRED` 新增项。
 */
export const RELEASE_PACKAGE_CATALOG: readonly ReleasePackageDef[] = [
  ...EU_RELEASE_PACKAGES,
  ...JP_RELEASE_PACKAGES,
  ...US_RELEASE_PACKAGES,
  ...CN_RELEASE_PACKAGES,
  ...INTL_RELEASE_PACKAGES,
] as const;

/** 已合并且必须由 seed 从数据库删除的旧发布包。 */
export const RETIRED_RELEASE_PACKAGE_IDS = [
  "us.bea.core_pce",
  "cn.nbs.real-estate",
] as const;

export function instrumentMatchesPackageMember(
  inst: { code: string; fredSeriesId: string | null; sourceSeriesKey?: string | null },
  rule: ReleasePackageMemberRule,
): boolean {
  const fred = inst.fredSeriesId?.toUpperCase() ?? "";
  let codeMatched = false;
  if (rule.fredSeriesIds?.some((id) => id.toUpperCase() === fred)) codeMatched = true;
  if (rule.instrumentCodes?.includes(inst.code)) codeMatched = true;
  for (const pat of rule.instrumentCodePatterns ?? []) {
    if (pat.endsWith("*")) {
      if (inst.code.startsWith(pat.slice(0, -1))) codeMatched = true;
    } else if (inst.code === pat || inst.code.startsWith(`${pat}_`)) {
      codeMatched = true;
    }
  }
  if (!codeMatched && (rule.fredSeriesIds || rule.instrumentCodes || rule.instrumentCodePatterns)) {
    return false;
  }
  if (rule.sourceSeriesKeyPrefixes?.length) {
    const key = inst.sourceSeriesKey ?? "";
    if (!rule.sourceSeriesKeyPrefixes.some((prefix) => key.startsWith(prefix))) return false;
  }
  return codeMatched || Boolean(rule.sourceSeriesKeyPrefixes?.length && inst.sourceSeriesKey);
}

export function findPackageForInstrument(
  inst: { code: string; fredSeriesId: string | null; sourceSeriesKey?: string | null },
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): ReleasePackageDef | null {
  for (const def of catalog) {
    if (instrumentMatchesPackageMember(inst, def.members)) return def;
  }
  return null;
}

/** 从发布包目录生成 FRED series_id → 日历规则（包级配置优先于 teEventMap 遗留表） */
export function buildFredCalendarMapFromPackages(
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): Record<string, CalendarMatchSpec> {
  const map: Record<string, CalendarMatchSpec> = {};
  for (const def of catalog) {
    for (const fredId of def.members.fredSeriesIds ?? []) {
      map[fredId.toUpperCase()] = def.calendar;
    }
  }
  return map;
}

/** 按仪器代码 / FRED ID 解析发布包日历（新指标应只维护 releasePackageCatalog） */
export function calendarSpecForInstrument(
  inst: { code: string; fredSeriesId: string | null },
  catalog: readonly ReleasePackageDef[] = RELEASE_PACKAGE_CATALOG,
): CalendarMatchSpec | null {
  return findPackageForInstrument(inst, catalog)?.calendar ?? null;
}
