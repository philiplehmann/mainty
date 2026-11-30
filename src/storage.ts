import { S3Client } from "bun";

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

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
	return signature.every((byte, index) => bytes[offset + index] === byte);
}

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/**
 * The receipt's real type from its first bytes, or null if it isn't a
 * supported image or PDF. The browser-supplied type is not trusted.
 */
export function sniffReceiptType(bytes: Uint8Array): string | null {
	if (startsWith(bytes, ascii("%PDF-"))) return "application/pdf";
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
		return "image/png";
	if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8))
		return "image/webp";
	if (startsWith(bytes, ascii("ftyp"), 4)) {
		const brand = String.fromCharCode(...bytes.slice(8, 12));
		if (["heic", "heix", "mif1", "msf1", "heif"].includes(brand))
			return "image/heic";
	}
	return null;
}

/** A display-safe file name without paths or control characters. */
export function cleanFileName(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? "";
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
	const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
	return cleaned.slice(-200) || "receipt";
}
