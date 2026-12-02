import { createBoundedCache } from "@/lib/observability/boundedCache";

type Bucket = { count: number; resetAt: number };

const buckets = createBoundedCache<Bucket>({
  name: "error-reports:rate-limit",
  maxEntries: 5_000,
  ttlMs: 60 * 60_000,
});

/** 同 key 在 windowMs 内最多 max 次；超出返回 false。 */
export function allowRateLimit(
  key: string,
  max: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs }, windowMs);
    return true;
  }
  if (existing.count >= max) return false;
  existing.count += 1;
  return true;
}

const alertCooldown = createBoundedCache<number>({
  name: "error-reports:alert-cooldown",
  maxEntries: 2_000,
  ttlMs: 60 * 60_000,
});

/** 同指纹在 cooldownMs 内是否应跳过告警（仍可入库）。 */
export function shouldSkipAlert(fingerprint: string, cooldownMs: number): boolean {
  const now = Date.now();
  const until = alertCooldown.get(fingerprint);
  if (until && until > now) return true;
  alertCooldown.set(fingerprint, now + cooldownMs, cooldownMs);
  return false;
}
