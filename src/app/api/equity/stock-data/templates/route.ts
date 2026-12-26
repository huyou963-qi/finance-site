import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { proErrorResponse, requireProUser } from "@/lib/auth/requirePro";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { StockDataRequestError } from "@/lib/equity/stockData/request";
import { parseTemplateInput } from "@/lib/equity/stockData/templates";
import { canUseStockDataCharts } from "@/lib/equity/stockData/chartAccess";
import { listStockDataTemplates, saveStockDataTemplate, TemplateStoreError } from "@/lib/equity/stockData/templateStore";
import { logApiError } from "@/lib/observability/logger";

const headers = { "Cache-Control": "private, no-store" };

type Guard = { userId: string; access: Awaited<ReturnType<typeof requireProUser>> } | { res: NextResponse };

async function guard(req: NextRequest, write: boolean): Promise<Guard> {
  if (write) {
    try {
      requireSameOrigin(req);
    } catch (e) {
      const err = sameOriginErrorResponse(e);
      return { res: NextResponse.json({ error: err?.error ?? "请求来源不正确" }, { status: err?.status ?? 403, headers }) };
    }
  }
  try {
    const access = await requireProUser(req);
    return { userId: access.id, access };
  } catch (e) {
    const { body, status } = proErrorResponse(e);
    return { res: NextResponse.json(body, { status, headers }) };
  }
}

/** GET 当前用户的模板（按最近修改排序）。系统模板在前端代码里，不走接口 */
export async function GET(req: NextRequest) {
  const g = await guard(req, false);
  if ("res" in g) return g.res;
  try {
    const templates = await listStockDataTemplates(g.userId);
    const showCharts = templates.some((template) => template.charts) && await canUseStockDataCharts(req, g.access);
    return NextResponse.json({
      templates: showCharts ? templates : templates.map(({ charts: _charts, ...template }) => template),
    }, { headers });
  } catch (e) {
    logApiError("stock-data:templates", req, "list templates failed", e);
    return NextResponse.json({ error: "无法读取模板，请稍后重试" }, { status: 500, headers });
  }
}

/** POST { name, columns, symbols? }：同名覆盖，否则新建（每人最多 50 个） */
export async function POST(req: NextRequest) {
  const g = await guard(req, true);
  if ("res" in g) return g.res;
  let input: ReturnType<typeof parseTemplateInput>;
  try {
    input = parseTemplateInput(await req.json().catch(() => null));
  } catch (e) {
    const msg = e instanceof StockDataRequestError ? e.message : "请求格式不正确";
    return NextResponse.json({ error: msg }, { status: 400, headers });
  }
  try {
    if (input.charts && !await canUseStockDataCharts(req, g.access)) {
      return NextResponse.json({ error: "股票图表暂未开放" }, { status: 403, headers });
    }
    const { template, overwritten } = await saveStockDataTemplate(g.userId, input, "upsert");
    const { charts, ...tableTemplate } = template;
    return NextResponse.json({ template: input.charts ? { ...tableTemplate, charts } : tableTemplate, overwritten }, { headers });
  } catch (e) {
    if (e instanceof TemplateStoreError) return NextResponse.json({ error: e.message }, { status: 400, headers });
    logApiError("stock-data:templates", req, "save template failed", e);
    return NextResponse.json({ error: "保存失败，请稍后重试" }, { status: 500, headers });
  }
}

/** DELETE ?id=：只能删自己的 */
export async function DELETE(req: NextRequest) {
  const g = await guard(req, true);
  if ("res" in g) return g.res;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "缺少模板标识" }, { status: 400, headers });
  try {
    const { count } = await prisma.userStockDataTemplate.deleteMany({ where: { id, userId: g.userId } });
    if (!count) return NextResponse.json({ error: "模板不存在" }, { status: 404, headers });
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) {
    logApiError("stock-data:templates", req, "delete template failed", e);
    return NextResponse.json({ error: "删除失败，请稍后重试" }, { status: 500, headers });
  }
}
