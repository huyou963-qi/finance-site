import { NextRequest, NextResponse } from "next/server";
import { requireProUser, proErrorResponse } from "@/lib/auth/requirePro";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { canUseStockDataCharts } from "@/lib/equity/stockData/chartAccess";
import { queryStockChart } from "@/lib/equity/stockData/chartQuery";
import { readStockChartQuery } from "@/lib/equity/stockData/chartSeries";
import { StockDataRequestError } from "@/lib/equity/stockData/request";
import { logApiError } from "@/lib/observability/logger";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  try {
    requireSameOrigin(req);
  } catch (error) {
    const info = sameOriginErrorResponse(error);
    return NextResponse.json({ error: info?.error ?? "请求来源不正确" }, { status: info?.status ?? 403, headers });
  }
  let access: Awaited<ReturnType<typeof requireProUser>>;
  try {
    access = await requireProUser(req);
  } catch (error) {
    const { body, status } = proErrorResponse(error);
    return NextResponse.json(body, { status, headers });
  }
  try {
    if (!await canUseStockDataCharts(req, access)) {
      return NextResponse.json({ error: "股票图表暂未开放" }, { status: 403, headers });
    }
    let input: ReturnType<typeof readStockChartQuery>;
    try {
      input = readStockChartQuery(await req.json());
    } catch {
      return NextResponse.json({ error: "请核对图表配置及股票范围" }, { status: 400, headers });
    }
    return NextResponse.json(await queryStockChart(input.symbols, input.chart, input.years), { headers });
  } catch (error) {
    if (error instanceof StockDataRequestError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers });
    }
    logApiError("stock-data:charts", req, "chart query failed", error);
    return NextResponse.json({ error: "图表取数失败，请稍后重试" }, { status: 500, headers });
  }
}
