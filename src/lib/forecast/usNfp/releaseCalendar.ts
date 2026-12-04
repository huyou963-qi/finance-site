import { civilTimeInZoneToUtc } from "@/lib/data/scheduler/civilTime";

export const NFP_CALENDAR_URL = "https://www.bls.gov/schedule/news_release/empsit.htm";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function tableCells(html: string) {
  return [...html.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) =>
    cell[1]!.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ").trim(),
  );
}

/** The BLS table explicitly names the reference month, including delayed releases. */
export function parseNfpReleaseCalendar(html: string) {
  const releases = new Map<string, Date>();
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = tableCells(row[1]!);
    const reference = /^([A-Z][a-z]+)\.? (\d{4})$/.exec(cells[0] ?? "");
    const release = /^(?:[A-Za-z]+,? )?([A-Z][a-z]+)\.? (\d{1,2}),? (\d{4})$/.exec(cells[1] ?? "");
    const time = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(cells[2] ?? "");
    if (!reference || !release || !time) continue;
    const referenceMonth = MONTHS.indexOf(reference[1]!.slice(0, 3)) + 1;
    const releaseMonth = MONTHS.indexOf(release[1]!.slice(0, 3)) + 1;
    if (!referenceMonth || !releaseMonth) continue;
    const month = `${reference[2]}-${String(referenceMonth).padStart(2, "0")}-01`;
    const releaseAt = civilTimeInZoneToUtc(
      Number(release[3]), releaseMonth, Number(release[2]), Number(time[1]) % 12 + (time[3]!.toUpperCase() === "PM" ? 12 : 0),
      Number(time[2]), "America/New_York",
    );
    if (releaseAt <= new Date(month)) continue;
    const prior = releases.get(month);
    if (prior && +prior !== +releaseAt) throw new Error(`BLS calendar has conflicting dates for ${month}`);
    releases.set(month, releaseAt);
  }
  if (!releases.size) throw new Error("BLS calendar did not contain any Employment Situation releases");
  return releases;
}

export const NFP_ACTUAL_URL = "https://www.bls.gov/news.release/empsit.b.htm";

/** Summary Table B, only when both the headline column and published date match. */
export function parseNfpActual(html: string, month: string, releaseAt: Date): number | null {
  const plain = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const published = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "2-digit",
    timeZone: "America/New_York" }).format(releaseAt);
  const modified = /Last Modified Date:\s*([A-Za-z]+) (\d{1,2}), (\d{4})/i.exec(plain);
  if (!modified || Date.parse(`${modified[1]} ${modified[2]}, ${modified[3]}`) !== Date.parse(published)) return null;
  const year = month.slice(0, 4);
  const label = MONTHS[Number(month.slice(5, 7)) - 1];
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => tableCells(row[1]!));
    const header = rows.find((row) => row[0] === "Category");
    if (!header || !new RegExp(`^${label}[a-z]*\\.? ${year}(?:\\b|$)`, "i").test(header.at(-1) ?? "")) continue;
    const data = rows.find((row) => row[0]?.toLowerCase() === "total nonfarm");
    const raw = data?.at(-1)?.replaceAll(",", "").replace(/&minus;|[−–]/g, "-");
    if (raw && /^[+-]?\d+$/.test(raw)) return Number(raw);
  }
  return null;
}
