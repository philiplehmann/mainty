import { t } from "elysia";
import { orgRoleValues } from "../../../types";
import {
	clock,
	id,
	intervalWeeks,
	isoDate,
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
				role: t.Optional(t.UnionEnum(orgRoleValues)),
			}),
		),
		groups: t.Array(
			t.Object({
				id,
				name: t.String({ minLength: 1, maxLength: 100 }),
				policy: policySchema,
			}),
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
		),
		teams: t.Array(
			t.Object({
				id,
				name: t.String({ minLength: 1, maxLength: 100 }),
				shareAbsences: t.Boolean(),
				memberIds: t.Array(id, { uniqueItems: true }),
			}),
		),
		absences: t.Array(AbsenceModel.absence),
		occurrences: t.Record(
			t.String({ pattern: "^.+:\\d{4}-\\d{2}-\\d{2}$" }),
			t.Object({
				completed: t.Optional(t.Boolean()),
				assigneeOverrideId: t.Optional(id),
			}),
		),
	}),
} as const;
