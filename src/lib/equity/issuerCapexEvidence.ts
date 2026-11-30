type CashPurchaseEvidence = {
  cik: number;
  accession: string;
  filed: string;
  currency: string;
  taxonomy: "us-gaap" | "ifrs-full";
  start: string;
  end: string;
  ocf: number;
  capex: number;
};

type AnnualCashLine = [year: number, operatingCashMillions: number, cashPurchasesMillions: number];

function evidence(
  filing: Pick<CashPurchaseEvidence, "cik" | "accession" | "filed" | "currency" | "taxonomy">,
  lines: AnnualCashLine[],
  marchEnd = false,
): CashPurchaseEvidence[] {
  return lines.map(([year, ocf, capex]) => ({
    ...filing,
    start: marchEnd ? `${year - 1}-04-01` : `${year}-01-01`,
    end: marchEnd ? `${year}-03-31` : `${year}-12-31`,
    ocf: ocf * 1_000_000,
    capex: capex * 1_000_000,
  }));
}

export const verifiedIssuerCapex = [
  // Cash purchases of land use rights, property and equipment.
  // https://www.sec.gov/Archives/edgar/data/1577552/000119312526231755/baba-20260331.htm
  ...evidence({ cik: 1577552, accession: "0001193125-26-231755", filed: "2026-05-20", currency: "CNY", taxonomy: "us-gaap" },
    [[2026, 76213, 126063]], true),
  // Toyota: the two cash purchases lines for fixed assets and equipment leased to others.
  // https://www.sec.gov/Archives/edgar/data/1094517/000119312524167462/R6.htm
  ...evidence({ cik: 1094517, accession: "0001193125-24-167462", filed: "2024-06-25", currency: "JPY", taxonomy: "ifrs-full" },
    [[2022, 3722615, 1197266 + 2286893], [2023, 2955076, 1450196 + 1907356], [2024, 4206373, 1846447 + 2867660]], true),
  // https://www.sec.gov/Archives/edgar/data/1094517/000119312525142326/R6.htm
  ...evidence({ cik: 1094517, accession: "0001193125-25-142326", filed: "2025-06-18", currency: "JPY", taxonomy: "ifrs-full" },
    [[2023, 2955076, 1450196 + 1907356], [2024, 4206373, 1846447 + 2867660], [2025, 3696934, 1906811 + 2996920]], true),
  // https://www.sec.gov/Archives/edgar/data/1094517/000119312526264811/R6.htm
  ...evidence({ cik: 1094517, accession: "0001193125-26-264811", filed: "2026-06-10", currency: "JPY", taxonomy: "ifrs-full" },
    [[2024, 4206373, 1846447 + 2867660], [2025, 3696934, 1906811 + 2996920], [2026, 5472920, 2148192 + 2766352]], true),
  // The consolidated cash investing line for purchases of property, equipment and intangible assets.
  // https://www.sec.gov/Archives/edgar/data/863064/000162828026009531/R5.htm
  ...evidence({ cik: 863064, accession: "0001628280-26-009531", filed: "2026-02-19", currency: "USD", taxonomy: "ifrs-full" },
    [[2024, 15599, 9621], [2025, 16832, 12335]]),
  // https://www.sec.gov/Archives/edgar/data/904851/000119312526126363/d95578d20f.htm
  ...evidence({ cik: 904851, accession: "0001193125-26-126363", filed: "2026-03-26", currency: "USD", taxonomy: "ifrs-full" },
    [[2023, 5913, 5673], [2024, 5869, 5392], [2025, 4959, 5077]]),
  // https://www.sec.gov/Archives/edgar/data/924613/000162828026015034/nok-20251231.htm
  ...evidence({ cik: 924613, accession: "0001628280-26-015034", filed: "2026-03-05", currency: "EUR", taxonomy: "ifrs-full" },
    [[2023, 1317, 652], [2024, 2493, 472], [2025, 2071, 606]]),
  // SAP uses the continuing operations cash flows for both amounts.
  // https://www.sec.gov/Archives/edgar/data/1000184/000110465926020058/sap-20251231x20f.htm
  ...evidence({ cik: 1000184, accession: "0001104659-26-020058", filed: "2026-02-26", currency: "EUR", taxonomy: "ifrs-full" },
    [[2024, 5207, 797], [2025, 9156, 739]]),
  // https://www.sec.gov/Archives/edgar/data/1549802/000119312526157870/d53690d20f.htm
  ...evidence({ cik: 1549802, accession: "0001193125-26-157870", filed: "2026-04-16", currency: "CNY", taxonomy: "us-gaap" },
    [[2023, 59521, 4028], [2024, 58095, 5353], [2025, 18991, 7823]]),
];
