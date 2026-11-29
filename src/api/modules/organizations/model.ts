import { t } from "elysia";
import { id } from "../../utils/schema";

const name = t.String({ minLength: 1, maxLength: 100 });

export const OrganizationModel = {
	name: t.Object({ name }),
	role: t.Object({ role: t.UnionEnum(["admin", "member"]) }),
	transfer: t.Object({ memberId: id }),
} as const;
