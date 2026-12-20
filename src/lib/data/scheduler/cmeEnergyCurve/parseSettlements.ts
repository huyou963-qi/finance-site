import type { ObservationPoint } from "../types";
import type { CmeEnergyCurveSeries } from "./catalog";

export type CmeTradeDateEntry = {
  tradeDateUs: string;
  obsDate: Date;
  status: string;
};

export type CmeSettlementRowRaw = {
  month?: unknown;
  settle?: unknown;
  volume?: unknown;
  openInterest?: unknown;
};

export type CmeSettlementPayloadRaw = {
  tradeDate?: unknown;
  empty?: unknown;
  settlements?: unknown;
};

const MONTHS: Readonly<Record<string, number>> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JLY: 7,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

export function parseCmeUsDate(raw: unknown): Date {
  if (typeof raw !== "string") {
    throw new Error(`CME settlements：tradeDate 不是字符串（${String(raw)}）`);
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (!m) {
    throw new Error(`CME settlements：tradeDate 格式异常（${raw}）`);
  }
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`CME settlements：tradeDate 日期越界（${raw}）`);
  }
  return dt;
}

export function parseCmeDeliveryMonthOrd(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = /^([A-Z]{3})\s+(\d{2})$/.exec(raw.trim().toUpperCase());
  if (!m) return null;
  const mon = MONTHS[m[1]!];
  if (!mon) return null;
  const year = 2000 + Number(m[2]);
  return year * 12 + mon;
}

/**
 * Parse `TradeDate/{productId}` JSON array (`[["12/18/2026","Final"], ...]`).
 * Only returns `Final` dates so intraday preliminary quotes are never written.
 */
export function parseCmeFinalTradeDates(raw: unknown): CmeTradeDateEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error("CME settlements：TradeDate 返回体不是数组");
  }
  const entries: CmeTradeDateEntry[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const tradeDateUs = typeof item[0] === "string" ? item[0].trim() : "";
    const status = typeof item[1] === "string" ? item[1].trim() : "";
    if (!tradeDateUs || status.toLowerCase() !== "final") continue;
    entries.push({
      tradeDateUs,
      obsDate: parseCmeUsDate(tradeDateUs),
      status,
    });
  }
  entries.sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime());
  return entries;
}

export type ParsedCmeSettlementPoint = ObservationPoint & {
  contractMonth: string;
};

/**
 * Extract the N-th ranked delivery-month contract Final Settlement from CME JSON.
 */
export function parseCmeSettlementRank(
  payload: CmeSettlementPayloadRaw,
  series: CmeEnergyCurveSeries,
  expectedTradeDateUs?: string,
): ParsedCmeSettlementPoint {
  if (!payload || typeof payload !== "object") {
    throw new Error(`CME ${series.sourceSeriesKey}：返回体不是 JSON 对象`);
  }
  if (payload.empty === true) {
    throw new Error(`CME ${series.sourceSeriesKey}：返回 empty=true（${expectedTradeDateUs ?? ""}）`);
  }
  const obsDate = parseCmeUsDate(payload.tradeDate);
  if (expectedTradeDateUs) {
    const expected = parseCmeUsDate(expectedTradeDateUs);
    if (expected.getTime() !== obsDate.getTime()) {
      throw new Error(
        `CME ${series.sourceSeriesKey}：返回 tradeDate=${String(payload.tradeDate)} 与请求 ${expectedTradeDateUs} 不一致`,
      );
    }
  }
  if (!Array.isArray(payload.settlements)) {
    throw new Error(`CME ${series.sourceSeriesKey}：缺少 settlements 数组`);
  }

  const contracts: Array<{ month: string; ord: number; settle: number }> = [];
  let prevOrd = -Infinity;
  for (const rawRow of payload.settlements as CmeSettlementRowRaw[]) {
    if (!rawRow || typeof rawRow !== "object") continue;
    const monthStr = typeof rawRow.month === "string" ? rawRow.month.trim() : "";
    if (!monthStr || monthStr.toLowerCase() === "total") continue;
    const ord = parseCmeDeliveryMonthOrd(monthStr);
    if (ord == null) {
      throw new Error(`CME ${series.sourceSeriesKey}：无法识别合约月份 "${monthStr}"`);
    }
    if (ord <= prevOrd) {
      throw new Error(`CME ${series.sourceSeriesKey}：合约月份未严格递增（${monthStr}）`);
    }
    prevOrd = ord;

    const settleRaw = typeof rawRow.settle === "string" ? rawRow.settle.replace(/,/g, "").trim() : String(rawRow.settle ?? "").trim();
    const settle = Number(settleRaw);
    if (!settleRaw || settleRaw === "-" || !Number.isFinite(settle)) {
      throw new Error(`CME ${series.sourceSeriesKey}：${monthStr} 结算价无效（${settleRaw || "empty"}）`);
    }
    contracts.push({ month: monthStr, ord, settle });
    if (contracts.length >= series.contractRank) break;
  }

  if (contracts.length < series.contractRank) {
    throw new Error(
      `CME ${series.sourceSeriesKey}：有效合约数仅 ${contracts.length}，不足以提取第 ${series.contractRank} 顺位`,
    );
  }
  const target = contracts[series.contractRank - 1]!;
  if (target.settle < series.minValue || target.settle > series.maxValue) {
    throw new Error(
      `CME ${series.sourceSeriesKey}：${target.month} 结算价 ${target.settle} 超出 [${series.minValue}, ${series.maxValue}]`,
    );
  }
  return {
    obsDate,
    value: Math.round(target.settle * 100) / 100,
    contractMonth: target.month,
  };
}
