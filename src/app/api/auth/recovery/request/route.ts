import { NextRequest, NextResponse } from "next/server";
import { localizeServerMessage, requestLocale } from "@/i18n/serverMessages";
import { requestAccountRecovery, type AccountRecoveryKind } from "@/lib/auth";
import { allowRateLimit } from "@/lib/errorReports/rateLimit";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";
import { extractClientIp } from "@/lib/http/securityPolicy";
import {
  buildPasswordResetUrl,
  sendPasswordResetEmail,
  sendUsernameRecoveryEmail,
} from "@/lib/mail";

const GENERIC_MESSAGE = "如果该邮箱已绑定账户，我们会向它发送恢复邮件，请检查收件箱和垃圾邮件。";
const RECOVERY_RATE_LIMIT_MAX = 10;
const RECOVERY_RATE_LIMIT_WINDOW_MS = 10 * 60_000;

export async function POST(req: NextRequest) {
  const t = (message: string) => localizeServerMessage(message, requestLocale(req));
  try {
    requireSameOrigin(req);
    const ip = extractClientIp(req);
    if (!allowRateLimit(`auth:recovery:${ip}`, RECOVERY_RATE_LIMIT_MAX, RECOVERY_RATE_LIMIT_WINDOW_MS)) {
      return NextResponse.json(
        { error: t("请求过于频繁，请稍后再试") },
        { status: 429, headers: { "Retry-After": String(RECOVERY_RATE_LIMIT_WINDOW_MS / 1000) } },
      );
    }
    const body = (await req.json()) as { email?: string; kind?: AccountRecoveryKind };
    if (body.kind !== "username" && body.kind !== "password") {
      return NextResponse.json({ error: t("找回类型不正确") }, { status: 400 });
    }

    const recovery = await requestAccountRecovery(body.email ?? "", body.kind);
    if (recovery) {
      if (body.kind === "username") {
        await sendUsernameRecoveryEmail(recovery.email, recovery.username, requestLocale(req));
      } else if (recovery.token) {
        const locale = requestLocale(req);
        await sendPasswordResetEmail(recovery.email, buildPasswordResetUrl(recovery.token, locale), locale);
      }
    }

    // 不暴露邮箱是否注册，也不暴露是否因 60 秒冷却而跳过发送。
    return NextResponse.json({ ok: true, message: t(GENERIC_MESSAGE) });
  } catch (error) {
    const originErr = sameOriginErrorResponse(error);
    if (originErr) {
      return NextResponse.json({ error: t(originErr.error) }, { status: originErr.status });
    }
    const message = error instanceof Error ? error.message : "提交失败";
    return NextResponse.json({ error: t(message) }, { status: 400 });
  }
}
