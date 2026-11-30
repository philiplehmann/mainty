import { and, desc, eq, lt } from "drizzle-orm";
import type { AuditInput } from "../audit-diff";
import type { Actor, AuditChanges, AuditEvent } from "../types";
import { db, type Executor } from "./client";
import { auditEvents } from "./schema";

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

/** Newest first; pass the last ID seen as `before` for the next page. */
export async function listAudit(
	orgId: string,
	options: { before?: number; limit: number; entityType?: string },
): Promise<AuditEvent[]> {
	const rows = await db
		.select()
		.from(auditEvents)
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
	return rows.map((row) => ({
		id: row.id,
		at: row.at.toISOString(),
		actorUserId: row.actorUserId,
		actorName: row.actorName,
		action: row.action,
		entityType: row.entityType,
		entityId: row.entityId,
		summary: row.summary,
		changes: (row.changes as AuditChanges | null) ?? null,
	}));
}
