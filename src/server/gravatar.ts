/**
 * Gravatar images, fetched by the server so browsers never contact Gravatar:
 * the page needs no outside image source in its content security policy, and
 * Gravatar sees neither the viewer's address nor which page they are on.
 *
 * Defaults to gravatar.com; `GRAVATAR_URL` points to another service with the
 * same `/<sha256>?s=<size>&d=404` interface, and `off` turns it off.
 */
import { normalizeEmail } from "../shared/email";
import { sniffFileType } from "./files";
import { log } from "./logger";
import { optionalServiceUrl } from "./service-url";

const DEFAULT_URL = "https://gravatar.com/avatar";
/** Large enough for the biggest avatar on a high-density screen. */
const SIZE = 192;
/** A 192-pixel avatar is a few KB; this bounds memory with a full cache. */
const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 3_000;
/** How long an image, or the lack of one, is kept before asking again. */
const FRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 1_000;

export interface GravatarImage {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

interface Cached {
  at: number;
  ttl: number;
  image: Promise<GravatarImage | null>;
}

const cache = new Map<string, Cached>();

const serviceUrl = () => optionalServiceUrl("GRAVATAR_URL", DEFAULT_URL);

/** Gravatar's SHA-256 of the trimmed, lowercased address. */
export function gravatarHash(email: string): string {
  return new Bun.CryptoHasher("sha256")
    .update(normalizeEmail(email))
    .digest("hex");
}

/** Null when there is no image (404) or the service failed; `failed` tells which. */
async function download(
  url: string,
): Promise<{ image: GravatarImage | null; failed: boolean }> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "follow",
    });
    if (response.status === 404) return { image: null, failed: false };
    if (!response.ok) return { image: null, failed: true };
    // Refuse oversized images before reading them.
    if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) {
      await response.body?.cancel();
      return { image: null, failed: true };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Only raster images go back to browsers, checked like uploads.
    const type =
      bytes.byteLength > 0 && bytes.byteLength <= MAX_BYTES
        ? await sniffFileType("image", bytes)
        : null;
    return type
      ? { image: { bytes, type }, failed: false }
      : { image: null, failed: true };
  } catch (error) {
    log.warn("Unable to load a Gravatar", { error });
    return { image: null, failed: true };
  }
}

/** The Gravatar for an email, cached for an hour; null if there is none. */
export async function gravatarFor(
  email: string,
): Promise<GravatarImage | null> {
  const service = serviceUrl();
  if (!service) return null;
  const url = `${service}/${gravatarHash(email)}?s=${SIZE}&d=404`;
  const cached = cache.get(url);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.image;
  // Forget the oldest entries; Map keeps insertion order.
  for (const key of cache.keys()) {
    if (cache.size < MAX_ENTRIES) break;
    cache.delete(key);
  }
  const entry: Cached = {
    at: Date.now(),
    ttl: FRESH_MS,
    image: download(url).then(({ image, failed }) => {
      // Ask again sooner after a failure than after a definite "none".
      if (failed) entry.ttl = RETRY_MS;
      return image;
    }),
  };
  cache.delete(url);
  cache.set(url, entry);
  return entry.image;
}
