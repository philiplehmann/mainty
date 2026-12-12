/**
 * Tracker API tokens are stored encrypted with AES-GCM. The key comes from
 * `INTEGRATION_SECRET`, or `BETTER_AUTH_SECRET` when that isn't set; changing
 * it means reconnecting every integration.
 */

const encoder = new TextEncoder();
let cachedKey: Promise<CryptoKey> | null = null;

function key(): Promise<CryptoKey> {
  cachedKey ??= (async () => {
    const secret =
      process.env.INTEGRATION_SECRET ?? process.env.BETTER_AUTH_SECRET;
    if (!secret || secret.length < 32)
      throw new Error(
        "Set INTEGRATION_SECRET (or BETTER_AUTH_SECRET) to at least 32 characters.",
      );
    const digest = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(`mainty-integrations:${secret}`),
    );
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  })();
  return cachedKey;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export async function encryptSecret(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await key(),
    encoder.encode(plain),
  );
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(sealed))}`;
}

export async function decryptSecret(stored: string): Promise<string> {
  const [version, iv, sealed] = stored.split(":");
  if (version !== "v1" || !iv || !sealed)
    throw new Error("Unknown secret format.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: Buffer.from(iv, "base64") },
    await key(),
    Buffer.from(sealed, "base64"),
  );
  return new TextDecoder().decode(plain);
}

/** A random secret for signing webhooks. */
export function randomSecret(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString(
    "base64url",
  );
}

/** Checks a `sha256=<hex>` HMAC signature over the raw request body, in constant time. */
export async function validSignature(
  secret: string,
  body: string,
  header: string | null,
): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  return crypto.subtle.verify(
    "HMAC",
    hmacKey,
    Buffer.from(hex, "hex"),
    encoder.encode(body),
  );
}
