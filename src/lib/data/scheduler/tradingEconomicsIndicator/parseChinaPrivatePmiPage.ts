/**
 * 解析 TE 中国民间 PMI 页（制造业 / 服务业 / 综合；Caixin/RatingDog 冠名）。
 *
 * 页面结构（2026-09/11 实测）：
 * - `hasCalendar = false`，无 `#calendar` 发布日程表；
 * - 最新值只出现在 `id="description"` 叙述段，如
 *   "The RatingDog China General Services PMI declined to 50.8 in October 2026 ..."；
 * - 观测月直接带年份（"October 2026"）。
 *
 * 脆弱点：依赖叙述句式（动词 + to/at + 数值 + in + 月份年份）。TE 改版换措辞
 * 时应 throw 而非静默取错值。
 */
export type TeChinaPrivatePmiPoint = {
  value: number;
  referenceText: string;
  obsDate: Date;
};

export type TeChinaPrivatePmiParsedPage = {
  headline: TeChinaPrivatePmiPoint;
  fetchedAt: string;
};

const MONTH_ABBR: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const TO_VERBS =
  "increased|decreased|rose|fell|climbed|dropped|slipped|edged up|edged down|inched up|inched down|jumped|surged|eased|declined|expanded|contracted";
const AT_VERBS =
  "remained unchanged|was unchanged|held steady|stayed unchanged|came in|stood";

function stripTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function referenceTextToObsDate(referenceText: string): Date | null {
  const m = /^([A-Za-z]{3,9})\s+(\d{4})$/.exec(referenceText.trim());
  if (!m) return null;
  const mon = MONTH_ABBR[m[1]!.slice(0, 3).toLowerCase()];
  if (mon == null) return null;
  return new Date(Date.UTC(Number(m[2]), mon, 1));
}

function extractDescriptionText(html: string): string | null {
  const m = /id="description"[^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  return m ? stripTags(m[1] ?? "") : null;
}

/**
 * @param seriesMatch 紧跟在 “China ” 之后的标签正则片段，如
 *   `(?:General )?Manufacturing PMI` / `General Services PMI`。
 */
function matchHeadline(
  text: string,
  seriesMatch: string,
): TeChinaPrivatePmiPoint | null {
  const label = `China(?:['’]s (?:RatingDog|Caixin))? ${seriesMatch}`;
  const toRe = new RegExp(
    `${label} (?:${TO_VERBS}) to ([\\d.]+) in ([A-Za-z]+ \\d{4})`,
    "i",
  );
  const atRe = new RegExp(
    `${label} (?:${AT_VERBS}) at ([\\d.]+) in ([A-Za-z]+ \\d{4})`,
    "i",
  );

  const m = toRe.exec(text) ?? atRe.exec(text);
  if (!m) return null;

  const value = Number(m[1]);
  const referenceText = m[2]!;
  const obsDate = referenceTextToObsDate(referenceText);
  if (!Number.isFinite(value) || !obsDate) return null;

  return { value, referenceText, obsDate };
}

/** 解析 TE 中国民间 PMI 页；找不到锚点句式时 throw。 */
export function parseTradingEconomicsChinaPrivatePmiPage(
  html: string,
  opts: { seriesMatch: string; contextLabel: string },
): TeChinaPrivatePmiParsedPage {
  const text = extractDescriptionText(html);
  if (!text) {
    throw new Error(
      `TE ${opts.contextLabel} 页缺 #description 叙述段（页面结构可能已变更）`,
    );
  }

  const headline = matchHeadline(text, opts.seriesMatch);
  if (!headline) {
    throw new Error(
      `TE ${opts.contextLabel} 页 #description 叙述句式未匹配（页面措辞可能已变更）：${text.slice(0, 160)}`,
    );
  }

  return { headline, fetchedAt: new Date().toISOString() };
}

export const CHINA_PRIVATE_PMI_SERIES_MATCH = {
  manufacturing: "(?:General )?Manufacturing PMI",
  services: "(?:General )?Services PMI",
  composite: "(?:General )?Composite PMI",
} as const;
