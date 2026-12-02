import type { BuiltinTemplateOverride } from "@/lib/data/macroChartPrefs";
import type { MacroChartTemplate } from "@/lib/data/macroPresetTemplates";

export function buildBuiltinOverrideFromTemplate(
  tpl: MacroChartTemplate,
  patch: Partial<BuiltinTemplateOverride> = {},
): BuiltinTemplateOverride {
  return {
    name: tpl.name,
    description: tpl.description,
    introText: tpl.introText,
    introHtml: tpl.introHtml,
    selectedKeys: [...tpl.selectedKeys],
    selectedListItems: tpl.selectedListItems,
    layoutMode: tpl.layoutMode,
    slotAssignment: { ...tpl.slotAssignment },
    seriesVisualMap: { ...tpl.seriesVisualMap },
    displayConfig: tpl.displayConfig,
    seriesCalcConfigMap: tpl.seriesCalcConfigMap,
    derivedCalcs: tpl.derivedCalcs,
    chartIntroNotes: tpl.chartIntroNotes,
    indicatorIntroNotes: tpl.indicatorIntroNotes,
    updatedAtIso: new Date().toISOString(),
    ...patch,
  };
}
