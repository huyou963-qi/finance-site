import type { MacroPayload } from "@/lib/data/types";
import type {
  MacroDerivedCalc,
  MacroSeriesCalcConfigMap,
} from "@/lib/data/macroPresetTemplates";
import {
  DEFAULT_SERIES_CALC_CONFIG,
  collectAlignedPeriodKeys,
  deriveSeries,
  applyUnitAdjust,
  resampleSeries,
  resolveSeriesCalcConfig,
  seriesToAlignedValueMap,
  type SeriesWorking,
} from "@/lib/data/macroSeriesWorking";
import {
  buildMacroSeriesCalcSuffix,
  decorateMacroSeriesDisplayName,
  effectiveMacroSeriesUnit,
} from "@/lib/macroSeriesDisplayName";
import {
  applyMacroSeriesSteps,
  compactMacroSeries,
  evaluateAdvancedMacroCalculation,
  sortMacroDerivedCalculations,
  type MacroCalculationSeries,
} from "@/lib/macroCalculationEngine";
import { trailingMean } from "@/lib/macroRolling";
import { applyMacroSeriesOp } from "@/lib/data/macroSeriesTransform";
import type { MacroSeriesVisualConfigMap } from "@/lib/macroChartOption";

export type BuildMacroDisplayPayloadArgs = {
  rawPayload: MacroPayload | null;
  selectedKeys: Iterable<string>;
  seriesCalcConfigMap: MacroSeriesCalcConfigMap;
  derivedCalcs: MacroDerivedCalc[];
  catalogLabelByKey: Map<string, string>;
  mdsUnitByKey: ReadonlyMap<string, string>;
  orderedDisplayKeys: readonly string[];
  resolveSeriesLabel: (key: string) => string;
  effectiveSeriesVisualMap: MacroSeriesVisualConfigMap;
};

/**
 * Pure display-layer transform for macro chart payload:
 * variant-key cloning, unit/resample/op (or steps), derived calcs, and period alignment.
 */
export function buildMacroDisplayPayload({
  rawPayload,
  selectedKeys,
  seriesCalcConfigMap,
  derivedCalcs,
  catalogLabelByKey,
  mdsUnitByKey,
  orderedDisplayKeys,
  resolveSeriesLabel,
  effectiveSeriesVisualMap,
}: BuildMacroDisplayPayloadArgs): MacroPayload | null {
  if (!rawPayload) return null;

  // unified API 会把 `mds:key::variant` 去重为基础 key；在展示层按模板选中的
  // 变体键复制同一原始序列，再分别执行期末/年度等重采样配置。
  const rawSeriesInputs = [...rawPayload.series];
  const rawByKey = new Map(
    rawPayload.series
      .map((series) => [series.key?.trim() ?? "", series] as const)
      .filter(([key]) => Boolean(key)),
  );
  const inputKeys = new Set(rawSeriesInputs.map((series) => series.key?.trim() ?? ""));
  for (const selectedKey of selectedKeys) {
    const variantAt = selectedKey.indexOf("::");
    if (variantAt < 0 || inputKeys.has(selectedKey)) continue;
    const baseKey = selectedKey.slice(0, variantAt);
    const baseSeries = rawByKey.get(baseKey);
    if (!baseSeries) continue;
    rawSeriesInputs.push({ ...baseSeries, key: selectedKey });
    inputKeys.add(selectedKey);
  }

  const work: SeriesWorking[] = rawSeriesInputs
    .map((s) => {
      const key = s.key?.trim();
      if (!key) return null;
      const cfg = resolveSeriesCalcConfig(key, seriesCalcConfigMap);
      const scaled = s.data.map((v) => {
        const adjusted = applyUnitAdjust(v, cfg.unit);
        return adjusted == null ? null : adjusted * (cfg.scale ?? 1);
      });
      // v2 运算链按用户排列顺序执行；没有 steps 的历史模板继续走原有固定管线。
      // 先压缩掉由其他更高频序列引入的空档，再执行单序列计算，避免差分/环比/滚动窗口被跨频 null 破坏。
      const compacted = compactMacroSeries(rawPayload.categories, scaled);
      let outCategories = compacted.categories;
      let transformed: (number | null)[];
      if (cfg.steps?.length) {
        const stepped = applyMacroSeriesSteps(outCategories, compacted.data, cfg.steps);
        outCategories = stepped.categories;
        transformed = stepped.data;
      } else {
        let outValues = cfg.rollingWindow
          ? trailingMean(compacted.data, cfg.rollingWindow)
          : compacted.data;
        if (cfg.frequency !== "keep") {
          const sampled = resampleSeries(
            outCategories,
            outValues,
            cfg.frequency,
            cfg.resampleMethod,
          );
          outCategories = sampled.categories;
          outValues = sampled.data;
        }
        transformed = applyMacroSeriesOp(outCategories, outValues, cfg.op);
      }
      const label = resolveSeriesLabel(key) || catalogLabelByKey.get(key) || s.name;
      const suffix = buildMacroSeriesCalcSuffix(cfg);
      const baseName = suffix ? `${label}（${suffix}）` : label;
      const unit = effectiveMacroSeriesUnit(key, cfg, mdsUnitByKey);
      const axis = effectiveSeriesVisualMap[key]?.axis;
      return {
        key,
        name: decorateMacroSeriesDisplayName(baseName, { unit, axis }),
        categories: outCategories,
        data: transformed,
        unit,
      } as SeriesWorking;
    })
    .filter((x): x is SeriesWorking => Boolean(x));

  if (work.length === 0) {
    return { ...rawPayload, categories: [], series: [] };
  }

  const byKey = new Map(work.map((x) => [x.key, x]));
  const rawInputByKey = new Map(
    rawSeriesInputs
      .map((series) => {
        const key = series.key?.trim();
        if (!key) return null;
        const compacted = compactMacroSeries(rawPayload.categories, series.data);
        return [key, {
          key,
          name: series.name,
          categories: compacted.categories,
          data: compacted.data,
          unit: effectiveMacroSeriesUnit(key, DEFAULT_SERIES_CALC_CONFIG, mdsUnitByKey),
        }] as const;
      })
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)),
  );
  const derivedSeries: SeriesWorking[] = [];
  const calculationGraph = sortMacroDerivedCalculations(derivedCalcs);
  for (const calc of calculationGraph.ordered) {
    const key = `calc:${calc.id}`;
    let derived: SeriesWorking | null = null;
    if (calc.single) {
      const source = calc.single.inputKey.startsWith("calc:")
        ? byKey.get(calc.single.inputKey)
        : rawInputByKey.get(calc.single.inputKey);
      if (!source) continue;
      const result = applyMacroSeriesSteps(source.categories, source.data, calc.single.steps);
      const unit = calc.unitLabel ?? effectiveMacroSeriesUnit(
        calc.single.inputKey,
        { ...DEFAULT_SERIES_CALC_CONFIG, steps: calc.single.steps },
        mdsUnitByKey,
      ) ?? source.unit ?? null;
      derived = {
        key,
        name: calc.name,
        categories: result.categories,
        data: result.data,
        unit,
      };
    } else if (calc.advanced) {
      const result = evaluateAdvancedMacroCalculation(
        calc.advanced,
        byKey as Map<string, MacroCalculationSeries>,
      );
      if (!result.diagnostics.error) {
        derived = { key, name: calc.name, categories: result.categories, data: result.data, unit: calc.unitLabel ?? result.diagnostics.outputUnit ?? null };
      }
    } else {
      const left = byKey.get(calc.leftKey);
      const right = byKey.get(calc.rightKey);
      if (!left || !right) continue;
      derived = deriveSeries(left, right, calc.op, calc.name, key, {
        leftScale: calc.leftScale,
        rightScale: calc.rightScale,
        scale: calc.scale,
      });
      if (calc.postOp) derived.data = applyMacroSeriesOp(derived.categories, derived.data, calc.postOp);
    }
    if (!derived) continue;
    if (calc.unitLabel) derived.unit = calc.unitLabel;
    // 允许后续 calc 引用前序 calc，支持 (A+B)−(C+D) 这类多步公式。
    byKey.set(key, derived);
    derived.name = decorateMacroSeriesDisplayName(calc.name, {
      unit: derived.unit,
      axis: effectiveSeriesVisualMap[key]?.axis,
    });
    if (!calc.hidden && !calc.disabled) derivedSeries.push(derived);
  }

  // “提取数据”必须保留所有已选指标；未分配到图表（null）只影响图表分组，
  // 不能把指标从提取结果中移除。
  const unorderedSeries = [...work, ...derivedSeries];
  const seriesOrder = new Map(orderedDisplayKeys.map((key, index) => [key, index]));
  const allSeries = unorderedSeries
    .map((series, index) => ({ series, index }))
    .sort((a, b) => {
      const aOrder = seriesOrder.get(a.series.key) ?? Number.MAX_SAFE_INTEGER;
      const bOrder = seriesOrder.get(b.series.key) ?? Number.MAX_SAFE_INTEGER;
      return aOrder - bOrder || a.index - b.index;
    })
    .map(({ series }) => series);
  const allCategories = collectAlignedPeriodKeys(allSeries);
  const finalSeries = allSeries.map((s) => {
    const m = seriesToAlignedValueMap(s.categories, s.data);
    return {
      key: s.key,
      name: s.name,
      data: allCategories.map((c) => m.get(c) ?? null),
    };
  });
  return {
    ...rawPayload,
    categories: allCategories,
    series: finalSeries,
  };
}
