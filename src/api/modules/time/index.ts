import { Elysia } from "elysia";
import type { TimeEntry } from "../../../types";
import { access } from "../../plugins/access";
import { TimeModel } from "./model";
import {
	createEntry,
	deleteEntry,
	listTime,
	startTimer,
	stopTimer,
	updateEntry,
} from "./service";

export const time = new Elysia({ prefix: "/api/orgs/:orgId/time" })
	.use(access)
	.get(
		"",
		({ params, query, viewer }) => listTime(params.orgId, viewer, query),
		{
			org: true,
			query: TimeModel.query,
		},
	)
	.post(
		"",
		async ({ body, params, viewer }) => ({
			entry: await createEntry(params.orgId, viewer, body as TimeEntry),
		}),
		{ org: true, body: TimeModel.entry },
	)
	.put(
		"/:entryId",
		async ({ body, params, viewer }) => ({
			entry: await updateEntry(
				params.orgId,
				viewer,
				params.entryId,
				body as TimeEntry,
			),
		}),
		{ org: true, body: TimeModel.entry },
	)
	.delete(
		"/:entryId",
		async ({ params, viewer }) => {
			await deleteEntry(params.orgId, viewer, params.entryId);
			return { deleted: true };
		},
		{ org: true },
	)
	.post(
		"/start",
		async ({ body, params, viewer }) => ({
			entry: await startTimer(params.orgId, viewer, body),
		}),
		{ org: true, body: TimeModel.start },
	)
	.post(
		"/stop",
		({ body, params, viewer }) => stopTimer(params.orgId, viewer, body),
		{ org: true, body: TimeModel.stop },
	);
