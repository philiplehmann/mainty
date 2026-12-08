import { and, desc, eq, lt } from "drizzle-orm";
import type { Actor, AuditChanges, AuditEvent } from "../../shared/types";
import type { AuditInput } from "../audit-diff";
import { db, type Executor } from "./connection";
import { auditEvents, teamMembers } from "./schema";

/** Stores audit entries, typically inside the transaction that made the change. */
export async function recordAudit(
	executor: Executor,
	orgId: string,
	actor: Actor,
	events: AuditInput[],
): Promise<void> {
	if (!events.length) return;
	await executor.insert(auditEvents).values(
		events.map((event) => ({
			...event,
			organizationId: orgId,
			actorUserId: actor.userId,
			actorName: actor.name,
		})),
	);
}

/**
 * Newest first; pass the last ID seen as `before` for the next page.
 *
 * The actor is shown by their roster name in this organization when they are
 * still on it, so the display does not depend on an account-level name. The
 * stored name is the fallback for people who have left.
 */
export async function listAudit(
	orgId: string,
	options: { before?: number; limit: number; entityType?: string },
): Promise<AuditEvent[]> {
	const rows = await db
		.select({ event: auditEvents, rosterName: teamMembers.name })
		.from(auditEvents)
		.leftJoin(
			teamMembers,
			and(
				eq(teamMembers.organizationId, auditEvents.organizationId),
				eq(teamMembers.userId, auditEvents.actorUserId),
			),
		)
		.where(
			and(
				eq(auditEvents.organizationId, orgId),
				options.before ? lt(auditEvents.id, options.before) : undefined,
				options.entityType
					? eq(auditEvents.entityType, options.entityType)
					: undefined,
			),
		)
		.orderBy(desc(auditEvents.id))
		.limit(options.limit);
	return rows.map(({ event, rosterName }) => ({
		id: event.id,
		at: event.at.toISOString(),
		actorUserId: event.actorUserId,
		actorName: rosterName ?? event.actorName,
		action: event.action,
		entityType: event.entityType,
		entityId: event.entityId,
		summary: event.summary,
		changes: (event.changes as AuditChanges | null) ?? null,
	}));
}
