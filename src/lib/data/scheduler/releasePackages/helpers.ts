import type { DataGranularity } from "@prisma/client";
import { LABOR_FRED_SERIES } from "../laborFredSeedCatalog";
import { defaultEconomicCalendarRule } from "../releaseRule";
import type { ReleasePackageDef, ReleasePackageMemberRule } from "../releasePackageTypes";
import type { CalendarMatchSpec } from "../teEventMap";
import { mergedUsovFredMap } from "../usovFredMap";

export function ecRule(granularity: DataGranularity) {
  return defaultEconomicCalendarRule(granularity);
}

export function fredIdsFromLabor(filter: (fredId: string) => boolean): string[] {
  return LABOR_FRED_SERIES.map((r) => r.fredId).filter(filter);
}

export function usovCodesForFred(...fredIds: string[]): string[] {
  const want = new Set(fredIds);
  return Object.entries(mergedUsovFredMap())
    .filter(([, fred]) => want.has(fred))
    .map(([code]) => code);
}

export function pkg(
  id: string,
  labelZh: string,
  opts: {
    labelEn?: string;
    countryCode?: string;
    agencyId?: string;
    granularity: DataGranularity;
    calendar: CalendarMatchSpec;
    sortOrder?: number;
    members: ReleasePackageMemberRule;
  },
): ReleasePackageDef {
  const release = ecRule(opts.granularity);
  if (opts.agencyId === "cn-nbs") release.calendarProvider = "nbs_official";
  return {
    id,
    labelZh,
    labelEn: opts.labelEn,
    countryCode: opts.countryCode ?? "US",
    agencyId: opts.agencyId,
    granularity: opts.granularity,
    calendar: opts.calendar,
    release,
    sortOrder: opts.sortOrder ?? 0,
    members: opts.members,
  };
}

/**
 * 无固定发布日历的同源同频指标分组（probe_interval 型发布包）。
 */
export function probePkg(
  id: string,
  labelZh: string,
  opts: {
    labelEn?: string;
    countryCode?: string;
    agencyId?: string;
    granularity: DataGranularity;
    intervalHours: number;
    sortOrder?: number;
    members: ReleasePackageMemberRule;
  },
): ReleasePackageDef {
  return {
    id,
    labelZh,
    labelEn: opts.labelEn,
    countryCode: opts.countryCode ?? "US",
    agencyId: opts.agencyId,
    granularity: opts.granularity,
    calendar: { countryCodes: [opts.countryCode ?? "US"], keywords: [] },
    release: { type: "probe_interval", intervalHours: opts.intervalHours },
    sortOrder: opts.sortOrder ?? 0,
    members: opts.members,
  };
}
