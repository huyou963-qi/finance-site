import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Prisma } from "@prisma/client";
import { forecastArchiveWindow, forecastReleasePackages, type ArchiveModel } from "@/lib/forecast/forecastArchiveWindow";
import { computeUsCpiNowcast } from "@/lib/forecast/usCpi/service";
import { computeUsGdpNowcast } from "@/lib/forecast/usGdp/service";
import { prisma } from "@/lib/prisma";

const dbOnly = { dbOnly: true };

async function captureCpi(now: Date) {
  const { generatedAt, targetMonth, latestCpiMonth, observedThrough, cutoffDay, headline, core, aggregates, model } =
    await computeUsCpiNowcast(now, dbOnly);
  return {
    generatedAt,
    targetPeriod: targetMonth,
    estimates: [headline.mom, core.mom, ...Object.values(aggregates).map((item) => item.forecast),
      ...model.components.map((component) => component.forecast)],
    forecast: { latestCpiMonth, observedThrough, cutoffDay, headline, core, aggregates, model },
  };
}

async function captureGdp(now: Date) {
  const { generatedAt, targetQuarter, latestQuarter, asOf, offsetDays, nowcast, low, high, model } =
    await computeUsGdpNowcast(now, dbOnly);
  return {
    generatedAt,
    targetPeriod: targetQuarter,
    estimates: [nowcast, ...model.equations.map((equation) => equation.forecast)],
    forecast: { latestQuarter, asOf, offsetDays, nowcast, low, high, model },
  };
}

const models = {
  "us-cpi": { capture: captureCpi, source: "usCpi", files: ["components", "model", "inputs", "relativeImportance", "service", "backtest"] },
  "us-gdp": { capture: captureGdp, source: "usGdp", files: ["model", "inputs", "indicators", "service"] },
};

async function archiveWindow(modelKey: ArchiveModel, now: Date) {
  const release = await prisma.releasePackage.findUnique({
    where: { id: forecastReleasePackages[modelKey] },
    select: { enabled: true, scheduleState: true },
  });
  return release?.enabled ? forecastArchiveWindow(modelKey, release.scheduleState, now) : null;
}

async function main() {
  const { values: { model: modelKey, month, quarter, before } } = parseArgs({
    options: { model: { type: "string" }, month: { type: "string" }, quarter: { type: "string" }, before: { type: "string" } },
  });
  if (modelKey !== "us-cpi" && modelKey !== "us-gdp") {
    throw new Error("--model 用 us-cpi 或 us-gdp");
  }
  if ((modelKey === "us-gdp" && month !== undefined) || (modelKey !== "us-gdp" && quarter !== undefined)) {
    throw new Error("GDP 用 --quarter，CPI 用 --month");
  }

  if (month !== undefined || quarter !== undefined) {
    let period: string;
    if (quarter !== undefined) {
      const match = /^(\d{4})Q([1-4])$/.exec(quarter);
      if (!match) throw new Error("--quarter 用 YYYYQ1 至 YYYYQ4");
      period = `${match[1]}-${String(3 * Number(match[2]) - 2).padStart(2, "0")}-01`;
    } else {
      if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("--month 用 YYYY-MM");
      period = `${month}-01`;
    }
    const cutoff = before === undefined ? undefined : new Date(before);
    if (cutoff && (!before?.endsWith("Z") || !Number.isFinite(cutoff.getTime()))) {
      throw new Error("--before 用带 Z 的 UTC 时间");
    }
    const rows = await prisma.macroForecastSnapshot.findMany({
      where: { modelKey, targetPeriod: new Date(period), generatedAt: cutoff && { lt: cutoff } },
      orderBy: { captureDay: "asc" },
    });
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (before !== undefined) throw new Error("--before 需要与 --month 或 --quarter 一起使用");

  const now = new Date();
  const window = await archiveWindow(modelKey, now);
  if (!window) return;
  const { targetPeriod, captureDay } = window;
  const key = { modelKey, targetPeriod, captureDay };
  if (await prisma.macroForecastSnapshot.findUnique({
    where: { modelKey_targetPeriod_captureDay: key },
    select: { generatedAt: true },
  })) return;

  const { capture, source, files } = models[modelKey];
  const { generatedAt, targetPeriod: forecastPeriod, estimates, forecast } = await capture(now);
  if (new Date(forecastPeriod).getTime() !== targetPeriod.getTime()) {
    throw new Error(`${modelKey} 预测期 ${forecastPeriod} 与日历目标期 ${targetPeriod.toISOString().slice(0, 10)} 不符`);
  }
  if (!estimates.every(Number.isFinite)) throw new Error(`${modelKey} ${forecastPeriod} 预测不完整`);

  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(readFileSync(`src/lib/forecast/${source}/${file}.ts`));
  }
  if (modelKey === "us-gdp") hash.update(readFileSync("src/lib/forecast/usNfp/inputs.ts"));
  // Recheck after computation so a calendar refresh or crossing midnight ET cannot archive a stale forecast.
  const confirmed = await archiveWindow(modelKey, new Date());
  if (!confirmed || confirmed.releaseAt.getTime() !== window.releaseAt.getTime() ||
      confirmed.targetPeriod.getTime() !== targetPeriod.getTime()) return;
  const snapshot: Prisma.InputJsonValue = JSON.parse(JSON.stringify({
    ...forecast,
    releaseAt: confirmed.releaseAt.toISOString(),
    releaseTitle: confirmed.calendarMatch.title,
    releaseSource: confirmed.calendarMatch.source,
  }));
  const result = await prisma.macroForecastSnapshot.createMany({
    data: {
      ...key,
      generatedAt: new Date(generatedAt),
      modelHash: hash.digest("hex"),
      forecast: snapshot,
    },
    skipDuplicates: true,
  });
  if (result.count) console.log(`${modelKey} ${forecastPeriod} ${generatedAt} 已存档`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
