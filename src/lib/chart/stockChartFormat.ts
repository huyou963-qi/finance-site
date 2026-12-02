import { isBusinessDay, type Time } from "lightweight-charts";
import { formatCompactNumber } from "@/lib/i18n/format";

/**
 * 将 lightweight-charts 横轴 `Time`（UTCTimestamp / BusinessDay / ISO 串）统一为 Unix 秒。
 * 日/周 K 的 `getVisibleRange().from` 常为 BusinessDay，若用 `typeof === "number"` 判断会永远为 false，导致向左预取历史从不触发。
 */
export function horzTimeToUnixSec(t: Time): number | null {
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (typeof t === "string") {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (isBusinessDay(t)) {
    return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
  }
  return null;
}

/** 十字光标 / 时间轴统一日期：YYYY/MM/DD（UTC 日历日） */
export function formatYyyyMmDdUtc(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

export function formatBarTimeLabel(t: Time, intervalRaw: string, intradayOffsetSec = 0): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return String(t);
  const iv = intervalRaw;
  if (iv === "15m" || iv === "1h" || iv === "4h") {
    const localSec = sec + intradayOffsetSec;
    const d = new Date(localSec * 1000);
    const h = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${formatYyyyMmDdUtc(localSec)} ${h}:${mi}`;
  }
  return formatYyyyMmDdUtc(sec);
}

export function chartTimeFormatter(t: Time): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return "";
  return formatYyyyMmDdUtc(sec);
}

export function fmtPriceCompact(x: number): string {
  if (!Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  if (a >= 1000) return x.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (a >= 1) return x.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  return x.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

export function fmtVolumeZh(v: number, locale: string): string {
  if (!Number.isFinite(v) || v < 0) return "—";
  if (locale === "en") return formatCompactNumber(v, "en", 2);
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(2)} 万`;
  return v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}
