"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ReportBugButton } from "@/components/errors/ReportBugButton";
import { UserAccountMenu } from "@/components/UserAccountMenu";
import { IconClose, IconMenu } from "@/components/mobile/mobileIcons";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { useViewerAccess } from "@/components/ViewerAccessProvider";
import { ENGLISH_FEATURE_ID } from "@/i18n/locales";
import { Link, useLocalePathname } from "@/i18n/navigation";

const linkBase =
  "relative inline-flex min-h-12 items-center whitespace-nowrap font-semibold transition-colors outline-none after:absolute after:bottom-1 after:h-0.5 after:rounded-full after:bg-linear-to-r after:from-[#00c8ad] after:to-[#075f78] after:opacity-0 after:transition-opacity focus-visible:ring-2 focus-visible:ring-fs-accent/50 max-md:min-h-10 max-md:rounded-md max-md:text-sm";

/** 字号与内边距：英文标签更长，较窄的桌面宽度下收紧一点，避免顶栏折成两行 */
const linkSize = {
  zh: "px-2.5 text-[15px] tracking-[0.025em] after:left-2.5 after:right-2.5",
  en: "px-2 text-[14px] tracking-normal after:left-2 after:right-2 2xl:px-2.5 2xl:text-[15px] 2xl:after:left-2.5 2xl:after:right-2.5",
} as const;

/** 量化下的分页：顶栏「量化」入口指向第一个可见项，页内通过侧边栏切换 */
const QUANT_LINKS = [
  { href: "/quant/regime", featureId: "quant-regime" },
  { href: "/quant/factor-research", featureId: "quant-factor-research" },
  { href: "/quant/screener", featureId: "quant-screener" },
  { href: "/quant/backtest", featureId: "quant-backtest" },
  { href: "/quant/robustness", featureId: "quant-robustness" },
] as const;

/** 指标预测下的分页：宏观下拉里的「指标预测」入口指向第一个可见项 */
const FORECAST_LINKS = [
  { href: "/forecast/us-cpi", featureId: "forecast-us-cpi" },
  { href: "/forecast/us-nfp", featureId: "forecast-us-nfp" },
  { href: "/forecast/us-gdp", featureId: "forecast-us-gdp" },
] as const;

const EQUITY_LINKS = [
  { href: "/equity/data", labelKey: "equityStockData", featureId: "equity-stock-data", match: ["/equity/data"] },
  { href: "/equity/industries", labelKey: "equityIndustries", featureId: "equity-industries", match: ["/equity/industries"] },
  { href: "/equity/sectors", labelKey: "equitySectors", featureId: "equity-sectors", match: ["/equity/sectors"] },
  { href: "/equity/ownership", labelKey: "equityOwnership", featureId: "equity-ownership", match: ["/equity/ownership"] },
  { href: "/equity/institutions", labelKey: "equityInstitutions", featureId: "equity-institutions", match: ["/equity/institutions"] },
  { href: "/investments", labelKey: "investments", featureId: "investments", match: ["/investments"] },
] as const;

const TOOL_LINKS = [
  { href: "/ai-connections", labelKey: "aiConnections", featureId: "research-mcp" },
  { href: "/markets-tools", labelKey: "toolKlineRange", featureId: "tools-kline-range" },
  { href: "/tools/statistical-analysis", labelKey: "toolStatisticalAnalysis", featureId: "tools-statistical-analysis" },
] as const;

const QUANT_MATCH = [
  "/quant",
  "/equity/screener",
  "/equity/backtest",
  "/equity/robustness",
  "/equity/factor-research",
  "/equity/regime",
] as const;

/** 已上线的 Pro 专属功能、当前身份无权时，在入口旁加的小标记 */
function ProMark() {
  return (
    <span className="ml-1.5 rounded-sm bg-linear-to-r from-[#00c8ad] to-[#075f78] px-1 text-[10px] font-semibold leading-4 tracking-normal text-white">
      Pro
    </span>
  );
}

function matchesAny(pathname: string, bases: readonly string[]): boolean {
  return bases.some((b) => pathname === b || pathname.startsWith(`${b}/`));
}

type NavLeaf = {
  href: string;
  label: string;
  active: boolean;
  pro?: boolean;
};

type NavEntry =
  | { kind: "link"; id: string; item: NavLeaf }
  | { kind: "group"; id: string; label: string; active: boolean; items: NavLeaf[] };

/** 如果某分组当前只有 1 个可见项，自动降级为直达链接；0 项则返回 null */
function toNavEntry(id: string, label: string, items: NavLeaf[]): NavEntry | null {
  if (items.length === 0) return null;
  if (items.length === 1) return { kind: "link", id, item: items[0] };
  return {
    kind: "group",
    id,
    label,
    active: items.some((i) => i.active),
    items,
  };
}

/** 手机端（< 768px）导航抽屉：与桌面端保持完全一致的分组结构 */
function MobileNavDrawer({
  open,
  onClose,
  entries,
  showLanguage,
  pricingActive,
}: {
  open: boolean;
  onClose: () => void;
  entries: NavEntry[];
  showLanguage: boolean;
  pricingActive: boolean;
}) {
  const t = useTranslations("nav");
  const tLang = useTranslations("language");
  if (!open) return null;

  const row = (item: NavLeaf) => (
    <Link
      key={item.href}
      href={item.href}
      onClick={onClose}
      aria-current={item.active ? "page" : undefined}
      className={`flex h-11 items-center rounded-lg px-3 text-base transition ${
        item.active
          ? "bg-fs-accent-soft font-semibold text-fs-accent-text"
          : "text-fs-text active:bg-fs-elevated"
      }`}
    >
      {item.label}
      {item.pro ? <ProMark /> : null}
    </Link>
  );

  return createPortal(
    <div className="fixed inset-0 z-[10000] md:hidden">
      <button
        type="button"
        aria-label={t("closeMenu")}
        className="absolute inset-0 bg-black/45"
        onClick={onClose}
      />
      <nav
        aria-label={t("siteNavigation")}
        className="absolute inset-y-0 right-0 flex w-[min(300px,calc(100vw-64px))] flex-col bg-fs-bg shadow-2xl"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-fs-border pl-4 pr-1">
          <span className="text-sm font-semibold text-fs-text">{t("drawerTitle")}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-fs-secondary active:bg-fs-elevated"
          >
            <IconClose size={22} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <div className="flex flex-col gap-1">
            {entries.map((entry) =>
              entry.kind === "link" ? (
                <div key={entry.id}>{row(entry.item)}</div>
              ) : (
                <div key={entry.id} className="pt-2 first:pt-0">
                  <p className="px-3 pb-1 text-xs font-medium text-fs-muted">{entry.label}</p>
                  <div className="flex flex-col gap-0.5">{entry.items.map(row)}</div>
                </div>
              ),
            )}
          </div>
          <div className="mx-3 my-3 h-px bg-fs-border" />
          {row({ href: "/pricing", label: t("proMembership"), active: pricingActive })}
          {showLanguage ? (
            <div className="flex h-12 items-center justify-between px-3">
              <span className="text-base text-fs-text">{tLang("label")}</span>
              <LanguageSwitcher />
            </div>
          ) : null}
        </div>
      </nav>
    </div>,
    document.body,
  );
}

export function SiteHeaderNav() {
  const pathname = useLocalePathname();
  const sharedViewer = useViewerAccess();
  const [fallbackMe, setFallbackMe] = useState<{ username: string; role: string } | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const navGroupRef = useRef<HTMLDivElement>(null);
  const features = useVisibleFeatures();
  const t = useTranslations("nav");
  const locale = useLocale();
  const showLanguage = features.can(ENGLISH_FEATURE_ID);

  useEffect(() => {
    if (sharedViewer) return;
    const ac = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as { user?: { username: string; role: string } };
      })
      .then((j) => {
        if (!ac.signal.aborted) setFallbackMe(j?.user ?? null);
      })
      .catch(() => {
        if (!ac.signal.aborted) setFallbackMe(null);
      });
    return () => ac.abort();
  }, [sharedViewer, pathname]);

  const me = sharedViewer ? sharedViewer.user : fallbackMe;

  useEffect(() => {
    setOpenMenu(null);
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!navGroupRef.current?.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const isAdmin = me?.role === "admin";

  const linkClass = (active: boolean) =>
    `${linkBase} ${linkSize[locale]} ${
      active
        ? "text-[#062f42] after:opacity-100"
        : "text-fs-muted hover:text-[#062f42]"
    }`;

  // 1. 行情（直达）
  const marketsEntry: NavEntry | null = features.can("markets")
    ? {
        kind: "link",
        id: "markets",
        item: {
          href: "/markets",
          label: t("markets"),
          active: matchesAny(pathname, ["/markets", "/equity/stocks"]),
          pro: features.locked("markets"),
        },
      }
    : null;

  // 2. 宏观（下拉：宏观数据、指标预测）
  const forecastHref = FORECAST_LINKS.find((f) => features.can(f.featureId))?.href ?? null;
  const macroItems: NavLeaf[] = [
    ...(features.can("macro")
      ? [
          {
            href: "/macro",
            label: t("macro"),
            active: matchesAny(pathname, ["/macro"]),
            pro: features.locked("macro"),
          },
        ]
      : []),
    ...(forecastHref
      ? [
          {
            href: forecastHref,
            label: t("forecast"),
            active: matchesAny(pathname, ["/forecast"]),
          },
        ]
      : []),
  ];
  const macroEntry = toNavEntry("macro", t("macroGroup"), macroItems);

  // 3. 美股（下拉：股票数据、美股行业、美股历史、持股监控、机构持仓、投资记录）
  const equityItems: NavLeaf[] = EQUITY_LINKS.filter((item) => features.can(item.featureId)).map(
    (item) => ({
      href: item.href,
      label: t(item.labelKey),
      active: matchesAny(pathname, item.match),
      pro: features.locked(item.featureId),
    }),
  );
  const equityEntry = toNavEntry("equity", t("equityGroup"), equityItems);

  // 4. 量化（直达，页内侧边栏切换）
  const quantHref = QUANT_LINKS.find((q) => features.can(q.featureId))?.href ?? null;
  const quantEntry: NavEntry | null = quantHref
    ? {
        kind: "link",
        id: "quant",
        item: {
          href: quantHref,
          label: t("quant"),
          active: matchesAny(pathname, QUANT_MATCH),
        },
      }
    : null;

  // 5. 研究（下拉：AI周度观察、专题文章、时间线、管理员发布文章）
  const articleEditorActive = matchesAny(pathname, ["/articles/editor"]);
  const articlesListActive = matchesAny(pathname, ["/articles"]) && !articleEditorActive;
  const researchItems: NavLeaf[] = [
    ...(features.can("weekly")
      ? [
          {
            href: "/weekly",
            label: t("weekly"),
            active: matchesAny(pathname, ["/weekly"]),
            pro: features.locked("weekly"),
          },
        ]
      : []),
    ...(features.can("articles")
      ? [
          {
            href: "/articles",
            label: t("articles"),
            active: articlesListActive,
            pro: features.locked("articles"),
          },
        ]
      : []),
    ...(features.can("events")
      ? [
          {
            href: "/events",
            label: t("events"),
            active: matchesAny(pathname, ["/events"]),
            pro: features.locked("events"),
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            href: "/articles/editor",
            label: t("publishArticle"),
            active: articleEditorActive,
          },
        ]
      : []),
  ];
  const researchEntry = toNavEntry("research", t("researchGroup"), researchItems);

  // 6. 工具（下拉：AI 数据连接、K线区间统计、统计分析）
  const toolItems: NavLeaf[] = TOOL_LINKS.filter((item) => features.can(item.featureId)).map(
    (item) => ({
      href: item.href,
      label: t(item.labelKey),
      active: matchesAny(pathname, [item.href]),
      pro: features.locked(item.featureId),
    }),
  );
  const toolsEntry = toNavEntry("tools", t("tools"), toolItems);

  const entries: NavEntry[] = [
    marketsEntry,
    macroEntry,
    equityEntry,
    quantEntry,
    researchEntry,
    toolsEntry,
  ].filter((e): e is NavEntry => e !== null);

  return (
    <nav className="flex min-w-0 flex-1 items-center gap-1">
      <div
        ref={navGroupRef}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-1 max-md:hidden"
      >
        {entries.map((entry) => {
          if (entry.kind === "link") {
            return (
              <Link
                key={entry.id}
                href={entry.item.href}
                className={linkClass(entry.item.active)}
                aria-current={entry.item.active ? "page" : undefined}
              >
                {entry.item.label}
                {entry.item.pro ? <ProMark /> : null}
              </Link>
            );
          }
          const isOpen = openMenu === entry.id;
          return (
            <div key={entry.id} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => setOpenMenu((cur) => (cur === entry.id ? null : entry.id))}
                className={`${linkClass(entry.active)} cursor-pointer`}
              >
                {entry.label}
                <span
                  className={`ml-1 text-[10px] opacity-70 transition-transform ${
                    isOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden
                >
                  ▾
                </span>
              </button>
              {isOpen ? (
                <div
                  role="menu"
                  className="absolute left-0 top-full z-50 mt-1 min-w-[10.5rem] rounded-lg border border-fs-border bg-fs-elevated py-1 shadow-lg"
                >
                  {entry.items.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      role="menuitem"
                      className={`flex items-center justify-between gap-2 whitespace-nowrap px-3.5 py-2 text-sm transition ${
                        item.active
                          ? "bg-fs-accent-soft font-medium text-fs-accent-text"
                          : "text-fs-text hover:bg-fs-bg hover:text-[#062f42]"
                      }`}
                      aria-current={item.active ? "page" : undefined}
                      onClick={() => setOpenMenu(null)}
                    >
                      <span>{item.label}</span>
                      {item.pro ? <ProMark /> : null}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5 max-md:gap-0.5">
        {showLanguage ? <LanguageSwitcher className="max-md:hidden" /> : null}
        <Link
          href="/pricing"
          className={linkClass(matchesAny(pathname, ["/pricing"]))}
        >
          {t("pro")}
        </Link>
        <ReportBugButton />
        <UserAccountMenu />
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          aria-label={t("openMenu")}
          aria-expanded={mobileNavOpen}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-fs-secondary active:bg-fs-elevated md:hidden"
        >
          <IconMenu size={22} />
        </button>
      </div>
      <MobileNavDrawer
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        entries={entries}
        showLanguage={showLanguage}
        pricingActive={matchesAny(pathname, ["/pricing"])}
      />
    </nav>
  );
}
