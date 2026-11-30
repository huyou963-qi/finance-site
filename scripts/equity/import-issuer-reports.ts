/** Validate a reviewed SEC Company Facts package, then optionally import it. */
import { readFileSync, statSync } from "node:fs";
import { prisma } from "../../src/lib/prisma";
import { validIssuerCik, writeIssuerReports } from "../../src/lib/equity/issuerFinancialReportStore";
import { isReportForm, type IssuerReport } from "../../src/lib/equity/issuerFinancialReports";

type IssuerPackage = { cik: number; symbols: string[]; reports: IssuerReport[] };
const iso = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;

async function main() {
  const file = process.argv[2], apply = process.argv.includes("--apply");
  const reviewedPartial = process.argv.includes("--reviewed-partial");
  if (!file || statSync(file).size > 64 * 1024 * 1024) throw new Error("Expected a bounded JSONL package");
  const groups = readFileSync(file,"utf8").trim().split(/\r?\n/).map(line => JSON.parse(line) as IssuerPackage);
  const seen = new Set<number>();
  const symbolSet = new Set<string>();
  let versions = 0;
  for (const group of groups) {
    if (!validIssuerCik(group.cik) || seen.has(group.cik) || !group.symbols.length || !group.reports.length || group.reports.length > 800) throw new Error("Invalid issuer package " + group.cik);
    seen.add(group.cik);
    const keys = new Set<string>();
    for (const symbol of group.symbols) {
      if (!/^[A-Z][A-Z0-9]*(?:-[A-Z])?$/.test(symbol) || symbolSet.has(symbol)) throw new Error("Invalid or duplicate symbol " + symbol);
      symbolSet.add(symbol);
    }
    for (const row of group.reports) {
      const key = [row.frequency,row.start,row.end,row.accession].join("|");
      if (keys.has(key) || row.cik !== group.cik || !["Q","H","FY"].includes(row.frequency) || !iso(row.start) || !iso(row.end) ||
          !iso(row.filed) || row.start > row.end || row.end > row.filed || !isReportForm(row.form,true,row.frequency === "Q") ||
          !/^\d{10}-\d{2}-\d{6}$/.test(row.accession) || !/^[A-Z]{3}$/.test(row.currency) ||
          !["us-gaap","ifrs-full"].includes(row.taxonomy) || !Object.values(row.fields).every(Number.isFinite) ||
          row.fields.totalAssets == null ||
          (row.fields.ocf == null && !(reviewedPartial && row.frequency === "Q" && row.form.startsWith("6-K"))) ||
          (row.fields.revenue == null && row.fields.netIncome == null && row.fields.profitLoss == null)) {
        throw new Error("Invalid report " + group.cik + " " + key);
      }
      keys.add(key); versions++;
    }
  }
  const actual = await prisma.equitySecurity.findMany({where:{symbol:{in:[...symbolSet]}},select:{symbol:true,cik:true}});
  const bySymbol = new Map(actual.map(row=>[row.symbol,validIssuerCik(row.cik)]));
  for (const {cik,symbols} of groups) for (const symbol of symbols) {
    if (bySymbol.get(symbol) !== cik) throw new Error("Production CIK differs for " + symbol);
  }
  let changed = 0;
  if (apply) for (const {reports} of groups) changed += await writeIssuerReports(reports);
  console.log(JSON.stringify({mode:apply?"apply":"audit", issuers:groups.length, symbols:symbolSet.size, versions, changed}));
}
main().catch(error => {console.error(error); process.exitCode=1;}).finally(() => prisma.$disconnect());
