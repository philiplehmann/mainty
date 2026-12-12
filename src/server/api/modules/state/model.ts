import { t } from "elysia";
import { orgRoleValues } from "../../../../shared/types";
import { STATE_LIMITS } from "../../../limits";
import {
  clock,
  id,
  intervalWeeks,
  isoDate,
  oneOf,
  policySchema,
  weekdays,
} from "../../utils/schema";
import { AbsenceModel } from "../absences/model";
import { memberFields } from "../team/model";

export const StateModel = {
  state: t.Object({
    schemaVersion: t.Literal(1),
    revision: t.Integer({ minimum: 0 }),
    team: t.Array(
      t.Object({
        ...memberFields,
        accountLinked: t.Boolean(),
        role: t.Optional(oneOf(orgRoleValues)),
        // Ignored on save; photos change through their own endpoints.
        avatarFileId: t.Optional(
          t.Union([t.String({ maxLength: 120 }), t.Null()]),
        ),
      }),
      { maxItems: STATE_LIMITS.team },
    ),
    groups: t.Array(
      t.Object({
        id,
        name: t.String({ minLength: 1, maxLength: 100 }),
        policy: policySchema,
      }),
      { maxItems: STATE_LIMITS.groups },
    ),
    tasks: t.Array(
      t.Object({
        id,
        title: t.String({ minLength: 1, maxLength: 160 }),
        description: t.String({ maxLength: 1000 }),
        groupId: t.Union([id, t.Null()]),
        policy: t.Union([policySchema, t.Null()]),
        weekdays,
        intervalWeeks,
        startDate: isoDate,
        time: t.Union([clock, t.Null()]),
      }),
      { maxItems: STATE_LIMITS.tasks },
    ),
    teams: t.Array(
      t.Object({
        id,
        name: t.String({ minLength: 1, maxLength: 100 }),
        shareAbsences: t.Boolean(),
        memberIds: t.Array(id, {
          maxItems: STATE_LIMITS.team,
          uniqueItems: true,
        }),
      }),
      { maxItems: STATE_LIMITS.teams },
    ),
    absences: t.Array(AbsenceModel.absence, {
      maxItems: STATE_LIMITS.absences,
    }),
    occurrences: t.Record(
      t.String({ pattern: "^.+:\\d{4}-\\d{2}-\\d{2}$", maxLength: 140 }),
      t.Object({
        completed: t.Optional(t.Boolean()),
        assigneeOverrideId: t.Optional(id),
      }),
      // Without this, keys that don't match the pattern pass unchecked.
      { maxProperties: STATE_LIMITS.occurrences, additionalProperties: false },
    ),
  }),
} as const;
