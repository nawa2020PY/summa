import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { signToken } from "@/lib/auth";

export const otpPeriod = 30;
const encryptionKey = () => Buffer.from(signToken("summa:totp:encryption:v1"), "hex");
const associatedData = (accountId: string) => Buffer.from(accountId);

export function protectTotp(secret: string, accountId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(associatedData(accountId));
  const payload = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64url");
}

function readTotp(value: string, accountId: string) {
  const raw = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), raw.subarray(0, 12));
  decipher.setAAD(associatedData(accountId));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

function totp(secret: string, email: string) {
  return new TOTP({ issuer: "SUMMA", label: email, algorithm: "SHA1", digits: 6, period: otpPeriod,
    secret: Secret.fromBase32(secret) });
}

export function createTotp(email: string, accountId: string) {
  const setupKey = new Secret({ size: 20 }).base32;
  return { setupKey, setupUri: totp(setupKey, email).toString(), encrypted: protectTotp(setupKey, accountId) };
}

export function validatedTotpStep(encrypted: string, accountId: string, email: string, code: string) {
  if (!/^\d{6}$/.test(code)) return null;
  const timestamp = Date.now();
  const delta = totp(readTotp(encrypted, accountId), email).validate({ token: code, window: 1, timestamp });
  return delta === null ? null : Math.floor(timestamp / 1000 / otpPeriod) + delta;
}

export function recoveryHash(accountId: string, code: string) {
  return signToken(`summa:recovery:${accountId}:${code.toUpperCase().replaceAll("-", "")}`);
}

export function newRecoveryCodes(accountId: string) {
  const codes = Array.from({ length: 8 }, () => {
    const text = randomBytes(8).toString("hex").toUpperCase();
    return `${text.slice(0, 8)}-${text.slice(8)}`;
  });
  return { codes, hashes: codes.map((code) => recoveryHash(accountId, code)) };
}
