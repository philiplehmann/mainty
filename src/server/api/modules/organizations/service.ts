import { eq } from "drizzle-orm";
import type { Actor } from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { organizations } from "../../../db/schema";
import { changeFiles, checkUpload, storeUpload } from "../../../files";

/** Replaces (file) or removes (null) the organization's logo; returns its file ID. */
export async function setLogo(
  orgId: string,
  actor: Actor,
  file: File | null,
): Promise<string | null> {
  const upload = file
    ? await storeUpload(orgId, await checkUpload("image", file), null)
    : null;
  return changeFiles([upload], async (tx) => {
    const [row] = await tx
      .select({ logoFileId: organizations.logoFileId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .for("update");
    const previous = row?.logoFileId ?? null;
    const next = upload?.id ?? null;
    if (previous === next) return { result: next };
    await tx
      .update(organizations)
      .set({ logoFileId: next })
      .where(eq(organizations.id, orgId));
    await recordAudit(tx, orgId, actor, [
      {
        action: next
          ? "organization.logo_changed"
          : "organization.logo_removed",
        entityType: "organization",
        entityId: orgId,
        summary: next
          ? "Changed the organization's logo"
          : "Removed the organization's logo",
        changes: null,
      },
    ]);
    return { result: next, release: [previous] };
  });
}
