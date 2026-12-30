// The Anthropic API key, rotatable at runtime: stored as an AES-GCM-encrypted,
// httpOnly cookie set from the settings page. Falls back to the ANTHROPIC_API_KEY
// env var when no cookie is present. The key is never sent to the browser.

export const KEY_COOKIE = "anthropic_key";
export const KEY_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 1 year

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

async function aesKey(): Promise<CryptoKey> {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters");
  }
  const material = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptKey(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await aesKey(),
    encoder.encode(plain),
  );
  return `${toHex(iv.buffer)}.${toHex(ciphertext)}`;
}

export async function decryptKey(token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const [ivHex, ctHex, ...rest] = token.split(".");
  if (!ivHex || !ctHex || rest.length > 0) return null;
  const iv = fromHex(ivHex);
  const ciphertext = fromHex(ctHex);
  if (!iv || !ciphertext) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      await aesKey(),
      ciphertext,
    );
    return decoder.decode(plain);
  } catch {
    // Wrong SESSION_SECRET, or a tampered cookie.
    return null;
  }
}

export type KeySource = "cookie" | "env" | "none";

/** Resolves the key to use for a request: the cookie wins, then the env var. */
export async function resolveApiKey(
  cookieValue: string | undefined,
): Promise<{ key: string | null; source: KeySource }> {
  const fromCookie = await decryptKey(cookieValue);
  if (fromCookie) return { key: fromCookie, source: "cookie" };
  const fromEnv = process.env.ANTHROPIC_API_KEY;
  if (fromEnv) return { key: fromEnv, source: "env" };
  return { key: null, source: "none" };
}

export function last4(key: string): string {
  return key.slice(-4);
}
