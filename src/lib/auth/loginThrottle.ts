import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 5;

export class LoginThrottleError extends Error {
  readonly lockedUntil: Date;

  constructor(lockedUntil: Date) {
    super("登录尝试过于频繁，请等待倒计时结束后重试");
    this.name = "LoginThrottleError";
    this.lockedUntil = lockedUntil;
  }

  get retryAfterSeconds(): number {
    return Math.max(1, Math.ceil((this.lockedUntil.getTime() - Date.now()) / 1000));
  }
}

function keyHash(identifier: string): string {
  return crypto.createHash("sha256").update(identifier.trim().toLowerCase()).digest("hex");
}

export async function checkLoginThrottle(identifier: string): Promise<void> {
  if (Math.random() < 0.01) {
    const cutoff = new Date(Date.now() - 24 * 60 * 60_000);
    await prisma.authAttempt.deleteMany({ where: { windowStart: { lt: cutoff } } });
  }
  const record = await prisma.authAttempt.findUnique({ where: { keyHash: keyHash(identifier) } });
  if (record?.lockedUntil && record.lockedUntil.getTime() > Date.now()) {
    throw new LoginThrottleError(record.lockedUntil);
  }
}

export type LoginThrottleOptions = {
  maxAttempts?: number;
  windowMs?: number;
};

export async function recordLoginFailure(
  identifier: string,
  options?: LoginThrottleOptions,
): Promise<void> {
  const key = keyHash(identifier);
  const maxAttempts = Math.max(1, Math.floor(options?.maxAttempts ?? MAX_ATTEMPTS));
  const windowMs = Math.max(1_000, Math.floor(options?.windowMs ?? WINDOW_MS));
  const now = new Date();
  const windowCutoff = new Date(now.getTime() - windowMs);
  const lockUntil = new Date(now.getTime() + windowMs);
  const initialLockedUntil = 1 >= maxAttempts ? lockUntil : null;

  // 单条原子 UPSERT，消除高并发下 findUnique + update 导致的计数丢失与锁绕过
  await prisma.$executeRaw`
    INSERT INTO "public"."auth_attempt" ("key_hash", "attempts", "window_start", "locked_until")
    VALUES (${key}, 1, ${now}, ${initialLockedUntil})
    ON CONFLICT ("key_hash") DO UPDATE SET
      "attempts" = CASE
        WHEN "public"."auth_attempt"."window_start" < ${windowCutoff} THEN 1
        ELSE "public"."auth_attempt"."attempts" + 1
      END,
      "window_start" = CASE
        WHEN "public"."auth_attempt"."window_start" < ${windowCutoff} THEN ${now}
        ELSE "public"."auth_attempt"."window_start"
      END,
      "locked_until" = CASE
        WHEN (
          CASE
            WHEN "public"."auth_attempt"."window_start" < ${windowCutoff} THEN 1
            ELSE "public"."auth_attempt"."attempts" + 1
          END
        ) >= ${maxAttempts}
        THEN ${lockUntil}
        ELSE NULL
      END
  `;
}

export async function clearLoginFailures(identifier: string): Promise<void> {
  await prisma.authAttempt.deleteMany({ where: { keyHash: keyHash(identifier) } });
}
