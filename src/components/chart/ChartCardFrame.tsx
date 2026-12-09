"use client";

import type { ReactNode } from "react";

export type ChartCardFrameProps = {
  title?: string;
  subtitle?: string;
  badge?: string;
  badgeAriaLabel?: string;
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
  bodyClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
};

/**
 * Shared single-chart card container used by both Macro and Stock Data charts:
 * compact single-line header + top-right chart number badge + full-height plot area.
 */
export function ChartCardFrame({
  title,
  subtitle,
  badge,
  badgeAriaLabel,
  selected = false,
  onSelect,
  className = "",
  bodyClassName = "",
  footer,
  children,
}: ChartCardFrameProps) {
  const interactive = Boolean(onSelect);
  const showHeader = Boolean(title || subtitle || badge);

  return (
    <article
      onClick={onSelect}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border bg-fs-bg transition-colors ${
        interactive ? "cursor-pointer" : ""
      } ${
        selected
          ? "border-fs-accent ring-1 ring-fs-accent/20"
          : interactive
            ? "border-fs-border hover:border-fs-accent/45"
            : "border-fs-border"
      } ${className}`}
    >
      {showHeader ? (
        <header className="flex shrink-0 items-center justify-between gap-2 px-2.5 pb-0.5 pt-1.5">
          <div className="flex min-w-0 items-baseline gap-1.5 truncate">
            {title ? (
              <h3 className="truncate text-xs font-semibold tracking-tight text-fs-text">{title}</h3>
            ) : null}
            {subtitle ? <span className="truncate text-[10px] text-fs-muted">{subtitle}</span> : null}
          </div>
          {badge ? (
            onSelect ? (
              <button
                type="button"
                aria-label={badgeAriaLabel ?? badge}
                aria-pressed={selected}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect();
                }}
                className={`shrink-0 rounded border px-1.5 py-0 text-[10px] leading-4 transition ${
                  selected
                    ? "border-fs-accent/40 bg-fs-accent-soft font-medium text-fs-accent-text"
                    : "border-fs-border bg-fs-bg text-fs-muted hover:text-fs-text"
                }`}
              >
                {badge}
              </button>
            ) : (
              <span className="shrink-0 rounded border border-fs-border bg-fs-bg px-1.5 py-0 text-[10px] leading-4 text-fs-muted">
                {badge}
              </span>
            )
          ) : null}
        </header>
      ) : null}
      <div className={`min-h-0 flex-1 overflow-hidden px-1 pb-1 ${bodyClassName}`}>{children}</div>
      {footer}
    </article>
  );
}
