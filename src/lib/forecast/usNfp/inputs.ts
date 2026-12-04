/**
 * 非农 nowcast 输入装载：非农 / ADP 的历次版本读统一版本账本（mds.macro_observation_vintage，
 * ALFRED 回填 + worker 入库时自动追加），周度申领也使用时点版本。
 * 不新增抓取或事实表。
 */
import { prisma } from "@/lib/prisma";

import { addMonths, type NfpModelInputs, type RevisionLedger, type WeeklyObs } from "./model";

export const PAYEMS_CODE = "sched_fred_PAYEMS";
export const ADP_CODE = "sched_fred_ADPMNUSNERSA";

export type NfpFreshness = { key: string; label: string; seriesKey: string; latestDate: string | null };

export type LoadedNfpInputs = NfpModelInputs & {
  /** ADP 私营就业历次版本（人） */
  adp: RevisionLedger;
  /** 最新已公布非农月 */
  latestNfpMonth: string;
  /** nowcast 目标月 = 最新已公布非农月的下一个月 */
  targetMonth: string;
  freshness: NfpFreshness[];
};

/**
 * 读某宏观仪器的版本账本；账本缺失的观测期用当前观测补一条（默认视为次月 7 日首次可见，
 * 可按序列发布节奏传入 fallbackAt），保证本地库未回填 ALFRED 时模型仍能运行。
 */
export async function loadLedger(
  code: string,
  fallbackAt: (obsDate: string) => string = (m) => addMonths(m, 1).slice(0, 8) + "07",
): Promise<{ ledger: RevisionLedger; latest: string | null }> {
  const inst = await prisma.instrument.findUnique({ where: { code }, select: { id: true } });
  if (!inst) throw new Error(`宏观序列不存在：${code}`);
  const [vintages, obs] = await Promise.all([
    prisma.macroObservationVintage.findMany({
      where: { instrumentId: inst.id },
      orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
      select: { obsDate: true, availableAt: true, value: true },
    }),
    prisma.macroObservation.findMany({
      where: { instrumentId: inst.id },
      orderBy: { obsDate: "asc" },
      select: { obsDate: true, value: true },
    }),
  ]);
  const ledger: RevisionLedger = new Map();
  for (const v of vintages) {
    const m = v.obsDate.toISOString().slice(0, 10);
    const at = v.availableAt.toISOString().slice(0, 10);
    const list = ledger.get(m) ?? [];
    // 同一天多条（ALFRED + worker 抓取）只保留当天最后一个值
    if (list.length && list[list.length - 1]!.at === at) list[list.length - 1]!.value = v.value;
    else list.push({ at, value: v.value });
    ledger.set(m, list);
  }
  for (const o of obs) {
    const m = o.obsDate.toISOString().slice(0, 10);
    if (!ledger.has(m)) ledger.set(m, [{ at: fallbackAt(m), value: o.value }]);
  }
  return { ledger, latest: obs.length ? obs[obs.length - 1]!.obsDate.toISOString().slice(0, 10) : null };
}

const sourceDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

export function nfpVintageAvailability(now: Date) {
  const today = new Date(sourceDate.format(now));
  return {
    availableAt: { lte: now },
    OR: [
      { realtimeStart: null },
      { realtimeStart: { lt: today } },
      // A source-date marker alone has no intraday resolution. Actual ingestion proves visibility.
      { realtimeStart: today, createdAt: { lte: now } },
    ],
  };
}

/** A captured version proves availability, but only a source vintage can establish a first release. */
export async function loadNfpVintage(code: string, now: Date) {
  const rows = await prisma.macroObservationVintage.findMany({
    where: {
      instrument: { code: `sched_fred_${code}` }, ...nfpVintageAvailability(now),
    },
    orderBy: [{ obsDate: "asc" }, { availableAt: "asc" }],
    select: { id: true, obsDate: true, availableAt: true, realtimeStart: true, value: true, isInitialRelease: true },
  });
  const ledger: RevisionLedger = new Map();
  for (const row of rows) {
    const day = row.obsDate.toISOString().slice(0, 10);
    const versions = ledger.get(day) ?? [];
    versions.push({
      at: row.availableAt.toISOString().slice(0, 10),
      value: row.value,
      initial: row.isInitialRelease && row.realtimeStart != null,
      timestamp: row.availableAt.toISOString(),
      id: row.id,
    });
    ledger.set(day, versions);
  }
  return { ledger, latest: [...ledger.keys()].at(-1) ?? null };
}

export async function loadUsNfpNowcastInputs(now = new Date()): Promise<LoadedNfpInputs> {
  const [payems, adp, initialClaims, continuingClaims, official] = await Promise.all([
    loadNfpVintage("PAYEMS", now), loadNfpVintage("ADPMNUSNERSA", now),
    loadNfpVintage("ICSA", now), loadNfpVintage("CCSA", now),
    prisma.nfpReleaseSnapshot.findMany({
      where: { actual: { not: null }, releaseAt: { lte: now } },
      select: { targetMonth: true, releaseAt: true, actual: true },
    }),
  ]);
  if (!payems.latest) throw new Error("非农 PAYEMS 无观测");
  const icsa: WeeklyObs = [];
  const ccsa: WeeklyObs = [];
  const latestNfpMonth = payems.latest;
  return {
    payems: payems.ledger,
    adp: adp.ledger,
    icsa,
    ccsa,
    claimVintages: { icsa: initialClaims.ledger, ccsa: continuingClaims.ledger },
    officialReleases: new Map(official.flatMap(({ targetMonth, releaseAt, actual }) => actual == null
      ? [] : [[targetMonth.toISOString().slice(0, 10), { at: releaseAt.toISOString().slice(0, 10), change: actual }]])),
    latestNfpMonth,
    targetMonth: addMonths(latestNfpMonth, 1),
    freshness: [
      { key: "PAYEMS", label: "非农就业（首发与修订版本）", seriesKey: "fred:PAYEMS", latestDate: latestNfpMonth },
      { key: "ICSA", label: "初请失业金人数（周）", seriesKey: "fred:ICSA", latestDate: initialClaims.latest },
      { key: "CCSA", label: "续请失业金人数（周）", seriesKey: "fred:CCSA", latestDate: continuingClaims.latest },
      { key: "ADP", label: "ADP 私营就业（第三方对照）", seriesKey: "fred:ADPMNUSNERSA", latestDate: adp.latest },
    ],
  };
}
