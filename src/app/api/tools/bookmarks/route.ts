import { randomUUID } from "node:crypto";
import { researchReturnPath } from "@/lib/auth/researchReturn";
import { NextRequest, NextResponse } from "next/server";
import { getUserByRequest } from "@/lib/auth";
import {
  addBookmarkForUser,
  loadBookmarkStateForUser,
  saveBookmarkStateForUser,
} from "@/lib/data/userBookmarks";
import { isInternalError, safeClientErrorMessage } from "@/lib/http/appError";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { logApiError } from "@/lib/observability/logger";

export async function GET(req: NextRequest) {
  try {
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const state = await loadBookmarkStateForUser(user.id);
    return NextResponse.json({ state });
  } catch (e) {
    logApiError("tools:bookmarks", req, "GET failed", e);
    return NextResponse.json({ error: safeClientErrorMessage(e, "加载书签失败") }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    requireSameOrigin(req);
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const body = (await req.json()) as { state?: unknown };
    const state = await saveBookmarkStateForUser(user.id, body?.state);
    return NextResponse.json({ state });
  } catch (e) {
    const originErr = sameOriginErrorResponse(e);
    if (originErr) return NextResponse.json({ error: originErr.error }, { status: originErr.status });
    if (isInternalError(e)) logApiError("tools:bookmarks", req, "PUT failed", e);
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "保存书签失败", { allowPlainErrorMessage: true }) },
      { status: isInternalError(e) ? 500 : 400 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    requireSameOrigin(req);
    const user = await getUserByRequest(req);
    if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
    const body = await req.json() as { url?: unknown; title?: unknown };
    const url = researchReturnPath(body?.url);
    if (!url || !url.includes("/articles/charts/") || typeof body?.title !== "string" || !body.title.trim()) {
      return NextResponse.json({ error: "书签格式无效" }, { status: 400 });
    }
    await addBookmarkForUser(user.id, {
      id: randomUUID(), title: body.title.trim().slice(0, 200), url,
      folderId: null, sortOrder: 0, createdAt: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const originErr = sameOriginErrorResponse(e);
    if (originErr) return NextResponse.json({ error: originErr.error }, { status: originErr.status });
    logApiError("tools:bookmarks", req, "POST failed", e);
    return NextResponse.json({ error: "保存书签失败" }, { status: 500 });
  }
}
