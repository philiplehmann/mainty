/**
 * The one place uploads are validated, stored, recorded and served.
 *
 * Every uploaded file has a row in `files` (name, type, size, who may see it)
 * and an object in S3-compatible storage under the row's `key`. Records that
 * use a file (an organization's logo, a member's photo, an expense's receipt)
 * link to the row's ID. Objects are only written and deleted here.
 */
import { S3Client } from "bun";
import { and, eq, inArray } from "drizzle-orm";
import { fileTypeFromBuffer } from "file-type";
import type { Feature } from "../shared/features";
import { canManageMember } from "../shared/permissions";
import type { fileKindValues, Viewer } from "../shared/types";
import { RequestError } from "./api/utils/errors";
import { db, type Executor } from "./db/connection";
import { files } from "./db/schema";

let client: S3Client | null | undefined;

/** Object storage, or null when S3 isn't configured. */
function objectStorage(): S3Client | null {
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

function requireStorage(): S3Client {
  const storage = objectStorage();
  if (!storage) throw new RequestError(503, "File storage is not configured.");
  return storage;
}

/** What may be uploaded for each use, and who may download it. */
const kinds = {
  receipt: {
    noun: "receipt",
    maxBytes: 10 * 1024 * 1024,
    maxLabel: "10 MB",
    formats: "a PDF, JPEG, PNG, WebP or HEIC file",
    // Detected type → stored type.
    types: {
      "application/pdf": "application/pdf",
      "image/jpeg": "image/jpeg",
      "image/png": "image/png",
      "image/webp": "image/webp",
      "image/heic": "image/heic",
      "image/heif": "image/heic",
    } as Record<string, string>,
    // Private to the submitter and administrators who use expenses.
    access: "member",
    feature: "expenses",
  },
  image: {
    noun: "image",
    maxBytes: 2 * 1024 * 1024,
    maxLabel: "2 MB",
    formats: "a JPEG, PNG, WebP or GIF file",
    // Raster formats every browser displays; SVG can carry scripts.
    types: {
      "image/jpeg": "image/jpeg",
      "image/png": "image/png",
      "image/webp": "image/webp",
      "image/gif": "image/gif",
    } as Record<string, string>,
    // Logos and photos are shown to everyone in the organization.
    access: "organization",
    feature: null,
  },
} as const satisfies Record<
  (typeof fileKindValues)[number],
  {
    access: "organization" | "member";
    feature: Feature | null;
    [rule: string]: unknown;
  }
>;

export type FileKind = keyof typeof kinds;

/**
 * The file's real type from its content, or null if it isn't allowed for
 * this kind. The browser-supplied type is not trusted.
 */
export async function sniffFileType(
  kind: FileKind,
  bytes: Uint8Array,
): Promise<string | null> {
  const detected = await fileTypeFromBuffer(bytes);
  return (detected && kinds[kind].types[detected.mime]) ?? null;
}

/** A display-safe file name without paths or control characters. */
export function cleanFileName(name: string, fallback = "file"): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point.
  const stripped = base.replace(/[\u0000-\u001f\u007f"]/g, "");
  // Cut to length before trimming, so the result never starts with a space.
  const cleaned = stripped.slice(-200).trim();
  return cleaned || fallback;
}

/** A stored object whose record is written by `changeFiles`. */
export type UploadedFile = typeof files.$inferInsert;

/** An upload that passed `checkUpload`, not yet stored. */
export interface CheckedUpload {
  kind: FileKind;
  bytes: Uint8Array;
  contentType: string;
  name: string;
}

/**
 * Validates an upload (size and sniffed type) without storing it, so routes
 * can refuse a bad file before they look up what it belongs to.
 */
export async function checkUpload(
  kind: FileKind,
  file: File,
): Promise<CheckedUpload> {
  const rules = kinds[kind];
  requireStorage();
  if (file.size === 0)
    throw new RequestError(400, `The ${rules.noun} file is empty.`);
  if (file.size > rules.maxBytes)
    throw new RequestError(
      413,
      `${rules.noun[0]?.toUpperCase()}${rules.noun.slice(1)}s may be at most ${rules.maxLabel}.`,
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = await sniffFileType(kind, bytes);
  if (!contentType)
    throw new RequestError(
      415,
      `Upload the ${rules.noun} as ${rules.formats}.`,
    );
  return {
    kind,
    bytes,
    contentType,
    name: cleanFileName(file.name, rules.noun),
  };
}

/**
 * Writes a checked upload to storage. The record is written by `changeFiles`
 * together with the change that links it.
 */
export async function storeUpload(
  orgId: string,
  upload: CheckedUpload,
  memberId: string | null,
): Promise<UploadedFile> {
  const id = crypto.randomUUID();
  const key = `${orgId}/files/${id}`;
  await requireStorage().write(key, upload.bytes, { type: upload.contentType });
  return {
    id,
    organizationId: orgId,
    key,
    name: upload.name,
    contentType: upload.contentType,
    size: upload.bytes.byteLength,
    kind: upload.kind,
    memberId,
  };
}

/** Best effort: a leftover object is harmless, a failed request is not. */
export async function removeObjects(
  keys: readonly (string | null | undefined)[],
): Promise<void> {
  for (const key of keys) {
    if (!key) continue;
    try {
      await objectStorage()?.delete(key);
    } catch (error) {
      console.error("Unable to delete stored file", key, error);
    }
  }
}

/**
 * Deletes file records inside the caller's transaction; links to them become
 * null. Returns the storage keys to pass to `removeObjects` after it commits.
 */
export async function releaseFiles(
  executor: Executor,
  ids: readonly (string | null | undefined)[],
): Promise<string[]> {
  const present = ids.filter((id): id is string => Boolean(id));
  if (!present.length) return [];
  const removed = await executor
    .delete(files)
    .where(inArray(files.id, present))
    .returning({ key: files.key });
  return removed.map((row) => row.key);
}

/**
 * Records new uploads and runs the change that links them in one transaction.
 * The files the change returns as `release` are deleted once it commits; if it
 * fails, the new uploads are removed from storage instead.
 */
export async function changeFiles<T>(
  uploads: readonly (UploadedFile | null)[],
  change: (
    tx: Executor,
  ) => Promise<{ result: T; release?: (string | null | undefined)[] }>,
): Promise<T> {
  const added = uploads.filter((upload): upload is UploadedFile =>
    Boolean(upload),
  );
  let released: string[] = [];
  let result: T;
  try {
    result = await db.transaction(async (tx) => {
      if (added.length) await tx.insert(files).values(added);
      const outcome = await change(tx);
      released = await releaseFiles(tx, outcome.release ?? []);
      return outcome.result;
    });
  } catch (error) {
    await removeObjects(added.map((upload) => upload.key));
    throw error;
  }
  await removeObjects(released);
  return result;
}

/** What clients are told about a file. */
export interface FileSummary {
  fileId: string;
  name: string;
  type: string;
  size: number;
}

/** Name, type and size of each file, by ID. */
export async function describeFiles(
  executor: Executor,
  ids: readonly (string | null | undefined)[],
): Promise<Map<string, FileSummary>> {
  const present = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!present.length) return new Map();
  const rows = await executor
    .select({
      fileId: files.id,
      name: files.name,
      type: files.contentType,
      size: files.size,
    })
    .from(files)
    .where(inArray(files.id, present));
  return new Map(rows.map((row) => [row.fileId, row]));
}

/**
 * Deletes all an organization's file records inside the transaction that
 * deletes the organization, and returns their storage keys for
 * `removeObjects` once it commits. The caller locks the organization row
 * first, so uploads finishing meanwhile wait and then fail instead of leaving
 * objects behind.
 */
export async function releaseOrganizationFiles(
  executor: Executor,
  orgId: string,
): Promise<string[]> {
  const removed = await executor
    .delete(files)
    .where(eq(files.organizationId, orgId))
    .returning({ key: files.key });
  return removed.map((row) => row.key);
}

/**
 * Whether a member of the file's organization may download it: logos and
 * photos are for everyone, receipts for their member and administrators.
 * Receipts also need the viewer's own expenses feature: administrators who
 * have expenses turned off can't open them, even though they still see the
 * features other members use.
 */
export function mayOpenFile(
  viewer: Pick<Viewer, "isAdmin" | "teamMemberId" | "ownFeatures">,
  file: { kind: FileKind; memberId: string | null },
): boolean {
  const rules = kinds[file.kind];
  if (rules.feature && !viewer.ownFeatures.includes(rules.feature))
    return false;
  return (
    rules.access === "organization" ||
    // Administrators also open member files that no longer have an owner.
    viewer.isAdmin ||
    (file.memberId !== null && canManageMember(viewer, file.memberId))
  );
}

/**
 * Headers for a file the API sends: never sniffed, cached as `cache` says, and
 * with `sandbox` kept inert (no scripts or requests) even when opened directly.
 */
export function fileHeaders(
  contentType: string,
  cache: string,
  extra: { sandbox?: boolean; disposition?: string } = {},
): Record<string, string> {
  return {
    "Content-Type": contentType,
    ...(extra.disposition ? { "Content-Disposition": extra.disposition } : {}),
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
    ...(extra.sandbox
      ? { "Content-Security-Policy": "default-src 'none'; sandbox" }
      : {}),
  };
}

/**
 * Streams a file to a member of its organization who may see it (see
 * `mayOpenFile`); anyone else gets a 404, as if the file did not exist.
 */
export async function openFile(
  orgId: string,
  viewer: Pick<Viewer, "isAdmin" | "teamMemberId" | "ownFeatures">,
  id: string,
): Promise<Response> {
  const [row] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, id), eq(files.organizationId, orgId)));
  if (!row || !mayOpenFile(viewer, row))
    throw new RequestError(404, "File not found.");
  const storage = requireStorage();
  const shared = kinds[row.kind].access === "organization";
  // Images are shown inline but kept inert by the sandbox. Anything else
  // (PDF receipts) is downloaded rather than rendered on the app's origin.
  const image = row.contentType.startsWith("image/");
  // Stream through the API: returning the S3 file itself would redirect the
  // browser to a presigned storage URL.
  return new Response(storage.file(row.key).stream(), {
    headers: fileHeaders(
      row.contentType,
      // A file never changes (a new upload gets a new ID), so shared ones may
      // be cached; private ones are not kept once access might be revoked.
      shared ? "private, max-age=31536000, immutable" : "private, no-store",
      {
        disposition: `${image ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        sandbox: image,
      },
    ),
  });
}
