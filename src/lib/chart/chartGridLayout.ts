export type ChartGridLayout = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Shared multi-chart grid class for both Macro and Stock Data workspaces.
 * - 1: 1×1
 * - 2: 2×1 (desktop)
 * - 3: 1×3 (desktop)
 * - 4: 2×2
 * - 5 / 6: 3×2 on lg+ (falls back to 2×3 on md) with equal-height rows
 */
export function chartGridClass(
  layout: ChartGridLayout,
  options?: { stacked?: boolean; gapClass?: string },
): string {
  const gap = options?.gapClass ?? "gap-1.5";
  if (options?.stacked) {
    return `flex w-full flex-col ${gap}`;
  }
  const base = `grid min-h-0 w-full flex-1 ${gap} md:auto-rows-fr`;
  switch (layout) {
    case 1:
      return `${base} grid-cols-1 md:grid-rows-1`;
    case 2:
      return `${base} grid-cols-1 md:grid-cols-2 md:grid-rows-1`;
    case 3:
      return `${base} grid-cols-1 md:grid-rows-3`;
    case 4:
      return `${base} grid-cols-1 md:grid-cols-2 md:grid-rows-2`;
    case 5:
    case 6:
      return `${base} grid-cols-1 md:grid-cols-2 md:grid-rows-3 lg:grid-cols-3 lg:grid-rows-2`;
  }
}
