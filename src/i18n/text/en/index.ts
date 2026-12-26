import type { TextDict } from "@/i18n/text";

export const ALL_ENGLISH_TEXT_NAMESPACES = [
  "common",
  "macro",
  "markets",
  "equity",
  "institutions",
  "industryValuation",
  "content",
  "data",
  "research",
] as const;

export type EnglishTextNamespace = (typeof ALL_ENGLISH_TEXT_NAMESPACES)[number];

const LOADERS: Record<EnglishTextNamespace, () => Promise<{ default: TextDict }>> = {
  common: () => import("./common.json"),
  macro: () => import("./macro.json"),
  markets: () => import("./markets.json"),
  equity: () => import("./equity.json"),
  institutions: () => import("./institutions.json"),
  industryValuation: () => import("./industryValuation.json"),
  content: () => import("./content.json"),
  data: () => import("./data.json"),
  research: () => import("./research.json"),
};

const namespacePromiseCache = new Map<EnglishTextNamespace, Promise<TextDict>>();
const mergedPromiseCache = new Map<string, Promise<TextDict>>();

function loadNamespace(ns: EnglishTextNamespace): Promise<TextDict> {
  let cached = namespacePromiseCache.get(ns);
  if (!cached) {
    cached = LOADERS[ns]().then((m) => m.default);
    namespacePromiseCache.set(ns, cached);
  }
  return cached;
}

/**
 * 按需加载并模块级缓存指定英文文案模块组合。
 * 同一组合在进程生命周期内只做一次 Object.assign，避免每请求重复合并。
 */
export function loadEnglishTextNamespaces(
  namespaces: readonly EnglishTextNamespace[],
): Promise<TextDict> {
  if (namespaces.length === 0) return Promise.resolve({});
  const key = namespaces.join("+");
  let cached = mergedPromiseCache.get(key);
  if (!cached) {
    cached = Promise.all(namespaces.map(loadNamespace)).then((dicts) =>
      dicts.length === 1 ? dicts[0]! : (Object.assign({}, ...dicts) as TextDict),
    );
    mergedPromiseCache.set(key, cached);
  }
  return cached;
}

/**
 * 英文功能页全量文案（中文原文 → 英文，AI 初译 + 人工抽查），模块级缓存。
 * 供服务端 `getServerTr()` 与单测使用；客户端请通过 SegmentTextProvider 按路由按需下发。
 */
export function loadEnglishText(): Promise<TextDict> {
  return loadEnglishTextNamespaces(ALL_ENGLISH_TEXT_NAMESPACES);
}
