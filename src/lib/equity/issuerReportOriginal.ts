import { XMLParser, XMLValidator } from "fast-xml-parser";
import { fetchSecJson, fetchSecText, secDocumentUrl } from "./secEdgar";
import type { SecDailyIndexEntry } from "./dailyDisclosurePolicy";
import { extractIssuerReports } from "./issuerFinancialReports";

type XmlNode = Record<string, unknown>;
const local = (name: string) => name.split(":").at(-1);
const nodes = (raw: unknown): XmlNode[] => (Array.isArray(raw) ? raw : [raw]).filter((item): item is XmlNode => Boolean(item) && typeof item === "object");
const children = (node: XmlNode | undefined,name: string) => Object.entries(node ?? {})
  .filter(([key]) => !key.startsWith("@_") && local(key) === name).flatMap(([,value]) => nodes(value));
const value = (node?: XmlNode) => String(node?.["#text"] ?? "").trim();
const attr = (node: XmlNode | undefined,name: string) => String(node?.["@_" + name] ?? "");
const validDate = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day));
const NS_GAAP = /^https?:\/\/(?:fasb\.org|xbrl\.us)\/us-gaap\/20\d{2}(?:-\d{2}-\d{2})?$/;
const NS_IFRS = /^https?:\/\/xbrl\.ifrs\.org\/taxonomy\/20\d{2}-\d{2}-\d{2}\/ifrs-full$/;

type RawPoint = { val:number; end:string; start?:string; filed:string; form:string; accn:string };
type FactTaxonomy = Record<string,{units:Record<string,RawPoint[]>}>;
type Filing = Pick<SecDailyIndexEntry, "accession"|"form"|"filedAt">;

export function reportsFromIssuerInstance(xml: string, cik: number, filing: Filing) {
  if (Buffer.byteLength(xml,"utf8") > 16 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) {
    throw new Error("Invalid or oversized SEC XBRL instance");
  }
  const parsed = new XMLParser({ ignoreAttributes:false, parseTagValue:false, parseAttributeValue:false,
    processEntities:false, alwaysCreateTextNode:true, trimValues:true }).parse(xml) as XmlNode;
  const root = children(parsed,"xbrl")[0];
  if (!root) return [];
  const ns = new Map(Object.entries(root).filter(([key]) => key.startsWith("@_xmlns:")).map(([key,uri]) => [key.slice(8),String(uri)]));
  const contexts = new Map<string,{start?:string;end:string}>();
  for (const context of children(root,"context")) {
    const entity = children(context,"entity")[0], period = children(context,"period")[0];
    if (!entity || !period || children(entity,"segment").length || children(context,"scenario").length) continue;
    const identifier = children(entity,"identifier")[0];
    if (!/^https?:\/\/www\.sec\.gov\/CIK$/.test(attr(identifier,"scheme")) || Number(value(identifier)) !== cik) continue;
    const end = value(children(period,"endDate")[0]) || value(children(period,"instant")[0]);
    const start = value(children(period,"startDate")[0]);
    if (!validDate(end) || (start && (!validDate(start) || start > end))) continue;
    const id = attr(context,"id");
    if (!id || contexts.has(id)) throw new Error("Ambiguous SEC context");
    contexts.set(id,{end,...(start ? {start} : {})});
  }
  const units = new Map<string,string>();
  for (const unit of children(root,"unit")) {
    const measures = children(unit,"measure");
    if (measures.length !== 1 || children(unit,"divide").length) continue;
    const [prefix,currency] = value(measures[0]).split(":");
    if (ns.get(prefix) === "http://www.xbrl.org/2003/iso4217" && /^[A-Z]{3}$/.test(currency ?? "")) units.set(attr(unit,"id"),currency);
  }
  const facts: Record<string,FactTaxonomy> = { "us-gaap":{},"ifrs-full":{} };
  let count = 0;
  for (const [qname,items] of Object.entries(root)) {
    const [prefix,tag] = qname.split(":");
    if (!tag) continue;
    const uri = ns.get(prefix) ?? "";
    const taxonomy = NS_GAAP.test(uri) ? "us-gaap" : NS_IFRS.test(uri) ? "ifrs-full" : null;
    if (!taxonomy) continue;
    for (const entry of nodes(items)) {
      const context = contexts.get(attr(entry,"contextRef"));
      const currency = units.get(attr(entry,"unitRef"));
      const amount = value(entry);
      if (!context || !currency || !/^[+-]?\d+(?:\.\d+)?$/.test(amount) || Math.abs(Number(amount)) > Number.MAX_SAFE_INTEGER) continue;
      const concept = facts[taxonomy][tag] ??= {units:{}};
      (concept.units[currency] ??= []).push({...context,val:Number(amount),filed:filing.filedAt,form:filing.form,accn:filing.accession});
      if (++count > 30_000) throw new Error("SEC instance exceeds fact limit");
    }
  }
  return extractIssuerReports({cik,facts},{asOf:filing.filedAt,allowDomesticAnnual:true,allowDomesticQuarterly:true});
}

export async function fetchOriginalIssuerReports(cik: number, filing: Filing) {
  if (!/^\d{10}-\d{2}-\d{6}$/.test(filing.accession)) return [];
  const url = (filename: string) => secDocumentUrl(String(cik),filing.accession,filename);
  const index = await fetchSecJson<{directory?:{item?:Array<{name:string;size:number|string}>}}>(url("index.json"),12_000);
  const files = (index.directory?.item ?? []).filter(file => /^[\w.-]+_htm\.xml$/i.test(file.name) &&
    Number(file.size) > 0 && Number(file.size) <= 16 * 1024 * 1024);
  if (files.length !== 1) return [];
  return reportsFromIssuerInstance(await fetchSecText(url(files[0].name),16_000),cik,filing);
}
