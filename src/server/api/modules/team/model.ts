import { t } from "elysia";
import { amount, id, scheduleSchema } from "../../utils/schema";

export const memberFields = {
  id,
  name: t.String({ minLength: 1, maxLength: 80 }),
  email: t.Union([t.String({ minLength: 3, maxLength: 254 }), t.Null()]),
  active: t.Boolean(),
  schedule: scheduleSchema,
  weeklyHours: amount(100),
  vacationDays: amount(365),
};

export const TeamModel = {
  member: t.Object(memberFields),
  schedule: scheduleSchema,
} as const;
