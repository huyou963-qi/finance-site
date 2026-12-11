import { prisma } from "@/lib/prisma";
import { easternArchiveDay } from "../forecastArchiveWindow";
import { errorStats, firstRelease, type RevisionLedger } from "./model";
import { NFP_ACTUAL_URL, NFP_CALENDAR_URL, parseNfpActual, parseNfpReleaseCalendar } from "./releaseCalendar";

export type NfpConsensus = { value: number; asOf: string; source: string; url: string };
export type NfpSnapshot = {
  nowcast: number;
  low: number;
  high: number;
  asOf: string;
  consensus: NfpConsensus | null;
  belowConsensusProbability: number | null;
};

type ForecastEvidence = NfpSnapshot & { modelVersion: string; inputs: object; baseline: number };

export async function syncNfpReleaseCalendar(now: Date) {
  const [latest, imminent] = await Promise.all([
    prisma.nfpReleaseSnapshot.findFirst({ orderBy: { calendarCheckedAt: "desc" } }),
    prisma.nfpReleaseSnapshot.findFirst({ where: { releaseAt: { gt: now, lte: new Date(+now + 30 * 60_000) } } }),
  ]);
  const refreshInterval = imminent ? 60_000 : 3_600_000;
  if (latest && +now - +latest.calendarCheckedAt < refreshInterval) return;
  const response = await fetch(NFP_CALENDAR_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`BLS schedule returned HTTP ${response.status}`);
  await storeNfpReleaseCalendar(await response.text(), now);
}

export function storeNfpReleaseCalendar(html: string, now: Date) {
  return storeNfpReleaseDates(parseNfpReleaseCalendar(html), now);
}

export async function storeNfpReleaseDates(dates: ReadonlyMap<string, Date>, checkedAt: Date) {
  // Apply newer official evidence without reinterpreting completed releases.
  await prisma.$transaction([...dates].map(([month, releaseAt]) => {
    const releaseTimestamp = releaseAt.toISOString();
    const checkedTimestamp = checkedAt.toISOString();
    return prisma.$executeRaw`
      INSERT INTO "mds"."nfp_release_snapshot" AS existing ("target_month", "release_at", "calendar_checked_at")
      VALUES (${month}::date, ${releaseTimestamp}::timestamp, ${checkedTimestamp}::timestamp)
      ON CONFLICT ("target_month") DO UPDATE
      SET "release_at" = EXCLUDED."release_at", "calendar_checked_at" = EXCLUDED."calendar_checked_at",
          "captured_at" = CASE WHEN existing."captured_at" < EXCLUDED."release_at" THEN existing."captured_at" END,
          "forecast" = CASE WHEN existing."captured_at" < EXCLUDED."release_at" THEN existing."forecast" END
      WHERE existing."calendar_checked_at" < EXCLUDED."calendar_checked_at"
        AND (existing."release_at" = EXCLUDED."release_at"
          OR (existing."actual" IS NULL AND (existing."release_at" > ${checkedTimestamp}::timestamp OR EXCLUDED."release_at" > ${checkedTimestamp}::timestamp
            OR existing."captured_at" IS NULL)))`;
  }));
  return dates.size;
}

export function getNfpRelease(month: string) {
  return prisma.nfpReleaseSnapshot.findUnique({ where: { targetMonth: new Date(month) } });
}

export async function loadNfpConsensus(month: string, releaseAt: Date, cutoff: Date): Promise<NfpConsensus | null> {
  const observation = await prisma.nfpConsensusObservation.findFirst({
    where: { targetMonth: new Date(month), observedAt: { lte: cutoff, lt: releaseAt } },
    orderBy: [{ observedAt: "desc" }, { source: "asc" }],
  });
  if (!observation) return null;
  return { value: observation.value, asOf: observation.observedAt.toISOString(), source: observation.source, url: observation.url };
}

export async function saveNfpSnapshot(month: string, releaseAt: Date, capturedAt: Date, forecast: ForecastEvidence) {
  const inputAt = Date.parse(forecast.asOf);
  const archiveDay = easternArchiveDay(releaseAt, capturedAt);
  if (!archiveDay || !Number.isFinite(inputAt) || inputAt > +capturedAt
      || ![forecast.nowcast, forecast.low, forecast.high].every(Number.isFinite)) return;
  // Explicit UTC text keeps timestamp-without-time-zone columns independent of the PostgreSQL session zone.
  const captureTimestamp = capturedAt.toISOString();
  await prisma.$executeRaw`
    UPDATE "mds"."nfp_release_snapshot"
    SET "captured_at" = ${captureTimestamp}::timestamp, "forecast" = ${JSON.stringify(forecast)}::jsonb
    WHERE "target_month" = ${month}::date AND "release_at" = ${releaseAt.toISOString()}::timestamp
      AND ${captureTimestamp}::timestamp < "release_at"
      AND ("forecast" IS NULL OR (
        ("forecast"->>'asOf') < ${forecast.asOf}
        AND ("captured_at" AT TIME ZONE 'UTC' AT TIME ZONE 'America/New_York')::date IS DISTINCT FROM ${archiveDay}::date
      ))`;
}

export async function syncNfpActual(now: Date) {
  const latest = await prisma.nfpReleaseSnapshot.findFirst({
    where: { releaseAt: { lte: now } }, orderBy: { releaseAt: "desc" },
  });
  if (!latest || latest.actual != null) return;
  const response = await fetch(NFP_ACTUAL_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`BLS actual returned HTTP ${response.status}`);
  const actual = parseNfpActual(await response.text(), latest.targetMonth.toISOString().slice(0, 10), latest.releaseAt);
  if (actual != null) {
    await prisma.nfpReleaseSnapshot.updateMany({
      where: { targetMonth: latest.targetMonth, releaseAt: latest.releaseAt, actual: null }, data: { actual },
    });
  }
}

export function publicNfpSnapshot(raw: unknown): NfpSnapshot | null {
  if (!raw || typeof raw !== "object" || !("asOf" in raw)) return null;
  const { nowcast, low, high, asOf, consensus, belowConsensusProbability } = raw as NfpSnapshot;
  return { nowcast, low, high, asOf, consensus, belowConsensusProbability };
}

export async function releasedNfpForecasts(payems: RevisionLedger, now: Date) {
  const releases = await prisma.nfpReleaseSnapshot.findMany({
    where: { releaseAt: { lte: now } }, orderBy: { targetMonth: "desc" },
  });
  const rows = releases.flatMap(({ targetMonth, releaseAt, forecast, actual }) => {
    const month = targetMonth.toISOString().slice(0, 10);
    const snapshot = publicNfpSnapshot(forecast);
    const vintage = firstRelease(payems, month);
    const verified = actual ?? (vintage?.at === releaseAt.toISOString().slice(0, 10) ? vintage.change : null);
    const baseline = forecast && typeof forecast === "object" && "baseline" in forecast && typeof forecast.baseline === "number"
      ? forecast.baseline : null;
    return [{ month, releaseAt: releaseAt.toISOString(), snapshot, actual: verified, baseline }];
  });
  const pairs = rows.flatMap(({ snapshot, actual, baseline }) => {
    if (!snapshot?.consensus || actual == null || baseline == null) return [];
    return [{ forecast: snapshot.nowcast, consensus: snapshot.consensus.value, actual, baseline }];
  });
  const actuals = pairs.map((p) => p.actual);
  return {
    rows: rows.slice(0, 12).map(({ baseline: _baseline, ...row }) => row),
    comparison: {
      model: errorStats(pairs.map((p) => p.forecast), actuals),
      consensus: errorStats(pairs.map((p) => p.consensus), actuals),
      baseline: errorStats(pairs.map((p) => p.baseline), actuals),
    },
  };
}
