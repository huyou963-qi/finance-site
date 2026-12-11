import { FRED_RELEASE_TIME_ZONE } from "@/lib/data/scheduler/fredReleaseCalendar/parseCalendar";
import { expectedMonthlyObservation, MONTHLY_RELEASE_LAG } from "@/lib/data/scheduler/releaseObservationPolicy";
import { parsePackageScheduleState } from "@/lib/data/scheduler/releasePackageStore";

export const forecastReleasePackages = {
  "us-cpi": "us.bls.cpi",
  "us-gdp": "us.bea.gdp",
} as const;

export type ArchiveModel = keyof typeof forecastReleasePackages;

const easternDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: FRED_RELEASE_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

export function easternArchiveDay(releaseAt: Date, now: Date): string | null {
  if (!Number.isFinite(releaseAt.getTime()) || releaseAt <= now) return null;
  const day = new Date(easternDate.format(releaseAt));
  day.setUTCDate(day.getUTCDate() - 1);
  const archiveDay = day.toISOString().slice(0, 10);
  return easternDate.format(now) === archiveDay ? archiveDay : null;
}

export function forecastArchiveWindow(model: ArchiveModel, state: unknown, now: Date) {
  const { calendarMatch, calendarSync } = parsePackageScheduleState(state);
  if (!calendarMatch || calendarSync?.status !== "matched") return null;

  const releaseAt = new Date(calendarMatch.releaseAt);
  const day = easternArchiveDay(releaseAt, now);
  if (!day) return null;
  const releaseDay = new Date(easternDate.format(releaseAt));
  const captureDay = new Date(day);

  let targetPeriod: Date;
  if (model !== "us-gdp") {
    const monthlyLag = MONTHLY_RELEASE_LAG[forecastReleasePackages[model]];
    if (monthlyLag === undefined) return null;
    targetPeriod = expectedMonthlyObservation(releaseDay, monthlyLag);
  } else {
    const month = releaseDay.getUTCMonth();
    // FRED GDP dates do not distinguish the advance estimate from revisions.
    // Use the standard first month of the quarter for unlabeled releases.
    const title = calendarMatch.title;
    if (/\b(second|third|final|preliminary|revised)\b/i.test(title)) return null;
    if (month % 3 !== 0 && !/\badvance\b/i.test(title)) return null;
    targetPeriod = new Date(Date.UTC(releaseDay.getUTCFullYear(), month - month % 3 - 3, 1));
  }

  return { releaseAt, captureDay, targetPeriod, calendarMatch };
}
