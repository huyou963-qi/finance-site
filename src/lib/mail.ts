import fs from "node:fs/promises";
import path from "node:path";
import nodemailer from "nodemailer";
import { localizeHref, type AppLocale } from "@/i18n/locales";

const DATA_DIR = path.join(process.cwd(), ".data");
const OUTBOX_FILE = path.join(DATA_DIR, "mail-outbox.log");

function getBaseUrl(): string {
  return (
    process.env.APP_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_BASE_URL?.trim() ||
    "http://localhost:3000"
  );
}

/** 邮件里的链接跟随用户提交时的界面语言（英文指向 /en 页面） */
export function buildVerifyUrl(token: string, locale: AppLocale = "zh", next: string | null = null): string {
  const base = getBaseUrl().replace(/\/+$/, "");
  const params = new URLSearchParams({ token });
  if (next) params.set("next", next);
  return `${base}${localizeHref(`/auth/verify?${params}`, locale)}`;
}

export function buildPasswordResetUrl(token: string, locale: AppLocale = "zh"): string {
  const base = getBaseUrl().replace(/\/+$/, "");
  return `${base}${localizeHref(`/auth/reset-password?token=${encodeURIComponent(token)}`, locale)}`;
}

async function appendOutbox(text: string) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.appendFile(OUTBOX_FILE, `${new Date().toISOString()} ${text}\n`, "utf8");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const replacements: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return replacements[char];
  });
}

async function sendAuthEmail(options: {
  to: string;
  subject: string;
  text: string;
  html: string;
  fallbackTag: string;
}) {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim() || user || "no-reply@localhost";
  const port = Number(process.env.SMTP_PORT?.trim() || "587");
  const secure = (process.env.SMTP_SECURE?.trim() || "false").toLowerCase() === "true";

  if (!host || !user || !pass) {
    await appendOutbox(`[${options.fallbackTag}] to=${options.to}\n${options.text}`);
    return { delivered: false as const, fallback: true as const };
  }

  const transport = nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
  await transport.sendMail({
    from,
    to: options.to,
    subject: options.subject,
    text: options.text,
    html: options.html,
  });
  return { delivered: true as const, fallback: false as const };
}

export async function sendRegisterVerifyEmail(to: string, verifyUrl: string, locale: AppLocale = "zh") {
  if (locale === "en") {
    return sendAuthEmail({
      to,
      subject: "Confirm your GekkoTech email",
      text: `Click the link below to finish signing up (valid for 30 minutes):\n${verifyUrl}`,
      html: `<p>Click the link below to finish signing up (valid for 30 minutes):</p><p><a href="${escapeHtml(verifyUrl)}">${escapeHtml(verifyUrl)}</a></p>`,
      fallbackTag: "MAIL_FALLBACK",
    });
  }
  return sendAuthEmail({
    to,
    subject: "请确认你的注册邮箱",
    text: `请点击以下链接完成注册（30 分钟内有效）：\n${verifyUrl}`,
    html: `<p>请点击以下链接完成注册（30 分钟内有效）：</p><p><a href="${escapeHtml(verifyUrl)}">${escapeHtml(verifyUrl)}</a></p>`,
    fallbackTag: "MAIL_FALLBACK",
  });
}

export async function sendUsernameRecoveryEmail(to: string, username: string, locale: AppLocale = "zh") {
  if (locale === "en") {
    return sendAuthEmail({
      to,
      subject: "Your GekkoTech username",
      text: `The username you asked for is: ${username}\n\nIf you didn't request this, you can ignore this email.`,
      html: `<p>The username you asked for is:</p><p><strong>${escapeHtml(username)}</strong></p><p>If you didn't request this, you can ignore this email.</p>`,
      fallbackTag: "USERNAME_RECOVERY",
    });
  }
  return sendAuthEmail({
    to,
    subject: "你的 GekkoTech 用户名",
    text: `你申请找回的用户名是：${username}\n\n如果这不是你的操作，可以忽略本邮件。`,
    html: `<p>你申请找回的用户名是：</p><p><strong>${escapeHtml(username)}</strong></p><p>如果这不是你的操作，可以忽略本邮件。</p>`,
    fallbackTag: "USERNAME_RECOVERY",
  });
}

export async function sendPasswordResetEmail(to: string, resetUrl: string, locale: AppLocale = "zh") {
  if (locale === "en") {
    return sendAuthEmail({
      to,
      subject: "Reset your GekkoTech password",
      text: `Click the link below to reset your password (valid for 30 minutes, one use only):\n${resetUrl}\n\nIf you didn't request this, you can ignore this email.`,
      html: `<p>Click the link below to reset your password (valid for 30 minutes, one use only):</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p><p>If you didn't request this, you can ignore this email.</p>`,
      fallbackTag: "PASSWORD_RESET",
    });
  }
  return sendAuthEmail({
    to,
    subject: "重置你的 GekkoTech 密码",
    text: `请点击以下链接重置密码（30 分钟内有效，且只能使用一次）：\n${resetUrl}\n\n如果这不是你的操作，可以忽略本邮件。`,
    html: `<p>请点击以下链接重置密码（30 分钟内有效，且只能使用一次）：</p><p><a href="${escapeHtml(resetUrl)}">重置密码</a></p><p>如果这不是你的操作，可以忽略本邮件。</p>`,
    fallbackTag: "PASSWORD_RESET",
  });
}

export async function sendDataLagAlertEmail(
  to: string,
  alerts: Array<{
    instrumentCode: string;
    instrumentName: string;
    sourceId: string;
    reason: string;
    sourceLagDays: number | null;
  }>,
  thresholdDays: number,
) {
  const lines = alerts
    .slice(0, 30)
    .map(
      (a) =>
        `- ${a.instrumentCode} (${a.sourceId}) lag=${a.sourceLagDays ?? "?"}d · ${a.reason}`,
    )
    .join("\n");
  const subject = `[finance-site] 数据滞后告警 ${alerts.length} 条（阈值 ${thresholdDays} 天）`;
  const text = `以下订阅触发滞后/失败告警（阈值 ${thresholdDays} 天）：\n\n${lines}\n`;

  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim() || user || "no-reply@localhost";
  const port = Number(process.env.SMTP_PORT?.trim() || "587");
  const secure = (process.env.SMTP_SECURE?.trim() || "false").toLowerCase() === "true";

  if (!host || !user || !pass) {
    await appendOutbox(`[LAG_ALERT] to=${to} count=${alerts.length}\n${text}`);
    return { delivered: false as const, fallback: true as const };
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
  await transport.sendMail({ from, to, subject, text });
  return { delivered: true as const, fallback: false as const };
}

export async function sendErrorReportEmail(
  to: string,
  report: {
    id: string;
    source: string;
    message: string;
    pageUrl: string;
    username?: string | null;
    digest?: string | null;
  },
) {
  const subject = `[finance-site] 错误反馈 ${report.source} · ${report.message.slice(0, 60)}`;
  const text = [
    `新错误反馈已入库：`,
    ``,
    `id: ${report.id}`,
    `来源: ${report.source}`,
    `页面: ${report.pageUrl}`,
    `用户: ${report.username || "（匿名）"}`,
    `digest: ${report.digest || "—"}`,
    `消息: ${report.message}`,
    ``,
    `管理端：${getBaseUrl().replace(/\/+$/, "")}/admin/error-reports`,
  ].join("\n");

  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim() || user || "no-reply@localhost";
  const port = Number(process.env.SMTP_PORT?.trim() || "587");
  const secure = (process.env.SMTP_SECURE?.trim() || "false").toLowerCase() === "true";

  if (!host || !user || !pass) {
    await appendOutbox(`[ERROR_REPORT] to=${to}\n${text}`);
    return { delivered: false as const, fallback: true as const };
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
  await transport.sendMail({ from, to, subject, text });
  return { delivered: true as const, fallback: false as const };
}
