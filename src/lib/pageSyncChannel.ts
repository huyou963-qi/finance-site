import { randomUUID } from "@/lib/randomId";

/**
 * 跨页面「页面同步」桥接广播（同源 BroadcastChannel）。
 *
 * 行情页（K 线，横轴 Unix 秒）与宏观页（ECharts 类目，横轴时间标签）横轴形态不同，
 * 无法直接互传原生时间。此通道以「归一化日期 YYYY-MM-DD（UTC）」为公共货币：
 * 发送端把本地光标/区间折算成日期，接收端再按自身频率把日期「向下取整到所在周期起点」
 * （周初 / 月初 / 季初 / 年初），从而实现日频↔周频↔月频的跨页对齐。
 *
 * 同类页面之间仍走各自的原生通道（kline / macro）保持全保真；本通道只在
 * `kind` 不同的页面之间生效（接收端忽略与自己相同 kind 的消息）。
 */
export const PAGE_SYNC_CHANNEL = "finance-site-page-sync-v1";

export type PageSyncKind = "kline" | "macro";

export type PageSyncMessage =
  | {
      v: 1;
      type: "crosshair";
      tabId: string;
      kind: PageSyncKind;
      /** 光标锚定日期 YYYY-MM-DD（UTC）；null 表示清除 */
      isoDate: string | null;
    }
  | {
      v: 1;
      type: "visible-range";
      tabId: string;
      kind: PageSyncKind;
      /** 可见区间起点日期 YYYY-MM-DD（UTC） */
      fromIso: string | null;
      /** 可见区间终点日期 YYYY-MM-DD（UTC） */
      toIso: string | null;
    };

let pageTabIdMemo: string | null = null;

export function getOrCreatePageSyncTabId(): string {
  if (typeof window === "undefined") return "ssr";
  if (!pageTabIdMemo) {
    pageTabIdMemo = randomUUID();
  }
  return pageTabIdMemo;
}

/** YYYY-MM-DD（UTC）→ 该日 UTC 零点的 Unix 秒；解析失败返回 null */
export function isoDateToUnixSec(iso: string | null): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * 在「升序」柱起始时间数组里，取起始时间 ≤ target 的最后一根下标，
 * 即 target 所在周期的起点柱（周频 → 周初、月频 → 月初）。
 * 若 target 早于全部柱则退化到第一根（0）；空数组返回 -1。
 */
export function floorBarIndexForTime(sortedTimes: number[], target: number): number {
  if (sortedTimes.length === 0) return -1;
  let idx = -1;
  for (let i = 0; i < sortedTimes.length; i++) {
    const t = sortedTimes[i]!;
    if (t <= target) idx = i;
    else break;
  }
  return idx >= 0 ? idx : 0;
}

/** 升序数组中首个 ≥ target 的下标；若全部 < target 则返回 len - 1；空数组返回 -1 */
function lowerBoundBarIndex(sortedTimes: number[], target: number): number {
  const len = sortedTimes.length;
  if (len === 0) return -1;
  if (target > sortedTimes[len - 1]!) return len - 1;
  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedTimes[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * 把不同频率的时间标签解析为可比较的 UTC 毫秒（周期起点）：
 * 支持 年(YYYY / FY2025)、季度(YYYY-Q1 / FY2025 Q1)、月(YYYY-MM)、日(YYYY-MM-DD)，
 * 及可被 Date.parse 识别的其它写法。
 */
export function timeLabelToMs(label: string): number {
  const s = label.trim();
  const y = /^(?:FY)?(\d{4})$/i.exec(s);
  if (y) return Date.UTC(Number(y[1]), 0, 1);
  const q = /^(?:FY)?(\d{4})[-/\s]?Q([1-4])$/i.exec(s);
  if (q) return Date.UTC(Number(q[1]), (Number(q[2]) - 1) * 3, 1);
  if (/^\d{4}-\d{2}$/.test(s)) {
    return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, 1);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : Number.NaN;
}

/**
 * 将时间标签转为该周期的结束日期 YYYY-MM-DD（UTC），供跨页同步的 `toIso` 使用：
 * - 日频 `2025-05-15` → `2025-05-15`
 * - 月频 `2025-05` → `2025-05-31`（避免与月初起止同日导致行情页缩成单日）
 * - 季频 `2025-Q2` → `2025-06-30`
 * - 年频 `2025` / `FY2025` → `2025-12-31`
 */
export function periodEndIsoFromTimeLabel(label: string | null): string | null {
  if (!label?.trim()) return null;
  const s = label.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) {
    const end = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
    return end.toISOString().slice(0, 10);
  }
  const q = /^(?:FY)?(\d{4})[-/\s]?Q([1-4])$/i.exec(s);
  if (q) {
    const endMonth = Number(q[2]) * 3;
    const end = new Date(Date.UTC(Number(q[1]), endMonth, 0));
    return end.toISOString().slice(0, 10);
  }
  const y = /^(?:FY)?(\d{4})$/i.exec(s);
  if (y) return `${y[1]}-12-31`;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * 在目标图的类目里，为给定时间标签找到对应下标（跨频率对齐）：
 * 优先精确匹配；否则优先选「包含该时间的周期」（≤ target 的最近类目）；
 * 若 target 早于全部类目，则回退到时间上最接近的类目。
 */
export function indexForTimeLabel(cats: string[], label: string | null): number {
  if (!label || cats.length === 0) return -1;
  const exact = cats.findIndex((x) => x === label);
  if (exact >= 0) return exact;
  const target = timeLabelToMs(label);
  if (!Number.isFinite(target)) return -1;
  let floorIdx = -1;
  let floorDelta = Number.POSITIVE_INFINITY;
  let nearestIdx = -1;
  let nearestDelta = Number.POSITIVE_INFINITY;
  for (let i = 0; i < cats.length; i++) {
    const t = timeLabelToMs(cats[i] ?? "");
    if (!Number.isFinite(t)) continue;
    const abs = Math.abs(t - target);
    if (abs < nearestDelta) {
      nearestDelta = abs;
      nearestIdx = i;
    }
    if (t <= target) {
      const d = target - t;
      if (d < floorDelta) {
        floorDelta = d;
        floorIdx = i;
      }
    }
  }
  return floorIdx >= 0 ? floorIdx : nearestIdx;
}

/** 将百分比范围夹到 [0, 100] 且确保跨度 ≥ minSpanPct（靠右端时向左回退，不会压成 0%） */
export function clampSyncRangePct(
  start: number,
  end: number,
  minSpanPct = 1,
): { start: number; end: number } {
  const safeMin = Math.max(0, Math.min(100, minSpanPct));
  const rawS = Math.max(0, Math.min(100, start));
  const rawE = Math.max(0, Math.min(100, end));
  let s = Math.min(rawS, rawE);
  let e = Math.max(rawS, rawE);
  if (e - s < safeMin) {
    e = Math.min(100, s + safeMin);
    if (e - s < safeMin) {
      s = Math.max(0, e - safeMin);
    }
  }
  return { start: s, end: e };
}

const PCT_INDEX_EPSILON = 1e-6;

/**
 * 宏观图解析远端 visible-range 到本地 0–100 百分比。
 * - 若起止日期落在宏观图同一个周期内（如日线缩到 2 周而宏观图是月/季频），
 *   围绕该周期展开最小可读窗口（前后各 1 期），绝不回退到 0–100% 全历史。
 * - 若跨页消息（startPct/endPct 为 null）与本图完全无时间交集，返回 null 忽略。
 */
export function resolveMacroRemoteRangePct(
  categories: string[],
  remote: {
    startPct: number | null;
    endPct: number | null;
    fromLabel: string | null;
    toLabel: string | null;
  },
  minSpanPct = 1,
): { start: number; end: number } | null {
  const len = categories.length;
  if (len < 2) return null;

  const isCrossPage = remote.startPct == null || remote.endPct == null;

  if (remote.fromLabel && remote.toLabel) {
    if (isCrossPage) {
      const fromMs = timeLabelToMs(remote.fromLabel);
      const toMs = timeLabelToMs(remote.toLabel);
      const firstMs = timeLabelToMs(categories[0]!);
      const lastMs = timeLabelToMs(categories[len - 1]!);
      if (
        Number.isFinite(fromMs) &&
        Number.isFinite(toMs) &&
        Number.isFinite(firstMs) &&
        Number.isFinite(lastMs)
      ) {
        const reqFrom = Math.min(fromMs, toMs);
        const reqTo = Math.max(fromMs, toMs);
        if (reqTo < firstMs || reqFrom > lastMs) {
          return null;
        }
      }
    }

    const fromIdx = indexForTimeLabel(categories, remote.fromLabel);
    const toIdx = indexForTimeLabel(categories, remote.toLabel);
    if (fromIdx >= 0 && toIdx >= 0) {
      let lo = Math.min(fromIdx, toIdx);
      let hi = Math.max(fromIdx, toIdx);
      if (lo === hi) {
        lo = Math.max(0, lo - 1);
        hi = Math.min(len - 1, hi + 1);
      }
      const rawStart = ((lo + PCT_INDEX_EPSILON) / len) * 100;
      const rawEnd = ((hi + 1 - PCT_INDEX_EPSILON) / len) * 100;
      return clampSyncRangePct(rawStart, rawEnd, minSpanPct);
    }
  }

  if (remote.startPct != null && remote.endPct != null) {
    return clampSyncRangePct(remote.startPct, remote.endPct, minSpanPct);
  }
  return null;
}

export type KlineRemoteRangeDecision =
  | { action: "ignore" }
  | { action: "need-history"; range: { from: number; to: number } | null }
  | { action: "apply"; range: { from: number; to: number } };

/**
 * 行情页应用远端可见时间区间前的边界保护：
 * - 拒绝单点（from >= to）或完全落在休市间隙导致映射到同一根柱子的区间；
 * - 若目标起点早于当前已加载的最早柱且仍有更早历史，先返回 `need-history` 触发追补，
 *   避免 Lightweight Charts 把越界日期钳成最左端 1~几根 K 线（短短几天）；
 * - 若目标完全无交集（已无更早历史且整段早于首柱，或整段晚于末柱），忽略而不压扁画面；
 * - 若因已到历史尽头/最新端而被边界截断，至少保留 `minClampedBars` 根可见柱。
 */
export function resolveKlineRemoteVisibleRange(params: {
  sortedTimes: number[];
  from: number;
  to: number;
  historyExhausted: boolean;
  minClampedBars?: number;
}): KlineRemoteRangeDecision {
  const { sortedTimes, from, to, historyExhausted, minClampedBars = 10 } = params;
  const len = sortedTimes.length;
  if (len < 2) return { action: "ignore" };
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { action: "ignore" };

  const reqFrom = Math.min(from, to);
  const reqTo = Math.max(from, to);
  if (reqFrom >= reqTo) return { action: "ignore" };

  const oldest = sortedTimes[0]!;
  const newest = sortedTimes[len - 1]!;
  const minBars = Math.min(len, Math.max(2, Math.floor(minClampedBars)));

  if (reqFrom < oldest) {
    if (!historyExhausted) {
      if (reqTo <= oldest) {
        return { action: "need-history", range: null };
      }
      const toIdx = floorBarIndexForTime(sortedTimes, reqTo);
      if (toIdx + 1 < minBars) {
        return { action: "need-history", range: null };
      }
      return {
        action: "need-history",
        range: { from: oldest, to: sortedTimes[toIdx]! },
      };
    }
    if (reqTo <= oldest) {
      return { action: "ignore" };
    }
    const toIdx = Math.min(len - 1, Math.max(minBars - 1, floorBarIndexForTime(sortedTimes, reqTo)));
    return {
      action: "apply",
      range: { from: oldest, to: sortedTimes[toIdx]! },
    };
  }

  if (reqTo > newest) {
    if (reqFrom >= newest) {
      return { action: "ignore" };
    }
    const rawFromIdx = floorBarIndexForTime(sortedTimes, reqFrom);
    const fromIdx = Math.max(0, Math.min(rawFromIdx, len - minBars));
    return {
      action: "apply",
      range: { from: sortedTimes[fromIdx]!, to: newest },
    };
  }

  const lIdx = lowerBoundBarIndex(sortedTimes, reqFrom);
  const rIdx = lowerBoundBarIndex(sortedTimes, reqTo);
  if (lIdx < 0 || rIdx <= lIdx) {
    return { action: "ignore" };
  }
  return { action: "apply", range: { from: reqFrom, to: reqTo } };
}
