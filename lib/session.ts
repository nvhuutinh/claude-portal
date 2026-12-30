// Signed cookies for two independent doors:
//   "portal" - the chat login (PORTAL_PASSWORD)
//   "admin"  - the key-management login (ADMIN_CODE)
// A token is "<expiry ms>.<HMAC of scope+expiry, hex>"; the scope is baked into
// the signature, so a portal cookie can never pass as an admin cookie.

export const SESSION_COOKIE = "portal_session";
export const ADMIN_COOKIE = "admin_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const ADMIN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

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

async function createToken(
  scope: string,
  maxAgeSeconds: number,
): Promise<string> {
  const expires = String(Date.now() + maxAgeSeconds * 1000);
  const signature = await crypto.subtle.sign(
    "HMAC",
    await signingKey(),
    encoder.encode(`${scope}.${expires}`),
  );
  return `${expires}.${toHex(signature)}`;
}

async function isValidToken(
  scope: string,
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
      encoder.encode(`${scope}.${expires}`),
    );
  } catch {
    return false;
  }
}

export const createSessionToken = () =>
  createToken("portal", SESSION_MAX_AGE_SECONDS);
export const isValidSessionToken = (token: string | undefined) =>
  isValidToken("portal", token);

export const createAdminToken = () =>
  createToken("admin", ADMIN_MAX_AGE_SECONDS);
export const isValidAdminToken = (token: string | undefined) =>
  isValidToken("admin", token);

async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i];
  return diff === 0;
}

export async function isCorrectPassword(submitted: string): Promise<boolean> {
  const expected = process.env.PORTAL_PASSWORD;
  if (!expected) return false;
  return constantTimeEquals(submitted, expected);
}

export async function isCorrectAdminCode(submitted: string): Promise<boolean> {
  const expected = process.env.ADMIN_CODE;
  if (!expected) return false;
  return constantTimeEquals(submitted, expected);
}
