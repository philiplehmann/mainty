import { and, eq } from "drizzle-orm";
import { validateWorkSchedule } from "../../../../shared/availability";
import type {
  Actor,
  MaintenanceState,
  WorkSchedule,
} from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { revokeFeeds } from "../../../db/calendar-tokens";
import { db } from "../../../db/connection";
import { findMember, memberInOrg } from "../../../db/members";
import { bumpRevision } from "../../../db/revision";
import { memberPaymentDetails, teamMembers } from "../../../db/schema";
import {
  changeFiles,
  checkUpload,
  fileHeaders,
  storeUpload,
} from "../../../files";
import { gravatarFor } from "../../../gravatar";
import { RequestError } from "../../utils/errors";
import { requireMember } from "../../utils/members";
import { type ChangeResult, reject, saveChange } from "../state/service";

type NewMember = Omit<
  MaintenanceState["team"][number],
  "accountLinked" | "role" | "holidayCalendarId"
> & { holidayCalendarId?: string | null };

export function addMember(orgId: string, actor: Actor, member: NewMember) {
  return saveChange(
    orgId,
    actor,
    (current) => ({
      ...current,
      team: [
        ...current.team,
        {
          ...member,
          holidayCalendarId: member.holidayCalendarId ?? null,
          accountLinked: false,
          role: "member",
        },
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
      // The schedule is validated before the member is looked up; its
      // messages name the member when there is one.
      const member = current.team.find((person) => person.id === memberId);
      const error = validateWorkSchedule(
        schedule,
        member?.name ?? "The team member",
      );
      if (error) return reject(400, error);
      if (!member) return reject(404, "Team member not found.");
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
  const member = await findMember(orgId, memberId);
  if (!member) return { status: 404, error: "Team member not found." };
  if (member.role === "owner")
    return {
      status: 400,
      error: "Transfer ownership before unlinking the owner's account.",
    };
  await db.transaction(async (tx) => {
    await tx
      .update(teamMembers)
      .set({ userId: null })
      .where(memberInOrg(orgId, memberId));
    // The feed URL was issued to the account being unlinked; it must stop working.
    await revokeFeeds(tx, [memberId]);
    // The bank account belongs to that person, not to the roster entry: whoever
    // the entry is linked to next must not see or be paid to it.
    const cleared = await tx
      .delete(memberPaymentDetails)
      .where(
        and(
          eq(memberPaymentDetails.organizationId, orgId),
          eq(memberPaymentDetails.memberId, memberId),
        ),
      )
      .returning({ memberId: memberPaymentDetails.memberId });
    await recordAudit(tx, orgId, actor, [
      {
        action: "member.unlinked",
        entityType: "member",
        entityId: memberId,
        summary: `Unlinked the account of ${member.name}${cleared.length > 0 ? " and removed their payment details" : ""}`,
        changes: null,
      },
    ]);
    await bumpRevision(tx, orgId);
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
  const inOrg = memberInOrg(orgId, memberId);
  // The file is checked before the member is looked up (404).
  const checked = file ? await checkUpload("image", file) : null;
  // Fail fast before uploading; the change below locks the row.
  await requireMember(orgId, memberId);
  const upload = checked ? await storeUpload(orgId, checked, memberId) : null;
  await changeFiles([upload], async (tx) => {
    const [row] = await tx
      .select({
        avatarFileId: teamMembers.avatarFileId,
        name: teamMembers.name,
      })
      .from(teamMembers)
      .where(inOrg)
      .for("update");
    if (!row) throw new RequestError(404, "Team member not found.");
    const next = upload?.id ?? null;
    if (row.avatarFileId === next) return { result: undefined };
    await tx.update(teamMembers).set({ avatarFileId: next }).where(inOrg);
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
  const member = await requireMember(orgId, memberId);
  const image = member.email ? await gravatarFor(member.email) : null;
  if (!image) throw new RequestError(404, "No Gravatar for this member.");
  return new Response(image.bytes, {
    // The address or the Gravatar may change; check again within the hour.
    headers: fileHeaders(image.type, "private, max-age=3600", {
      sandbox: true,
    }),
  });
}
