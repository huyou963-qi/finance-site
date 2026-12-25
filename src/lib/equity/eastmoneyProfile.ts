/**
 * 东方财富美股 F10 公司资料（中文公司名、中文业务简介、成立年份、董事长等）
 * 与英文简介兜底翻译（当东方财富无中文简介时，回退翻译 FMP 英文原文并落库缓存）。
 */

export type EastmoneyUsProfile = {
  fullCode: string;
  shortNameZh?: string;
  nameZh?: string;
  nameEn?: string;
  industryZh?: string;
  descriptionZh?: string;
  chairman?: string;
  foundedDate?: string;
  employees?: number;
  incorporatedZh?: string;
  officeAddress?: string;
  website?: string;
  phone?: string;
  listedDate?: string;
  fiscalDate?: string;
  isin?: string;
};

function cleanEmStr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/\u3000/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s === "--" || s === "-" || s === "null") return undefined;
  return s;
}

function cleanEmProfileText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.replace(/\r\n/g, "\n").replace(/[\u3000\t]+/g, " ").replace(/[ ]{2,}/g, " ").trim();
  if (!s || s === "--" || s === "-") return undefined;
  return s;
}

function parseEmEmployees(v: unknown): number | undefined {
  const s = cleanEmStr(v);
  if (!s) return undefined;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

export function eastmoneySuffixOrder(exchangeHint?: string | null): readonly string[] {
  const ex = (exchangeHint ?? "").toUpperCase();
  if (ex.includes("NYSE") && !ex.includes("AMERICAN") && !ex.includes("ARCA")) {
    return ["N", "O", "A"];
  }
  if (ex.includes("AMEX") || ex.includes("AMERICAN") || ex.includes("CBOE") || ex.includes("BATS")) {
    return ["A", "N", "O"];
  }
  // Nasdaq 默认优先 .O
  return ["O", "N", "A"];
}

export function eastmoneyCodeCandidates(symbol: string, exchangeHint?: string | null): string[] {
  const base = symbol.trim().toUpperCase();
  const normalizedVariants = base.includes("-")
    ? [base.replace(/-/g, "_"), base.replace(/-/g, "."), base]
    : [base];
  const suffixes = eastmoneySuffixOrder(exchangeHint);
  const out: string[] = [];
  for (const sfx of suffixes) {
    for (const variant of normalizedVariants) {
      out.push(`${variant}.${sfx}`);
    }
  }
  return out;
}

export async function fetchEastmoneyUsProfile(
  symbol: string,
  exchangeHint?: string | null,
  timeoutMs = 7_000,
): Promise<EastmoneyUsProfile | null> {
  const candidates = eastmoneyCodeCandidates(symbol, exchangeHint).slice(0, 4);
  for (const fullCode of candidates) {
    try {
      const url = `https://emweb.securities.eastmoney.com/PC_USF10/CompanyInfo/PageAjax?fullCode=${encodeURIComponent(fullCode)}`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: {
          gszl?: Record<string, unknown>[];
          zqzl?: Record<string, unknown>[];
        };
      };
      const gszl = json.data?.gszl?.[0];
      const zqzl = json.data?.zqzl?.[0];
      if (!gszl || typeof gszl !== "object") continue;

      const nameZh = cleanEmStr(gszl.COMPNAMECN);
      const shortNameZh = cleanEmStr(gszl.SECURITYSHORTNAME) ?? cleanEmStr(zqzl?.SECURITYSHORTNAME);
      const descriptionZh = cleanEmProfileText(gszl.COMPPROFILE);
      const nameEn = cleanEmStr(gszl.COMPNAME);
      if (!nameZh && !shortNameZh && !descriptionZh && !nameEn) continue;

      return {
        fullCode,
        shortNameZh,
        nameZh,
        nameEn,
        industryZh: cleanEmStr(gszl.INDUSTRY),
        descriptionZh,
        chairman: cleanEmStr(gszl.CHAIRMAN),
        foundedDate: cleanEmStr(gszl.FOUNDDATE),
        employees: parseEmEmployees(gszl.EMPLOYNUM),
        incorporatedZh: cleanEmStr(gszl.ADDRESS),
        officeAddress: cleanEmStr(gszl.OFFICEADDRESS),
        website: cleanEmStr(gszl.WEBSITE),
        phone: cleanEmStr(gszl.PHONE),
        listedDate: cleanEmStr(zqzl?.LISTEDDATE),
        fiscalDate: cleanEmStr(zqzl?.FISCALDATE),
        isin: cleanEmStr(zqzl?.ISINCODE),
      };
    } catch {
      // 单候选失败继续尝试下一个交易所后缀
    }
  }
  return null;
}

/** 按句子边界切分英文长段，避免超出免费翻译接口单次字符限制 */
export function splitTextChunks(text: string, maxChars: number): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (!buf) {
      if (s.length <= maxChars) {
        buf = s;
      } else {
        for (let i = 0; i < s.length; i += maxChars) {
          chunks.push(s.slice(i, i + maxChars));
        }
      }
      continue;
    }
    if (buf.length + 1 + s.length <= maxChars) {
      buf = `${buf} ${s}`;
    } else {
      chunks.push(buf);
      buf = s.length <= maxChars ? s : "";
      if (s.length > maxChars) {
        for (let i = 0; i < s.length; i += maxChars) {
          chunks.push(s.slice(i, i + maxChars));
        }
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

async function translateChunkGoogle(chunk: string, timeoutMs: number): Promise<string | null> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(chunk)}`;
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as unknown;
  if (!Array.isArray(json) || !Array.isArray(json[0])) return null;
  const parts = (json[0] as unknown[])
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
    .join("")
    .trim();
  return parts || null;
}

async function translateChunkMyMemory(chunk: string, timeoutMs: number): Promise<string | null> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=en|zh-CN`;
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
  };
  if (json.responseStatus !== 200) return null;
  const text = json.responseData?.translatedText?.trim();
  if (!text || /MYMEMORY WARNING/i.test(text)) return null;
  return text;
}

/**
 * 兜底英译中：仅在东方财富无中文简介且 FMP 有英文简介时触发，结果落库缓存 30 天。
 * 优先 Google Translate gtx，失败时回退 MyMemory（按 450 字分片），均失败返回 null。
 */
export async function translateEnToZh(text: string, timeoutMs = 6_000): Promise<string | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. 尝试 Google Translate gtx
  try {
    const chunks = splitTextChunks(trimmed, 1400);
    const out: string[] = [];
    for (const chunk of chunks) {
      const t = await translateChunkGoogle(chunk, timeoutMs);
      if (!t) throw new Error("google empty");
      out.push(t);
    }
    if (out.length > 0) return out.join("");
  } catch {
    // 不可达或超时时退回 MyMemory
  }

  // 2. 尝试 MyMemory（单段上限 500 字符）
  try {
    const chunks = splitTextChunks(trimmed, 440).slice(0, 8);
    const out: string[] = [];
    for (const chunk of chunks) {
      const t = await translateChunkMyMemory(chunk, timeoutMs);
      if (!t) return null;
      out.push(t);
    }
    if (out.length > 0) return out.join("");
  } catch {
    // 静默降级
  }

  return null;
}
