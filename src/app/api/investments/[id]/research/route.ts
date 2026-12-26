import { NextRequest, NextResponse } from "next/server";
import { guardFeatureApi } from "@/lib/access/featureAccess";
import { getUserByRequest } from "@/lib/auth";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { logApiError } from "@/lib/observability/logger";
import { prisma } from "@/lib/prisma";
import { asJson, optionalText, requireOwnedInvestmentCase } from "@/lib/investments";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const denied = await guardFeatureApi(req, "investments", "investments:research");
    if (denied) return denied;
    const id = (await params).id;
    await requireOwnedInvestmentCase(user.id, id);
    const body = (await req.json()) as { content?: unknown; note?: unknown };
    if (!body.content || typeof body.content !== "object") throw new Error("研究内容不能为空");
    const latest = await prisma.investmentResearchVersion.findFirst({ where: { caseId: id }, orderBy: { version: "desc" }, select: { version: true } });
    const version = await prisma.investmentResearchVersion.create({ data: {
      caseId: id, version: (latest?.version ?? 0) + 1,
      content: asJson(body.content, {}), note: optionalText(body.note, 256),
    }});
    return NextResponse.json({ version }, { status: 201 });
  } catch (e) {
    if (isInternalError(e)) logApiError("investments:research", req, "POST failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "保存失败", { allowPlainErrorMessage: true }) },
      { status: isInternalError(e) ? 500 : 400 },
    );
  }
}
