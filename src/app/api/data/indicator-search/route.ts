import { NextRequest, NextResponse } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { searchIndicators } from "@/lib/data/indicatorSearch";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";

/**
 * GET /api/data/indicator-search?q=&limit=
 * 站内指标 +（登录且有密钥时）FRED / World Bank 外部搜索。
 */
export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 20;
    const user = await getUserByRequest(req);
    const includeExternal = Boolean(user);

    const result = await searchIndicators(prisma, {
      q,
      limit,
      includeExternal,
    });

    return NextResponse.json(result);
  } catch (e) {
    logApiError("data:indicator-search", req, "GET failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "指标搜索失败") },
      { status: 502 },
    );
  }
}
