import { prisma } from "@/lib/prisma";
import { getPublishedArticleBySlug } from "@/lib/articles/articleStore";
import { getMarketEventById } from "@/lib/data/marketEvents";
import { getWeeklyReportById, listWeeklyReports } from "@/lib/data/weeklyReports";
import { RELEASE_PACKAGE_CATALOG } from "@/lib/data/scheduler/releasePackageCatalog";
type ReleasePackageSpec = (typeof RELEASE_PACKAGE_CATALOG)[number];
import { describeIndicator } from "@/lib/market/indicators";
import { MarketError } from "@/lib/market/schema";
import { absoluteUrl } from "@/lib/seo/siteUrl";

export const contentFeatures = { article: "articles", weekly: "weekly", event: "events" } as const;
export type ResearchContent = keyof typeof contentFeatures;

export type LinkedMacroIndicator = {
  indicatorId: string;
  catalogKey: string;
  name: string;
  frequency: string;
  unit: string | null;
};

const matches = (query: string) => ({ contains: query, mode: "insensitive" as const });
const articleUrl = (slug: string) => absoluteUrl(`/articles/${encodeURIComponent(slug)}`);
const weeklyUrl = (id: string) => absoluteUrl(`/weekly?report=${encodeURIComponent(id)}`);
const eventUrl = () => absoluteUrl("/events");

function normalizeEventText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** 根据事件标题与显式 macroKeys 推断关联的官方发布包 */
export function inferReleasePackagesForEvent(title: string | null | undefined, macroKeys: readonly string[] = []): ReleasePackageSpec[] {
  const matched = new Map<string, ReleasePackageSpec>();
  const fredIds = new Set(
    macroKeys
      .map(k => (k.startsWith("fred:") ? k.slice(5) : k).trim().toUpperCase())
      .filter(Boolean),
  );
  const mdsCodes = new Set(
    macroKeys
      .map(k => (k.startsWith("mds:") ? k.slice(4) : k).trim())
      .filter(Boolean),
  );
  const normTitle = normalizeEventText(title ?? "");
  const compactTitle = normTitle.replace(/\s+/g, "");

  for (const pkg of RELEASE_PACKAGE_CATALOG) {
    if (pkg.members.fredSeriesIds?.some(id => fredIds.has(id.toUpperCase()))) {
      matched.set(pkg.id, pkg);
      continue;
    }
    if (pkg.members.instrumentCodes?.some(code => mdsCodes.has(code))) {
      matched.set(pkg.id, pkg);
      continue;
    }
    const labelZh = normalizeEventText(pkg.labelZh).replace(/\s+/g, "");
    const labelEn = pkg.labelEn ? normalizeEventText(pkg.labelEn) : "";
    const excluded = (pkg.calendar?.excludeKeywords ?? []).some(kw => normTitle.includes(kw.toLowerCase()));
    if (excluded) continue;
    if (labelZh.length >= 4 && compactTitle.includes(labelZh)) {
      matched.set(pkg.id, pkg);
      continue;
    }
    if (labelEn.length >= 5 && normTitle.includes(labelEn)) {
      matched.set(pkg.id, pkg);
      continue;
    }
    if ((pkg.calendar?.keywords ?? []).some(kw => kw.length >= 5 && normTitle.includes(kw.toLowerCase()))) {
      matched.set(pkg.id, pkg);
    }
  }
  return [...matched.values()];
}

/** 反向查找包含指定宏观指标（catalogKey / fredId / code）的发布包 */
export function releasePackagesForMacroKey(macroKey: string): ReleasePackageSpec[] {
  const trimmed = macroKey.trim();
  const fredId = (trimmed.startsWith("fred:") ? trimmed.slice(5) : trimmed).toUpperCase();
  const mdsCode = trimmed.startsWith("mds:") ? trimmed.slice(4) : trimmed;
  return RELEASE_PACKAGE_CATALOG.filter(pkg =>
    pkg.members.fredSeriesIds?.some(id => id.toUpperCase() === fredId)
    || pkg.members.instrumentCodes?.includes(mdsCode),
  );
}

/** 批量解析事件关联的站内宏观序列（显式 macroKeys + 发布包成员） */
async function resolveLinkedIndicatorsForEvents(
  events: readonly { title: string | null; macroKeys: string[] }[],
): Promise<Map<number, { releasePackageIds: string[]; indicators: LinkedMacroIndicator[] }>> {
  const perEvent = events.map(ev => {
    const pkgs = inferReleasePackagesForEvent(ev.title, ev.macroKeys);
    const fredIds = new Set<string>();
    const codes = new Set<string>();
    for (const key of ev.macroKeys) {
      if (key.startsWith("fred:")) fredIds.add(key.slice(5).trim().toUpperCase());
      else if (key.startsWith("mds:")) codes.add(key.slice(4).trim());
    }
    for (const pkg of pkgs) {
      for (const id of pkg.members.fredSeriesIds ?? []) fredIds.add(id.toUpperCase());
      for (const code of pkg.members.instrumentCodes ?? []) codes.add(code);
    }
    return { pkgs, fredIds, codes };
  });

  const allFredIds = [...new Set(perEvent.flatMap(e => [...e.fredIds]))];
  const allCodes = [...new Set(perEvent.flatMap(e => [...e.codes]))];
  const byFred = new Map<string, LinkedMacroIndicator>();
  const byCode = new Map<string, LinkedMacroIndicator>();

  if ((allFredIds.length || allCodes.length) && typeof prisma.instrument?.findMany === "function") {
    const orClauses: Record<string, unknown>[] = [];
    if (allFredIds.length) orClauses.push({ fredSeriesId: { in: allFredIds } });
    if (allCodes.length) orClauses.push({ code: { in: allCodes } });
    const rows = await prisma.instrument.findMany({
      where: { kind: "MACRO_SERIES", OR: orClauses },
    });
    for (const row of rows) {
      const desc = describeIndicator(row);
      const item: LinkedMacroIndicator = {
        indicatorId: desc.indicatorId,
        catalogKey: desc.catalogKey,
        name: desc.name,
        frequency: desc.frequency,
        unit: desc.unit,
      };
      if (row.fredSeriesId) byFred.set(row.fredSeriesId.toUpperCase(), item);
      byCode.set(row.code, item);
    }
  }

  const result = new Map<number, { releasePackageIds: string[]; indicators: LinkedMacroIndicator[] }>();
  perEvent.forEach((entry, idx) => {
    const seen = new Set<string>();
    const indicators: LinkedMacroIndicator[] = [];
    for (const fid of entry.fredIds) {
      const item = byFred.get(fid);
      if (item && !seen.has(item.indicatorId)) {
        seen.add(item.indicatorId);
        indicators.push(item);
      }
    }
    for (const code of entry.codes) {
      const item = byCode.get(code);
      if (item && !seen.has(item.indicatorId)) {
        seen.add(item.indicatorId);
        indicators.push(item);
      }
    }
    result.set(idx, {
      releasePackageIds: entry.pkgs.map(p => p.id),
      indicators: indicators.slice(0, 12),
    });
  });
  return result;
}

export async function searchResearchContent(
  kind: ResearchContent,
  query: string | undefined,
  limit: number,
  offset: number,
  opts?: { macroKey?: string },
) {
  const q = query?.trim() ?? "";
  if (kind !== "event" && !q) {
    throw new MarketError("INVALID_INPUT", "搜索文章或周报时必须提供 query");
  }
  if (kind === "article") {
    const rows = await prisma.article.findMany({
      where: { status: "published", OR: [{ title: matches(q) }, { summary: matches(q) }, { tags: { has: q } }] },
      orderBy: [{ publishedAt: "desc" }, { id: "asc" }], skip: offset, take: limit + 1,
      select: { slug: true, title: true, summary: true, publishedAt: true, category: true },
    });
    return {
      kind, hasMore: rows.length > limit,
      items: rows.slice(0, limit).map(row => ({ id: row.slug, title: row.title, summary: row.summary.slice(0, 400),
        publishedAt: row.publishedAt, category: row.category, websiteUrl: articleUrl(row.slug) })),
    };
  }

  if (kind === "weekly") {
    const { reports, total } = await listWeeklyReports({ query: q, limit, offset });
    return {
      kind, hasMore: offset + reports.length < total,
      items: reports.map(row => ({ id: row.id, title: row.meta.title, summary: row.meta.summaryOneLiner.slice(0, 400),
        weekEnding: row.weekEnding, websiteUrl: weeklyUrl(row.id) })),
    };
  }

  const macroKey = opts?.macroKey?.trim();
  if (!q && !macroKey) {
    throw new MarketError("INVALID_INPUT", "搜索市场事件时请提供 query 或 macroKey");
  }

  const orConditions: Record<string, unknown>[] = [];
  if (q) {
    orConditions.push({ title: matches(q) }, { content: matches(q) }, { tags: { has: q } });
  }
  if (macroKey) {
    let resolvedKey = macroKey;
    // 支持传入 Instrument UUID 自动换算为 catalogKey
    if (/^[0-9a-f-]{36}$/i.test(macroKey) && typeof prisma.instrument?.findFirst === "function") {
      const inst = await prisma.instrument.findFirst({ where: { id: macroKey } });
      if (inst) resolvedKey = describeIndicator(inst).catalogKey;
    }
    const candidateKeys = new Set<string>([resolvedKey]);
    if (!resolvedKey.includes(":")) {
      candidateKeys.add(`fred:${resolvedKey.toUpperCase()}`);
      candidateKeys.add(`mds:${resolvedKey}`);
    } else if (resolvedKey.startsWith("fred:")) {
      candidateKeys.add(resolvedKey.slice(5).toUpperCase());
    }
    const pkgs = releasePackagesForMacroKey(resolvedKey);
    for (const pkg of pkgs) {
      for (const fid of pkg.members.fredSeriesIds ?? []) candidateKeys.add(`fred:${fid}`);
      if (pkg.labelZh) orConditions.push({ title: matches(pkg.labelZh) });
      if (pkg.labelEn) orConditions.push({ title: matches(pkg.labelEn) });
    }
    orConditions.push({ macroKeys: { hasSome: [...candidateKeys] } });
  }

  const rows = await prisma.marketEvent.findMany({
    where: { isPublic: true, OR: orConditions },
    orderBy: [{ occurredAt: "desc" }, { id: "asc" }], skip: offset, take: limit + 1,
    select: { id: true, title: true, occurredAt: true, eventType: true, importance: true, macroKeys: true },
  });
  const sliced = rows.slice(0, limit);
  const linkedMap = await resolveLinkedIndicatorsForEvents(
    sliced.map(r => ({ title: r.title, macroKeys: r.macroKeys ?? [] })),
  );
  return {
    kind,
    hasMore: rows.length > limit,
    items: sliced.map((row, idx) => {
      const linked = linkedMap.get(idx);
      return {
        id: row.id,
        title: row.title,
        occurredAt: row.occurredAt,
        eventType: row.eventType,
        importance: row.importance,
        macroKeys: row.macroKeys ?? [],
        linkedReleasePackageIds: linked?.releasePackageIds ?? [],
        linkedIndicators: linked?.indicators ?? [],
        websiteUrl: eventUrl(),
      };
    }),
  };
}

function bodyPage(body: string, offset: number) {
  const end = Math.min(body.length, offset + 12000);
  // Keep a Unicode surrogate pair in the same page.
  const boundary = /[\uD800-\uDBFF]/.test(body[end - 1] ?? "") && end < body.length ? end - 1 : end;
  return { offset, body: body.slice(offset, boundary), nextOffset: boundary < body.length ? boundary : null };
}

export async function getResearchContent(kind: ResearchContent, id: string, offset: number) {
  if (kind === "article") {
    const row = await getPublishedArticleBySlug(id);
    if (!row) throw new MarketError("NOT_FOUND", "研究内容不存在");
    return { kind, id, title: row.title, publishedAt: row.publishedAt, dataCutoff: row.dataCutoff,
      ...bodyPage(row.bodyMarkdown, offset), websiteUrl: articleUrl(row.slug) };
  }

  if (kind === "weekly") {
    const row = await getWeeklyReportById(id);
    if (!row) throw new MarketError("NOT_FOUND", "研究内容不存在");
    return { kind, id, title: row.meta.title, weekEnding: row.weekEnding,
      ...bodyPage(row.bodyMarkdown, offset), websiteUrl: weeklyUrl(row.id) };
  }

  const row = await getMarketEventById(id);
  if (!row) throw new MarketError("NOT_FOUND", "研究内容不存在");
  const linkedMap = await resolveLinkedIndicatorsForEvents([{ title: row.title, macroKeys: row.macroKeys ?? [] }]);
  const linked = linkedMap.get(0);
  return {
    kind,
    id,
    title: row.title,
    occurredAt: row.occurredAt,
    eventType: row.eventType,
    importance: row.importance,
    countries: row.countries,
    tags: row.tags,
    macroKeys: row.macroKeys,
    linkedReleasePackageIds: linked?.releasePackageIds ?? [],
    linkedIndicators: linked?.indicators ?? [],
    payload: row.payload,
    ...bodyPage(row.content, offset),
    websiteUrl: eventUrl(),
  };
}
