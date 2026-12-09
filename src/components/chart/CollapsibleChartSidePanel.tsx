"use client";

import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { VerticalTabLabel } from "@/components/macro/VerticalTabLabel";

export type SidePanelTabItem<T extends string> = {
  id: T;
  label: string;
  /** Un-translated Chinese key passed to VerticalTabLabel (which translates internally). */
  railText: string;
  railTitle: string;
};

export type CollapsibleChartSidePanelProps<T extends string> = {
  open: boolean;
  asideStyle: CSSProperties;
  asideClassName?: string;
  onStartResize: (e: ReactMouseEvent) => void;
  onCollapse: () => void;
  onExpand: () => void;
  ariaLabel: string;
  resizeTitle: string;
  collapseTitle: string;
  expandTitle: string;
  tabs: readonly SidePanelTabItem<T>[];
  activeTab: T;
  onTabChange: (id: T) => void;
  onOpenTab: (id: T) => void;
  subHeader?: ReactNode;
  bodyClassName?: string;
  /** Responsive visibility prefix: e.g. "hidden md:flex" or "flex". Defaults to "hidden md:flex". */
  desktopVisibility?: string;
  children: ReactNode;
};

/**
 * Shared right-hand collapsible & resizable side panel for Macro and Stock Data charts.
 * Uses a centered chevron button on the vertical resize handle (matching the navbar/sidebar style).
 */
export function CollapsibleChartSidePanel<T extends string>({
  open,
  asideStyle,
  asideClassName = "",
  onStartResize,
  onCollapse,
  onExpand,
  ariaLabel,
  resizeTitle,
  collapseTitle,
  expandTitle,
  tabs,
  activeTab,
  onTabChange,
  onOpenTab,
  subHeader,
  bodyClassName = "min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5",
  desktopVisibility = "hidden md:flex",
  children,
}: CollapsibleChartSidePanelProps<T>) {
  if (open) {
    return (
      <>
        <div
          role="separator"
          aria-orientation="vertical"
          className={`group relative w-3 shrink-0 items-stretch border-x border-fs-border bg-fs-elevated/90 ${desktopVisibility}`}
        >
          <div
            title={resizeTitle}
            onMouseDown={onStartResize}
            className="absolute inset-0 cursor-col-resize hover:bg-fs-accent-soft/60"
          >
            <span className="mx-auto block h-full w-px bg-fs-border transition-colors group-hover:bg-fs-accent" />
          </div>
          <button
            type="button"
            onClick={onCollapse}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute left-1/2 top-1/2 z-10 flex h-7 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm border border-fs-border/70 bg-fs-elevated text-fs-muted shadow-sm transition hover:border-fs-accent hover:bg-fs-accent-soft hover:text-fs-text"
            title={collapseTitle}
            aria-label={collapseTitle}
          >
            <svg
              viewBox="0 0 10 14"
              className="h-3 w-2.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3.5 2.5 7.5 7l-4 4.5" />
            </svg>
          </button>
        </div>
        <aside
          aria-label={ariaLabel}
          className={`min-h-0 shrink-0 flex-col overflow-hidden bg-fs-bg ${desktopVisibility} ${asideClassName}`}
          style={asideStyle}
        >
          <div className="flex shrink-0 flex-col gap-1.5 border-b border-fs-border px-2 py-1.5">
            <div className="flex min-w-0 gap-0.5 rounded-md border border-fs-border/90 bg-fs-elevated p-0.5">
              {tabs.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onTabChange(id)}
                  className={`flex-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    activeTab === id
                      ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                      : "text-fs-muted hover:text-fs-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {subHeader}
          </div>
          <div className={bodyClassName}>{children}</div>
        </aside>
      </>
    );
  }

  return (
    <div className={`shrink-0 items-stretch ${desktopVisibility}`}>
      <div className="relative flex w-3 shrink-0 items-stretch border-l border-fs-border bg-fs-elevated/90">
        <button
          type="button"
          onClick={onExpand}
          className="absolute left-1/2 top-1/2 z-10 flex h-7 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm border border-fs-border/70 bg-fs-elevated text-fs-muted shadow-sm transition hover:border-fs-accent hover:bg-fs-accent-soft hover:text-fs-text"
          title={expandTitle}
          aria-label={expandTitle}
        >
          <svg
            viewBox="0 0 10 14"
            className="h-3 w-2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M6.5 2.5 2.5 7l4 4.5" />
          </svg>
        </button>
      </div>
      <div className="flex w-10 shrink-0 flex-col border-l border-fs-border bg-fs-bg/90">
        {tabs.map(({ id, railText, railTitle }, idx) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpenTab(id)}
            className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] leading-tight text-fs-muted transition hover:bg-fs-elevated hover:text-fs-text ${
              idx > 0 ? "border-t border-fs-border" : ""
            }`}
            title={railTitle}
          >
            <VerticalTabLabel text={railText} />
          </button>
        ))}
      </div>
    </div>
  );
}
