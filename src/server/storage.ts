import { S3Client } from "bun";
import { fileTypeFromBuffer } from "file-type";

let client: S3Client | null | undefined;

/** Object storage for receipts, or null when S3 isn't configured. */
export function receiptStorage(): S3Client | null {
  if (client !== undefined) return client;
  const {
    S3_ENDPOINT,
    S3_REGION,
    S3_BUCKET,
    S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY,
  } = process.env;
  client =
    S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY
      ? new S3Client({
          endpoint: S3_ENDPOINT,
          region: S3_REGION,
          bucket: S3_BUCKET,
          accessKeyId: S3_ACCESS_KEY_ID,
          secretAccessKey: S3_SECRET_ACCESS_KEY,
        })
      : null;
  return client;
}

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

const RECEIPT_TYPES: Record<string, string> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/heic": "image/heic",
  "image/heif": "image/heic",
};

/**
 * The receipt's real type from its content, or null if it isn't a
 * supported image or PDF. The browser-supplied type is not trusted.
 */
export async function sniffReceiptType(
  bytes: Uint8Array,
): Promise<string | null> {
  const detected = await fileTypeFromBuffer(bytes);
  return (detected && RECEIPT_TYPES[detected.mime]) ?? null;
}

/** A display-safe file name without paths or control characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  return cleaned.slice(-200) || "receipt";
}
