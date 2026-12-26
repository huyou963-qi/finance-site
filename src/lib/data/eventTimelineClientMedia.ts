/**
 * 客户端轻量事件时间轴配图兜底（~3 KB，零依赖 83 KB 静态正则/seed 目录）。
 * 静态图库与主题规则配图已由服务端 `marketEvents.ts` 预解析为 `event.imageUrl` 下发；
 * 客户端仅在缺失 `imageUrl` 时按需请求维基缩略图或回退关键词/时代公有领域占位图。
 */

export function wikipediaTitleFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /wikipedia\.org\/wiki\/([^#?]+)/i.exec(url);
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1]).replace(/_/g, " ");
  } catch {
    return m[1].replace(/_/g, " ");
  }
}

export async function fetchWikipediaThumbnail(
  pageTitle: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const slug = pageTitle.trim().replace(/ /g, "_");
  if (!slug) return null;
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`,
      { signal },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { thumbnail?: { source?: string } };
    return j.thumbnail?.source ?? null;
  } catch {
    return null;
  }
}

const ERA_FALLBACK_IMAGES: Record<string, string> = {
  建国宪政:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2e/Declaration_of_Independence_%281819%29%2C_by_John_Trumbull.jpg/440px-Declaration_of_Independence_%281819%29%2C_by_John_Trumbull.jpg",
  市场革命:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/5/57/Robert_Fulton%27s_steamboat_%22Clermont%22.jpg/440px-Robert_Fulton%27s_steamboat_%22Clermont%22.jpg",
  内战重建:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/13/Battle_of_Gettysburg%2C_by_Currier_and_Ives.png/440px-Battle_of_Gettysburg%2C_by_Currier_and_Ives.png",
  镀金时代:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4f/Official_program_-_Woman_suffrage_procession_March_3%2C_1913.jpg/440px-Official_program_-_Woman_suffrage_procession_March_3%2C_1913.jpg",
  大萧条:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/4/46/Breadline_in_the_U.S._during_the_Great_Depression_-_NARA_541884.jpg/440px-Breadline_in_the_U.S._during_the_Great_Depression_-_NARA_541884.jpg",
  二战动员:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2f/Raising_the_Flag_on_Iwo_Jima%2C_larger_-_edit1.jpg/440px-Raising_the_Flag_on_Iwo_Jima%2C_larger_-_edit1.jpg",
  战后黄金年代:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/6/6e/1950s_Family_Watching_Television.jpg/440px-1950s_Family_Watching_Television.jpg",
  滞胀时代:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/Gas_lines_in_the_U.S._-%281979%29.jpg/440px-Gas_lines_in_the_U.S._-%281979%29.jpg",
  新自由主义繁荣:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Reagan_and_Gorbachev_signing.jpg/440px-Reagan_and_Gorbachev_signing.jpg",
  金融危机时代:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Lehman_Brothers_Building_%28New_York%29.jpg/440px-Lehman_Brothers_Building_%28New_York%29.jpg",
};

const EVENT_KEYWORD_IMAGES: [RegExp, string][] = [
  [/广场协议|Plaza Accord/i, "https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/Plaza_Accord_signing.jpg/440px-Plaza_Accord_signing.jpg"],
  [/黑色星期一|Black Monday/i, "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/New_York_Stock_Exchange_-_trading_floor.jpg/440px-New_York_Stock_Exchange_-_trading_floor.jpg"],
  [/次贷危机|Lehman|雷曼/i, "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Lehman_Brothers_Building_%28New_York%29.jpg/440px-Lehman_Brothers_Building_%28New_York%29.jpg"],
  [/尼克松|Nixon.*shock|布雷顿森林/i, "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2c/Nixon_shock.jpg/440px-Nixon_shock.jpg"],
];

export function clientFallbackEventImage(
  title: string | null | undefined,
  eraTag?: string | null,
): string | null {
  const t = title ?? "";
  for (const [re, url] of EVENT_KEYWORD_IMAGES) {
    if (re.test(t)) return url;
  }
  if (eraTag && ERA_FALLBACK_IMAGES[eraTag]) return ERA_FALLBACK_IMAGES[eraTag];
  return null;
}

export async function resolveClientEventFallbackImage(
  opts: {
    imageUrl?: string | null;
    title: string | null | undefined;
    sourceUrl: string | null | undefined;
    eraTag?: string | null;
  },
  signal?: AbortSignal,
): Promise<string | null> {
  if (opts.imageUrl) return opts.imageUrl;

  const wikiTitle = wikipediaTitleFromUrl(opts.sourceUrl);
  if (wikiTitle) {
    const thumb = await fetchWikipediaThumbnail(wikiTitle, signal);
    if (thumb) return thumb;
  }

  return clientFallbackEventImage(opts.title, opts.eraTag);
}
