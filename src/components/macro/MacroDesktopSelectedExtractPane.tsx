"use client";

import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import {
  MacroExtractedDataBody,
  type MacroExtractedDataBodyProps,
} from "@/components/macro/MacroExtractedDataBody";
import {
  SelectedIndicatorsList,
  type SelectedIndicatorRowMeta,
} from "@/components/SelectedIndicatorsList";
import { MACRO_MAX_SERIES } from "@/lib/data/macroCatalog";
import type { MacroSelectedListItem } from "@/lib/macroSelectedList";
import { useTr } from "@/i18n/TextProvider";

export type MacroDesktopSelectedExtractPaneProps = {
  splitRef: RefObject<HTMLDivElement | null>;
  selectedPaneHeightPx: number | null;
  onStartResize: (e: ReactMouseEvent) => void;
  selectedListItems: MacroSelectedListItem[];
  selectedRowByKey: Map<string, SelectedIndicatorRowMeta>;
  onSelectedListChange: (items: MacroSelectedListItem[]) => void;
  onRemoveKey: (key: string) => void;
  onRenameKey: (key: string) => void;
  onLocateKey: (key: string) => void;
  showSource: boolean;
  displayCount: number;
  rawSelectedCount: number;
  onAddDivider: () => void;
  canExport: boolean;
  onExportCsv: () => void;
  onExportXlsx: () => void;
  extracted: MacroExtractedDataBodyProps;
};

/** 桌面端：已选指标 / 提取数据上下分栏。 */
export function MacroDesktopSelectedExtractPane({
  splitRef,
  selectedPaneHeightPx,
  onStartResize,
  selectedListItems,
  selectedRowByKey,
  onSelectedListChange,
  onRemoveKey,
  onRenameKey,
  onLocateKey,
  showSource,
  displayCount,
  rawSelectedCount,
  onAddDivider,
  canExport,
  onExportCsv,
  onExportXlsx,
  extracted,
}: MacroDesktopSelectedExtractPaneProps) {
  const tx = useTr();
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden">
      <div
        ref={splitRef}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <div
          className="flex min-h-0 flex-col"
          style={
            selectedPaneHeightPx != null
              ? { height: selectedPaneHeightPx, flex: "0 0 auto" }
              : { flex: "1 1 50%" }
          }
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-fs-border px-2 py-1 text-[11px] font-medium text-fs-muted">
            <span>
              {tx("已选指标")}
              <span className="ml-2 font-normal text-fs-secondary">
                {displayCount}
                <span className="ml-1 text-fs-muted">
                  {tx("（原始指标 {count}/{max}）", {
                    count: rawSelectedCount,
                    max: MACRO_MAX_SERIES,
                  })}
                </span>
              </span>
            </span>
            <button
              type="button"
              disabled={selectedListItems.length === 0}
              onClick={onAddDivider}
              className="rounded border border-fs-accent/50 bg-fs-accent-soft px-1.5 py-0 text-[10px] font-medium text-fs-accent-text hover:border-fs-accent disabled:opacity-40"
              title={tx("在列表末尾添加分割线")}
            >
              {tx("添加分割线")}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-t-lg border border-b-0 border-fs-border/90 bg-fs-bg/60">
            <SelectedIndicatorsList
              items={selectedListItems}
              rowByKey={selectedRowByKey}
              onChange={onSelectedListChange}
              onRemoveKey={onRemoveKey}
              onRenameKey={onRenameKey}
              onLocateKey={onLocateKey}
              showSource={showSource}
            />
          </div>
        </div>

        <div
          role="separator"
          aria-orientation="horizontal"
          title={tx("上下拖动调节已选指标与提取数据高度")}
          onMouseDown={onStartResize}
          className="group h-1.5 shrink-0 cursor-ns-resize border-y border-fs-border bg-fs-elevated/90 hover:bg-fs-accent-soft"
        >
          <span className="mx-auto block h-px w-full bg-fs-border group-hover:bg-fs-accent" />
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-fs-border px-2 py-1 text-[11px] font-medium text-fs-muted">
            <span>{tx("提取数据")}</span>
            <div className="flex items-center gap-1">
              <span className="font-normal text-fs-secondary">{tx("导出")}</span>
              <button
                type="button"
                disabled={!canExport}
                onClick={onExportCsv}
                title={tx("导出为 CSV")}
                className="rounded border border-fs-accent/50 bg-fs-accent-soft px-1.5 py-0 text-[10px] font-medium text-fs-accent-text hover:border-fs-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                CSV
              </button>
              <button
                type="button"
                disabled={!canExport}
                onClick={onExportXlsx}
                title={tx("导出为 Excel")}
                className="rounded border border-fs-accent/50 bg-fs-accent-soft px-1.5 py-0 text-[10px] font-medium text-fs-accent-text hover:border-fs-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                XLSX
              </button>
            </div>
          </div>
          <div
            className="min-h-0 flex-1 overflow-hidden rounded-b-lg border border-fs-border/90 bg-fs-bg/60"
            suppressHydrationWarning
          >
            <MacroExtractedDataBody {...extracted} />
          </div>
        </div>
      </div>
    </section>
  );
}
