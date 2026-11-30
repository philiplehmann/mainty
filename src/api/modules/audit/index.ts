import { Elysia, t } from "elysia";
import { listAudit } from "../../../db/audit";
import { access } from "../../plugins/access";

export const audit = new Elysia({ prefix: "/api/orgs/:org/audit" })
	.use(access)
	.get(
		"",
		async ({ query, viewer }) => {
			const limit = query.limit ?? 50;
			const events = await listAudit(viewer.organizationId, {
				before: query.before,
				entityType: query.entityType,
				limit: limit + 1,
			});
			return {
				events: events.slice(0, limit),
				hasMore: events.length > limit,
			};
		},
		{
			org: { admin: "read the audit log" },
			query: t.Object({
				before: t.Optional(t.Numeric({ minimum: 1 })),
				limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
				entityType: t.Optional(t.String({ maxLength: 40 })),
			}),
		},
	);
