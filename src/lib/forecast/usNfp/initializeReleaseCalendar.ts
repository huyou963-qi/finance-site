import { civilTimeInZoneToUtc } from "@/lib/data/scheduler/civilTime";
import { prisma } from "@/lib/prisma";
import { storeNfpReleaseDates } from "./releases";

// Initial release records verified against the BLS Employment Situation calendar and Summary Table B.
// https://www.bls.gov/schedule/news_release/empsit.htm
// https://www.bls.gov/news.release/empsit.b.htm (November 2026 report)
const verifiedAt = new Date("2026-12-04T14:56:00Z");
const schedule = [
  ["2026-10-01", "2026-11-06"],
  ["2026-11-01", "2026-12-04"],
  ["2026-12-01", "2027-01-08"],
  ["2027-01-01", "2027-02-05"],
  ["2027-02-01", "2027-03-05"],
  ["2027-03-01", "2027-04-02"],
  ["2027-04-01", "2027-05-07"],
  ["2027-05-01", "2027-06-04"],
  ["2027-06-01", "2027-07-02"],
  ["2027-07-01", "2027-08-06"],
  ["2027-08-01", "2027-09-03"],
  ["2027-09-01", "2027-10-08"],
  ["2027-10-01", "2027-11-05"],
  ["2027-11-01", "2027-12-03"],
] as const;

/** Repair only rows written by the 2026-12-04 bootstrap on the Asia/Shanghai production connection. */
async function repairInitialReleaseTimes(dates: ReadonlyMap<string, Date>) {
  const offset = 8 * 3_600_000;
  const shiftedCheckedAt = new Date(+verifiedAt + offset).toISOString();
  const updates = await prisma.$transaction([...dates].map(([month, releaseAt]) => {
    const releaseTimestamp = releaseAt.toISOString();
    const shiftedRelease = new Date(+releaseAt + offset).toISOString();
    return prisma.$executeRaw`
      UPDATE "mds"."nfp_release_snapshot"
      SET "release_at" = ${releaseTimestamp}::timestamp,
          "calendar_checked_at" = ${verifiedAt.toISOString()}::timestamp,
          "captured_at" = CASE WHEN "captured_at" - INTERVAL '8 hours' < ${releaseTimestamp}::timestamp
            AND ("forecast"->>'asOf') < ${releaseTimestamp} THEN "captured_at" - INTERVAL '8 hours' END,
          "forecast" = CASE WHEN "captured_at" - INTERVAL '8 hours' < ${releaseTimestamp}::timestamp
            AND ("forecast"->>'asOf') < ${releaseTimestamp} THEN "forecast" END
      WHERE "target_month" = ${month}::date
        AND "release_at" = ${shiftedRelease}::timestamp
        AND "calendar_checked_at" = ${shiftedCheckedAt}::timestamp`;
  }));
  return updates.reduce((sum, count) => sum + count, 0);
}

export async function initializeNfpReleaseCalendar(now = new Date()) {
  if (+now < +verifiedAt) return;
  const dates = new Map<string, Date>(schedule.map(([month, day]) => {
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    return [month, civilTimeInZoneToUtc(y, m, d, 8, 30, "America/New_York")];
  }));
  const corrected = await repairInitialReleaseTimes(dates);
  await storeNfpReleaseDates(dates, verifiedAt);
  const month = "2026-11-01";
  await prisma.nfpReleaseSnapshot.updateMany({
    where: { targetMonth: new Date(month), releaseAt: dates.get(month)!, actual: null },
    data: { actual: -6 },
  });
  console.info(`[nfp] initialized ${dates.size} verified BLS release dates and checked the November 2026 first reading (corrected ${corrected} timestamp records)`);
}
