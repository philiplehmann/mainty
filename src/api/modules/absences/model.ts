import { t } from "elysia";
import { absenceTypeValues } from "../../../types";
import { id, isoDate } from "../../utils/schema";

export const AbsenceModel = {
	absence: t.Object({
		id,
		memberId: id,
		type: t.UnionEnum(absenceTypeValues),
		startDate: isoDate,
		endDate: isoDate,
		note: t.String({ maxLength: 180 }),
	}),
} as const;
