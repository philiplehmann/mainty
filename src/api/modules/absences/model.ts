import { t } from "elysia";
import { absenceTypeValues } from "../../../types";
import { clock, endClock, id, isoDate } from "../../utils/schema";

export const AbsenceModel = {
	absence: t.Object({
		id,
		memberId: id,
		type: t.UnionEnum(absenceTypeValues),
		startDate: isoDate,
		endDate: isoDate,
		startTime: t.Union([clock, t.Null()]),
		endTime: t.Union([endClock, t.Null()]),
		note: t.String({ maxLength: 180 }),
	}),
} as const;
