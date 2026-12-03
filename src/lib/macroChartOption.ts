/**
 * 宏观图表 ECharts Option 构建入口（薄 barrel）。
 *
 * 按图型拆分至 `src/lib/macroChart/` 子模块以降低单文件体量与并行改动冲突：
 * - `shared.ts`：类型、色板、轴范围、布局与年份解析
 * - `seasonalAndPie.ts`：季节性图与饼图
 * - `analyticalCharts.ts`：瀑布图、热力图、散点回归、箱线图与雷达图
 * - `timeSeries.ts`：主时序图（含 NBER 衰退与 Dalio Regime 区间着色）
 */
export * from "./macroChart/shared";
export * from "./macroChart/seasonalAndPie";
export * from "./macroChart/analyticalCharts";
export * from "./macroChart/timeSeries";
