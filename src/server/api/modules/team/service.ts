import { and, eq, sql } from "drizzle-orm";
import type {
  Actor,
  MaintenanceState,
  WorkSchedule,
} from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { db } from "../../../db/connection";
import { calendarFeeds, organizations, teamMembers } from "../../../db/schema";
import { changeFiles, uploadFile } from "../../../files";
import { gravatarFor } from "../../../gravatar";
import { RequestError } from "../../utils/errors";
import { type ChangeResult, reject, saveChange } from "../state/service";

type NewMember = Omit<
  MaintenanceState["team"][number],
  "accountLinked" | "role"
>;

export function addMember(orgId: string, actor: Actor, member: NewMember) {
  return saveChange(
    orgId,
    actor,
    (current) => ({
      ...current,
      team: [
        ...current.team,
        { ...member, accountLinked: false, role: "member" },
      ],
    }),
    "Unable to add team member.",
  );
}

export function setSchedule(
  orgId: string,
  actor: Actor,
  memberId: string,
  schedule: WorkSchedule,
): Promise<ChangeResult> {
  return saveChange(
    orgId,
    actor,
    (current) => {
      if (!current.team.some((member) => member.id === memberId))
        return reject(404, "Team member not found.");
      return {
        ...current,
        team: current.team.map((member) =>
          member.id === memberId ? { ...member, schedule } : member,
        ),
      };
    },
    "Unable to save the working schedule.",
  );
}

/** Detaches a roster entry from its account. Returns an error, or null. */
export async function unlinkMember(
  orgId: string,
  actor: Actor,
  memberId: string,
): Promise<{ status: 400 | 404; error: string } | null> {
  const memberInOrg = and(
    eq(teamMembers.id, memberId),
    eq(teamMembers.organizationId, orgId),
  );
  const [member] = await db
    .select({ role: teamMembers.role, name: teamMembers.name })
    .from(teamMembers)
    .where(memberInOrg);
  if (!member) return { status: 404, error: "Team member not found." };
  if (member.role === "owner")
    return {
      status: 400,
      error: "Transfer ownership before unlinking the owner's account.",
    };
  await db.transaction(async (tx) => {
    await tx.update(teamMembers).set({ userId: null }).where(memberInOrg);
    // The feed URL was issued to the account being unlinked; it must stop working.
    await tx.delete(calendarFeeds).where(eq(calendarFeeds.memberId, memberId));
    await recordAudit(tx, orgId, actor, [
      {
        action: "member.unlinked",
        entityType: "member",
        entityId: memberId,
        summary: `Unlinked the account of ${member.name}`,
        changes: null,
      },
    ]);
    await tx
      .update(organizations)
      .set({ revision: sql`${organizations.revision} + 1` })
      .where(eq(organizations.id, orgId));
  });
  return null;
}

/** Replaces (file) or removes (null) a member's photo. */
export async function setAvatar(
  orgId: string,
  actor: Actor,
  memberId: string,
  file: File | null,
): Promise<void> {
  const memberInOrg = and(
    eq(teamMembers.id, memberId),
    eq(teamMembers.organizationId, orgId),
  );
  // Fail fast before uploading; the change below locks the row.
  const [exists] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(memberInOrg);
  if (!exists) throw new RequestError(404, "Team member not found.");
  const upload = file ? await uploadFile(orgId, "image", file, memberId) : null;
  await changeFiles([upload], async (tx) => {
    const [row] = await tx
      .select({
        avatarFileId: teamMembers.avatarFileId,
        name: teamMembers.name,
      })
      .from(teamMembers)
      .where(memberInOrg)
      .for("update");
    if (!row) throw new RequestError(404, "Team member not found.");
    const next = upload?.id ?? null;
    if (row.avatarFileId === next) return { result: undefined };
    await tx.update(teamMembers).set({ avatarFileId: next }).where(memberInOrg);
    await recordAudit(tx, orgId, actor, [
      {
        action: next ? "member.avatar_changed" : "member.avatar_removed",
        entityType: "member",
        entityId: memberId,
        summary: next
          ? `Changed the photo of ${row.name}`
          : `Removed the photo of ${row.name}`,
        changes: null,
      },
    ]);
    return { result: undefined, release: [row.avatarFileId] };
  });
}

/**
 * The member's Gravatar, fetched by the server (see `src/server/gravatar.ts`).
 * 404 when they have no email or no Gravatar; browsers then show initials.
 */
export async function openGravatar(
  orgId: string,
  memberId: string,
): Promise<Response> {
  const [member] = await db
    .select({ email: teamMembers.email })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.id, memberId), eq(teamMembers.organizationId, orgId)),
    );
  if (!member) throw new RequestError(404, "Team member not found.");
  const image = member.email ? await gravatarFor(member.email) : null;
  if (!image) throw new RequestError(404, "No Gravatar for this member.");
  return new Response(image.bytes, {
    headers: {
      "Content-Type": image.type,
      // The address or the Gravatar may change; check again within the hour.
      "Cache-Control": "private, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
