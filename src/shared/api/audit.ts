import { type Static, Type } from "@sinclair/typebox";
import type { AuditEvent } from "../types";
import { isoDate, queryCount } from "./primitives";

/** Request schemas of `/api/orgs/:org/audit`. */
export const AuditModel = {
  query: Type.Object({
    from: Type.Optional(isoDate),
    to: Type.Optional(isoDate),
    actor: Type.Optional(Type.String({ maxLength: 200 })),
    entityId: Type.Optional(Type.String({ maxLength: 200 })),
    before: Type.Optional(queryCount({ minimum: 1 })),
    limit: Type.Optional(queryCount({ minimum: 1, maximum: 200 })),
    entityType: Type.Optional(Type.String({ maxLength: 40 })),
  }),
} as const;

export type AuditQuery = Static<typeof AuditModel.query>;

/** `GET /audit`: newest first; `hasMore` when older events exist. */
export interface AuditResponse {
  events: AuditEvent[];
  hasMore: boolean;
}
