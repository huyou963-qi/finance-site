"use client";

import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { Link, useLocalePathname } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";

export const QUANT_NAV = [
  { href: "/quant/regime", label: "Regime", featureId: "quant-regime" },
  { href: "/quant/factor-research", label: "因子研究", featureId: "quant-factor-research" },
  { href: "/quant/screener", label: "选股器", featureId: "quant-screener" },
  { href: "/quant/backtest", label: "回测", featureId: "quant-backtest" },
  { href: "/quant/robustness", label: "稳健性", featureId: "quant-robustness" },
] as const;

function isNavActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function QuantSidebarNav({ mobile = false }: { mobile?: boolean }) {
  const tr = useTr();
  const pathname = useLocalePathname();
  const features = useVisibleFeatures();

  return (
    <nav
      className={
        mobile
          ? "flex gap-1 overflow-x-auto border-b border-fs-border bg-fs-elevated/40 p-2"
          : "flex flex-col gap-0.5 p-3"
      }
      aria-label={tr("量化研究分页")}
    >
      {QUANT_NAV.filter((item) => features.can(item.featureId)).map((item) => {
        const active = isNavActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-md text-sm transition outline-none focus-visible:ring-2 focus-visible:ring-fs-accent/50 ${
              mobile ? "shrink-0 whitespace-nowrap px-3 py-2.5" : "px-2.5 py-1.5"
            } ${
              active
                ? "bg-fs-accent-soft font-medium text-fs-accent-text"
                : "text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
            }`}
            aria-current={active ? "page" : undefined}
          >
            {tr(item.label)}
            {features.locked(item.featureId) ? (
              <span className="ml-1.5 rounded-sm bg-linear-to-r from-[#00c8ad] to-[#075f78] px-1 text-[10px] font-semibold leading-4 text-white">
                Pro
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
