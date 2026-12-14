"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CommonLinksMenu } from "@/components/CommonLinksMenu";
import { ReportBugButton } from "@/components/errors/ReportBugButton";
import { UserAccountMenu } from "@/components/UserAccountMenu";
import { IconClose, IconMenu } from "@/components/mobile/mobileIcons";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { ENGLISH_FEATURE_ID } from "@/i18n/locales";
import { Link, useLocalePathname } from "@/i18n/navigation";

const linkBase =
  "relative inline-flex min-h-12 items-center whitespace-nowrap font-semibold transition-colors outline-none after:absolute after:bottom-1 after:h-0.5 after:rounded-full after:bg-linear-to-r after:from-[#00c8ad] after:to-[#075f78] after:opacity-0 after:transition-opacity focus-visible:ring-2 focus-visible:ring-fs-accent/50 max-md:min-h-10 max-md:rounded-md max-md:text-sm";

/** 字号与内边距：英文标签更长，较窄的桌面宽度下收紧一点，避免顶栏折成两行 */
const linkSize = {
  zh: "px-2.5 text-[15px] tracking-[0.025em] after:left-2.5 after:right-2.5",
  en: "px-1.5 text-[14px] tracking-normal after:left-1.5 after:right-1.5 2xl:px-2.5 2xl:text-[15px] 2xl:after:left-2.5 2xl:after:right-2.5",
} as const;

const TOOL_LINKS = [
  { href: "/ai-connections", labelKey: "aiConnections", featureId: "research-mcp" },
  { href: "/markets-tools", labelKey: "toolKlineRange", featureId: "tools-kline-range" },
  {
    href: "/tools/statistical-analysis",
    labelKey: "toolStatisticalAnalysis",
    featureId: "tools-statistical-analysis",
  },
] as const;

/** 量化下的分页：顶栏「量化」入口指向第一个可见项 */
const QUANT_LINKS = [
  { href: "/quant/regime", featureId: "quant-regime" },
  { href: "/quant/factor-research", featureId: "quant-factor-research" },
  { href: "/quant/screener", featureId: "quant-screener" },
  { href: "/quant/backtest", featureId: "quant-backtest" },
  { href: "/quant/robustness", featureId: "quant-robustness" },
] as const;

/** 指标预测下的分页：顶栏「指标预测」入口指向第一个可见项 */
const FORECAST_LINKS = [
  { href: "/forecast/us-cpi", featureId: "forecast-us-cpi" },
  { href: "/forecast/us-nfp", featureId: "forecast-us-nfp" },
  { href: "/forecast/us-gdp", featureId: "forecast-us-gdp" },
] as const;

/** 顶栏主入口：featureId 由管理员在 /admin/feature-access 控制可见性 */
const MAIN_LINKS = [
  { featureId: "markets", href: "/markets", labelKey: "markets", match: ["/markets", "/equity/stocks"] },
  { featureId: "macro", href: "/macro", labelKey: "macro", match: ["/macro"] },
  {
    featureId: "equity-industries",
    href: "/equity/industries",
    labelKey: "equityIndustries",
    match: ["/equity/industries"],
  },
  {
    featureId: "equity-sectors",
    href: "/equity/sectors",
    labelKey: "equitySectors",
    match: ["/equity/sectors"],
  },
  {
    featureId: "equity-ownership",
    href: "/equity/ownership",
    labelKey: "equityOwnership",
    match: ["/equity/ownership"],
  },
  {
    featureId: "equity-institutions",
    href: "/equity/institutions",
    labelKey: "equityInstitutions",
    match: ["/equity/institutions"],
  },
  {
    featureId: "equity-stock-data",
    href: "/equity/data",
    labelKey: "equityStockData",
    match: ["/equity/data"],
  },
  {
    featureId: "investments",
    href: "/investments",
    labelKey: "investments",
    match: ["/investments"],
  },
  { featureId: "events", href: "/events", labelKey: "events", match: ["/events"] },
  { featureId: "weekly", href: "/weekly", labelKey: "weekly", match: ["/weekly"] },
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
    <span className="ml-1 rounded-sm bg-linear-to-r from-[#00c8ad] to-[#075f78] px-1 text-[10px] font-semibold leading-4 tracking-normal text-white">
      Pro
    </span>
  );
}

function matchesAny(pathname: string, bases: readonly string[]): boolean {
  return bases.some((b) => pathname === b || pathname.startsWith(`${b}/`));
}

type MobileNavLink = { href: string; label: string; active: boolean; pro?: boolean };

/** 手机端（< 768px）导航抽屉：顶栏入口收进右侧抽屉 */
function MobileNavDrawer({
  open,
  onClose,
  links,
  toolLinks,
  showLanguage,
}: {
  open: boolean;
  onClose: () => void;
  links: MobileNavLink[];
  toolLinks: MobileNavLink[];
  showLanguage: boolean;
}) {
  const t = useTranslations("nav");
  const tLang = useTranslations("language");
  if (!open) return null;

  const row = (item: MobileNavLink) => (
    <Link
      key={item.href}
      href={item.href}
      onClick={onClose}
      aria-current={item.active ? "page" : undefined}
      className={`flex h-12 items-center rounded-lg px-3 text-base transition ${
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
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
          <div className="flex flex-col gap-0.5">{links.map(row)}</div>
          {toolLinks.length > 0 ? (
            <>
              <p className="mt-3 px-3 pb-1 text-xs font-medium text-fs-muted">{t("tools")}</p>
              <div className="flex flex-col gap-0.5">{toolLinks.map(row)}</div>
            </>
          ) : null}
          <div className="mx-3 my-3 h-px bg-fs-border" />
          {row({ href: "/pricing", label: t("proMembership"), active: false })}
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
  const [me, setMe] = useState<{ username: string; role: "admin" | "user" } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const features = useVisibleFeatures();
  const t = useTranslations("nav");
  const locale = useLocale();
  const showLanguage = features.can(ENGLISH_FEATURE_ID);

  const articlesActive = matchesAny(pathname, ["/articles"]);
  const quantActive = matchesAny(pathname, QUANT_MATCH);
  const visibleTools = TOOL_LINKS.filter((t) => features.can(t.featureId));
  const toolsActive = matchesAny(
    pathname,
    TOOL_LINKS.map((t) => t.href),
  );
  const quantHref = QUANT_LINKS.find((q) => features.can(q.featureId))?.href ?? null;
  const forecastActive = matchesAny(pathname, ["/forecast"]);
  const forecastHref = FORECAST_LINKS.find((f) => features.can(f.featureId))?.href ?? null;

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as { user?: { username: string; role: "admin" | "user" } };
      })
      .then((j) => setMe(j?.user ?? null))
      .catch(() => setMe(null));
  }, [pathname]);

  useEffect(() => {
    setToolsOpen(false);
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!toolsRef.current?.contains(e.target as Node)) setToolsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [toolsOpen]);

  const isAdmin = me?.role === "admin";

  const linkClass = (active: boolean) =>
    `${linkBase} ${linkSize[locale]} ${
      active
        ? "text-[#062f42] after:opacity-100"
        : "text-fs-muted hover:text-[#062f42]"
    }`;

  // 主入口顺序：行情、宏观、指标预测、美股行业、美股历史、持股监控、机构持仓、股票数据、投资记录、量化、时间线、
  // AI周度观察、文章。指标预测与量化是带分页的分组入口，插在对应位置。
  const marketAndMacroLinks = MAIN_LINKS.slice(0, 2);
  const beforeQuant = MAIN_LINKS.slice(2, 8);
  const afterQuant = MAIN_LINKS.slice(8);

  const renderMain = (items: readonly (typeof MAIN_LINKS)[number][]) =>
    items
      .filter((item) => features.can(item.featureId))
      .map((item) => {
        const active = matchesAny(pathname, item.match);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={linkClass(active)}
            aria-current={active ? "page" : undefined}
          >
            {t(item.labelKey)}
            {features.locked(item.featureId) ? <ProMark /> : null}
          </Link>
        );
      });

  const mainMobileLinks = (items: readonly (typeof MAIN_LINKS)[number][]): MobileNavLink[] =>
    items
      .filter((item) => features.can(item.featureId))
      .map((item) => ({
        href: item.href,
        label: t(item.labelKey),
        active: matchesAny(pathname, item.match),
        pro: features.locked(item.featureId),
      }));

  const mobileLinks: MobileNavLink[] = [
    ...mainMobileLinks(marketAndMacroLinks),
    ...(forecastHref ? [{ href: forecastHref, label: t("forecast"), active: forecastActive }] : []),
    ...mainMobileLinks(beforeQuant),
    ...(quantHref ? [{ href: quantHref, label: t("quant"), active: quantActive }] : []),
    ...mainMobileLinks(afterQuant),
    ...(features.can("articles") || isAdmin
      ? [
          {
            href: isAdmin ? "/articles/editor" : "/articles",
            label: isAdmin ? t("publishArticle") : t("articles"),
            active: articlesActive,
          },
        ]
      : []),
  ];
  const mobileToolLinks: MobileNavLink[] = visibleTools.map((item) => ({
    href: item.href,
    label: t(item.labelKey),
    active: matchesAny(pathname, [item.href]),
    pro: features.locked(item.featureId),
  }));

  return (
    <nav className="flex min-w-0 flex-1 items-center gap-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 max-md:hidden">
        {renderMain(marketAndMacroLinks)}
        {forecastHref ? (
          <Link
            href={forecastHref}
            className={linkClass(forecastActive)}
            aria-current={forecastActive ? "page" : undefined}
          >
            {t("forecast")}
          </Link>
        ) : null}
        {renderMain(beforeQuant)}
        {quantHref ? (
          <Link
            href={quantHref}
            className={linkClass(quantActive)}
            aria-current={quantActive ? "page" : undefined}
          >
            {t("quant")}
          </Link>
        ) : null}
        {renderMain(afterQuant)}
        {features.can("articles") || isAdmin ? (
          <Link
            href={isAdmin ? "/articles/editor" : "/articles"}
            className={linkClass(articlesActive)}
            aria-current={articlesActive ? "page" : undefined}
          >
            {isAdmin ? t("publishArticle") : t("articles")}
          </Link>
        ) : null}
        {visibleTools.length > 0 ? (
          <div ref={toolsRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((v) => !v)}
              className={linkClass(toolsActive)}
            >
              {t("tools")}
              <span className="ml-0.5 text-[10px] opacity-70" aria-hidden>
                ▾
              </span>
            </button>
            {toolsOpen ? (
              <div
                role="menu"
                className="absolute left-0 top-full z-50 mt-1 min-w-[9.5rem] rounded-md border border-fs-border bg-fs-elevated py-1 shadow-lg"
              >
                {visibleTools.map((item) => {
                  const active = matchesAny(pathname, [item.href]);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      role="menuitem"
                      className={`block px-3 py-1.5 text-sm transition ${
                        active
                          ? "bg-fs-accent-soft text-fs-accent-text"
                          : "text-fs-text hover:bg-fs-elevated hover:text-fs-text"
                      }`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setToolsOpen(false)}
                    >
                      {t(item.labelKey)}
                      {features.locked(item.featureId) ? <ProMark /> : null}
                    </Link>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
        {isAdmin ? <CommonLinksMenu me={me} /> : null}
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
        links={mobileLinks}
        toolLinks={mobileToolLinks}
        showLanguage={showLanguage}
      />
    </nav>
  );
}
