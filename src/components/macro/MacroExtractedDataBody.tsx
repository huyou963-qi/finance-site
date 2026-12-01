"use client";

import type { MacroPayload } from "@/lib/data/types";
import {
  MacroExtractedDataTable,
  type MacroExtractedTableColumn,
  type MacroExtractedTableWidths,
} from "@/components/MacroExtractedDataTable";
import { useTr } from "@/i18n/TextProvider";

export type MacroExtractedDataBodyProps = {
  loading: boolean;
  error: string | null;
  payload: MacroPayload | null;
  columns: MacroExtractedTableColumn[];
  valueByKey: Map<string, (number | null)[]>;
  rowIndices: number[];
  widths: MacroExtractedTableWidths;
  timeSort: "asc" | "desc";
  onToggleTimeSort: () => void;
};

/** 提取数据区：加载 / 错误 / 空态 + 数据表。 */
export function MacroExtractedDataBody({
  loading,
  error,
  payload,
  columns,
  valueByKey,
  rowIndices,
  widths,
  timeSort,
  onToggleTimeSort,
}: MacroExtractedDataBodyProps) {
  const tx = useTr();
  if (loading) {
    return (
      <p className="px-3 py-6 text-center text-xs text-fs-muted">{tx("正在加载…")}</p>
    );
  }
  if (error) {
    return (
      <p className="px-3 py-6 text-center text-xs text-amber-500">
        {tx("加载失败：")}
        {error}
      </p>
    );
  }
  if (payload) {
    return (
      <MacroExtractedDataTable
        payload={payload}
        columns={columns}
        valueByKey={valueByKey}
        rowIndices={rowIndices}
        widths={widths}
        timeSort={timeSort}
        onToggleTimeSort={onToggleTimeSort}
      />
    );
  }
  return (
    <p className="px-3 py-6 text-center text-xs text-fs-muted">
      {tx("点击「提取数据」后，各指标数值将显示在此处。")}
    </p>
  );
}
