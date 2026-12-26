import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getUserByRequest } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { saveErrorReportImages, type IncomingImage } from "@/lib/errorReports/attachments";
import { safeClientErrorMessage } from "@/lib/http/appError";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { extractClientIp } from "@/lib/http/securityPolicy";
import { logApiError } from "@/lib/observability/logger";
import { notifyErrorReport } from "@/lib/errorReports/notify";
import { allowRateLimit } from "@/lib/errorReports/rateLimit";
import { REQUEST_ID_HEADER, resolveRequestId } from "@/lib/observability/requestId";
import {
  ERROR_REPORT_SOURCES,
  MAX_DIGEST_LEN,
  MAX_IMAGES,
  MAX_MESSAGE_LEN,
  MAX_PAGE_URL_LEN,
  MAX_STACK_LEN,
  MAX_USER_NOTE_LEN,
  type ErrorReportMetadata,
  type ErrorReportSource,
} from "@/lib/errorReports/types";

export const runtime = "nodejs";

const IP_TOTAL_RATE_LIMIT_MAX = 12;
const IP_TOTAL_RATE_LIMIT_WINDOW_MS = 5 * 60_000;
const IP_IMAGE_RATE_LIMIT_MAX = 4;
const IP_IMAGE_RATE_LIMIT_WINDOW_MS = 10 * 60_000;

function clip(s: string | undefined | null, max: number): string | undefined {
  if (s == null) return undefined;
  const t = String(s);
  if (!t) return undefined;
  return t.length > max ? t.slice(0, max) : t;
}

function isSource(v: unknown): v is ErrorReportSource {
  return typeof v === "string" && (ERROR_REPORT_SOURCES as readonly string[]).includes(v);
}

function parseImages(raw: unknown): IncomingImage[] | undefined {
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error("images 须为数组");
  if (raw.length > MAX_IMAGES) throw new Error(`最多上传 ${MAX_IMAGES} 张图片`);
  return raw.map((item, i) => {
    if (!item || typeof item !== "object") throw new Error(`images[${i}] 不合法`);
    const o = item as Record<string, unknown>;
    const mime = typeof o.mime === "string" ? o.mime : "";
    const name = typeof o.name === "string" ? o.name : `image-${i}`;
    let dataBase64 = "";
    if (typeof o.dataBase64 === "string") {
      dataBase64 = o.dataBase64;
    } else if (typeof o.dataUrl === "string") {
      const m = /^data:([^;]+);base64,(.+)$/i.exec(o.dataUrl);
      if (!m) throw new Error(`images[${i}] dataUrl 无效`);
      dataBase64 = m[2] ?? "";
      if (!mime && m[1]) {
        return { name, mime: m[1], dataBase64 };
      }
    } else {
      throw new Error(`images[${i}] 缺少图片数据`);
    }
    return { name, mime, dataBase64 };
  });
}

export async function POST(req: NextRequest) {
  const requestId = resolveRequestId(req);
  const withRequestId = (init?: ResponseInit) => {
    const headers = new Headers(init?.headers);
    headers.set(REQUEST_ID_HEADER, requestId);
    return { ...init, headers };
  };
  try {
    // 扫描器常发空 body / 非 JSON：按 400 拒收，不当作服务端错误刷日志
    const body = (await req.json().catch(() => null)) as {
      source?: unknown;
      message?: unknown;
      stack?: unknown;
      pageUrl?: unknown;
      userNote?: unknown;
      digest?: unknown;
      metadata?: unknown;
      images?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, withRequestId({ status: 400 }));
    }

    if (!isSource(body.source)) {
      return NextResponse.json({ error: "source 不合法" }, withRequestId({ status: 400 }));
    }
    const message = clip(
      typeof body.message === "string" ? body.message : "",
      MAX_MESSAGE_LEN,
    );
    const pageUrl = clip(
      typeof body.pageUrl === "string" ? body.pageUrl : "",
      MAX_PAGE_URL_LEN,
    );
    if (!message || !pageUrl) {
      return NextResponse.json({ error: "message 与 pageUrl 必填" }, withRequestId({ status: 400 }));
    }

    const ip = extractClientIp(req);
    if (!allowRateLimit(`error-report:ip:${ip}`, IP_TOTAL_RATE_LIMIT_MAX, IP_TOTAL_RATE_LIMIT_WINDOW_MS)) {
      return NextResponse.json({ error: "上报过于频繁，请稍后再试" }, withRequestId({ status: 429 }));
    }
    const rateKey = `${ip}|${body.source}|${message.slice(0, 120)}`;
    if (!allowRateLimit(rateKey, 3, 5 * 60_000)) {
      return NextResponse.json({ error: "上报过于频繁，请稍后再试" }, withRequestId({ status: 429 }));
    }

    let incomingImages: IncomingImage[] | undefined;
    try {
      incomingImages = parseImages(body.images);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "图片不合法" },
        withRequestId({ status: 400 }),
      );
    }
    if (incomingImages && incomingImages.length > 0) {
      try {
        requireSameOrigin(req);
      } catch (e) {
        const originErr = sameOriginErrorResponse(e);
        if (originErr) {
          return NextResponse.json({ error: originErr.error }, withRequestId({ status: originErr.status }));
        }
        throw e;
      }
      if (!allowRateLimit(`error-report:img:${ip}`, IP_IMAGE_RATE_LIMIT_MAX, IP_IMAGE_RATE_LIMIT_WINDOW_MS)) {
        return NextResponse.json({ error: "图片上报过于频繁，请稍后再试" }, withRequestId({ status: 429 }));
      }
    }

    const me = await getUserByRequest(req).catch(() => null);
    const stack = clip(typeof body.stack === "string" ? body.stack : null, MAX_STACK_LEN);
    const userNote = clip(
      typeof body.userNote === "string" ? body.userNote : null,
      MAX_USER_NOTE_LEN,
    );
    const digest = clip(typeof body.digest === "string" ? body.digest : null, MAX_DIGEST_LEN);
    const userAgent = clip(req.headers.get("user-agent"), 2000);

    const baseMeta: ErrorReportMetadata =
      body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
        ? { ...(body.metadata as ErrorReportMetadata) }
        : {};
    if (body.source === "manual_feature") baseMeta.feedbackKind = "feature";
    else if (body.source === "manual") baseMeta.feedbackKind = "bug";
    baseMeta.requestId = requestId;

    const row = await prisma.errorReport.create({
      data: {
        source: body.source,
        message,
        stack: stack ?? null,
        pageUrl,
        userAgent: userAgent ?? null,
        userNote: userNote ?? null,
        digest: digest ?? null,
        userId: me?.id ?? null,
        username: me?.username ?? null,
        metadata: baseMeta as unknown as Prisma.InputJsonValue,
      },
    });

    try {
      const saved = await saveErrorReportImages(row.id, incomingImages);
      if (saved.length > 0) {
        const metadata: ErrorReportMetadata = { ...baseMeta, images: saved };
        await prisma.errorReport.update({
          where: { id: row.id },
          data: { metadata: metadata as unknown as Prisma.InputJsonValue },
        });
      }
    } catch (e) {
      logApiError("error-reports", req, "image save failed", e, { requestId });
      return NextResponse.json(
        {
          id: row.id,
          requestId,
          error: safeClientErrorMessage(e, "图片保存失败（文字反馈已入库）", {
            allowPlainErrorMessage: true,
          }),
        },
        withRequestId({ status: 201 }),
      );
    }

    void notifyErrorReport({
      id: row.id,
      source: body.source,
      message,
      pageUrl,
      username: me?.username ?? null,
      digest: digest ?? null,
    });

    return NextResponse.json({ id: row.id, requestId }, withRequestId({ status: 201 }));
  } catch (e) {
    logApiError("error-reports", req, "POST failed", e, { requestId });
    return NextResponse.json(
      { error: safeClientErrorMessage(e, "提交错误报告失败"), requestId },
      withRequestId({ status: 500 }),
    );
  }
}
