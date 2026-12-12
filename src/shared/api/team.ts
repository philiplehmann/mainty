import { Type } from "@sinclair/typebox";
import { amount, id, nullable, scheduleSchema } from "./primitives";

export const memberFields = {
  id,
  name: Type.String({ minLength: 1, maxLength: 80 }),
  email: nullable(Type.String({ minLength: 3, maxLength: 254 })),
  active: Type.Boolean(),
  schedule: scheduleSchema,
  weeklyHours: amount(100),
  vacationDays: amount(365),
};

/** Request schemas of `/api/orgs/:org/team`. */
export const TeamModel = {
  member: Type.Object(memberFields),
  schedule: scheduleSchema,
} as const;
