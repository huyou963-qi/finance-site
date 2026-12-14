import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { calculateOwnershipMonitor, resolvePlanDisclosures, type FundamentalSharesEvidence } from "./ownershipEngine";
import { getOwnershipMarketContext } from "./equityPriceStore";
import { readStatementLines } from "./statementTemplate";
import { readSharesAnomaly, resolveValuationShares } from "./sharesValidation";
import type { OwnershipCoverage, OwnershipDocument, OwnershipLineEvidence, OwnershipReviewFact } from "./ownershipTypes";

/**
 * 交易日下界。SEC 原样发布申报人填写的日期，其中有把年份首位打错的（`2025-07-25`
 * 写成 `0025-07-25`、`2015` 写成 `0015`）。落库路径刻意保持「一行不合格即整份拒收」
 * 的严格语义，而这类行分散在原本正常的申报里——按行剔除会连带丢掉同一份申报里的
 * 合法行（实测为剔 9 行错的要丢约 13 行对的），所以不在摄入端处理，改由读取端设界。
 *
 * 全库最早的合法交易日是 1994-06-01，1990 年以前只有那 5 行首位打错的，界限干净。
 * 未来方向的同类错误（2028、2031）已被下方的 `transactionDate<=asOf` 挡住。
 */
const TRANSACTION_DATE_FLOOR = new Date("1990-01-01");

function cikLookupValues(cik: string | null | undefined): string[] | null {
  if (!cik) return null;
  const digits = cik.replace(/\D/g, "");
  if (!digits) return null;
  const padded = digits.padStart(10, "0");
  const unpadded = digits.replace(/^0+/, "") || "0";
  return [...new Set([padded, unpadded, cik.trim()].filter(Boolean))];
}

async function loadFundamentalSharesEvidence(
  symbol: string,
  asOf: string,
): Promise<FundamentalSharesEvidence | null> {
  const asOfDate = new Date(`${asOf}T00:00:00.000Z`);
  const [latestVisible, latestAnchor] = await Promise.all([
    prisma.equityFundamentalSnapshot.findFirst({
      where: {
        symbol,
        periodType: "Q",
        fiscalDate: { not: null, lte: asOfDate },
        OR: [{ firstReportedAt: { lte: asOfDate } }, { firstReportedAt: null }],
      },
      orderBy: [{ fiscalDate: "desc" }, { asOf: "desc" }],
      select: {
        sharesOutstanding: true,
        sharesAnomaly: true,
        lines: true,
        netIncome: true,
        eps: true,
        fiscalDate: true,
        firstReportedAt: true,
      },
    }),
    prisma.equityFundamentalSnapshot.findFirst({
      where: { symbol, periodType: "Q", fiscalDate: { not: null } },
      orderBy: [{ fiscalDate: "desc" }, { asOf: "desc" }],
      select: { fiscalDate: true, firstReportedAt: true },
    }),
  ]);
  if (!latestVisible?.fiscalDate) return null;
  const resolved = resolveValuationShares({
    sharesOutstanding: latestVisible.sharesOutstanding,
    sharesAnomaly: readSharesAnomaly(latestVisible.sharesAnomaly),
    lines: readStatementLines(latestVisible.lines),
    netIncome: latestVisible.netIncome,
    eps: latestVisible.eps,
  });
  // 严格仅采纳经校验的官方 sharesOutstanding，绝不回退到 diluted/basic 或跳过异常季。
  if (resolved.anomaly || resolved.basis !== "outstanding" || resolved.shares == null || resolved.shares <= 0) {
    return null;
  }
  const date = latestVisible.fiscalDate.toISOString().slice(0, 10);
  const reportedAt = latestVisible.firstReportedAt?.toISOString().slice(0, 10) ?? null;
  const anchorRaw =
    latestAnchor?.firstReportedAt ??
    latestAnchor?.fiscalDate ??
    latestVisible.firstReportedAt ??
    latestVisible.fiscalDate;
  return {
    sharesOutstanding: resolved.shares,
    date,
    reportedAt,
    anchorDate: anchorRaw.toISOString().slice(0, 10),
  };
}

/** Single DB-only query model for monitor and catalyst consumers. */
export async function loadOwnershipMonitor(symbol: string, asOf: string, from: string) {
  const security = await prisma.equitySecurity.findUnique({
    where: { symbol },
    select: { cik: true, metadata: true, name: true },
  });
  if (!security) return null;
  // 按发行人 CIK 读 insider_transaction / sec_filing，避免双代码同 CIK（如 GOOG/GOOGL、FOX/FOXA、NWS/NWSA）
  // 因表内单 symbol 列互相覆盖而把其中一只代码查成空数组；缺少 CIK 时回退 symbol。
  const cikValues = cikLookupValues(security.cik);
  const asOfDate = new Date(asOf);
  const [rows, filings, reviews, market, fundamentals] = await Promise.all([
    prisma.insiderTransaction.findMany({
      where: {
        ...(cikValues ? { cik: { in: cikValues } } : { symbol }),
        filedAt: { lte: asOfDate },
        transactionDate: { gte: TRANSACTION_DATE_FLOOR, lte: asOfDate },
      },
      orderBy: [{ transactionDate: "asc" }, { accession: "asc" }, { lineIndex: "asc" }],
      take: 50001,
    }),
    cikValues
      ? prisma.$queryRaw<{ filedAt: Date; ownershipData: Prisma.JsonValue }[]>`
          SELECT filed_at AS "filedAt", ownership_data - 'rawXml' - 'derivativeRows' AS "ownershipData"
          FROM mds.sec_filing
          WHERE cik IN (${Prisma.join(cikValues)}) AND filed_at <= ${asOfDate} AND ownership_parsed_at IS NOT NULL
          ORDER BY filed_at, accession
          LIMIT 20001
        `
      : prisma.$queryRaw<{ filedAt: Date; ownershipData: Prisma.JsonValue }[]>`
          SELECT filed_at AS "filedAt", ownership_data - 'rawXml' - 'derivativeRows' AS "ownershipData"
          FROM mds.sec_filing
          WHERE symbol = ${symbol} AND filed_at <= ${asOfDate} AND ownership_parsed_at IS NOT NULL
          ORDER BY filed_at, accession
          LIMIT 20001
        `,
    prisma.ownershipReview.findMany({
      where: { symbol, availableAt: { lte: asOfDate } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 10001,
    }),
    getOwnershipMarketContext(symbol, asOf),
    loadFundamentalSharesEvidence(symbol, asOf),
  ]);
  const documents = filings.map(f=>({date:f.filedAt.toISOString().slice(0,10),doc:f.ownershipData as unknown as OwnershipDocument})).filter(f=>f.doc?.version===2);
  const metadata = security.metadata as {ownershipCoverage?:OwnershipCoverage}|null;
  return {symbol,name:security.name,...calculateOwnershipMonitor({asOf,from,
    rows:rows.slice(0,50000).map(r=>({...r,id:`${r.accession}:${r.lineIndex}`,transactionDate:r.transactionDate.toISOString().slice(0,10),filedAt:r.filedAt.toISOString().slice(0,10),evidence:r.evidence as OwnershipLineEvidence|null})),
    reviews:reviews.map(r=>({...r,availableAt:r.availableAt.toISOString().slice(0,10),createdAt:r.createdAt.toISOString()})) as unknown as OwnershipReviewFact[],
    holdings:documents.flatMap(({doc,date})=>doc.holdings.map(h=>({...h,filedAt:date,sourceUrl:doc.sourceUrl}))),
    plans:documents.flatMap(({doc})=>doc.plans),splits:market.splits,coverage:metadata?.ownershipCoverage??null,market,
    fundamentals,
    truncated:rows.length>50000||filings.length>20000||reviews.length>10000,
  })};
}

/** Catalyst projection reads the SAME plan facts and revision resolver, without loading price/transaction history. */
export async function loadOwnershipPlanDisclosures(symbol:string,asOf:string) {
  const security = await prisma.equitySecurity.findUnique({ where: { symbol }, select: { cik: true } });
  const cikValues = cikLookupValues(security?.cik);
  const [filings,reviews]=await Promise.all([
    prisma.secFiling.findMany({
      where: {
        ...(cikValues ? { cik: { in: cikValues } } : { symbol }),
        form: { in: ["10-Q", "10-Q/A", "10-K", "10-K/A"] },
        filedAt: { lte: new Date(asOf) },
        ownershipParsedAt: { not: null },
      },
      select: { ownershipData: true },
    }),
    prisma.ownershipReview.findMany({where:{symbol,kind:"plan",availableAt:{lte:new Date(asOf)}}}),
  ]);
  const plans=filings.flatMap(f=>(f.ownershipData as unknown as OwnershipDocument)?.plans??[]);
  return resolvePlanDisclosures(plans,reviews.map(r=>({...r,availableAt:r.availableAt.toISOString().slice(0,10),createdAt:r.createdAt.toISOString()})) as unknown as OwnershipReviewFact[],asOf);
}
