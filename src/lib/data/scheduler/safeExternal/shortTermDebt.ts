/**
 * SAFE full-coverage external debt: contractual short-term totals by sector.
 *
 * The official workbook has no national “短期” total row under 外债总额头寸—
 * only sector headings (广义政府 / 中央银行 / 其他接受存款公司 / 其他部门).
 * Intercompany direct-investment debt is not maturity-classified.
 *
 * Guidotti-style coverage therefore sums these four official sector short-term
 * stocks in the template layer (derivedCalcs), and does not invent a stored
 * aggregate series.
 */
export const SAFE_SECTOR_SHORT_TERM_DEBT_CODES = [
  "safe_cn_debt_7f01acb97a82", // 广义政府/短期
  "safe_cn_debt_1cc6001b69da", // 中央银行/短期
  "safe_cn_debt_fc6615d9be78", // 其他接受存款公司/短期
  "safe_cn_debt_57e6e13f8a84", // 其他部门/短期
] as const;

export const SAFE_SECTOR_SHORT_TERM_DEBT_KEYS = SAFE_SECTOR_SHORT_TERM_DEBT_CODES.map(
  (code) => `mds:${code}` as const,
);
