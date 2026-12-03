import { NextRequest, NextResponse } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import {
  loadTemplateStateForUser,
  saveTemplateStateForUser,
} from "@/lib/data/assetReturnTemplates";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { logApiError } from "@/lib/observability/logger";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const state = await loadTemplateStateForUser(user.id);
    return NextResponse.json({ state });
  } catch (e) {
    logApiError("tools:asset-return-templates", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载模板失败") }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    requireSameOrigin(req);
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const body = await req.json();
    const state = await saveTemplateStateForUser(user.id, body?.state);
    return NextResponse.json({ state });
  } catch (e) {
    const originErr = sameOriginErrorResponse(e);
    if (originErr) return NextResponse.json({ error: originErr.error }, { status: originErr.status });
    if (isInternalError(e)) logApiError("tools:asset-return-templates", req, "PUT failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "保存模板失败", { allowPlainErrorMessage: true }) },
      { status: isInternalError(e) ? 500 : 400 },
    );
  }
}

