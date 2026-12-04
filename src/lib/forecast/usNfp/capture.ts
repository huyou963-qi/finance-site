import { prisma } from "@/lib/prisma";
import { nfpVintageAvailability } from "./inputs";
import { addMonths } from "./model";
import { getNfpRelease, saveNfpSnapshot, syncNfpActual, syncNfpReleaseCalendar } from "./releases";
import { computeUsNfpNowcast } from "./service";

export async function captureScheduledNfpForecast() {
  const now = new Date();
  try {
    await syncNfpReleaseCalendar(now);
  } catch (error) {
    console.warn("[nfp] official calendar sync failed", error);
  }
  try {
    await syncNfpActual(now);
  } catch (error) {
    console.warn("[nfp] official actual sync failed", error);
  }
  const latest = await prisma.macroObservationVintage.findFirst({
    where: { instrument: { code: "sched_fred_PAYEMS" }, ...nfpVintageAvailability(now) },
    orderBy: { obsDate: "desc" }, select: { obsDate: true },
  });
  if (!latest) return;
  const month = addMonths(latest.obsDate.toISOString().slice(0, 10), 1);
  const schedule = await getNfpRelease(month);
  if (!schedule || schedule.releaseAt <= now) return;
  const interval = +schedule.releaseAt - +now < 30 * 60_000 ? 0 : 30 * 60_000;
  if (schedule.capturedAt && +now - +schedule.capturedAt < interval) return;
  const result = await computeUsNfpNowcast(now, { dbOnly: true });
  const capturedAt = new Date();
  if (result.targetMonth !== month || result.release.status !== "forecast"
      || result.nowcast == null || result.low == null || result.high == null) return;
  await saveNfpSnapshot(month, schedule.releaseAt, capturedAt, {
    nowcast: result.nowcast,
    low: result.low,
    high: result.high,
    asOf: now.toISOString(),
    consensus: result.release.consensus,
    belowConsensusProbability: result.release.belowConsensusProbability,
    modelVersion: "ols-payroll-trend-claims-pit-v2",
    inputs: result.model,
    baseline: result.model.mean6,
  });
}
