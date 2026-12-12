import { Elysia } from "elysia";
import { AuditModel, type AuditResponse } from "../../../../shared/api/audit";
import { isValidISODate } from "../../../../shared/dates";
import { listAudit } from "../../../db/audit";
import { access } from "../../plugins/access";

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
      } satisfies AuditResponse;
    },
    {
      org: { admin: "read the audit log" },
      query: AuditModel.query,
    },
  );
