import { NextRequest, NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api/eventAuth";
import { loadStockContext } from "@/lib/equity/stockDetail";
import { loadStockOverview } from "@/lib/equity/stockOverview";

type Ctx = { params: Promise<{ symbol: string }> };

/**
 * 个股基本信息页数据：公司名片、GICS/SIC 行业分类、中英文主营业务介绍、公司档案与同业速览。
 * Db-First 读取 mds.equity_security.metadata.companyProfile，缺失或超 30 天时按需回补并缓存。
 */
export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { symbol: symbolRaw } = await ctx.params;
    const stock = await loadStockContext(symbolRaw);
    if (!stock) {
      return NextResponse.json({ error: "未知标的" }, { status: 404 });
    }
    const overview = await loadStockOverview(stock);
    return NextResponse.json(overview);
  } catch (e) {
    const { msg, status } = apiErrorResponse(e);
    return NextResponse.json({ error: msg }, { status });
  }
}
