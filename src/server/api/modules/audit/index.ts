import { Elysia, t } from "elysia";
import { isValidISODate } from "../../../../shared/dates";
import { listAudit } from "../../../db/audit";
import { access } from "../../plugins/access";
import { isoDate } from "../../utils/schema";

export const audit = new Elysia({ prefix: "/api/orgs/:org/audit" })
  .use(access)
  .get(
    "",
    async ({ query, viewer, status }) => {
      for (const date of [query.from, query.to])
        if (date !== undefined && !isValidISODate(date))
          return status(400, { error: "Invalid date." });
      const limit = query.limit ?? 50;
      const events = await listAudit(viewer.organizationId, {
        before: query.before,
        from: query.from,
        to: query.to,
        actor: query.actor,
        entityId: query.entityId,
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
        from: t.Optional(isoDate),
        to: t.Optional(isoDate),
        actor: t.Optional(t.String({ maxLength: 200 })),
        entityId: t.Optional(t.String({ maxLength: 200 })),
        before: t.Optional(t.Numeric({ minimum: 1, multipleOf: 1 })),
        limit: t.Optional(
          t.Numeric({ minimum: 1, maximum: 200, multipleOf: 1 }),
        ),
        entityType: t.Optional(t.String({ maxLength: 40 })),
      }),
    },
  );
