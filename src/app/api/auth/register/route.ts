import { NextRequest, NextResponse } from "next/server";
import { requestSignupChannel } from "@/i18n/requestChannel";
import { localizeServerMessage, requestLocale } from "@/i18n/serverMessages";
import { registrationPhoneRequired } from "@/lib/auth/phonePolicy";
import { requestRegistrationVerification } from "@/lib/auth";
import { researchReturnPath } from "@/lib/auth/researchReturn";
import { buildVerifyUrl, sendRegisterVerifyEmail } from "@/lib/mail";
import { allowRateLimit } from "@/lib/errorReports/rateLimit";
import { extractClientIp } from "@/lib/http/securityPolicy";
import { requireSameOrigin, sameOriginErrorResponse } from "@/lib/http/sameOrigin";

const REGISTER_RATE_LIMIT_MAX = 10;
const REGISTER_RATE_LIMIT_WINDOW_MS = 10 * 60_000;

export async function POST(req: NextRequest) {
  const t = (message: string) => localizeServerMessage(message, requestLocale(req));
  try {
    requireSameOrigin(req);
    const ip = extractClientIp(req);
    if (!allowRateLimit(`auth:register:${ip}`, REGISTER_RATE_LIMIT_MAX, REGISTER_RATE_LIMIT_WINDOW_MS)) {
      return NextResponse.json(
        { error: t("请求过于频繁，请稍后再试") },
        { status: 429, headers: { "Retry-After": String(REGISTER_RATE_LIMIT_WINDOW_MS / 1000) } },
      );
    }
    const body = (await req.json()) as {
      username?: string;
      password?: string;
      email?: string;
      phone?: string;
      next?: unknown;
    };
    const pending = await requestRegistrationVerification(
      body.username ?? "",
      body.password ?? "",
      body.email ?? "",
      body.phone ?? "",
      // 中文站必须填手机号；英文站（海外）可只用邮箱注册
      { phoneRequired: registrationPhoneRequired(await requestSignupChannel(req)) },
    );
    const locale = requestLocale(req);
    const verifyUrl = buildVerifyUrl(pending.token, locale, researchReturnPath(body.next));
    const result = await sendRegisterVerifyEmail(pending.email, verifyUrl, locale);
    return NextResponse.json({
      ok: true,
      email: pending.email,
      message: t(
        result.delivered
          ? "验证邮件已发送，请查收并点击确认链接完成注册"
          : "SMTP 未配置，验证链接已写入 .data/mail-outbox.log",
      ),
    });
  } catch (e) {
    const originErr = sameOriginErrorResponse(e);
    if (originErr) return NextResponse.json({ error: t(originErr.error) }, { status: originErr.status });
    const message = e instanceof Error ? e.message : "未知错误";
    return NextResponse.json({ error: t(message) }, { status: 400 });
  }
}
