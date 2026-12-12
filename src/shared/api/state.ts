import { Type } from "@sinclair/typebox";
import { STATE_LIMITS } from "../limits";
import {
  type MaintenanceState,
  orgRoleValues,
  type PlannedOccurrence,
  type Viewer,
} from "../types";
import { AbsenceModel } from "./absences";
import {
  clock,
  id,
  intervalWeeks,
  isoDate,
  nullable,
  oneOf,
  policySchema,
  queryCount,
  weekdays,
} from "./primitives";
import { memberFields } from "./team";

/** Request schemas of `/api/orgs/:org/state`, `/plan` and member summaries. */
export const StateModel = {
  state: Type.Object({
    schemaVersion: Type.Literal(1),
    revision: Type.Integer({ minimum: 0 }),
    team: Type.Array(
      Type.Object({
        ...memberFields,
        accountLinked: Type.Boolean(),
        role: Type.Optional(oneOf(orgRoleValues)),
        // Ignored on save; photos change through their own endpoints.
        avatarFileId: Type.Optional(nullable(Type.String({ maxLength: 120 }))),
      }),
      { maxItems: STATE_LIMITS.team },
    ),
    groups: Type.Array(
      Type.Object({
        id,
        name: Type.String({ minLength: 1, maxLength: 100 }),
        policy: policySchema,
      }),
      { maxItems: STATE_LIMITS.groups },
    ),
    tasks: Type.Array(
      Type.Object({
        id,
        title: Type.String({ minLength: 1, maxLength: 160 }),
        description: Type.String({ maxLength: 1000 }),
        groupId: nullable(id),
        policy: nullable(policySchema),
        weekdays,
        intervalWeeks,
        startDate: isoDate,
        time: nullable(clock),
      }),
      { maxItems: STATE_LIMITS.tasks },
    ),
    teams: Type.Array(
      Type.Object({
        id,
        name: Type.String({ minLength: 1, maxLength: 100 }),
        shareAbsences: Type.Boolean(),
        memberIds: Type.Array(id, {
          maxItems: STATE_LIMITS.team,
          uniqueItems: true,
        }),
      }),
      { maxItems: STATE_LIMITS.teams },
    ),
    absences: Type.Array(AbsenceModel.absence, {
      maxItems: STATE_LIMITS.absences,
    }),
    occurrences: Type.Record(
      // A Record key schema only applies its pattern, so the length is in it.
      Type.String({ pattern: "^(?=.{1,140}$).+:\\d{4}-\\d{2}-\\d{2}$" }),
      Type.Object({
        completed: Type.Optional(Type.Boolean()),
        assigneeOverrideId: Type.Optional(id),
      }),
      // Without this, keys that don't match the pattern pass unchecked.
      { maxProperties: STATE_LIMITS.occurrences, additionalProperties: false },
    ),
  }),
  /** The date is checked by the handler, which explains a bad one. */
  summaryQuery: Type.Object({ today: Type.String() }),
  planQuery: Type.Object({
    start: Type.String(),
    weeks: queryCount({ minimum: 1, maximum: 52 }),
  }),
} as const;

/** `GET /state`: the plan as the viewer may see it, and who they are. */
export interface OrganizationStateResponse {
  state: MaintenanceState;
  viewer: Viewer;
}

/**
 * Every targeted change to the plan answers with the latest state; with a 409,
 * `conflict` is true and the change was not applied.
 */
export interface ChangeResponse {
  conflict: boolean;
  state: MaintenanceState;
}

/** Changes outside the plan document that still alter it, like roles. */
export interface StateResponse {
  state: MaintenanceState;
}

/** `GET /plan` */
export interface PlanResponse {
  plan: PlannedOccurrence[];
}
