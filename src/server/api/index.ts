import { Elysia } from "elysia";
import { auth } from "../auth";
import { OrganizationNotFoundError } from "../db/repository";
import { absences } from "./modules/absences";
import { audit } from "./modules/audit";
import { calendar } from "./modules/calendar";
import { expenses } from "./modules/expenses";
import { organizations } from "./modules/organizations";
import { session } from "./modules/session";
import { state } from "./modules/state";
import { team } from "./modules/team";
import { time } from "./modules/time";
import { RequestError } from "./utils/errors";

export const app = new Elysia()
	.onError(({ code, error, set }) => {
		if (error instanceof OrganizationNotFoundError) {
			set.status = 404;
			return { error: error.message };
		}
		if (error instanceof RequestError) {
			set.status = error.status;
			return { error: error.message };
		}
		// Elysia's default answers schema violations with a 422 and the details.
		if (code === "VALIDATION") return;
		console.error("Request failed:", error);
		set.status = code === "NOT_FOUND" ? 404 : 500;
		return {
			error: error instanceof Error ? error.message : "Request failed.",
		};
	})
	.get("/health", () => ({ status: "ok" }))
	.mount(auth.handler)
	.use(session)
	.use(organizations)
	.use(state)
	.use(team)
	.use(absences)
	.use(calendar)
	.use(time)
	.use(expenses)
	.use(audit);
