import { NextRequest, NextResponse } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";
import { deleteRun, getRunDetail } from "@/lib/quant/robustnessRuns";

/**
 * 稳健性 run 详情（轮询）。?status=1 只回状态摘要（省去大 result）；否则 done 时附完整结果。
 * 归属：run.userId 非空时须匹配当前用户。
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ runId: string }> }) {
  try {
    const user = await getUserByRequest(req);
    const { runId } = await ctx.params;
    const statusOnly = req.nextUrl.searchParams.get("status") === "1";
    const detail = await getRunDetail(runId, user?.id ?? null, !statusOnly);
    if (!detail) return NextResponse.json({ error: "稳健性分析不存在" }, { status: 404 });
    return NextResponse.json({ run: detail });
  } catch (e) {
    logApiError("equity:robustness:detail", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "读取稳健性分析详情失败") }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ runId: string }> }) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const { runId } = await ctx.params;
    const ok = await deleteRun(runId, user.id);
    if (!ok) return NextResponse.json({ error: "稳健性分析不存在" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    logApiError("equity:robustness:detail", req, "DELETE failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "删除稳健性分析失败") }, { status: 500 });
  }
}
