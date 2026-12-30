import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractQuarterlyFundamentals } from "./secFundamentals";
import { quarterProblem } from "./secQuarterIntegrity";
import { extractRawXbrlSupplements, type RawXbrlStatementFact } from "./secXbrlRawSupplement";
import { parseSecPeriodicInstance, supplementSecPeriodicFiling } from "./secFilingFacts";

const SHA = "a".repeat(64);
const SRC = "https://www.sec.gov/files/dera/data/financial-statement-data-sets/2026q3.zip";

const rawFact = (partial: Partial<RawXbrlStatementFact> & Pick<RawXbrlStatementFact, "stmt" | "tag" | "label" | "unit" | "end" | "val">): RawXbrlStatementFact => ({
  cik: 1000010,
  accn: "0001000010-26-000001",
  filed: "2026-05-01",
  form: "10-Q",
  taxonomy: "0001000010-26-000001",
  segments: "",
  source: SRC,
  sha256: SHA,
  sourceType: "sec-dera",
  ...partial,
});

describe("secXbrlRawSupplement (Wave 4 raw XBRL)", () => {
  it("extracts custom CF D&A, custom CF CapEx (rejecting accrued/non-cash), custom BS debt, 2-bucket AES/AIG debt, and custom IS revenue", () => {
    const raw: RawXbrlStatementFact[] = [
      // MSFT/CSCO/MAR style custom D&A
      rawFact({ stmt: "CF", tag: "DepreciationAmortizationAndOther", label: "Depreciation, amortization, and other", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 500_000_000 }),
      // AVGO style custom amortization
      rawFact({ stmt: "CF", tag: "AmortizationOfIntangibleAndRightOfUseAssets", label: "Amortization of intangible and right-of-use assets", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 300_000_000 }),
      // Clean custom CapEx
      rawFact({ stmt: "CF", tag: "CapitalExpendituresCustom", label: "Capital expenditures", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 200_000_000 }),
      // Must be rejected: accrued/non-cash CapEx
      rawFact({ stmt: "CF", tag: "AccruedCapexCustom", label: "Purchases of property and equipment included in accounts payable", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 999_000_000 }),
      // AES style 2-bucket Recourse + Nonrecourse long-term debt
      rawFact({ stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-Term Debt", segments: "RecourseStatus=Recourse;", unit: "USD", end: "2026-03-31", val: 5_000_000_000 }),
      rawFact({ stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-Term Debt", segments: "RecourseStatus=Nonrecourse;", unit: "USD", end: "2026-03-31", val: 22_000_000_000 }),
      // AIG style 2-bucket ConsolidatedEntityExcludingVariableInterestEntitiesVIE + VIE
      rawFact({ accn: "0001000010-26-000002", filed: "2026-08-01", stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-term debt", segments: "ConsolidatedEntities=ConsolidatedEntityExcludingVariableInterestEntitiesVIE;", unit: "USD", end: "2026-06-30", val: 9_000_000_000 }),
      rawFact({ accn: "0001000010-26-000002", filed: "2026-08-01", stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-term debt", segments: "ConsolidatedEntities=VariableInterestEntityPrimaryBeneficiary;", unit: "USD", end: "2026-06-30", val: 155_000_000 }),
      // Custom IS revenue
      rawFact({ stmt: "IS", tag: "TotalOperatingRevenuesCustom", label: "Total operating revenues", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 4_000_000_000 }),
    ];
    const sup = extractRawXbrlSupplements({ cik: 1000010, rawXbrlSupplement: raw });
    assert.equal(sup.depreciationAmortization[0]?.val, 500_000_000);
    assert.equal(sup.amortizationCustom[0]?.val, 300_000_000);
    assert.equal(sup.capex.length, 1);
    assert.equal(sup.capex[0]?.val, 200_000_000);
    assert.equal(sup.longTermDebt.find((p) => p.end === "2026-03-31")?.val, 27_000_000_000);
    assert.equal(sup.longTermDebt.find((p) => p.end === "2026-06-30")?.val, 9_155_000_000);
    assert.equal(sup.revenue[0]?.val, 4_000_000_000);
  });

  it("handles BRK-B EquivalentClassB, META EquityComponents/ClassA+B sum, and Up-C CVNA ClassA selection without double counting", () => {
    const d = (start: string, end: string, val: number) => ({
      start, end, val, form: "10-Q", filed: "2026-05-01", accn: "0001000010-26-000001",
    });
    const inst = (end: string, val: number) => ({
      end, val, form: "10-Q", filed: "2026-05-01", accn: "0001000010-26-000001",
    });

    // 1) BRK-B: EquivalentClassA vs EquivalentClassB → symbol="BRK-B" picks EquivalentClassB
    const brkFacts = {
      cik: 1000010,
      facts: {
        "us-gaap": {
          Revenues: { units: { USD: [d("2026-01-01", "2026-03-31", 90_000_000_000)] } },
          NetIncomeLoss: { units: { USD: [d("2026-01-01", "2026-03-31", 25_000_000_000)] } },
          Assets: { units: { USD: [inst("2026-03-31", 1_000_000_000_000)] } },
          Liabilities: { units: { USD: [inst("2026-03-31", 400_000_000_000)] } },
          StockholdersEquity: { units: { USD: [inst("2026-03-31", 600_000_000_000)] } },
        },
      },
      rawXbrlSupplement: [
        rawFact({ stmt: "IS", tag: "EarningsPerShareBasic", taxonomy: "us-gaap/2026", label: "EPS", segments: "ClassOfStock=EquivalentClassA;", unit: "USD/shares", start: "2026-01-01", end: "2026-03-31", val: 17400 }),
        rawFact({ stmt: "IS", tag: "EarningsPerShareBasic", taxonomy: "us-gaap/2026", label: "EPS", segments: "ClassOfStock=EquivalentClassB;", unit: "USD/shares", start: "2026-01-01", end: "2026-03-31", val: 11.6 }),
        rawFact({ stmt: "IS", tag: "WeightedAverageNumberOfSharesOutstandingBasic", taxonomy: "us-gaap/2026", label: "Shares", segments: "ClassOfStock=EquivalentClassA;", unit: "shares", start: "2026-01-01", end: "2026-03-31", val: 1_436_000 }),
        rawFact({ stmt: "IS", tag: "WeightedAverageNumberOfSharesOutstandingBasic", taxonomy: "us-gaap/2026", label: "Shares", segments: "ClassOfStock=EquivalentClassB;", unit: "shares", start: "2026-01-01", end: "2026-03-31", val: 2_155_000_000 }),
      ],
    };
    const brkRows = extractQuarterlyFundamentals(brkFacts, { maxQuarters: 4, symbol: "BRK-B" });
    assert.equal(brkRows[0]!.eps, 11.6);
    assert.equal(brkRows[0]!.lines?.sharesBasic, 2_155_000_000);

    // 2) Up-C (CVNA): ClassA=719M, ClassB=381M (voting-only), diluted=718M → Sum (1100M, 1.53x) rejected by cross-check, falls back to ClassA (719M)!
    const upcFacts = {
      cik: 1000010,
      facts: {
        "us-gaap": {
          Revenues: { units: { USD: [d("2026-01-01", "2026-03-31", 4_000_000_000)] } },
          NetIncomeLoss: { units: { USD: [d("2026-01-01", "2026-03-31", 200_000_000)] } },
          LongTermNotesAndLoans: { units: { USD: [inst("2026-03-31", 117_000_000_000)] } }, // ORCL standard tag
          Assets: { units: { USD: [inst("2026-03-31", 200_000_000_000)] } },
          Liabilities: { units: { USD: [inst("2026-03-31", 150_000_000_000)] } },
          StockholdersEquity: { units: { USD: [inst("2026-03-31", 50_000_000_000)] } },
        },
      },
      rawXbrlSupplement: [
        rawFact({ stmt: "IS", tag: "EarningsPerShareDiluted", taxonomy: "us-gaap/2026", label: "Diluted EPS", segments: "ClassOfStock=CommonClassA;", unit: "USD/shares", start: "2026-01-01", end: "2026-03-31", val: 0.28 }),
        rawFact({ stmt: "IS", tag: "WeightedAverageNumberOfDilutedSharesOutstanding", taxonomy: "us-gaap/2026", label: "Diluted shares", segments: "ClassOfStock=CommonClassA;", unit: "shares", start: "2026-01-01", end: "2026-03-31", val: 718_000_000 }),
        rawFact({ stmt: "EQ", tag: "CommonStockSharesOutstanding", taxonomy: "us-gaap/2026", label: "Shares", segments: "ClassOfStock=CommonClassA;", unit: "shares", end: "2026-03-31", val: 719_000_000 }),
        rawFact({ stmt: "EQ", tag: "CommonStockSharesOutstanding", taxonomy: "us-gaap/2026", label: "Shares", segments: "ClassOfStock=CommonClassB;", unit: "shares", end: "2026-03-31", val: 381_000_000 }),
      ],
    };
    const upcRows = extractQuarterlyFundamentals(upcFacts, { maxQuarters: 4, symbol: "CVNA" });
    assert.equal(upcRows[0]!.eps, 0.28);
    assert.equal(upcRows[0]!.sharesAnomaly, null);
    assert.equal(upcRows[0]!.sharesOutstanding, 719_000_000);
    assert.equal(upcRows[0]!.longTermDebt, 117_000_000_000);
  });

  it("live XBRL instance parser extracts shares, USD/shares, single-axis ClassOfStock/RecourseStatus, and primary IS/BS/CF custom labels", async () => {
    const filing = { accession: "0001000010-26-000001", form: "10-Q", filedAt: "2026-05-01", primaryDocument: "q1.htm" };
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<xbrli:xbrl
  xmlns:xbrli="http://www.xbrl.org/2003/instance"
  xmlns:xbrldi="http://xbrl.org/2006/xbrldi"
  xmlns:iso4217="http://www.xbrl.org/2003/iso4217"
  xmlns:us-gaap="http://fasb.org/us-gaap/2026"
  xmlns:dei="http://xbrl.sec.gov/dei/2026"
  xmlns:acme="https://acme.example/2026">
  <xbrli:context id="c_dur">
    <xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0001000010</xbrli:identifier></xbrli:entity>
    <xbrli:period><xbrli:startDate>2026-01-01</xbrli:startDate><xbrli:endDate>2026-03-31</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <xbrli:context id="c_classA">
    <xbrli:entity>
      <xbrli:identifier scheme="http://www.sec.gov/CIK">0001000010</xbrli:identifier>
      <xbrli:segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClassAMember</xbrldi:explicitMember></xbrli:segment>
    </xbrli:entity>
    <xbrli:period><xbrli:startDate>2026-01-01</xbrli:startDate><xbrli:endDate>2026-03-31</xbrli:endDate></xbrli:period>
  </xbrli:context>
  <xbrli:context id="c_inst_rec">
    <xbrli:entity>
      <xbrli:identifier scheme="http://www.sec.gov/CIK">0001000010</xbrli:identifier>
      <xbrli:segment><xbrldi:explicitMember dimension="us-gaap:RecourseStatusAxis">us-gaap:RecourseMember</xbrldi:explicitMember></xbrli:segment>
    </xbrli:entity>
    <xbrli:period><xbrli:instant>2026-03-31</xbrli:instant></xbrli:period>
  </xbrli:context>
  <xbrli:context id="c_inst_nonrec">
    <xbrli:entity>
      <xbrli:identifier scheme="http://www.sec.gov/CIK">0001000010</xbrli:identifier>
      <xbrli:segment><xbrldi:explicitMember dimension="us-gaap:RecourseStatusAxis">us-gaap:NonrecourseMember</xbrldi:explicitMember></xbrli:segment>
    </xbrli:entity>
    <xbrli:period><xbrli:instant>2026-03-31</xbrli:instant></xbrli:period>
  </xbrli:context>
  <xbrli:unit id="usd"><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unit>
  <xbrli:unit id="sh"><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unit>
  <xbrli:unit id="eps"><xbrli:divide><xbrli:unitNumerator><xbrli:measure>iso4217:USD</xbrli:measure></xbrli:unitNumerator><xbrli:unitDenominator><xbrli:measure>xbrli:shares</xbrli:measure></xbrli:unitDenominator></xbrli:divide></xbrli:unit>
  <us-gaap:Revenues contextRef="c_dur" unitRef="usd" decimals="-6">1000000000</us-gaap:Revenues>
  <us-gaap:NetIncomeLoss contextRef="c_dur" unitRef="usd" decimals="-6">150000000</us-gaap:NetIncomeLoss>
  <acme:DepreciationAmortizationAndOther contextRef="c_dur" unitRef="usd" decimals="-6">80000000</acme:DepreciationAmortizationAndOther>
  <us-gaap:EarningsPerShareDiluted contextRef="c_classA" unitRef="eps" decimals="2">1.50</us-gaap:EarningsPerShareDiluted>
  <us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding contextRef="c_classA" unitRef="sh" decimals="0">100000000</us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding>
  <us-gaap:LongTermDebt contextRef="c_inst_rec" unitRef="usd" decimals="-6">200000000</us-gaap:LongTermDebt>
  <us-gaap:LongTermDebt contextRef="c_inst_nonrec" unitRef="usd" decimals="-6">800000000</us-gaap:LongTermDebt>
</xbrli:xbrl>`;
    const parsed = parseSecPeriodicInstance(xml, filing, 1000010);
    assert.equal(parsed.concepts.get("acme:DepreciationAmortizationAndOther")?.points[0]?.val, 80_000_000);
    assert.equal(parsed.extendedFacts.length, 4);

    const summary = `<FilingSummary><MyReports>
      <Report><MenuCategory>Statements</MenuCategory><ShortName>Consolidated Statements of Operations</ShortName><Role>http://acme.example/role/IS</Role></Report>
      <Report><MenuCategory>Statements</MenuCategory><ShortName>Consolidated Balance Sheets</ShortName><Role>http://acme.example/role/BS</Role></Report>
      <Report><MenuCategory>Statements</MenuCategory><ShortName>Consolidated Statements of Cash Flows</ShortName><Role>http://acme.example/role/CF</Role></Report>
    </MyReports></FilingSummary>`;
    const pre = `<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink">
      <link:presentationLink xlink:type="extended" xlink:role="http://acme.example/role/IS">
        <link:loc xlink:type="locator" xlink:href="x.xsd#us-gaap_EarningsPerShareDiluted" xlink:label="l_eps"/>
        <link:loc xlink:type="locator" xlink:href="x.xsd#us-gaap_WeightedAverageNumberOfDilutedSharesOutstanding" xlink:label="l_sh"/>
        <link:presentationArc xlink:type="arc" xlink:from="root" xlink:to="l_eps"/>
        <link:presentationArc xlink:type="arc" xlink:from="root" xlink:to="l_sh"/>
      </link:presentationLink>
      <link:presentationLink xlink:type="extended" xlink:role="http://acme.example/role/BS">
        <link:loc xlink:type="locator" xlink:href="x.xsd#us-gaap_LongTermDebt" xlink:label="l_debt"/>
        <link:presentationArc xlink:type="arc" xlink:from="root" xlink:to="l_debt"/>
      </link:presentationLink>
      <link:presentationLink xlink:type="extended" xlink:role="http://acme.example/role/CF">
        <link:loc xlink:type="locator" xlink:href="x.xsd#acme_DepreciationAmortizationAndOther" xlink:label="l_da"/>
        <link:presentationArc xlink:type="arc" xlink:from="root" xlink:to="l_da"/>
      </link:presentationLink>
    </link:linkbase>`;
    const lab = `<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink">
      <link:labelLink xlink:type="extended">
        <link:loc xlink:type="locator" xlink:href="x.xsd#acme_DepreciationAmortizationAndOther" xlink:label="l_da"/>
        <link:label xlink:type="resource" xlink:label="r_da" xlink:role="http://www.xbrl.org/2003/role/label" xml:lang="en-US">Depreciation, amortization, and other</link:label>
        <link:labelArc xlink:type="arc" xlink:from="l_da" xlink:to="r_da"/>
      </link:labelLink>
    </link:linkbase>`;
    const transport = {
      json: async <T>() =>
        ({
          directory: {
            item: [
              { name: "q1_htm.xml", size: xml.length },
              { name: "q1_pre.xml", size: pre.length },
              { name: "q1_lab.xml", size: lab.length },
              { name: "FilingSummary.xml", size: summary.length },
            ],
          },
        }) as T,
      text: async (url: string) =>
        url.endsWith("_htm.xml") ? xml : url.endsWith("_pre.xml") ? pre : url.endsWith("_lab.xml") ? lab : summary,
    };
    const enriched = await supplementSecPeriodicFiling({ cik: 1000010, facts: {} }, 1000010, filing, transport);
    const rows = extractQuarterlyFundamentals(enriched, { maxQuarters: 4, symbol: "ACME" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.eps, 1.5);
    assert.equal(rows[0]!.lines?.sharesDiluted, 100_000_000);
    assert.equal(rows[0]!.lines?.depreciationAmortization, 80_000_000);
    assert.equal(rows[0]!.longTermDebt, 1_000_000_000);
  });

  it("Wave 5: supports benign D&A financing exclusions, BAX/TXT debt, CP cover-page multi-class shares, GOOGL immaterial-amort D&A, CTVA disc-ops EPS, epsBasic fallback, and BDC operating revenue", () => {
    const raw: RawXbrlStatementFact[] = [
      rawFact({ stmt: "CF", tag: "DepreciationDepletionAndAmortizationExcludingAmortizationOfFinancingCosts", label: "Depreciation, depletion and amortization, excluding amortization of financing costs", unit: "USD", start: "2026-01-01", end: "2026-03-31", val: 410_000_000 }),
      rawFact({ stmt: "BS", tag: "LongTermDebtAndLeaseObligationExcludingCurrentMaturities", label: "Long-term debt and lease obligations, excluding current maturities", unit: "USD", end: "2026-03-31", val: 8_500_000_000 }),
      rawFact({ accn: "0001000010-26-000002", filed: "2026-08-01", stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-term debt", segments: "ConsolidatedEntities=ManufacturingGroup;", unit: "USD", end: "2026-06-30", val: 3_100_000_000 }),
      rawFact({ accn: "0001000010-26-000002", filed: "2026-08-01", stmt: "BS", tag: "LongTermDebt", taxonomy: "us-gaap/2026", label: "Long-term debt", segments: "ConsolidatedEntities=FinanceGroup;", unit: "USD", end: "2026-06-30", val: 400_000_000 }),
    ];
    const sup = extractRawXbrlSupplements({ cik: 1000010, rawXbrlSupplement: raw });
    assert.equal(sup.depreciationAmortization[0]?.val, 410_000_000);
    assert.equal(sup.longTermDebt.find((p) => p.end === "2026-03-31")?.val, 8_500_000_000);
    assert.equal(sup.longTermDebt.find((p) => p.end === "2026-06-30")?.val, 3_500_000_000);

    // Cover-page CP multi-class shares (end = 2026-04-24, 24 days after Q1 2026-03-31, same accession)
    // + GOOGL-style immaterial AmortizationOfIntangibleAssets (3% of Depreciation) + CTVA discontinued ops EPS spelling
    const d = (start: string, end: string, val: number, accn = "0001000010-26-000001", filed = "2026-05-01") => ({
      start, end, val, form: "10-Q", filed, accn,
    });
    const inst = (end: string, val: number, accn = "0001000010-26-000001", filed = "2026-05-01") => ({
      end, val, form: "10-Q", filed, accn,
    });
    const combinedFacts = {
      cik: 1000010,
      facts: {
        "us-gaap": {
          GrossInvestmentIncomeOperating: {
            units: {
              USD: [
                d("2025-10-01", "2025-12-31", 1_000_000_000, "0001000010-26-000000", "2026-02-20"),
                d("2026-01-01", "2026-03-31", 1_200_000_000),
              ],
            },
          },
          NetIncomeLoss: {
            units: {
              USD: [
                d("2025-10-01", "2025-12-31", 200_000_000, "0001000010-26-000000", "2026-02-20"),
                d("2026-01-01", "2026-03-31", 240_000_000),
              ],
            },
          },
          IncomeLossFromContinuingOperationsPerDilutedShare: {
            units: { "USD/shares": [d("2026-01-01", "2026-03-31", 2.5)] },
          },
          DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerDilutedShare: {
            units: { "USD/shares": [d("2026-01-01", "2026-03-31", -0.1)] },
          },
          EarningsPerShareBasic: {
            units: {
              "USD/shares": [d("2025-10-01", "2025-12-31", 2.0, "0001000010-26-000000", "2026-02-20")],
            },
          },
          Depreciation: {
            units: {
              USD: [
                d("2025-10-01", "2025-12-31", 900_000_000, "0001000010-26-000000", "2026-02-20"),
                d("2026-01-01", "2026-03-31", 1_000_000_000),
              ],
            },
          },
          AmortizationOfIntangibleAssets: {
            units: {
              USD: [d("2026-01-01", "2026-03-31", 30_000_000)],
            },
          },
          Assets: {
            units: {
              USD: [
                inst("2025-12-31", 10_000_000_000, "0001000010-26-000000", "2026-02-20"),
                inst("2026-03-31", 11_000_000_000),
              ],
            },
          },
          Liabilities: {
            units: {
              USD: [
                inst("2025-12-31", 4_000_000_000, "0001000010-26-000000", "2026-02-20"),
                inst("2026-03-31", 4_500_000_000),
              ],
            },
          },
          StockholdersEquity: {
            units: {
              USD: [
                inst("2025-12-31", 6_000_000_000, "0001000010-26-000000", "2026-02-20"),
                inst("2026-03-31", 6_500_000_000),
              ],
            },
          },
          LineOfCredit: {
            units: { USD: [inst("2026-03-31", 750_000_000)] },
          },
        },
      },
      rawXbrlSupplement: [
        rawFact({
          stmt: "CP",
          tag: "CommonStockSharesOutstanding",
          taxonomy: "us-gaap/2026",
          label: "Class A shares",
          segments: "ClassOfStock=CommonClassA;",
          unit: "shares",
          end: "2026-04-24",
          val: 70_000_000,
        }),
        rawFact({
          stmt: "CP",
          tag: "CommonStockSharesOutstanding",
          taxonomy: "us-gaap/2026",
          label: "Class B shares",
          segments: "ClassOfStock=CommonClassB;",
          unit: "shares",
          end: "2026-04-24",
          val: 30_000_000,
        }),
      ],
    };
    const qRows = extractQuarterlyFundamentals(combinedFacts, { maxQuarters: 4, symbol: "TEST" });
    assert.equal(qRows.length, 2);
    // 2025Q4: BDC revenue + epsBasic fallback + immaterial-amort Depreciation fallback
    assert.equal(qRows[0]!.revenue, 1_000_000_000);
    assert.equal(qRows[0]!.eps, 2.0);
    assert.equal(qRows[0]!.lines?.depreciationAmortization, 900_000_000);
    // 2026Q1: CTVA cont+disc EPS (2.5 - 0.1 = 2.4), Dep+Amort (1.03B), LineOfCredit debt (750M), CP cover-page ClassA+B shares (100M)
    assert.ok(Math.abs((qRows[1]!.eps ?? 0) - 2.4) < 1e-6);
    assert.equal(qRows[1]!.lines?.depreciationAmortization, 1_030_000_000);
    assert.equal(qRows[1]!.longTermDebt, 750_000_000);
    assert.equal(qRows[1]!.sharesOutstanding, 100_000_000);
  });

  it("drops corrupted totalEquity when parent equity balances (Agilent A) and extracts raw temporaryEquity (RAC SPAC / PMCB)", () => {
    const d = (start: string, end: string, val: number, accn: string, form: string, filed: string) => ({
      start, end, val, form, filed, accn,
    });
    const inst = (end: string, val: number, accn: string, form: string, filed: string) => ({
      end, val, form, filed, accn,
    });

    // 1) Agilent (A): Assets = Liabilities + StockholdersEquity exactly, while totalEquity tag is corrupted (-176M)
    const agilentFacts = {
      cik: 1090872,
      facts: {
        "us-gaap": {
          RevenueFromContractWithCustomerExcludingAssessedTax: { units: { USD: [d("2026-08-01", "2026-10-31", 2_040_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] } },
          NetIncomeLoss: { units: { USD: [d("2026-08-01", "2026-10-31", 451_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] } },
          Assets: { units: { USD: [inst("2026-10-31", 14_353_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] } },
          Liabilities: { units: { USD: [inst("2026-10-31", 6_547_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] } },
          StockholdersEquity: { units: { USD: [inst("2026-10-31", 7_806_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] } },
          StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest: {
            units: { USD: [inst("2026-10-31", -176_000_000, "0001090872-26-000108", "10-K", "2026-12-21")] },
          },
        },
      },
    };
    const [aRow] = extractQuarterlyFundamentals(agilentFacts, { maxQuarters: 4, symbol: "A" });
    assert.equal(aRow!.lines?.totalEquity, undefined);
    assert.equal(quarterProblem(aRow!), null);

    // 2) RAC (SPAC): redeemable Class A ordinary shares carried on single-axis ClassOfStock TemporaryEquity tag
    const racFacts = {
      cik: 2047497,
      facts: {
        "us-gaap": {
          NetIncomeLoss: { units: { USD: [d("2026-07-01", "2026-09-30", 1_766_639, "0001104659-26-137006", "10-K", "2026-12-14")] } },
          Assets: { units: { USD: [inst("2026-09-30", 245_320_556, "0001104659-26-137006", "10-K", "2026-12-14")] } },
          Liabilities: { units: { USD: [inst("2026-09-30", 8_549_881, "0001104659-26-137006", "10-K", "2026-12-14")] } },
          StockholdersEquity: { units: { USD: [inst("2026-09-30", -8_437_601, "0001104659-26-137006", "10-K", "2026-12-14")] } },
        },
      },
      rawXbrlSupplement: [
        rawFact({
          cik: 2047497,
          accn: "0001104659-26-137006",
          filed: "2026-12-14",
          form: "10-K",
          stmt: "BS",
          tag: "TemporaryEquityCarryingAmountAttributableToParent",
          taxonomy: "us-gaap/2026",
          label: "Class A ordinary shares subject to possible redemption",
          segments: "ClassOfStock=ClassaOrdinarySharesSubjectToRedemption;",
          unit: "USD",
          end: "2026-09-30",
          val: 245_208_276,
        }),
      ],
    };
    const [racRow] = extractQuarterlyFundamentals(racFacts, { maxQuarters: 4, symbol: "RAC" });
    assert.equal(racRow!.lines?.temporaryEquity, 245_208_276);
    assert.equal(quarterProblem(racRow!), null);

    // 3) PMCB: custom plain BS TotalTemporaryEquity takes precedence over partial ClassOfStock temporary equity
    const pmcbFacts = {
      cik: 1157075,
      facts: {
        "us-gaap": {
          Revenues: { units: { USD: [d("2026-08-01", "2026-10-31", 0, "0001683168-26-009537", "10-Q", "2026-12-15")] } },
          NetIncomeLoss: { units: { USD: [d("2026-08-01", "2026-10-31", -1_932_857, "0001683168-26-009537", "10-Q", "2026-12-15")] } },
          Assets: { units: { USD: [inst("2026-10-31", 29_774_955, "0001683168-26-009537", "10-Q", "2026-12-15")] } },
          Liabilities: { units: { USD: [inst("2026-10-31", 1_976_204, "0001683168-26-009537", "10-Q", "2026-12-15")] } },
          StockholdersEquity: { units: { USD: [inst("2026-10-31", 24_518_521, "0001683168-26-009537", "10-Q", "2026-12-15")] } },
        },
      },
      rawXbrlSupplement: [
        rawFact({
          cik: 1157075,
          accn: "0001683168-26-009537",
          filed: "2026-12-15",
          form: "10-Q",
          stmt: "BS",
          tag: "TotalTemporaryEquity",
          taxonomy: "0001683168-26-009537",
          label: "Total temporary equity",
          segments: "",
          unit: "USD",
          end: "2026-10-31",
          val: 3_280_230,
        }),
        rawFact({
          cik: 1157075,
          accn: "0001683168-26-009537",
          filed: "2026-12-15",
          form: "10-Q",
          stmt: "BS",
          tag: "TemporaryEquityCarryingAmountAttributableToParent",
          taxonomy: "us-gaap/2026",
          label: "Series C preferred stock",
          segments: "ClassOfStock=SeriesCPreferredStock;",
          unit: "USD",
          end: "2026-10-31",
          val: 2_863_230,
        }),
      ],
    };
    const [pmcbRow] = extractQuarterlyFundamentals(pmcbFacts, { maxQuarters: 4, symbol: "PMCB" });
    assert.equal(pmcbRow!.lines?.temporaryEquity, 3_280_230);
    assert.equal(quarterProblem(pmcbRow!), null);
  });
});
