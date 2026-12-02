import { after, NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/eventAuth";
import {
  deleteArticle,
  ArticleConflictError,
  getArticleById,
  updateArticle,
} from "@/lib/articles/articleStore";
import { isAppError } from "@/lib/http/appError";
import { pushPublishedArticle } from "@/lib/seo/baiduPush";

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(error: unknown) {
  if (isAppError(error)) {
    return NextResponse.json(
      { error: error.expose ? error.message : "文章操作失败" },
      { status: error.status },
    );
  }
  const message = error instanceof Error ? error.message : "文章操作失败";
  const status = error instanceof ArticleConflictError || message.includes("Unique constraint") ? 409 : 400;
  return NextResponse.json({ error: message }, { status });
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    await requireAdmin(req);
    const article = await getArticleById((await context.params).id);
    if (!article) return NextResponse.json({ error: "文章不存在" }, { status: 404 });
    return NextResponse.json({ article });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(req: NextRequest, context: RouteContext) {
  try {
    await requireAdmin(req);
    const raw = await req.json();
    const article = await updateArticle((await context.params).id, raw, raw.expectedUpdatedAt);
    if (!article) return NextResponse.json({ error: "文章不存在" }, { status: 404 });
    if (article.status === "published") after(() => pushPublishedArticle(article.slug));
    return NextResponse.json({ article });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    await requireAdmin(req);
    const deleted = await deleteArticle((await context.params).id);
    if (!deleted) return NextResponse.json({ error: "文章不存在" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
