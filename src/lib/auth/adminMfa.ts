import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function encryptionKey(): Buffer {
  const raw = process.env.ADMIN_MFA_ENCRYPTION_KEY?.trim() ?? "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error("管理员双重验证尚未配置：请设置 ADMIN_MFA_ENCRYPTION_KEY");
  }
  return Buffer.from(raw, "hex");
}

export function newTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let result = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) result += ALPHABET[(value << (5 - bits)) & 31];
  return result;
}

function decodeBase32(secret: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of secret.toUpperCase().replace(/=+$/, "")) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) throw new Error("双重验证密钥无效");
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function totpCodeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac("sha1", decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function totpCode(secret: string, timeMs = Date.now()): string {
  return totpCodeForStep(secret, Math.floor(timeMs / 30_000));
}

/**
 * 校验 6 位 TOTP 并返回命中的 30 秒时间步长；未匹配或 <= lastUsedStep（防重放）时返回 null。
 */
export function verifyTotpStep(
  secret: string,
  code: string,
  timeMs = Date.now(),
  lastUsedStep?: number | null,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const received = Buffer.from(code);
  const currentStep = Math.floor(timeMs / 30_000);
  let matchedStep: number | null = null;
  for (const offset of [-1, 0, 1]) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;
    const expected = Buffer.from(totpCodeForStep(secret, candidateStep));
    if (crypto.timingSafeEqual(received, expected)) {
      matchedStep = candidateStep;
    }
  }
  if (matchedStep === null) return null;
  if (typeof lastUsedStep === "number" && matchedStep <= lastUsedStep) return null;
  return matchedStep;
}

export function verifyTotp(
  secret: string,
  code: string,
  timeMs = Date.now(),
  lastUsedStep?: number | null,
): boolean {
  return verifyTotpStep(secret, code, timeMs, lastUsedStep) !== null;
}

export function encryptTotpSecret(secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function decryptTotpSecret(value: string): string {
  const parts = value.split(".");
  if (parts.length !== 3) throw new Error("双重验证密钥无效");
  const [iv, tag, ciphertext] = parts.map((part) => Buffer.from(part, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
