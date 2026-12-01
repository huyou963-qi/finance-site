import { formatMacroDisplayNumber } from "@/lib/formatMacroValue";

/** 估算文本在 12px 表格中的显示宽度（CJK 计 2 单位，其余 1 单位） */
export function estimateTableTextWidthUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return units;
}

export function tableCellDisplayText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  return formatMacroDisplayNumber(value);
}

export function tableColumnWidthPx(units: number, minPx = 72, maxPx = 360): number {
  const px = Math.ceil(units * 6.5) + 16;
  return Math.min(maxPx, Math.max(minPx, px));
}
