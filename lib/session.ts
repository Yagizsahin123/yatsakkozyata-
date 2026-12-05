// Oturum çerezi: "<sonKullanmaUnix>.<imza>" — imza HMAC-SHA256(SESSION_SECRET).
// Web Crypto kullanır; hem proxy.ts hem sunucu kodunda çalışır.

export const SESSION_COOKIE = "ys_session";
export const SESSION_DAYS = 30;

const enc = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return Buffer.from(sig).toString("base64url");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  return `${exp}.${await hmac(secret, `admin.${exp}`)}`;
}

export async function verifySessionToken(token: string | undefined, secret: string | undefined): Promise<boolean> {
  if (!token || !secret) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || !sig || exp < Date.now() / 1000) return false;
  return timingSafeEqualStr(sig, await hmac(secret, `admin.${exp}`));
}

export async function passwordMatches(input: string, expected: string, secret: string): Promise<boolean> {
  // Uzunluk sızdırmamak için iki değerin HMAC'ini karşılaştır.
  return timingSafeEqualStr(await hmac(secret, `pw.${input}`), await hmac(secret, `pw.${expected}`));
}
