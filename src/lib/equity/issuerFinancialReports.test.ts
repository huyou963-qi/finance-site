import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveIssuerReportMetrics, extractIssuerReports, withVerifiedIssuerCapex, type IssuerReport } from "./issuerFinancialReports";
import { reportsFromIssuerInstance } from "./issuerReportOriginal";
import { parseSecDailyIndex } from "./dailyDisclosurePolicy";

const accession = "0001234567-26-000001";
const annual = { accn: accession, form:"20-F", filed:"2026-03-31", start:"2025-01-01", end:"2025-12-31", val:100 };
const balance = { ...annual, start:undefined, val:1000 };
const ifrs = (currency = "EUR") => ({
  Revenue:{ units:{[currency]:[annual]} },
  ProfitLoss:{ units:{[currency]:[{...annual,val:12}]} },
  Assets:{ units:{[currency]:[balance]} },
  CashFlowsFromUsedInOperatingActivities:{ units:{[currency]:[{...annual,val:35}]} },
});

test("IFRS comparatives keep the same accession, actual duration and original currency", () => {
  const [row] = extractIssuerReports({cik:1234567,facts:{"ifrs-full":ifrs()}},{asOf:"2026-11-29"});
  assert.equal(row.frequency,"FY");
  assert.equal(row.currency,"EUR");
  assert.equal(row.fields.profitLoss,12);
  assert.equal(row.fields.netIncome,undefined);
  assert.equal(row.fields.ocf,35);
});

test("a six-month filing keeps its actual period and cannot borrow mismatched cash flow", () => {
  const basis = { ...annual, form:"6-K", start:"2026-01-01", end:"2026-06-30", filed:"2026-08-09" };
  const facts = {
    Revenue:{units:{CAD:[basis]}},
    Assets:{units:{CAD:[{...basis,start:undefined}]}},
    CashFlowsFromUsedInOperatingActivities:{units:{CAD:[{...basis,val:30}]}},
  };
  const extract = () => extractIssuerReports({cik:1234567,facts:{"ifrs-full":facts}},{asOf:"2026-11-29"});
  assert.equal(extract()[0].frequency,"H");
  facts.CashFlowsFromUsedInOperatingActivities.units.CAD[0].start = "2026-04-01";
  assert.deepEqual(extract(),[]);
});

test("competing complete currencies, future filings, and unrelated forms are omitted", () => {
  const currencies = Object.fromEntries(Object.entries(ifrs()).map(([name,tag]) =>
    [name,{units:{...tag.units,CAD:tag.units.EUR}}]));
  const run = (tree: object, asOf: string) => extractIssuerReports({cik:1234567,facts:{"ifrs-full":tree}},{asOf});
  assert.deepEqual(run(currencies,"2026-11-29"),[]);
  assert.deepEqual(run(ifrs(),"2026-03-30"),[]);
});

test("original SEC XBRL retains only the consolidated issuer, ISO currency and a valid report", () => {
  const xml = `<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:ifrs="https://xbrl.ifrs.org/taxonomy/2025-03-27/ifrs-full" xmlns:iso="http://www.xbrl.org/2003/iso4217">
    <xbrli:context id="d"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">1234567</xbrli:identifier></xbrli:entity>
      <xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period></xbrli:context>
    <xbrli:context id="i"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">1234567</xbrli:identifier></xbrli:entity>
      <xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period></xbrli:context>
    <xbrli:unit id="jpy"><xbrli:measure>iso:JPY</xbrli:measure></xbrli:unit>
    <ifrs:Revenue contextRef="d" unitRef="jpy">30</ifrs:Revenue>
    <ifrs:CashFlowsFromUsedInOperatingActivities contextRef="d" unitRef="jpy">4</ifrs:CashFlowsFromUsedInOperatingActivities>
    <ifrs:Assets contextRef="i" unitRef="jpy">900</ifrs:Assets>
  </xbrli:xbrl>`;
  const [row] = reportsFromIssuerInstance(xml,1234567,{accession,form:"20-F",filedAt:"2026-03-31"});
  assert.deepEqual(row.fields,{revenue:30,ocf:4,totalAssets:900});
  assert.equal(row.currency,"JPY");
  assert.deepEqual(reportsFromIssuerInstance(xml,1234568,{accession,form:"20-F",filedAt:"2026-03-31"}),[]);
});

test("the foreign daily index uses its own forms without widening the domestic feed", () => {
  const data = "CIK|Company Name|Form Type|Date Filed|File Name\n1234567|Issuer|20-F|2026-04-01|edgar/data/1234567/0001234567-26-000001.txt";
  assert.deepEqual(parseSecDailyIndex(data),[]);
  assert.equal(parseSecDailyIndex(data,new Set(["20-F"]))[0].form,"20-F");
});

test("income and cash-flow metrics use the same report period and preserve zeroes", () => {
  assert.deepEqual(
    deriveIssuerReportMetrics({ revenue: 100, grossProfit: 30, operatingIncome: -10, netIncome: 0, ocf: 36, capex: 9 }),
    { fcf: 27, grossMargin: 0.3, opMargin: -0.1, netMargin: 0 },
  );
  assert.deepEqual(
    deriveIssuerReportMetrics({ revenue: 0, profitLoss: 10, ocf: 0, capex: 0 }),
    { fcf: 0, grossMargin: null, opMargin: null, netMargin: null },
  );
  assert.deepEqual(
    deriveIssuerReportMetrics({ revenue: 100, profitLoss: 10, ocf: 36 }),
    { fcf: null, grossMargin: null, opMargin: null, netMargin: null },
  );
});

test("verified capital expenditure only augments the matching filing and currency", () => {
  const row: IssuerReport = {
    cik: 1094517, accession: "0001193125-26-264811", currency: "JPY", frequency: "FY",
    start: "2025-04-01", end: "2026-03-31", filed: "2026-06-10", form: "20-F", taxonomy: "ifrs-full",
    fields: { ocf: 5_472_920_000_000 },
  };
  assert.equal(withVerifiedIssuerCapex(row).fields.capex, 4_914_544_000_000);
  assert.equal(deriveIssuerReportMetrics(withVerifiedIssuerCapex(row).fields).fcf, 558_376_000_000);
  assert.equal(withVerifiedIssuerCapex({ ...row, currency: "USD" }).fields.capex, undefined);
  assert.equal(withVerifiedIssuerCapex({ ...row, end: "2025-03-31" }).fields.capex, undefined);
  assert.equal(withVerifiedIssuerCapex({ ...row, fields: { ...row.fields, capex: 0 } }).fields.capex, 0);
});


test("expanded statement lines require the same currency, period and accession", () => {
  const facts = {
    cik: 1234567,
    facts: { "ifrs-full": {
      ...ifrs(),
      PropertyPlantAndEquipment: { units: { EUR: [{ ...balance, val: 550 }] } },
      CostOfSales: { units: { EUR: [{ ...annual, val: 60 }, { ...annual, val: 61 }] } },
      Goodwill: { units: { USD: [{ ...balance, val: 8 }] } },
      IncomeTaxExpenseContinuingOperations: { units: { EUR: [{ ...annual, accn: "0001234567-26-000002" }] } },
      BasicEarningsLossPerShare: { units: { "EUR/shares": [{ ...annual, val: 2 }] } },
    } },
  };
  const [row] = extractIssuerReports(facts, { asOf: "2026-11-30" });
  assert.equal(row.fields.propertyPlantEquipment, 550);
  assert.equal(row.fields.epsBasic, 2);
  assert.equal(row.fields.costOfRevenue, undefined);
  assert.equal(row.fields.goodwill, undefined);
  assert.equal(row.fields.incomeTax, undefined);
});
