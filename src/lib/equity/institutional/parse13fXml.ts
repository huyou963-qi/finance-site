/**
 * SEC EDGAR Form 13F 原生 XML 解析纯函数（快轨直抓用）。
 *
 * 复用 fast-xml-parser，支持：
 * 1. primary_doc.xml（edgarSubmission：headerData + formData.coverPage + formData.summaryPage）
 * 2. infotable.xml（informationTable.infoTable[]）
 *
 * 与慢轨 SEC Form 13F Data Set TSV 产出完全同构的标准化结构：
 * - 自动剥离 XML 命名空间前缀（ns1:/n1:/com: 等）；
 * - 金额自动按 filedAt < 2023-01-03 规则归一到美元；
 * - 同一份申报内按 (cusip, putCall) 聚合多投资决定权/多管理人分行；
 * - 仅保留 SSHPRNAMTTYPE=SH（或空）的权益/期权行，过滤 PRN 债券行。
 */

import { XMLParser } from "fast-xml-parser";
import {
  normalizeAmendmentType,
  normalizeCik,
  normalizePutCall,
  scaleValueToUsd,
  type AmendmentType,
  type PutCall,
} from "@/lib/quant/thirteenF";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (tagName) => {
    const low = tagName.toLowerCase();
    return low === "infotable" || low === "othermanager2";
  },
});

function getPropCI(rec: Record<string, unknown> | null, name: string): unknown {
  if (!rec) return undefined;
  if (name in rec) return rec[name];
  const low = name.toLowerCase();
  for (const k of Object.keys(rec)) {
    if (k.toLowerCase() === low) return rec[k];
  }
  return undefined;
}

/** 解析 13F XML 中常见日期："09-30-2025" / "2025-09-30" → "2025-09-30" */
export function parse13fXmlDate(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const mdy = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(s);
  if (mdy) {
    const mm = mdy[1]!.padStart(2, "0");
    const dd = mdy[2]!.padStart(2, "0");
    return `${mdy[3]}-${mm}-${dd}`;
  }
  return null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function textVal(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v).trim();
  const rec = asRecord(v);
  if (rec && "#text" in rec) return String(rec["#text"] ?? "").trim();
  return "";
}

function boolVal(v: unknown): boolean {
  const s = textVal(v).toUpperCase();
  return s === "TRUE" || s === "Y" || s === "YES" || s === "1";
}

function numVal(v: unknown): number | null {
  const s = textVal(v).replace(/,/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export type ParsedPrimaryDoc13f = {
  submissionType: string;
  filerCik: string;
  filerName: string;
  periodEndIso: string | null;
  isAmendment: boolean;
  amendmentType: AmendmentType | null;
  amendmentNo: number | null;
  isConfidentialOmitted: boolean;
  city: string | null;
  stateOrCountry: string | null;
  tableEntryTotal: number | null;
  tableValueTotalUsd: number | null;
};

/**
 * 解析 13F primary_doc.xml。
 * fallbackMeta 用于在个别老申报 XML 缺字段时回退到 submissions 索引元信息。
 */
export function parsePrimaryDocXml(
  xml: string,
  fallbackMeta: {
    filerCik: string;
    filedAtIso: string;
    submissionType?: string;
    periodEndIso?: string | null;
    filerName?: string | null;
  },
): ParsedPrimaryDoc13f {
  const doc = asRecord(xmlParser.parse(xml));
  const root = asRecord(doc?.edgarSubmission) ?? doc ?? {};
  const header = asRecord(root.headerData);
  const filerInfo = asRecord(header?.filerInfo);
  const filerCreds = asRecord(asRecord(filerInfo?.filer)?.credentials);
  const formData = asRecord(root.formData);
  const cover = asRecord(formData?.coverPage);
  const filingMgr = asRecord(cover?.filingManager);
  const address = asRecord(filingMgr?.address);
  const amendInfo = asRecord(cover?.amendmentInfo);
  const summary = asRecord(formData?.summaryPage);

  const submissionType =
    textVal(header?.submissionType).toUpperCase() ||
    (fallbackMeta.submissionType ?? "13F-HR").toUpperCase();
  const filerCik = normalizeCik(textVal(filerCreds?.cik) || fallbackMeta.filerCik);
  const filerName = (textVal(filingMgr?.name) || fallbackMeta.filerName || filerCik).slice(0, 256);

  const periodEndIso =
    parse13fXmlDate(cover?.reportCalendarOrQuarter) ??
    parse13fXmlDate(filerInfo?.periodOfReport) ??
    fallbackMeta.periodEndIso ??
    null;

  const isAmendment = boolVal(cover?.isAmendment) || submissionType.endsWith("/A");
  const rawAmendType = textVal(amendInfo?.amendmentType);
  const amendmentType = isAmendment ? normalizeAmendmentType(rawAmendType) : null;
  const amendNoRaw = numVal(cover?.amendmentNo ?? amendInfo?.amendmentNo);
  const amendmentNo = amendNoRaw != null ? Math.trunc(amendNoRaw) : null;

  const isConfidentialOmitted = boolVal(summary?.isConfidentialOmitted);
  const entryTotalRaw = numVal(summary?.tableEntryTotal);
  const tableEntryTotal = entryTotalRaw != null ? Math.trunc(entryTotalRaw) : null;
  const valueTotalRaw = numVal(summary?.tableValueTotal);
  const tableValueTotalUsd =
    valueTotalRaw != null ? scaleValueToUsd(valueTotalRaw, fallbackMeta.filedAtIso) : null;

  const city = textVal(address?.city).slice(0, 128) || null;
  const stateOrCountry = textVal(address?.stateOrCountry).slice(0, 64) || null;

  return {
    submissionType,
    filerCik,
    filerName,
    periodEndIso,
    isAmendment,
    amendmentType,
    amendmentNo,
    isConfidentialOmitted,
    city,
    stateOrCountry,
    tableEntryTotal,
    tableValueTotalUsd,
  };
}

export type AggregatedInfoTableHolding = {
  cusip: string;
  putCall: PutCall;
  nameOfIssuer: string;
  titleOfClass: string;
  shares: number;
  valueUsd: number;
};

/**
 * 解析 infotable.xml 并按 (cusip, putCall) 聚合（与慢轨 TSV 口径一致）。
 */
export function parseInfoTableXml(
  xml: string,
  filedAtIso: string,
  opts?: { includeOptions?: boolean },
): AggregatedInfoTableHolding[] {
  const includeOptions = opts?.includeOptions ?? true;
  const doc = asRecord(xmlParser.parse(xml));
  const table = asRecord(getPropCI(doc, "informationTable")) ?? doc ?? {};
  const rawInfo = getPropCI(table, "infoTable");
  const rawList = Array.isArray(rawInfo) ? rawInfo : rawInfo ? [rawInfo] : [];

  const acc = new Map<string, AggregatedInfoTableHolding>();
  for (const item of rawList) {
    const rec = asRecord(item);
    if (!rec) continue;
    const cusip = textVal(getPropCI(rec, "cusip")).toUpperCase();
    if (!cusip) continue;

    const shrs = asRecord(getPropCI(rec, "shrsOrPrnAmt"));
    const sshType = textVal(getPropCI(shrs, "sshPrnamtType")).toUpperCase();
    if (sshType && sshType !== "SH") continue;

    const rawPutCall = textVal(getPropCI(rec, "putCall"));
    const putCall = normalizePutCall(rawPutCall);
    if (rawPutCall && !putCall) continue;
    if (!includeOptions && putCall) continue;

    const shares = numVal(getPropCI(shrs, "sshPrnamt"));
    const rawValue = numVal(getPropCI(rec, "value"));
    if (shares == null || rawValue == null) continue;
    // 跳过全表保密占位申报里的空占位行（如 NBIM 2026Q3: cusip=000000000, shares=0, value=0）
    if (shares <= 0 && rawValue <= 0) continue;

    const valueUsd = scaleValueToUsd(rawValue, filedAtIso);
    const key = `${cusip}|${putCall}`;
    const existing = acc.get(key);
    if (!existing) {
      acc.set(key, {
        cusip,
        putCall,
        nameOfIssuer: textVal(getPropCI(rec, "nameOfIssuer")).slice(0, 256),
        titleOfClass: textVal(getPropCI(rec, "titleOfClass")).slice(0, 128),
        shares,
        valueUsd,
      });
    } else {
      existing.shares += shares;
      existing.valueUsd += valueUsd;
    }
  }

  return [...acc.values()];
}

export type SecDirectoryItem = {
  name: string;
  type?: string;
  size?: string | number;
};

/**
 * 从 EDGAR 申报目录 `index.json`（directory.item[]）定位 13F Information Table XML 文件名。
 * 排除 XSL 渲染页、primary_doc.xml 及非 XML 附件。
 */
export function find13fInfoTableXmlName(
  items: readonly SecDirectoryItem[],
  primaryDocument?: string | null,
): string | null {
  const primaryBase = primaryDocument ? primaryDocument.split("/").pop()?.toLowerCase() ?? "" : "";
  const xmlCandidates = items
    .map((it) => ({
      name: String(it.name ?? "").trim(),
      lower: String(it.name ?? "").trim().toLowerCase(),
      size: Number(it.size) || 0,
    }))
    .filter((it) => it.lower.endsWith(".xml"))
    .filter((it) => !it.lower.includes("xsl"))
    .filter((it) => it.lower !== primaryBase)
    .filter((it) => it.lower !== "primary_doc.xml")
    .filter((it) => !it.lower.endsWith("filingsummary.xml"))
    .filter((it) => !it.lower.endsWith("metalinks.xml"));

  if (!xmlCandidates.length) return null;
  // 优先文件名含 infotable / information / form13f / holding
  const preferred = xmlCandidates.find((it) => /info.?table|13f.*table|holding/i.test(it.lower));
  if (preferred) return preferred.name;
  // 其次取体积最大的非 primary_doc XML（13F 持仓表几乎恒大于 coverpage）
  xmlCandidates.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  return xmlCandidates[0]!.name;
}
