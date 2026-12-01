import { MACRO_MAX_SERIES, serializeUnifiedKeys } from "@/lib/data/macroCatalog";

const COUNTRY_ZH_BY_CODE: Record<string, string> = {
  CN: "中国",
  US: "美国",
  JP: "日本",
  DE: "德国",
  GB: "英国",
  FR: "法国",
  IN: "印度",
  BR: "巴西",
  KR: "韩国",
  RU: "俄罗斯",
  IT: "意大利",
  CA: "加拿大",
  AU: "澳大利亚",
  ES: "西班牙",
  MX: "墨西哥",
};

export function parseDateLabelToUtcMs(label: string): number | null {
  if (/^\d{4}$/.test(label)) return Date.UTC(Number(label), 0, 1);
  if (/^\d{4}-\d{2}$/.test(label)) {
    const y = Number(label.slice(0, 4));
    const m = Number(label.slice(5, 7)) - 1;
    return Date.UTC(y, m, 1);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    const y = Number(label.slice(0, 4));
    const m = Number(label.slice(5, 7)) - 1;
    const d = Number(label.slice(8, 10));
    return Date.UTC(y, m, d);
  }
  return null;
}

export function inferFrequencyFromLabels(labels: string[]): "日" | "周" | "月" | "季度" | "年" {
  if (labels.length < 2) return "月";
  const stamps = labels
    .map(parseDateLabelToUtcMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (stamps.length < 2) return "月";
  const days: number[] = [];
  for (let i = 1; i < stamps.length; i++) {
    days.push((stamps[i] - stamps[i - 1]) / 86_400_000);
  }
  if (days.length === 0) return "月";
  const median = days[Math.floor(days.length / 2)];
  if (median <= 2) return "日";
  if (median <= 10) return "周";
  if (median <= 45) return "月";
  if (median <= 135) return "季度";
  return "年";
}

/**
 * MacroSection 提取查询构造（与 `macroCatalog.buildExtractQueryFromKeys` 语义不同：
 * 允许名单未命中时退回带前缀的 raw keys）。
 */
export function buildMacroSectionExtractQuery(
  keys: string[],
  allowlist: Set<string> | null,
): string {
  const fromAllowlist = serializeUnifiedKeys(new Set(keys), allowlist);
  if (fromAllowlist) return fromAllowlist;
  const prefixed = [
    ...new Set(
      keys
        .map((k) => k.trim())
        .filter((k) => /^(fred:|wb:|mds:)/.test(k)),
    ),
  ].slice(0, MACRO_MAX_SERIES);
  return prefixed.join(",");
}

export function seriesRange(categories: string[], values: (number | null)[]): string {
  let first = -1;
  let last = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0 || last < 0) return "-";
  const start = categories[first] ?? "-";
  const end = categories[last] ?? "-";
  return `${start} ~ ${end}`;
}

export function fmtIsoDate(input: string | null | undefined): string {
  if (!input) return "-";
  const t = Date.parse(input);
  if (!Number.isFinite(t)) return input.slice(0, 10);
  return new Date(t).toLocaleDateString("zh-CN");
}

export function countryNameByCode(code: string | null | undefined): string {
  if (!code) return "-";
  const normalized = code.trim().toUpperCase();
  return COUNTRY_ZH_BY_CODE[normalized] ?? normalized;
}

export function mdsRangeTextFromMetadata(meta: Record<string, unknown>): string {
  const tr = meta.timeRange;
  if (tr && typeof tr === "object" && !Array.isArray(tr)) {
    const start = typeof (tr as { start?: unknown }).start === "string" ? (tr as { start: string }).start : "";
    const end = typeof (tr as { end?: unknown }).end === "string" ? (tr as { end: string }).end : "";
    if (start || end) return `${start || "-"} ~ ${end || "-"}`;
  }
  return "-";
}
