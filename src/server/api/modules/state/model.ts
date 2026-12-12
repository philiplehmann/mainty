import { t } from "elysia";
import { absenceTypeValues, orgRoleValues } from "../../../../shared/types";
import { STATE_LIMITS } from "../../../limits";
import {
  clock,
  endClock,
  id,
  intervalWeeks,
  isoDate,
  oneOf,
  policySchema,
  weekdays,
} from "../../utils/schema";
import { memberFields } from "../team/model";

/**
 * Same rules as `AbsenceModel.absence` in `shared/api/absences.ts`. It stays in
 * TypeBox until the state model moves to Zod, since Elysia can't nest a Zod
 * schema inside a TypeBox one. `absences/model.test.ts` keeps the two in step.
 */
const absence = t.Object({
  id,
  memberId: id,
  type: oneOf(absenceTypeValues),
  startDate: isoDate,
  endDate: isoDate,
  startTime: t.Union([clock, t.Null()]),
  endTime: t.Union([endClock, t.Null()]),
  note: t.String({ maxLength: 180 }),
});

export const StateModel = {
  absence,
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
    absences: t.Array(absence, {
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
