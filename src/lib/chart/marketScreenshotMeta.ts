import type { ScreenshotOptions, ScreenshotPaneBadge } from "@/lib/copyElementScreenshot";
import { MA_COLORS } from "@/lib/chart/indicatorSettings";

const INTERVAL_LABELS: Record<string, string> = {
  "15m": "15分",
  "1h": "1小时",
  "4h": "4小时",
  "1d": "日K",
  "1w": "周K",
  "1M": "月K",
};

export type ScreenshotPlacedLayer = {
  layerId: string;
  label: string;
  unit?: string;
  color: string;
  lastValue: number | null;
  paneIndex: number;
  isDedicatedSubpane: boolean;
};

export type ScreenshotLayerPaneGeom = {
  top: number;
  left: number;
  right: number;
};

export type ScreenshotClassicSubPane = {
  top: number;
  title: string;
  items: readonly { label: string; value?: string; color: string }[];
};

export type BuildMarketScreenshotMetaInput = {
  symbol: string;
  symbolName?: string;
  interval: string;
  cssWidth: number;
  tx: (text: string) => string;
  indicators: {
    bollOn: boolean;
    boll: { period: number; mult: number };
    maOn: boolean;
    maPeriods: readonly number[];
    candleCount: number;
  };
  placedLayers: readonly ScreenshotPlacedLayer[];
  layerPaneGeom: Record<number, ScreenshotLayerPaneGeom | undefined>;
  subPaneToolbarPx: number;
  classicSubPanes: readonly ScreenshotClassicSubPane[];
};

function formatLayerValue(value: number | null, unit?: string): string | undefined {
  if (value == null || !Number.isFinite(value)) return undefined;
  return unit === "%" ? `${value.toFixed(2)}%` : value.toPrecision(4);
}

/**
 * 为行情 K 线截图生成顶部标题/主图图例（chartHeader）与各副图内标签（paneBadges），
 * 补齐 lightweight-charts canvas 之外由 React DOM 渲染的各条线名称与最新读数。
 */
export function buildMarketScreenshotMeta(
  input: BuildMarketScreenshotMetaInput,
): Pick<ScreenshotOptions, "chartHeader" | "paneBadges"> {
  const {
    symbol,
    symbolName,
    interval,
    cssWidth,
    tx,
    indicators,
    placedLayers,
    layerPaneGeom,
    subPaneToolbarPx,
    classicSubPanes,
  } = input;

  const intervalRaw = INTERVAL_LABELS[interval] ?? interval;
  const titleParts = [
    symbol.trim().toUpperCase(),
    symbolName?.trim() ? tx(symbolName.trim()) : "",
    intervalRaw ? tx(intervalRaw) : "",
  ].filter(Boolean);
  const title = titleParts.join(" · ") || symbol.trim().toUpperCase();

  const headerLayers: { label: string; color: string }[] = [];

  if (indicators.bollOn && indicators.candleCount >= indicators.boll.period) {
    headerLayers.push({
      label: `BOLL(${indicators.boll.period},${indicators.boll.mult})`,
      color: "#a78bfa",
    });
  }
  if (indicators.maOn) {
    indicators.maPeriods.forEach((period, idx) => {
      headerLayers.push({
        label: `MA${period}`,
        color: MA_COLORS[idx % MA_COLORS.length] ?? "#f59e0b",
      });
    });
  }

  const paneBadges: ScreenshotPaneBadge[] = [];

  for (const sp of classicSubPanes) {
    paneBadges.push({
      x: 8,
      y: sp.top + 10,
      maxWidth: Math.max(80, cssWidth - 16),
      title: sp.title,
      layout: "bar",
      items: sp.items.map((item) => ({
        label: item.label,
        value: item.value,
        color: item.color,
        shape: "dot",
      })),
    });
  }

  const subPaneGroups = new Map<
    number,
    { isDedicatedSubpane: boolean; layers: ScreenshotPlacedLayer[] }
  >();

  for (const layer of placedLayers) {
    if (layer.paneIndex <= 0) {
      const name = layer.unit ? `${tx(layer.label)} · ${tx(layer.unit)}` : tx(layer.label);
      const val = formatLayerValue(layer.lastValue, layer.unit);
      headerLayers.push({
        label: val ? `${name} ${val}` : name,
        color: layer.color,
      });
      continue;
    }
    const existing = subPaneGroups.get(layer.paneIndex);
    if (existing) {
      existing.layers.push(layer);
    } else {
      subPaneGroups.set(layer.paneIndex, {
        isDedicatedSubpane: layer.isDedicatedSubpane,
        layers: [layer],
      });
    }
  }

  for (const [paneIndex, group] of subPaneGroups.entries()) {
    const geom = layerPaneGeom[paneIndex];
    if (!geom) {
      // 尚未测得副图几何位置时回退到顶部图例，避免丢失标签
      for (const layer of group.layers) {
        const name = layer.unit ? `${tx(layer.label)} · ${tx(layer.unit)}` : tx(layer.label);
        const val = formatLayerValue(layer.lastValue, layer.unit);
        headerLayers.push({
          label: val ? `${name} ${val}` : name,
          color: layer.color,
        });
      }
      continue;
    }
    const topOffset = group.isDedicatedSubpane ? 6 : subPaneToolbarPx + 4;
    paneBadges.push({
      x: geom.left + 8,
      y: geom.top + topOffset,
      maxWidth: Math.max(80, cssWidth - geom.left - geom.right - 16),
      layout: "pill",
      items: group.layers.map((layer) => ({
        label: layer.unit ? `${tx(layer.label)} · ${tx(layer.unit)}` : tx(layer.label),
        value: formatLayerValue(layer.lastValue, layer.unit),
        color: layer.color,
        shape: "dot",
      })),
    });
  }

  return {
    chartHeader: {
      title,
      layers: headerLayers,
    },
    paneBadges: paneBadges.length > 0 ? paneBadges : undefined,
  };
}
