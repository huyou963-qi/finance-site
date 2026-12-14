import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { discoverSecFilings, fetchSecText, secDocumentUrl, type SecIndexRow } from "./secEdgar";
import { writeSecFilingIndex } from "./secFilingSync";
import { parseForm4Xml, parseOwnershipHoldings, parseDerivativeTransactions } from "../quant/form4";
import { parseTradingPlans } from "./ownershipPlans";
import type { OwnershipCoverage, OwnershipDocument } from "./ownershipTypes";
import { fetchFmpSharesFloat } from "./fmpEquity";
import { appendOwnershipReview } from "./ownershipReviews";
import { isDay } from "./ownershipReviewValidation";
import { securityKey } from "./ownershipEngine";

export const OWNERSHIP_FORMS = new Set(["3", "3/A", "4", "4/A", "5", "5/A"]);
export const PLAN_FORMS = new Set(["10-Q", "10-Q/A", "10-K", "10-K/A"]);
export const OWNERSHIP_DAILY_FORMS = new Set([...OWNERSHIP_FORMS, ...PLAN_FORMS]);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
/**
 * 解析器语义变更时递增：缓存版本不符的申报会在下次同步时重解析。Form 3/4/5 用缓存的 rawXml
 * 本地重跑、不访问 SEC；10-Q/10-K 计划披露不存 rawXml，会重新抓取。
 * 6：10b5-1 计划采纳日支持动词与日期间夹词（"adopted by the reporting person on …"）及修改日。
 */
export const OWNERSHIP_PARSER_VERSION = 6;
const PARSER_VERSION = OWNERSHIP_PARSER_VERSION;

/**
 * 这份申报确实挂在本公司 CIK 下，但发行人是另一家公司——不是解析失败。
 *
 * 持股超 10% 的机构须以「申报人」身份为被投公司提交 Form 4，这些申报同时索引在
 * 申报人自己的 CIK 下。按 CIK 拉取时必然连带取到，拒绝它们是正确的：那是被投公司的
 * 内部人数据，不是本公司的。实测 BAC 的 0000070858-06-000161 发行人是 ONEIDA LTD。
 *
 * 曾把这类计入 failed，导致 complete 恒为 false（判据含 failed===0），进而让
 * ownershipEngine 的 supplyRatio90/sellingAdv30 对 BAC/GS/BX/C/BEN 等 162 只股票
 * 永久返回 null 并显示「覆盖不完整」，而数据其实是全的。全量回填中这类占失败总数 90.9%。
 */
export class ForeignIssuerFilingError extends Error {
  constructor() { super("发行人非本公司，按预期跳过"); this.name = "ForeignIssuerFilingError"; }
}

/** Sole ownership writer: original XML + canonical Table I rows commit together per filing. */
export async function ingestOwnershipDocument(ctx: { cik: string; symbol: string; accession: string; form: string; filedAt: string; primaryDocument: string | null }, text: string) {
  const sourceUrl = secDocumentUrl(ctx.cik,ctx.accession,ctx.primaryDocument,OWNERSHIP_FORMS.has(ctx.form));
  const isOwnership = OWNERSHIP_FORMS.has(ctx.form);
  if (isOwnership && !/<ownershipDocument[\s>]/.test(text)) throw new Error("SEC 返回的不是 ownership XML");
  const rows = isOwnership ? parseForm4Xml(text) : [];
  if(isOwnership && (text.match(/<nonDerivativeTransaction(?:\s|>)/g)?.length??0)!==rows.length) throw new Error("存在无法完整解析的 Table I 交易行");
  if(rows.some(t=>!isDay(t.transactionDate)||!Number.isFinite(t.shares)||t.shares<0||!["A","D"].includes(t.acquiredDisposedCode))) throw new Error("交易日期、股数或方向无效");
  const xmlIssuerCik = isOwnership ? /<issuerCik>\s*(\d+)\s*<\/issuerCik>/i.exec(text)?.[1] : null;
  if (xmlIssuerCik && Number(xmlIssuerCik) !== Number(ctx.cik)) throw new ForeignIssuerFilingError();
  if (rows.some(t=>Number(t.issuerCik)!==Number(ctx.cik))) throw new ForeignIssuerFilingError();
  const derivativeRows = isOwnership ? parseDerivativeTransactions(text) : [];
  const document: OwnershipDocument & { derivativeRows: typeof derivativeRows } = {
    version:2,parserVersion:PARSER_VERSION,sourceHash:createHash("sha256").update(text).digest("hex"),sourceUrl,parsedAt:new Date().toISOString(),
    holdings:isOwnership ? parseOwnershipHoldings(text) : [], plans:isOwnership ? [] : parseTradingPlans(text,sourceUrl,ctx.filedAt),
    warnings:[], derivativeRows, ...(isOwnership ? {rawXml:text} : {}),
  };
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.accession}))`;
    for (const [lineIndex,t] of rows.entries()) {
      const data = { cik:ctx.cik,symbol:ctx.symbol,filerCik:t.filerCik,filerName:t.filerName,isDirector:t.isDirector,isOfficer:t.isOfficer,
        isTenPercentOwner:t.isTenPercentOwner,officerTitle:t.officerTitle,transactionDate:new Date(t.transactionDate),transactionCode:t.transactionCode,
        acquiredDisposedCode:t.acquiredDisposedCode,shares:t.shares,pricePerShare:t.pricePerShare,sharesOwnedAfter:t.sharesOwnedAfter,
        filedAt:new Date(ctx.filedAt),evidence:json({...t.evidence,documentType:ctx.form}) };
      await tx.insiderTransaction.upsert({ where:{accession_lineIndex:{accession:ctx.accession,lineIndex}},
        create:{accession:ctx.accession,lineIndex,...data},update:data });
    }
    const existingCount = await tx.insiderTransaction.count({where:{accession:ctx.accession}});
    if (existingCount>rows.length) throw new Error("新版解析行数减少，需要人工核对；未删除旧事实");
    await tx.secFiling.update({where:{cik_accession:{cik:ctx.cik,accession:ctx.accession}},data:{ownershipData:json(document),ownershipParsedAt:new Date()}});
    return rows.length;
  },{timeout:60000});
}

/**
 * 合并前后两次完整覆盖窗口：每日增量同步传 `--since=2025-01-01` 时，若旧覆盖完整且与本次窗口衔接
 * （`prev.through >= options.since`），保留更早的 `prev.since`，避免抹掉全历史回填记录。
 */
export function mergeOwnershipCoverage(
  prev: OwnershipCoverage | null | undefined,
  next: OwnershipCoverage,
  options: { since: string; plansOnly?: boolean },
): OwnershipCoverage {
  if (
    !options.plansOnly &&
    next.complete &&
    prev?.complete &&
    prev.since < next.since &&
    prev.through >= options.since
  ) {
    return { ...next, since: prev.since };
  }
  return next;
}

/**
 * 判定 FMP `floatShares` 是否可安全绑定到单一普通股证券类：
 * - 先经 `securityKey()` 归一化（消除 `par. value` / 前置面值 / 单字符拼写笔误）；
 * - 优先取近 365 天活跃 P/S 交易类别，避免多年前旧名称（如 META 的 `fb`）永久阻塞；
 * - 若有多个活跃 P/S 类别（如 LEN 的 Class A + Class B），返回 null，绝不跨类套用单一流通股。
 */
export function resolveSingleFloatSecurityClass(
  rows: readonly { transactionDate: Date | string; transactionCode: string; evidence: unknown }[],
  through: string,
): string | null {
  const cutoff = new Date(Date.parse(through) - 364 * 86_400_000).toISOString().slice(0, 10);
  const extract = (items: typeof rows) => [
    ...new Set(
      items
        .map(r => {
          const ev = r.evidence as { security?: string; derivative?: boolean } | null;
          if (!ev || ev.derivative) return "";
          return securityKey(ev.security ?? "");
        })
        .filter(Boolean),
    ),
  ];
  const dayOf = (d: Date | string) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10));
  const psRows = rows.filter(r => r.transactionCode === "P" || r.transactionCode === "S");
  const recentPs = psRows.filter(r => {
    const day = dayOf(r.transactionDate);
    return day >= cutoff && day <= through;
  });
  const recentClasses = extract(recentPs);
  if (recentClasses.length) return recentClasses.length === 1 ? recentClasses[0] : null;
  const allPsClasses = extract(psRows);
  if (allPsClasses.length) return allPsClasses.length === 1 ? allPsClasses[0] : null;
  const recentCommon = extract(
    rows.filter(r => {
      const day = dayOf(r.transactionDate);
      return day >= cutoff && day <= through;
    }),
  ).filter(s => !/(?:rsu|restricted stock unit|share equivalent|espp|preferred|warrant|\bunits?\b)/i.test(s));
  return recentCommon.length === 1 ? recentCommon[0] : null;
}

export async function writeOwnershipCoverage(
  symbol: string,
  coverage: OwnershipCoverage,
): Promise<void> {
  await prisma.$executeRaw`UPDATE mds.equity_security SET metadata=COALESCE(metadata,'{}'::jsonb) || jsonb_build_object('ownershipCoverage',${JSON.stringify(coverage)}::jsonb) WHERE symbol=${symbol}`;
}

export async function refreshOwnershipFmpFloat(
  symbol: string,
  cik: string,
  through: string,
  opts: { minRefreshDays?: number } = {},
): Promise<boolean> {
  if (!process.env.FMP_API_KEY) return false;
  try {
    const siblingCount = await prisma.equitySecurity.count({
      where: { cik: { in: [cik, cik.replace(/^0+/, "") || "0"] } },
    });
    if (siblingCount !== 1) return false;
    if (opts.minRefreshDays != null && opts.minRefreshDays > 0) {
      const latest = await prisma.ownershipReview.findFirst({
        where: { symbol, kind: "float" },
        orderBy: [{ availableAt: "desc" }, { revision: "desc" }],
        select: { availableAt: true },
      });
      if (latest) {
        const ageDays = (Date.parse(through) - latest.availableAt.getTime()) / 86_400_000;
        if (ageDays < opts.minRefreshDays) return false;
      }
    }
    const float = await fetchFmpSharesFloat(symbol);
    const rows = await prisma.insiderTransaction.findMany({
      where: { cik, evidence: { not: Prisma.DbNull } },
      select: { transactionDate: true, transactionCode: true, evidence: true },
    });
    const targetClass = resolveSingleFloatSecurityClass(rows, through);
    if (float && targetClass && float.date <= through) {
      const key = `float:fmp:${through}`;
      const existing = await prisma.ownershipReview.findFirst({ where: { symbol, key }, orderBy: { revision: "desc" } });
      if (!existing) {
        await appendOwnershipReview({
          symbol, key, expectedRevision: 0,
          payload: { kind: "float", security: targetClass, date: float.date, shares: float.shares },
          sourceUrl: float.source,
          quote: `FMP floatShares=${float.shares}; observation date=${float.date}; fetched=${through}; symbol=${symbol}. This is a vendor float estimate, not outstanding shares.`,
          availableAt: through,
        }, "FMP adapter");
        return true;
      }
    }
    return false;
  } catch {
    console.warn(`[ownership] ${symbol}: FMP 流通股不可用，保留已核实分母`);
    return false;
  }
}

export async function syncOwnershipFilingsForCik(
  cik: string,
  symbol: string,
  targets: readonly SecIndexRow[],
  options: { force?: boolean } = {},
): Promise<{ parsed: number; failed: number; skipped: number }> {
  let parsed = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of targets) {
    const existing = await prisma.secFiling.findUnique({
      where: { cik_accession: { cik, accession: row.accession } },
      select: { ownershipData: true, ownershipParsedAt: true },
    });
    const cached = existing?.ownershipData as unknown as OwnershipDocument | null;
    if (cached?.version === 2 && cached.parserVersion === PARSER_VERSION && !options.force) {
      parsed++;
      continue;
    }
    try {
      const text =
        cached?.rawXml && !options.force
          ? cached.rawXml
          : await fetchSecText(secDocumentUrl(cik, row.accession, row.primaryDocument, OWNERSHIP_FORMS.has(row.form)));
      // 先校验发行人归属，再落索引；避免外资/被投公司 Form 4 写入未解析索引行，永久触发 form4Gap。
      if (OWNERSHIP_FORMS.has(row.form)) {
        if (!/<ownershipDocument[\s>]/.test(text)) throw new Error("SEC 返回的不是 ownership XML");
        const xmlIssuerCik = /<issuerCik>\s*(\d+)\s*<\/issuerCik>/i.exec(text)?.[1];
        if (xmlIssuerCik && Number(xmlIssuerCik) !== Number(cik)) throw new ForeignIssuerFilingError();
        const parsedRows = parseForm4Xml(text);
        if (parsedRows.some(t => Number(t.issuerCik) !== Number(cik))) throw new ForeignIssuerFilingError();
      }
      await writeSecFilingIndex(cik, symbol, row);
      await ingestOwnershipDocument({ cik, symbol, ...row }, text);
      parsed++;
    } catch (error) {
      if (error instanceof ForeignIssuerFilingError) {
        // 清理历史上先写索引后跳过留下的未解析外资/被投公司申报行
        if (existing && !existing.ownershipParsedAt) {
          await prisma.secFiling.deleteMany({ where: { cik, accession: row.accession, ownershipParsedAt: null } });
        }
        skipped++;
        continue;
      }
      failed++;
      console.warn(`[ownership] ${symbol} ${row.accession}: ${error instanceof Error ? error.message : "解析失败"}`);
    }
  }
  return { parsed, failed, skipped };
}

/** Existing quant:sync-form4 discovers full history + amendments + plan disclosures. */
export async function syncOwnershipSymbol(
  symbol: string,
  options: { since: string; maxFilings?: number; force?: boolean; plansOnly?: boolean; siblingSymbols?: readonly string[] },
) {
  const security = await prisma.equitySecurity.findUnique({ where: { symbol } });
  if (!security?.cik) throw new Error("标的不存在或缺少 CIK");
  const prevCoverage = (security.metadata as { ownershipCoverage?: OwnershipCoverage } | null)?.ownershipCoverage;
  const cik = security.cik.replace(/\D/g, "").padStart(10, "0");
  const through = new Date().toISOString().slice(0, 10);
  const coverage: OwnershipCoverage = { since: options.since, through, checkedAt: new Date().toISOString(), complete: false, discovered: 0, parsed: 0, failed: 0, skipped: 0 };
  try {
    const index = (await discoverSecFilings(cik, options.since, true)).filter(r => OWNERSHIP_FORMS.has(r.form) || PLAN_FORMS.has(r.form));
    coverage.discovered = index.length;
    const selected = options.plansOnly ? index.filter(r => PLAN_FORMS.has(r.form)) : index;
    const targets = options.maxFilings ? selected.slice(-options.maxFilings) : selected;
    const counts = await syncOwnershipFilingsForCik(cik, symbol, targets, { force: options.force });
    coverage.parsed = counts.parsed;
    coverage.failed = counts.failed;
    coverage.skipped = counts.skipped;
    coverage.complete = !options.plansOnly && targets.length === index.length && coverage.failed === 0;
  } catch (error) { coverage.failed++; coverage.error = error instanceof Error ? error.message : "SEC 同步失败"; }
  const mergedCoverage = mergeOwnershipCoverage(prevCoverage, coverage, options);
  if (!options.plansOnly) {
    await writeOwnershipCoverage(symbol, mergedCoverage);
    // 同 CIK 多上市代码（如 GOOG/GOOGL、FOX/FOXA）共享全部申报与交易，一次同步即同步更新兄弟代码的覆盖元数据。
    const siblings = (options.siblingSymbols ?? []).filter(s => s !== symbol);
    if (siblings.length) {
      const siblingRows = await prisma.equitySecurity.findMany({
        where: { symbol: { in: siblings } },
        select: { symbol: true, metadata: true },
      });
      for (const sibling of siblingRows) {
        const siblingPrev = (sibling.metadata as { ownershipCoverage?: OwnershipCoverage } | null)?.ownershipCoverage;
        await writeOwnershipCoverage(sibling.symbol, mergeOwnershipCoverage(siblingPrev, coverage, options));
      }
    }
  }
  if (!options.plansOnly) {
    await refreshOwnershipFmpFloat(symbol, cik, through);
  }
  return mergedCoverage;
}
