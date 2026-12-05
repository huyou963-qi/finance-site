export const PUBLIC_WEEKLY_SAMPLE_DATE = "2026-11-13";
export const PUBLIC_ARTICLE_SAMPLE = "brent-wti-divergence-gekkotech-data-oct-2026";

/** Pick complete takeaways from the opening summary, without sending the report body. */
export function weeklyTakeaways(markdown: string, summary: string): string[] {
  const opening = markdown.match(/^#{1,3}\s+[^\n]*(?:核心结论|核心观点|摘要|本周要点|执行摘要|Summary|Takeaways)[^\n]*\n([\s\S]*?)(?=^#{1,6}\s|$(?![\s\S]))/im)?.[1] ?? "";
  const bullets = Array.from(opening.matchAll(/^\s*(?:[-*+]\s+|\d+[.)、]\s*)(.{1,260})$/gm), match => match[1]!.trim());
  return Array.from(new Set([summary, ...bullets])).filter(Boolean).slice(0, 3);
}

export function weeklyPercentMoves(kpis: { label: string; delta: string }[]) {
  return kpis.flatMap(kpi => {
    const delta = kpi.delta.trim().replace(/[−－]/g, "-");
    const value = /^[+-]?\d+(?:\.\d+)?%$/.test(delta) ? Number(delta.slice(0, -1)) : NaN;
    return Number.isFinite(value) ? [{ ...kpi, value }] : [];
  }).slice(0, 6);
}

export const PUBLIC_RESEARCH_CHART_ID = "builtin-us-oil-diesel-monitor:0";
export const PUBLIC_RESEARCH_CHART_PATH = `/articles/charts/${encodeURIComponent(PUBLIC_RESEARCH_CHART_ID)}`;
