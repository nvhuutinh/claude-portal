// Signed session cookie: "<expiry ms>.<HMAC-SHA256 of expiry, hex>".
// Uses Web Crypto only, so it runs in both proxy.ts and route handlers.

export const SESSION_COOKIE = "portal_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function signingKey(): Promise<CryptoKey> {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters");
  }
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createSessionToken(): Promise<string> {
  const expires = String(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const signature = await crypto.subtle.sign(
    "HMAC",
    await signingKey(),
    encoder.encode(expires),
  );
  return `${expires}.${toHex(signature)}`;
}

export async function isValidSessionToken(
  token: string | undefined,
): Promise<boolean> {
  if (!token) return false;
  const [expires, signatureHex, ...rest] = token.split(".");
  if (!expires || !signatureHex || rest.length > 0) return false;
  if (!/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
  const signature = fromHex(signatureHex);
  if (!signature) return false;
  try {
    return await crypto.subtle.verify(
      "HMAC",
      await signingKey(),
      signature,
      encoder.encode(expires),
    );
  } catch {
    return false;
  }
}

/** Compares the submitted password with PORTAL_PASSWORD without leaking timing. */
export async function isCorrectPassword(submitted: string): Promise<boolean> {
  const expected = process.env.PORTAL_PASSWORD;
  if (!expected) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(submitted)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
