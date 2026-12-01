"use client";

import { EventChartSidePanel } from "@/components/events/EventChartSidePanel";
import {
  MacroChartIndicatorAssignment,
  type MacroChartPropsTab,
} from "@/components/MacroChartIndicatorAssignment";
import { MacroTemplateIntroPanel } from "@/components/macro/MacroTemplateIntroPanel";
import type {
  MacroTemplateIntroChartSection,
  MacroTemplateIntroIndicator,
} from "@/components/macro/MacroTemplateIntroPanel";
import type { ChartSidePanelTab } from "@/hooks/useMacroLayoutChrome";
import type { MacroPayload } from "@/lib/data/types";
import type { MacroSlotAssignment } from "@/lib/macroPartition";
import type {
  MacroChartDisplayConfig,
  MacroSeriesVisualConfig,
  MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import { useTr } from "@/i18n/TextProvider";

export type { ChartSidePanelTab };

export type MacroChartSidePanelBodyProps = {
  chartSidePanelTab: ChartSidePanelTab;
  /** 事件面板 */
  rangeFrom: string | null;
  rangeTo: string | null;
  trackDate: string | null;
  contextCountries: string[];
  contextMacroKeys: string[];
  /** 模板介绍 */
  introTemplateId: string;
  introTemplateName: string | null;
  introTemplateDescription: string | null;
  introText: string | null | undefined;
  introHtml: string | null | undefined;
  introChartSections: MacroTemplateIntroChartSection[] | null | undefined;
  introIndicators: MacroTemplateIntroIndicator[];
  introNotes: Record<string, string>;
  onIntroHtmlChange?: (html: string) => void;
  introEditable: boolean;
  /** 图形设置 */
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  chartPropertyKeys: Set<string>;
  displayLabelByKey: Map<string, string>;
  slotAssignment: MacroSlotAssignment;
  onAssign: (key: string, slot: number | null) => void;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  onUpdateSeriesVisual: (
    key: string,
    patch: Partial<MacroSeriesVisualConfig>,
  ) => void;
  displayConfig: MacroChartDisplayConfig;
  onUpdateDisplayConfig: (patch: Partial<MacroChartDisplayConfig>) => void;
  availableYears: string[];
  chartPayload: MacroPayload | null;
  chartPropsTab: MacroChartPropsTab;
};

/** 图表右侧面板内容：事件 / 介绍 / 图形设置。 */
export function MacroChartSidePanelBody({
  chartSidePanelTab,
  rangeFrom,
  rangeTo,
  trackDate,
  contextCountries,
  contextMacroKeys,
  introTemplateId,
  introTemplateName,
  introTemplateDescription,
  introText,
  introHtml,
  introChartSections,
  introIndicators,
  introNotes,
  onIntroHtmlChange,
  introEditable,
  layoutMode,
  chartPropertyKeys,
  displayLabelByKey,
  slotAssignment,
  onAssign,
  seriesVisualMap,
  onUpdateSeriesVisual,
  displayConfig,
  onUpdateDisplayConfig,
  availableYears,
  chartPayload,
  chartPropsTab,
}: MacroChartSidePanelBodyProps) {
  const tx = useTr();

  if (chartSidePanelTab === "events") {
    return (
      <EventChartSidePanel
        variant="embedded"
        rangeFrom={rangeFrom}
        rangeTo={rangeTo}
        trackDate={trackDate}
        contextCountries={contextCountries}
        contextMacroKeys={contextMacroKeys}
        className="h-full min-h-[12rem]"
      />
    );
  }

  if (chartSidePanelTab === "intro") {
    return (
      <MacroTemplateIntroPanel
        key={introTemplateId}
        templateName={introTemplateName}
        templateDescription={introTemplateDescription}
        introText={introText}
        introHtml={introHtml}
        chartSections={introChartSections ?? undefined}
        indicators={introChartSections ? [] : introIndicators}
        notes={introNotes}
        onIntroHtmlChange={onIntroHtmlChange}
        editable={introEditable}
        className="h-full min-h-[12rem]"
      />
    );
  }

  return (
    <>
      <MacroChartIndicatorAssignment
        layoutMode={layoutMode}
        selectedKeys={chartPropertyKeys}
        displayLabelByKey={displayLabelByKey}
        slotAssignment={slotAssignment}
        onAssign={onAssign}
        seriesVisualMap={seriesVisualMap}
        onUpdateSeriesVisual={onUpdateSeriesVisual}
        displayConfig={displayConfig}
        onUpdateDisplayConfig={onUpdateDisplayConfig}
        availableYears={availableYears}
        chartPayload={chartPayload}
        tab={chartPropsTab}
      />
      {chartPropsTab === "global" ? (
        <div className="mt-3 border-t border-fs-border pt-3">
          <p className="mb-2 text-[10px] leading-relaxed text-fs-muted">
            {tx(
              "常见金融分析图形已支持：折线、虚线、面积、阶梯线、柱状、散点、饼图、季节图、瀑布图、热力图、XY散点、箱线图、雷达图。季节图仅支持单指标（月度/季度）；瀑布图按槽内顺序拆解增减（末项为合计）；热力图为指标相关矩阵；XY散点需恰好 2 个指标；雷达图需 ≥3 个指标并按历史区间归一化；饼图/瀑布图/雷达图可切换数据年份；并支持任意序列切到右轴。",
            )}
          </p>
          <div className="rounded-md border border-fs-border/90 bg-fs-elevated/80 p-2 text-[10px] text-fs-muted">
            {tx(
              "建议：同比增速/利率用左轴，价格指数或规模量用右轴；离散事件点可用散点，结构变化可用柱状。",
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
