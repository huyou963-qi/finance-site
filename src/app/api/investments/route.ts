import { NextRequest, NextResponse } from "next/server";
import { guardFeatureApi } from "@/lib/access/featureAccess";
import { getUserByRequest } from "@/lib/auth";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";
import { prisma } from "@/lib/prisma";
import { INVESTMENT_STATUSES, INVESTMENT_STYLES, listInvestmentCases, optionalDate, optionalText, parseSymbol, requiredText } from "@/lib/investments";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const denied = await guardFeatureApi(req, "investments", "investments");
    if (denied) return denied;
    return NextResponse.json({ cases: await listInvestmentCases(user.id) });
  } catch (e) {
    logApiError("investments", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载投资案例失败") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const denied = await guardFeatureApi(req, "investments", "investments");
    if (denied) return denied;
    const body = (await req.json()) as Record<string, unknown>;
    const style = typeof body.style === "string" && INVESTMENT_STYLES.includes(body.style as never) ? body.style : "long_term";
    const status = typeof body.status === "string" && INVESTMENT_STATUSES.includes(body.status as never) ? body.status : "research";
    const row = await prisma.investmentCase.create({ data: {
      userId: user.id,
      symbol: parseSymbol(body.symbol),
      title: requiredText(body.title, "案例名称", 160),
      style,
      status,
      horizon: optionalText(body.horizon, 80),
      coreThesis: optionalText(body.coreThesis),
      nextReviewAt: optionalDate(body.nextReviewAt),
    }});
    return NextResponse.json({ case: row }, { status: 201 });
  } catch (e) {
    if (isInternalError(e)) logApiError("investments", req, "POST failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "创建失败", { allowPlainErrorMessage: true }) },
      { status: isInternalError(e) ? 500 : 400 },
    );
  }
}
