import type { InsiderTransactionRow } from "./insiderTransactions";
import type { OwnershipCoverage, OwnershipHolding, OwnershipReviewFact, TradingPlan } from "./ownershipTypes";
import { sharesAtDate, type SplitEvent } from "./priceAdjustment";

export const securityKey = (s: string) => {
  let k = s
    .toLowerCase()
    // 清理尾部面值描述（含 "par. value" 缩写、括号写法、"$0.01 par value"）
    .replace(/[,(\s]*(?:par\.?\s+value|\$\s*[\d.]+\s*par\.?\s+value).*$/i, "")
    // 清理前置面值写法（如 HD 的 "$.05 Common Stock"）
    .replace(/^\$\s*[\d.]+\s+(?=(?:class\s+[a-z0-9]+\s+)?(?:common|capital|ordinary)\b)/i, "")
    // 清理尾部孤立引号等录入杂字符（如 MSFT 的 "Common Stock'"）
    .replace(/['"`]+/g, "")
    .replace(/[.,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // 修正确定的 Form 4 单字符拼写笔误，不合并不同股份类别
  k = k
    .replace(/\bclas\s+([a-z0-9]+)\b/g, "class $1")
    .replace(/\bcomon\s+stock\b/g, "common stock")
    .replace(/\bcommon\s+stoc\b/g, "common stock");
  if (k === "common") k = "common stock";
  else if (/^class\s+[a-z0-9]+\s+common$/.test(k)) k = `${k} stock`;
  return k;
};
const ownerKey = (s: string) => s.replace(/^0+/, "") || "0";

/** 在任意两个拆股刻度日期之间换算股数（支持向后与向前还原历史 asOf 刻度）。 */
export function rescaleSharesBetweenDates(
  shares: number,
  fromScaleDate: string,
  toScaleDate: string,
  splits: readonly SplitEvent[],
): number {
  let factor = 1;
  for (const s of splits) {
    if (!Number.isFinite(s.ratio) || s.ratio <= 0) continue;
    if (s.exDate > fromScaleDate && s.exDate <= toScaleDate) factor *= s.ratio;
    else if (s.exDate > toScaleDate && s.exDate <= fromScaleDate) factor /= s.ratio;
  }
  return shares * factor;
}
const same = (a: number, b: number) => Math.abs(a-b) <= Math.max(0.01, Math.abs(a)*1e-7);
const nameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g," ").split(/\s+/).filter(w=>w.length>1).sort().join(" ");

function normalizeIndirectNature(nature: string | null | undefined): string | null {
  if (!nature) return null;
  let cleaned = nature
    .trim()
    .replace(/^\s*(?:held\s+)?(?:indirectly\s+)?(?:by|through|via|as|in)\s+/i, "")
    .replace(/\(\s*\d+\s*\)/g, " ")
    .replace(/[.,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned.length > 120) return null;
  // 排除仅指向脚注、泛称间接/其他或无具体主体的占位词
  if (/^(?:see\s+footnote|footnote|fn|note|indirect|other|various|certain|reporting\s+person|n\/a|none|unspecified)\b/i.test(cleaned)) {
    return null;
  }
  if (/\bsee\s+footnote\b|\bfootnote\s*\d+\b/i.test(cleaned)) return null;
  cleaned = cleaned.replace(/^the\s+/, "").trim();
  return cleaned || null;
}

/**
 * Only explicit, single-account or single-joint-filing-group statements qualify.
 * - Direct single-owner: `direct:<ownerCik>`
 * - Footnote explicit direct-holding entity: `entity:<entityName>`
 * - Single-owner indirect with concrete `<natureOfOwnership>` (scoped by ownerCik so generic
 *   labels like "by spouse" or "by family trust" never collide across reporting persons):
 *   `indirect:<ownerCik>:<normalizedNature>`
 * - Multi-owner joint filing (e.g. Berkshire Hathaway + Warren Buffett filing one joint Form 4):
 *   `joint:<sortedCiks>:<normalizedNature|footnote|direct>`. Note: because `joint:` does not
 *   start with `direct:`, cross-filing identical trades across different accessions still get
 *   quarantined by the fingerprint check to prevent double counting.
 */
export function disclosedAccount(
  ownership: string | null,
  owners: { cik: string; name: string }[],
  footnotes: string[],
  nature?: string | null,
): string | null {
  if (ownership==="D" && owners.length===1) return `direct:${ownerKey(owners[0].cik)}`;
  const named = [...new Set(footnotes.flatMap(f=>{
    const m=/^(?:These|The reported|The) (?:securities|shares) are (?:held directly|directly held) by (?:the )?([\s\S]+)/i.exec(f.trim());
    if (!m) return [];
    const entity = m[1].split(/,\s+(?:of which|for which|which|an?\s)|\s+\("|,?\s+dba\s|\.\s+They\s/i)[0].replace(/\.$/,"").trim();
    if (!entity || entity.length>200 || /[.;]\s+(?:These|The|This)\b/.test(entity)) return [];
    return [entity.toLowerCase().replace(/[.,]/g,"").replace(/\s+/g," ")];
  }))];
  if (named.length===1 && !/reporting person|^a[n]? |^trust$/.test(named[0])) {
    return `entity:${named[0]}`;
  }
  if (ownership==="I" && owners.length===1) {
    const normalizedNature = normalizeIndirectNature(nature);
    if (normalizedNature) return `indirect:${ownerKey(owners[0].cik)}:${normalizedNature}`;
  }
  if (owners.length >= 2) {
    const groupCiks = [...new Set(owners.map(o => ownerKey(o.cik)).filter(c => c && c !== "0"))].sort();
    if (groupCiks.length >= 2) {
      const groupKey = groupCiks.join("+");
      if (ownership === "D") return `joint:${groupKey}:direct`;
      if (ownership === "I") {
        const normalizedNature = normalizeIndirectNature(nature);
        if (normalizedNature) return `joint:${groupKey}:${normalizedNature}`;
        if (footnotes.some(f => f.trim().length > 0)) return `joint:${groupKey}:footnote`;
      }
    }
  }
  return null;
}
export type EconomicTransaction = InsiderTransactionRow & {
  security: string; account: string | null; owner: string; economicId: string;
  status: "included" | "pending" | "duplicate" | "superseded" | "excluded";
  reason: string; planStatus: "yes" | "no" | "unknown"; adjustedShares: number;
};
export function latestOwnershipReviews(reviews: OwnershipReviewFact[], asOf: string) {
  const result = new Map<string, OwnershipReviewFact>();
  for (const r of reviews.filter(r => r.availableAt <= asOf).sort((a,b) => a.revision-b.revision)) result.set(r.key,r);
  return [...result.values()].sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export function resolvePlanDisclosures(plans: TradingPlan[], reviews: OwnershipReviewFact[], asOf: string) {
  const map=new Map<string,TradingPlan>();
  for(const p of plans.filter(p=>p.filedAt<=asOf).sort((a,b)=>a.filedAt.localeCompare(b.filedAt))) map.set(p.id,p);
  for(const f of latestOwnershipReviews(reviews,asOf)) if(f.payload.kind==="plan") map.set(f.payload.plan.id,f.payload.plan);
  return [...map.values()];
}
export function resolveEconomicTransactions(rows: InsiderTransactionRow[], reviews: OwnershipReviewFact[], asOf: string, splits: SplitEvent[]): EconomicTransaction[] {
  const facts = latestOwnershipReviews(reviews, asOf);
  const visible = rows.filter(r => r.filedAt <= asOf && r.transactionDate <= asOf);
  const resolved: EconomicTransaction[] = visible.map(r => {
    const e = r.evidence;
    const owner = ownerKey(e?.owners[0]?.cik || r.filerCik);
    const account = e ? disclosedAccount(e.ownership,e.owners,e.footnotes,e.nature) : null;
    const security = securityKey(e?.security ?? "");
    return { ...r, security, account, owner, economicId: r.id, adjustedShares: sharesAtDate(r.shares, r.transactionDate, asOf, splits),
      status: e && security && account && !e.derivative && !e.documentType.endsWith("/A") ? "included" : "pending",
      reason: !e ? "旧解析缺少证券/账户证据" : e.derivative ? "衍生证券不计市场股数供给" : e.documentType.endsWith("/A") ? "更正申报待逐行裁定" : !account ? "受益账户待核实" : !security ? "证券类别缺失" : account.startsWith("entity:") ? "脚注明确的直接持有实体" : account.startsWith("joint:") ? "联合申报组持有账户" : account.startsWith("indirect:") ? "单申报人明确间接持有性质" : "单一直接持有账户",
      planStatus: e?.plan === true ? "yes" : e?.plan === false || e?.formPlan===false ? "no" : "unknown" };
  });
  const byId = new Map(resolved.map(r => [r.id,r]));
  const autoDecided = new Set<string>();
  // Whole-filing replacement is allowed ONLY when the amendment explicitly says it restates all transactions.
  for (const accession of new Set(resolved.filter(r=>r.evidence?.documentType.endsWith("/A")).map(r=>r.accession))) {
    const amended=resolved.filter(r=>r.accession===accession), anchor=amended[0];
    const originalDate=anchor.evidence?.originalSubmissionDate, remarks=anchor.evidence?.remarks??"";
    if(!originalDate)continue;
    const ownerSet=(r:EconomicTransaction)=>(r.evidence?.owners??[]).map(o=>ownerKey(o.cik)).sort().join(",");
    const originals=resolved.filter(r=>r.accession!==accession&&r.filedAt===originalDate&&ownerSet(r)===ownerSet(anchor)&&!r.evidence?.documentType.endsWith("/A"));
    if(new Set(originals.map(r=>r.accession)).size!==1)continue;
    const full=/restates? in (?:its|their) entirety|restating the entire (?:initial|original) Form 4.?s transactions/i.test(remarks);
    if(full){
      for(const r of originals){r.status="superseded";r.reason="4/A 原文明确整份重述";r.economicId=accession;autoDecided.add(r.id);}
      for(const r of amended){r.status=r.account&&r.security?"included":"pending";r.reason=r.account?"4/A 明确整份重述后的有效行":"受益账户待核实";autoDecided.add(r.id);}
    } else if(/correct.*code[\s\S]*disposition/i.test(remarks)&&/otherwise unmodified/i.test(remarks)){
      const matches=amended.map(r=>({r,old:originals.filter(o=>o.account===r.account&&o.security===r.security&&o.transactionDate===r.transactionDate&&o.shares===r.shares&&o.pricePerShare===r.pricePerShare&&o.sharesOwnedAfter===r.sharesOwnedAfter&&o.transactionCode===r.transactionCode)}));
      if(matches.every(m=>m.old.length===1&&m.r.account)){
        for(const r of originals){r.status=r.account&&r.security?"included":"pending";r.reason=r.account?"更正声明其余内容不变":"受益账户待核实";autoDecided.add(r.id);}
        for(const {r,old} of matches){old[0].status="superseded";old[0].economicId=r.id;old[0].reason="4/A 明确更正 A/D 方向码";r.status="included";r.reason="已核实方向码更正";autoDecided.add(r.id);}
      }
    }
  }
  // Corrections can change quantities/dates. Quarantine the potential original scope until reviewed.
  for (const amendment of resolved.filter(r => r.evidence?.documentType.endsWith("/A"))) {
    if(autoDecided.has(amendment.id))continue;
    for (const original of resolved) {
      if (original.accession === amendment.accession || original.filedAt > amendment.filedAt) continue;
      const overlap = original.evidence?.owners.some(o => amendment.evidence?.owners.some(a => ownerKey(a.cik) === ownerKey(o.cik)));
      if (overlap && original.security === amendment.security &&
        (!amendment.evidence?.originalSubmissionDate || original.filedAt === amendment.evidence.originalSubmissionDate)) {
        original.status = "pending"; original.reason = "存在相关更正申报，尚未裁定被更正行";
      }
    }
  }
  for (const review of facts) {
    const p = review.payload;
    if (p.kind === "account") for (const id of p.lineIds) {
      const r = byId.get(id); if (!r) continue;
      r.account = p.account; r.security = securityKey(p.security); r.owner = ownerKey(p.ownerCik);
      if (r.reason === "受益账户待核实") { r.status = "included"; r.reason = "账户已审核"; }
    }
  }
  // Matching prices alone never merge: require same confirmed account AND explicit reference to accession.
  const accessionRows=new Map<string,EconomicTransaction[]>();
  for(const r of resolved) accessionRows.set(r.accession,[...(accessionRows.get(r.accession)??[]),r]);
  for (const r of resolved) {
    if (r.status !== "included") continue;
    const referenced = r.evidence?.footnotes.join(" ") ?? "";
    const referencedRows=[...new Set(referenced.match(/\b\d{10}-\d{2}-\d{6}\b/g)??[])].flatMap(a=>accessionRows.get(a)??[]);
    const target = referencedRows.find(t => t.id !== r.id && t.status === "included" && t.accession !== r.accession &&
      t.account === r.account && t.security === r.security && t.transactionDate === r.transactionDate &&
      t.transactionCode === r.transactionCode && t.acquiredDisposedCode === r.acquiredDisposedCode &&
      t.shares === r.shares && t.pricePerShare === r.pricePerShare && t.sharesOwnedAfter === r.sharesOwnedAfter &&
      referenced.includes(t.accession));
    if (target) { r.status = "duplicate"; r.economicId = target.id; r.reason = "同账户同交易，脚注明确引用原 accession"; }
  }
  const decided = new Set<string>(autoDecided);
  for (const review of facts) {
    const p = review.payload; if (p.kind !== "transaction") continue;
    const group = p.lineIds.map(id => byId.get(id)).filter((r): r is EconomicTransaction => !!r);
    if (group.length !== p.lineIds.length) continue; // no future partial application
    for (const r of group) {
      decided.add(r.id);
      if (p.action === "exclude") { r.status = "excluded"; r.reason = "审核排除"; }
      else if (p.action === "separate" || r.id === p.canonicalId) {
        r.status = r.account && r.security ? "included" : "pending"; r.reason = "逐行裁定独立有效"; r.economicId = r.id;
      } else { r.status = p.action === "replace" ? "superseded" : "duplicate"; r.economicId = p.canonicalId!; r.reason = p.action === "replace" ? "已被更正行替代" : "已核实同一经济交易"; }
    }
  }
  // Same security/date/amount across filings with unresolved beneficial chains remains pending.
  const fingerprints = new Map<string, EconomicTransaction[]>();
  for (const r of resolved.filter(r => !["excluded","superseded","duplicate"].includes(r.status))) {
    const key = JSON.stringify([r.security,r.transactionDate,r.transactionCode,r.acquiredDisposedCode,r.shares,r.pricePerShare]);
    fingerprints.set(key,[...(fingerprints.get(key) ?? []),r]);
  }
  for (const group of fingerprints.values()) {
    if (new Set(group.map(r=>r.accession)).size < 2) continue;
    // Distinct direct, single-owner accounts are not evidence of a shared economic trade.
    // Indirect accounts with identical date/shares/price across filings stay quarantined to avoid double counting.
    const distinctDirect = group.every(r => r.account?.startsWith("direct:") && r.status==="included") && new Set(group.map(r=>r.account)).size === group.length;
    if (distinctDirect) continue;
    for (const r of group) if (!decided.has(r.id)) { r.status = "pending"; r.reason = "跨申报同值且账户关系可能重叠"; }
  }
  return resolved;
}

type HoldingSource = OwnershipHolding & { filedAt: string; sourceUrl: string };
export type FundamentalSharesEvidence = {
  /** 来自 mds.equity_fundamental_snapshot 的最新已核验总股本（位于 anchorDate 拆股刻度） */
  sharesOutstanding: number;
  /** 财季末日期 YYYY-MM-DD */
  date: string;
  /** 首次披露日 YYYY-MM-DD（PIT 可见日） */
  reportedAt: string | null;
  /** 该股在快照表中的拆股刻度锚点日期 YYYY-MM-DD */
  anchorDate: string;
};
export type OwnershipEngineInput = {
  rows: InsiderTransactionRow[]; reviews: OwnershipReviewFact[]; holdings: HoldingSource[]; plans: TradingPlan[];
  asOf: string; from: string; splits: SplitEvent[]; coverage: OwnershipCoverage | null;
  market: { adv20: number | null; latest: string | null; issue: string | null }; truncated?: boolean;
  fundamentals?: FundamentalSharesEvidence | null;
};
export function calculateOwnershipMonitor(input: OwnershipEngineInput) {
  const { asOf, splits, from } = input;
  const facts = latestOwnershipReviews(input.reviews,asOf);
  const transactions = resolveEconomicTransactions(input.rows,input.reviews,asOf,splits);
  const adjusted = (n: number,d: string) => sharesAtDate(n,d,asOf,splits);
  const cover = (start: string) => !!input.coverage?.complete && input.coverage.since <= start && input.coverage.through >= asOf && !input.truncated;
  const inWindow = (date: string,days: number) => date <= asOf && date >= new Date(Date.parse(asOf)-(days-1)*86400000).toISOString().slice(0,10);
  const isOpenMarketPs = (t: EconomicTransaction) =>
    (t.transactionCode === "P" && t.acquiredDisposedCode === "A") ||
    (t.transactionCode === "S" && t.acquiredDisposedCode === "D");
  const securities = [...new Set(transactions.map(t=>t.security).filter(Boolean))].sort();
  // 优先按近 365 天活跃 P/S 交易判定单一上市证券类别，避免 10 年前更名/旧简称（如 META 的 "fb"）永久污染 ADV 与总股本分母。
  const livePs = (t: EconomicTransaction) =>
    !["excluded", "superseded", "duplicate"].includes(t.status) && !t.evidence?.derivative && ["P", "S"].includes(t.transactionCode);
  const recentTradedClasses = securities.filter(s =>
    transactions.some(t => t.security === s && livePs(t) && inWindow(t.transactionDate, 365)),
  );
  const allTradedClasses = securities.filter(s =>
    transactions.some(t => t.security === s && livePs(t)),
  );
  const activeTradedClasses = recentTradedClasses.length ? recentTradedClasses : allTradedClasses;
  const supply = securities.map(security => {
    const all = transactions.filter(t=>t.security === security && !t.evidence?.derivative);
    const start90 = new Date(Date.parse(asOf)-89*86400000).toISOString().slice(0,10);
    const start30 = new Date(Date.parse(asOf)-29*86400000).toISOString().slice(0,10);
    const pendingPs90 = all.filter(t => isOpenMarketPs(t) && t.status === "pending" && inWindow(t.transactionDate,90));
    const pendingPs30 = all.filter(t => isOpenMarketPs(t) && t.status === "pending" && inWindow(t.transactionDate,30));
    const pendingOther90 = all.filter(t => !isOpenMarketPs(t) && t.status === "pending" && inWindow(t.transactionDate,90));
    const active = all.filter(t=>t.status === "included");
    const sum = (code: string,days: number) => active.filter(t=> t.transactionCode === code && t.acquiredDisposedCode === (code === "S" ? "D" : "A") && inWindow(t.transactionDate,days)).reduce((s,t)=>s+t.adjustedShares,0);
    const sells90 = sum("S",90), buys90 = sum("P",90), sells30 = sum("S",30);
    const floats = facts.filter(f=>f.payload.kind === "float" && securityKey(f.payload.security) === security && f.payload.date <= asOf)
      .sort((a,b)=>(b.payload as {date:string}).date.localeCompare((a.payload as {date:string}).date));
    const float = floats[0]; const fp = float?.payload;
    const floatShares = fp?.kind === "float" && Date.parse(asOf)-Date.parse(fp.date) <= 120*86400000 ? adjusted(fp.shares,fp.date) : null;
    const missingSecurity = transactions.some(t=>!t.security && !t.evidence?.derivative && isOpenMarketPs(t) && inWindow(t.transactionDate,90));
    const complete90 = cover(start90) && !pendingPs90.length && !missingSecurity;
    const complete30 = cover(start30) && !pendingPs30.length && !missingSecurity;
    // The listed symbol's ADV and single-class sharesOutstanding must not normalize a different share class.
    const singlePrimaryCommon =
      activeTradedClasses.length === 0 &&
      securities.length === 1 &&
      securities[0] === security &&
      !/(?:rsu|restricted stock unit|share equivalent|espp|preferred|warrant|\bunits?\b)/i.test(security);
    const advUsable = (activeTradedClasses.length === 1 && activeTradedClasses[0] === security) || singlePrimaryCommon;
    const fnd = input.fundamentals;
    const sharesOutFresh = !!fnd && fnd.sharesOutstanding > 0 && fnd.date <= asOf &&
      Date.parse(asOf) - Date.parse(fnd.date) <= 210 * 86400000;
    const sharesOutstanding = advUsable && sharesOutFresh
      ? rescaleSharesBetweenDates(fnd.sharesOutstanding, fnd.anchorDate, asOf, splits)
      : null;
    const sharesOutstandingDate = sharesOutstanding != null ? fnd!.date : null;
    const sharesOutstandingRatio90 = complete90 && sharesOutstanding ? (sells90 - buys90) / sharesOutstanding : null;
    const sharesOutstandingReason = !complete90
      ? "覆盖不完整或有待裁定交易，仅展示已确认部分"
      : !advUsable
        ? "多证券类别暂不匹配单一总股本分母"
        : !sharesOutstanding
          ? "缺少210日内已核验财报总股本"
          : null;
    return { security, sells90, buys90, netSells90: sells90-buys90, sells30, pending: pendingPs90.length, pendingNonPs90: pendingOther90.length,
      complete90, complete30, floatShares, floatDate: fp?.kind === "float" ? fp.date : null, floatSource: float?.sourceUrl ?? null,
      supplyRatio90: complete90 && floatShares ? (sells90-buys90)/floatShares : null,
      sharesOutstanding, sharesOutstandingDate, sharesOutstandingRatio90, sharesOutstandingReason,
      sellingAdv30: complete30 && advUsable && input.market.adv20 ? sells30/input.market.adv20 : null,
      reason: !complete90 ? "覆盖不完整或有待裁定交易，仅展示已确认部分" : !floatShares ? "缺少120日内同证券流通股证据" : null,
      advReason: !advUsable ? "多证券类别需先核实上市类别" : input.market.issue };
  });
  const accountKeys = [...new Set(transactions.filter(t=>t.account).map(t=>JSON.stringify([t.account,t.security,t.owner])))];
  const accounts = accountKeys.map(key => {
    const [account,security,owner] = JSON.parse(key) as string[];
    const rows = transactions.filter(t=>t.account===account && t.security===security && t.owner===owner);
    const active = rows.filter(t=>t.status==="included").sort((a,b)=>a.transactionDate.localeCompare(b.transactionDate) || a.filedAt.localeCompare(b.filedAt) || a.accession.localeCompare(b.accession) || (a.lineIndex??0)-(b.lineIndex??0));
    const latest = active.at(-1);
    const first = active[0];
    const manual = facts.filter(f=>f.payload.kind==="baseline" && f.payload.account===account && securityKey(f.payload.security)===security && ownerKey(f.payload.ownerCik)===owner && f.payload.date <= asOf)
      .sort((a,b)=>(a.payload as {date:string}).date.localeCompare((b.payload as {date:string}).date))[0];
    const holding = input.holdings.filter(h=>h.filedAt<=asOf && h.date<=asOf && account===disclosedAccount(h.ownership,h.owners,h.footnotes,h.nature) && securityKey(h.security)===security)
      .sort((a,b)=>a.date.localeCompare(b.date))[0];
    const mp = manual?.payload;
    let baseline = mp?.kind==="baseline" ? adjusted(mp.shares,mp.date) : holding ? adjusted(holding.shares,holding.date) : null;
    const baselineDate = mp?.kind==="baseline" ? mp.date : holding?.date ?? first?.transactionDate ?? null;
    let inferred = false;
    if (baseline == null && first?.sharesOwnedAfter != null) {
      const firstBatch = active.filter(t=>t.accession===first.accession && t.transactionDate===first.transactionDate);
      const sharedFinal = firstBatch.length>1 && firstBatch.every(t=>t.sharesOwnedAfter===first.sharesOwnedAfter);
      const movement = (sharedFinal ? firstBatch : [first]).reduce((s,t)=>s+(t.acquiredDisposedCode==="D" ? -t.adjustedShares : t.adjustedShares),0);
      baseline = adjusted(first.sharesOwnedAfter,first.transactionDate) - movement;
      inferred = true;
    }
    const baselineLabel = mp?.kind==="baseline" ? mp.label : holding ? "首次披露持仓（Form 3/4/5）" : "首笔交易前推算持仓";
    const after = active.filter(t=>baselineDate && (inferred ? t.transactionDate>=baselineDate : t.transactionDate>baselineDate));
    const sold = after.filter(t=>t.transactionCode==="S" && t.acquiredDisposedCode==="D").reduce((s,t)=>s+t.adjustedShares,0);
    const issues: string[] = [];
    if (new Set(transactions.filter(t=>t.account===account&&t.security===security).map(t=>t.owner)).size>1) issues.push("同一账户跨申报人披露，需核实归属后统一对账");
    if (baseline == null || baseline < 0) issues.push("无法确定起始持仓");
    if (!baselineDate || !cover(baselineDate)) issues.push("基准之后申报覆盖不完整");
    if (rows.some(t=>t.status==="pending" && (!baselineDate || t.transactionDate>=baselineDate))) issues.push("账户存在未裁定申报");
    // Unknown accounts for the same reporting person could include this account.
    if (transactions.some(t=>t.status==="pending" && !t.account && t.evidence?.owners.some(o=>ownerKey(o.cik)===owner))) issues.push("关联受益账户未完全解析");
    let balance = baseline;
    const points: { date: string; shares: number; source: string }[] = baseline != null && baselineDate ? [{date:baselineDate,shares:baseline,source:baselineLabel}] : [];
    const batches: EconomicTransaction[][] = [];
    for (const t of after) {
      const last = batches.at(-1);
      if (last && last[0].accession===t.accession && last[0].transactionDate===t.transactionDate) last.push(t);
      else batches.push([t]);
    }
    for (const batch of batches) {
      const sharedFinal = batch.length>1 && batch[0].sharesOwnedAfter!=null && batch.every(t=>t.sharesOwnedAfter===batch[0].sharesOwnedAfter);
      const steps = sharedFinal ? [{...batch[0],adjustedShares:batch.reduce((s,t)=>s+(t.acquiredDisposedCode==="D" ? -t.adjustedShares : t.adjustedShares),0),acquiredDisposedCode:"A"}] : batch;
      for (const t of steps) {
      if (balance == null) break;
      const expected: number = balance + (t.acquiredDisposedCode==="D" ? -t.adjustedShares : t.adjustedShares);
      const observed = t.sharesOwnedAfter == null ? null : adjusted(t.sharesOwnedAfter,t.transactionDate);
      if (observed != null && !same(expected,observed)) issues.push(`${t.transactionDate} 持股衔接不一致（可能漏报、转股或账户混合）`);
      balance = observed ?? expected;
      points.push({ date:t.transactionDate,shares:balance,source:t.accession });
      }
    }
    const roleReview = facts.findLast(f=>f.payload.kind==="role" && ownerKey(f.payload.ownerCik)===owner)?.payload;
    const role = roleReview?.kind==="role" ? roleReview.role : latest?.isOfficer ? "Executive" : latest?.isDirector ? "Director" : latest?.isTenPercentOwner ? "10% owner" : "Unclassified";
    const usable = !issues.length && baseline != null && baseline > 0 && balance != null && balance >= 0;
    return { account,security,owner,name:latest?.filerName ?? first?.filerName ?? owner,role,baseline,baselineDate,baselineLabel,inferred,
      current:balance,currentDate:after.at(-1)?.transactionDate ?? baselineDate,sold,
      cumulativeSoldRatio:usable ? sold/baseline! : null, retentionRatio:usable ? balance!/baseline! : null,
      netReductionRatio:usable ? 1-balance!/baseline! : null, issues:[...new Set(issues)],points };
  });
  const planMap = new Map<string,TradingPlan>();
  for (const p of resolvePlanDisclosures(input.plans,input.reviews,asOf)) {
    const ownerMatches = [...new Set(transactions.flatMap(t=>t.evidence?.owners.filter(o=>nameKey(o.name)===nameKey(p.ownerName)).map(o=>ownerKey(o.cik))??[]))];
    const ownerCik = p.ownerCik ?? (ownerMatches.length===1 ? ownerMatches[0] : null);
    const known = accounts.filter(a=>a.owner===ownerCik && (!p.security || a.security===securityKey(p.security)));
    const security = p.security ?? (new Set(known.map(a=>a.security)).size===1 ? known[0]?.security : null) ?? null;
    const account = p.account ?? (known.length===1 ? known[0].account : null);
    planMap.set(p.id,{...p,ownerCik,security,account});
  }
  const plans = [...planMap.values()].map(p => {
    const owner = p.ownerCik ? ownerKey(p.ownerCik) : null;
    const matching = transactions.filter(t=>t.status==="included" && t.planStatus==="yes" && t.evidence?.planAdoptionDate===p.adopted &&
      owner && t.owner===owner && p.security && t.security===securityKey(p.security) && (!p.account || t.account===p.account) && t.transactionCode==="S" && t.acquiredDisposedCode==="D");
    const executed = matching.reduce((s,t)=>s+t.adjustedShares,0);
    const maximum = p.maxShares != null && p.adopted ? adjusted(p.maxShares,p.adopted) : null;
    const state = p.terminated && p.terminated<=asOf ? "已终止" : p.end && p.end<asOf ? "已到期" : p.start && p.start>asOf ? "待执行窗口" : "可能执行中";
    const baseAccount = accounts.find(a=>a.owner===owner && a.account===p.account && a.security===securityKey(p.security??""));
    const overlapping = [...planMap.values()].some(other=>other.id!==p.id && other.ownerCik && ownerKey(other.ownerCik)===owner && other.adopted && p.adopted && (!(other.terminated||other.end) || (other.terminated||other.end)!>=p.adopted) && (!(p.terminated||p.end) || (p.terminated||p.end)!>=other.adopted));
    const unresolvedLifecycle = [...planMap.values()].some(other=>other.ownerCik && ownerKey(other.ownerCik)===owner && other.status==="terminated" && !other.adopted);
    const unresolvedTrades = transactions.some(t=>t.owner===owner && t.transactionDate>=(p.adopted??asOf) && (t.status==="pending" || (t.transactionCode==="S" && t.status==="included" && t.planStatus!=="no" && t.evidence?.planAdoptionDate!==p.adopted)));
    const canCalculate = p.verified && p.rule10b51===true && maximum!=null && owner && p.security && p.account && p.adopted && cover(p.adopted) && !overlapping && !unresolvedLifecycle && !unresolvedTrades && executed<=maximum && !/共享|reduction|重叠/i.test(p.conditions);
    return { ...p, state, adjustedMaximum:maximum, linkedExecuted:executed,
      remainingUpperBound:canCalculate ? (state==="已终止" || state==="已到期" ? 0 : Math.max(0,maximum!-executed)) : null,
      plannedHoldingRatio:baseAccount?.current && !baseAccount.issues.length && maximum!=null ? maximum/baseAccount.current : null,
      calculationNote: canCalculate ? "仅扣除明确关联成交；剩余为条件性上限" : "缺少关联证据、覆盖或存在计划额度重叠；不汇总为剩余供给" };
  });
  const roleSelling = supply.flatMap(({security}) => [...new Set(accounts.filter(a=>a.security===security).map(a=>a.role))].map(role=>{
    const selected=transactions.filter(t=>t.status==="included" && t.security===security && t.transactionDate>=from && accounts.some(a=>a.role===role&&a.account===t.account&&a.security===t.security&&a.owner===t.owner));
    const sells=selected.filter(t=>t.transactionCode==="S"&&t.acquiredDisposedCode==="D").reduce((sum,t)=>sum+t.adjustedShares,0);
    const buys=selected.filter(t=>t.transactionCode==="P"&&t.acquiredDisposedCode==="A").reduce((sum,t)=>sum+t.adjustedShares,0);
    return {security,role,shares:sells,buys,net:sells-buys};
  }));
  return { asOf,from,coverage:input.coverage,market:input.market,truncated:!!input.truncated,
    transactions:transactions.filter(t=>t.transactionDate>=from),supply,accounts,plans,roleSelling,
    auditCount:transactions.filter(t=>t.status==="pending").length,
    reviewFacts:facts.map(f=>({id:f.id,key:f.key,revision:f.revision,kind:f.payload.kind,sourceUrl:f.sourceUrl,availableAt:f.availableAt})) };
}
export type OwnershipMonitorResult = ReturnType<typeof calculateOwnershipMonitor>;

export type TradeAccountHoldingMetric = {
  preTradeAccountShares: number | null;
  tradePctOfAccountShares: number | null;
};

/**
 * 计算每笔已确认交易对应的账户级交易前持股与交易占比（支持同日同份申报共用期末余额的 sharedFinal 批次）。
 * 注意：Form 4 第 5 列仅反映该证券下该直接/间接账户的持股，不等同于申报人跨全部账户的总持股。
 */
export function computeTradeAccountHoldings(
  transactions: readonly EconomicTransaction[],
): Map<string, TradeAccountHoldingMetric> {
  const result = new Map<string, TradeAccountHoldingMetric>();
  const batches = new Map<string, EconomicTransaction[]>();
  for (const t of transactions) {
    if (t.status !== "included" || !t.account || t.evidence?.derivative) continue;
    const key = `${t.accession}\0${t.transactionDate}\0${t.account}\0${t.security}`;
    const list = batches.get(key) ?? [];
    list.push(t);
    batches.set(key, list);
  }
  for (const batch of batches.values()) {
    const sharedFinal =
      batch.length > 1 &&
      batch[0].sharesOwnedAfter != null &&
      batch.every(t => t.sharesOwnedAfter === batch[0].sharesOwnedAfter);
    if (sharedFinal) {
      const finalShares = batch[0].sharesOwnedAfter!;
      if (!Number.isFinite(finalShares) || finalShares < 0) continue;
      const netDelta = batch.reduce(
        (sum, t) => sum + (t.acquiredDisposedCode === "D" ? -t.shares : t.shares),
        0,
      );
      const batchPre = finalShares - netDelta;
      const validPre = Number.isFinite(batchPre) && batchPre >= 0 ? batchPre : null;
      for (const t of batch) {
        result.set(t.id, {
          preTradeAccountShares: validPre,
          tradePctOfAccountShares: validPre != null && validPre > 0 ? t.shares / validPre : null,
        });
      }
      continue;
    }
    for (const t of batch) {
      const after = t.sharesOwnedAfter;
      if (after == null || !Number.isFinite(after) || after < 0) {
        result.set(t.id, { preTradeAccountShares: null, tradePctOfAccountShares: null });
        continue;
      }
      const delta = t.acquiredDisposedCode === "D" ? -t.shares : t.shares;
      const pre = after - delta;
      const validPre = Number.isFinite(pre) && pre >= 0 ? pre : null;
      result.set(t.id, {
        preTradeAccountShares: validPre,
        tradePctOfAccountShares: validPre != null && validPre > 0 ? t.shares / validPre : null,
      });
    }
  }
  return result;
}
