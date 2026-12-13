/** Each current constituent is mandatory. Extra capacity rotates by last check, even without market caps. */
export function dailyPriceUniverse(
  mandatory: readonly string[], oldestFirst: readonly string[], ranked: readonly string[], extraLimit: number,
): string[] {
  const symbols = new Set(mandatory.map(s => s.trim().toUpperCase()).filter(Boolean));
  const max = symbols.size + extraLimit;
  for (let i = 0; i < Math.max(oldestFirst.length, ranked.length); i++) {
    for (const candidate of [oldestFirst[i], ranked[i]]) {
      if (symbols.size >= max) return [...symbols];
      if (candidate?.trim()) symbols.add(candidate.trim().toUpperCase());
    }
  }
  return [...symbols];
}

export function validEquityQuote(b: import("./yahooChart").YahooBar): boolean {
  return b.low != null && b.open != null && b.high != null &&
    [b.low, b.high, b.open, b.close, b.adjClose].every(n => Number.isFinite(n) && n > 0) &&
    b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close) &&
    (b.volume == null || (Number.isFinite(b.volume) && b.volume >= 0));
}
