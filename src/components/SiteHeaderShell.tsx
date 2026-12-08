"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { GekkoTechWordmark } from "@/components/brand/GekkoTechWordmark";
import { SiteHeaderNav } from "@/components/SiteHeaderNav";
import { Link } from "@/i18n/navigation";

const HEADER_COLLAPSED_KEY = "gekkotech:site-header-collapsed";

function HeaderChevron({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      viewBox="0 0 14 10"
      className="h-2.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={collapsed ? "M2.5 3 7 7.5 11.5 3" : "M2.5 7 7 2.5 11.5 7"} />
    </svg>
  );
}

export function SiteHeaderShell() {
  const t = useTranslations("nav");
  const [collapsed, setCollapsed] = useState(false);
  const prevCollapsedRef = useRef(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(HEADER_COLLAPSED_KEY) === "1") {
        setCollapsed(true);
      }
    } catch {
      // 隐私模式或禁用存储时默认保持展开
    }
  }, []);

  useEffect(() => {
    if (prevCollapsedRef.current === collapsed) return;
    prevCollapsedRef.current = collapsed;
    // 通知监听 window resize 的图表组件同步重算高度
    const frame = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [collapsed]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HEADER_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // 忽略存储写入异常
      }
      return next;
    });
  }, []);

  return (
    <header
      className={
        collapsed
          ? "relative z-[100] shrink-0"
          : "relative z-[100] shrink-0 border-b border-fs-border bg-white/95 backdrop-blur"
      }
    >
      <div
        id="site-header-bar"
        aria-hidden={collapsed || undefined}
        className={
          collapsed
            ? "hidden"
            : "flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 max-md:py-0.5 max-md:pl-3 max-md:pr-1 lg:px-6"
        }
      >
        <Link href="/" className="shrink-0">
          <GekkoTechWordmark size="sm" />
        </Link>
        <SiteHeaderNav />
      </div>
      {collapsed ? (
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={false}
          aria-controls="site-header-bar"
          aria-label={t("expandHeader")}
          title={t("expandHeader")}
          className="group relative flex h-3 w-full cursor-pointer items-center justify-center border-b border-fs-border bg-fs-elevated/90 transition hover:bg-fs-accent-soft/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fs-accent/50 max-md:h-5"
        >
          <span
            className="block h-px w-full bg-fs-border transition-colors group-hover:bg-fs-accent"
            aria-hidden="true"
          />
          <span className="absolute left-1/2 top-1/2 z-10 flex h-3.5 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm border border-fs-border/80 bg-fs-elevated text-fs-muted shadow-sm transition group-hover:border-fs-accent group-hover:bg-fs-accent-soft group-hover:text-fs-text max-md:h-5 max-md:w-12 max-md:rounded-md">
            <HeaderChevron collapsed={true} />
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={true}
          aria-controls="site-header-bar"
          aria-label={t("collapseHeader")}
          title={t("collapseHeader")}
          className="absolute bottom-0 left-1/2 z-10 flex h-3.5 w-10 -translate-x-1/2 translate-y-1/2 cursor-pointer items-center justify-center rounded-sm border border-fs-border/80 bg-fs-elevated text-fs-muted shadow-sm transition hover:border-fs-accent hover:bg-fs-accent-soft hover:text-fs-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-accent/50 max-md:h-4 max-md:w-12 max-md:rounded-md max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-top-2 max-md:after:bottom-0"
        >
          <HeaderChevron collapsed={false} />
        </button>
      )}
    </header>
  );
}
