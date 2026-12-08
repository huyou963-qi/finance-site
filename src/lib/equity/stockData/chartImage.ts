import type { StockChart } from "./chartConfig";
import { stockChartOption, stockChartTitle } from "./chartOption";
import type { StockChartResult } from "./chartSeries";

export async function renderStockChartImage(data: StockChartResult, chart: StockChart, symbols: readonly string[]): Promise<Buffer> {
  const [echarts, { default: sharp }] = await Promise.all([import("echarts"), import("sharp")]);
  const renderer = echarts.init(null, undefined, { renderer: "svg", ssr: true, width: 1000, height: 560 });
  try {
    const option = stockChartOption(data, chart, symbols, undefined, false);
    option.animation = false;
    option.backgroundColor = "#ffffff";
    option.tooltip = { show: false };
    option.dataZoom = [];
    option.title = { text: stockChartTitle(chart), left: "center", top: 15 };
    option.legend = { show: chart.mode === "history", bottom: 8 };
    option.grid = { top: 70, bottom: 54, left: 24, right: 34, containLabel: true };
    renderer.setOption(option);
    return await sharp(Buffer.from(renderer.renderToSVGString()), { limitInputPixels: 1_000_000 }).png().toBuffer();
  } finally {
    renderer.dispose();
  }
}
