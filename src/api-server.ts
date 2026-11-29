import { eq, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
	auth,
	getAuthSession,
	getOidcDomain,
	isAdministrator,
	isOidcConfigured,
} from "./auth";
import { buildFeedEvents } from "./calendar-feed";
import {
	findMemberIdByToken,
	getOrCreateFeedToken,
	rotateFeedToken,
} from "./db/calendar-tokens";
import { db } from "./db/client";
import { initializeDatabase, loadState, saveState } from "./db/repository";
import { appMetadata, teamMembers } from "./db/schema";
import { renderCalendar } from "./ical";
import {
	type Absence,
	absenceTypeValues,
	type MaintenanceState,
	type Viewer,
	type WorkSchedule,
} from "./types";

// Request schemas mirror the database constraints so bad input fails fast with a 422.
const id = t.String({ minLength: 1, maxLength: 120 });
const isoDate = t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" });
const clock = t.String({ pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" });
const endClock = t.String({
	pattern: "^(?:(?:[01]\\d|2[0-3]):[0-5]\\d|24:00)$",
});
const weekdays = t.Array(t.Integer({ minimum: 0, maximum: 6 }), {
	maxItems: 7,
	uniqueItems: true,
});
const intervalWeeks = t.Integer({ minimum: 1, maximum: 52 });

const policySchema = t.Object({
	mode: t.UnionEnum(["fixed", "rotation"]),
	memberIds: t.Array(id, { minItems: 1, uniqueItems: true }),
	rotationCycle: t.UnionEnum(["week", "occurrence"]),
	anchorDate: isoDate,
});

const scheduleSchema = t.Object({
	rules: t.Array(
		t.Object({
			id,
			weekdays: t.Array(t.Integer({ minimum: 0, maximum: 6 }), {
				minItems: 1,
				maxItems: 7,
				uniqueItems: true,
			}),
			startTime: t.Union([clock, t.Null()]),
			endTime: t.Union([endClock, t.Null()]),
			intervalWeeks,
			startDate: isoDate,
			endDate: t.Union([isoDate, t.Null()]),
		}),
		{ maxItems: 20 },
	),
	exceptions: t.Array(
		t.Object({
			date: isoDate,
			working: t.Boolean(),
			startTime: t.Union([clock, t.Null()]),
			endTime: t.Union([endClock, t.Null()]),
		}),
		{ maxItems: 1000 },
	),
});

const absenceSchema = t.Object({
	id,
	memberId: id,
	type: t.UnionEnum(absenceTypeValues),
	startDate: isoDate,
	endDate: isoDate,
	note: t.String({ maxLength: 180 }),
});

const memberFields = {
	id,
	name: t.String({ minLength: 1, maxLength: 80 }),
	email: t.Union([t.String({ minLength: 3, maxLength: 254 }), t.Null()]),
	active: t.Boolean(),
	schedule: scheduleSchema,
};

const stateSchema = t.Object({
	schemaVersion: t.Literal(1),
	revision: t.Integer({ minimum: 0 }),
	team: t.Array(t.Object({ ...memberFields, accountLinked: t.Boolean() })),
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
	absences: t.Array(absenceSchema),
	occurrences: t.Record(
		t.String({ pattern: "^.+:\\d{4}-\\d{2}-\\d{2}$" }),
		t.Object({
			completed: t.Optional(t.Boolean()),
			assigneeOverrideId: t.Optional(id),
		}),
	),
});

const teamMemberSchema = t.Object(memberFields);

await initializeDatabase();

async function resolveViewer(headers: Headers): Promise<Viewer | null> {
	const result = await getAuthSession(headers);
	if (!result) return null;
	const { user } = result;
	const [member] = await db
		.select()
		.from(teamMembers)
		.where(eq(teamMembers.userId, user.id));
	const admin = isAdministrator(user.email);
	if (!admin && !member?.active) return null;
	return {
		userId: user.id,
		name: user.name,
		email: user.email,
		teamMemberId: member?.id ?? null,
		isAdmin: admin,
	};
}

function isSameOrigin(request: Request): boolean {
	const requestOrigin = request.headers.get("origin");
	return !requestOrigin || requestOrigin === appOrigin();
}

type ChangeResult =
	| { status: 200 | 409; body: { conflict: boolean; state: MaintenanceState } }
	| { status: 400 | 403 | 404; body: { error: string } };

/** Applies a change to the latest state and saves it with conflict detection. */
async function saveChange(
	change: (current: MaintenanceState) => MaintenanceState | ChangeResult,
	fallbackError: string,
): Promise<ChangeResult> {
	const current = await loadState();
	const next = change(current);
	if ("status" in next) return next;
	try {
		const saved = await saveState(next);
		return saved.ok
			? { status: 200, body: { conflict: false, state: saved.state } }
			: { status: 409, body: { conflict: true, state: saved.state } };
	} catch (error) {
		return {
			status: 400,
			body: { error: error instanceof Error ? error.message : fallbackError },
		};
	}
}

function canManageAbsence(viewer: Viewer, absence: Absence): boolean {
	return viewer.isAdmin || absence.memberId === viewer.teamMemberId;
}

function isStateAdminOnlyChange(
	current: MaintenanceState,
	incoming: MaintenanceState,
	viewer: Viewer,
): boolean {
	if (viewer.isAdmin) return false;
	return (
		JSON.stringify(current.team) !== JSON.stringify(incoming.team) ||
		JSON.stringify(current.groups) !== JSON.stringify(incoming.groups) ||
		JSON.stringify(current.tasks) !== JSON.stringify(incoming.tasks) ||
		JSON.stringify(current.teams) !== JSON.stringify(incoming.teams)
	);
}

function appOrigin(): string {
	return new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
}

function calendarUrl(token: string): string {
	return `${appOrigin()}/api/calendar/${token}.ics`;
}

/** Today's date in the server's local time zone. */
function localToday(): string {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export const app = new Elysia()
	.get("/health", () => ({ status: "ok" }))
	.mount(auth.handler)
	.get("/api/config", () => ({
		oidcConfigured: isOidcConfigured(),
		oidcDomain: getOidcDomain(),
	}))
	.get("/api/test/identity", async ({ request, set }) => {
		if (process.env.PLAYWRIGHT_TEST !== "1") {
			set.status = 404;
			return { error: "Not found." };
		}
		const session = await getAuthSession(request.headers);
		if (!session) {
			set.status = 401;
			return { error: "No signed-in session." };
		}
		return { user: session.user, viewer: await resolveViewer(request.headers) };
	})
	.get("/api/session", async ({ request, set }) => {
		const session = await getAuthSession(request.headers);
		if (!session) return { user: null, viewer: null };
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 403;
			return {
				user: session.user,
				viewer: null,
				error: "This account is not authorized for the maintenance planner.",
			};
		}
		return { user: session.user, viewer };
	})
	.get("/api/test/linked-member", async ({ request, set }) => {
		if (process.env.PLAYWRIGHT_TEST !== "1") {
			set.status = 404;
			return { error: "Not found." };
		}
		const session = await getAuthSession(request.headers);
		if (!session) {
			set.status = 401;
			return { error: "No session." };
		}
		const [member] = await db
			.select()
			.from(teamMembers)
			.where(eq(teamMembers.userId, session.user.id));
		return {
			user: session.user,
			linkedTeamMemberId: member?.id ?? null,
			linked: Boolean(member?.id),
		};
	})
	.post("/api/team/:memberId/unlink", async ({ params, request, set }) => {
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 401;
			return {
				error: "Sign in with an authorized team or administrator account.",
			};
		}
		if (!viewer.isAdmin) {
			set.status = 403;
			return { error: "Only administrators may unlink team accounts." };
		}
		await db.transaction(async (tx) => {
			await tx
				.update(teamMembers)
				.set({ userId: null })
				.where(eq(teamMembers.id, params.memberId));
			await tx
				.update(appMetadata)
				.set({ revision: sql`${appMetadata.revision} + 1` })
				.where(eq(appMetadata.id, 1));
		});
		return { state: await loadState() };
	})
	.get("/api/calendar/:file", async ({ params, set }) => {
		const token = params.file.endsWith(".ics")
			? params.file.slice(0, -4)
			: params.file;
		const memberId = token ? await findMemberIdByToken(token) : null;
		const state = memberId ? await loadState() : null;
		const member = state?.team.find((candidate) => candidate.id === memberId);
		if (!state || !member?.active) {
			set.status = 404;
			return { error: "Calendar not found." };
		}
		return new Response(
			renderCalendar({
				name: `Maintenance – ${member.name}`,
				events: buildFeedEvents(state, member.id, localToday()),
			}),
			{
				headers: {
					"Content-Type": "text/calendar; charset=utf-8",
					"Content-Disposition": 'inline; filename="maintenance.ics"',
					"Cache-Control": "no-store",
					"Referrer-Policy": "no-referrer",
				},
			},
		);
	})
	.get("/api/calendar-link", async ({ request, set }) => {
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 401;
			return { error: "Sign in with an authorized team account." };
		}
		if (!viewer.teamMemberId) {
			set.status = 404;
			return { error: "Your account is not linked to a team member." };
		}
		return {
			url: calendarUrl(await getOrCreateFeedToken(viewer.teamMemberId)),
		};
	})
	.post("/api/calendar-link/rotate", async ({ request, set }) => {
		if (!isSameOrigin(request)) {
			set.status = 403;
			return { error: "Cross-origin changes are not allowed." };
		}
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 401;
			return { error: "Sign in with an authorized team account." };
		}
		if (!viewer.teamMemberId) {
			set.status = 404;
			return { error: "Your account is not linked to a team member." };
		}
		return { url: calendarUrl(await rotateFeedToken(viewer.teamMemberId)) };
	})
	.get("/api/state", async ({ request, set }) => {
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 401;
			return {
				error: "Sign in with an authorized team or administrator account.",
			};
		}
		return loadState();
	})
	.post(
		"/api/team",
		async ({ body, request, set }) => {
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return { error: "Sign in with an authorized administrator account." };
			}
			if (!viewer.isAdmin) {
				set.status = 403;
				return { error: "Only administrators may add team members." };
			}
			const current = await loadState();
			const next: MaintenanceState = {
				...current,
				revision: current.revision,
				team: [
					...current.team,
					{
						...body,
						schedule: body.schedule as WorkSchedule,
						accountLinked: false,
					},
				],
			};
			try {
				const saved = await saveState(next);
				if (!saved.ok) {
					set.status = 409;
					return { conflict: true, state: saved.state };
				}
				return { conflict: false, state: saved.state };
			} catch (error) {
				set.status = 400;
				return {
					error:
						error instanceof Error
							? error.message
							: "Unable to add team member.",
				};
			}
		},
		{ body: teamMemberSchema },
	)
	.post(
		"/api/absences",
		async ({ body, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = 403;
				return { error: "Cross-origin changes are not allowed." };
			}
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return {
					error: "Sign in with an authorized team or administrator account.",
				};
			}
			if (!canManageAbsence(viewer, body)) {
				set.status = 403;
				return { error: "Team members may only add their own absences." };
			}
			const result = await saveChange(
				(current) => ({ ...current, absences: [...current.absences, body] }),
				"Unable to add absence.",
			);
			set.status = result.status;
			return result.body;
		},
		{ body: absenceSchema },
	)
	.put(
		"/api/absences/:absenceId",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = 403;
				return { error: "Cross-origin changes are not allowed." };
			}
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return {
					error: "Sign in with an authorized team or administrator account.",
				};
			}
			const result = await saveChange((current) => {
				const existing = current.absences.find(
					(absence) => absence.id === params.absenceId,
				);
				if (!existing)
					return { status: 404, body: { error: "Absence not found." } };
				if (
					!canManageAbsence(viewer, existing) ||
					!canManageAbsence(viewer, body)
				) {
					return {
						status: 403,
						body: { error: "Team members may only edit their own absences." },
					};
				}
				return {
					...current,
					absences: current.absences.map((absence) =>
						absence.id === existing.id ? { ...body, id: existing.id } : absence,
					),
				};
			}, "Unable to update absence.");
			set.status = result.status;
			return result.body;
		},
		{ body: absenceSchema },
	)
	.delete("/api/absences/:absenceId", async ({ params, request, set }) => {
		if (!isSameOrigin(request)) {
			set.status = 403;
			return { error: "Cross-origin changes are not allowed." };
		}
		const viewer = await resolveViewer(request.headers);
		if (!viewer) {
			set.status = 401;
			return {
				error: "Sign in with an authorized team or administrator account.",
			};
		}
		const result = await saveChange((current) => {
			const existing = current.absences.find(
				(absence) => absence.id === params.absenceId,
			);
			if (!existing)
				return { status: 404, body: { error: "Absence not found." } };
			if (!canManageAbsence(viewer, existing)) {
				return {
					status: 403,
					body: { error: "Team members may only remove their own absences." },
				};
			}
			return {
				...current,
				absences: current.absences.filter(
					(absence) => absence.id !== existing.id,
				),
			};
		}, "Unable to remove absence.");
		set.status = result.status;
		return result.body;
	})
	.put(
		"/api/team/:memberId/schedule",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = 403;
				return { error: "Cross-origin changes are not allowed." };
			}
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return {
					error: "Sign in with an authorized team or administrator account.",
				};
			}
			if (!viewer.isAdmin && params.memberId !== viewer.teamMemberId) {
				set.status = 403;
				return {
					error: "Team members may only change their own working schedule.",
				};
			}
			const result = await saveChange((current) => {
				if (!current.team.some((member) => member.id === params.memberId))
					return { status: 404, body: { error: "Team member not found." } };
				return {
					...current,
					team: current.team.map((member) =>
						member.id === params.memberId
							? { ...member, schedule: body as WorkSchedule }
							: member,
					),
				};
			}, "Unable to save the working schedule.");
			set.status = result.status;
			return result.body;
		},
		{ body: scheduleSchema },
	)
	.put(
		"/api/state",
		async ({ body, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = 403;
				return { error: "Cross-origin state changes are not allowed." };
			}
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return {
					error: "Sign in with an authorized team or administrator account.",
				};
			}
			try {
				const incoming = body as MaintenanceState;
				const current = await loadState();
				if (
					incoming.team.some(
						(member) =>
							member.accountLinked !==
							(current.team.find((old) => old.id === member.id)
								?.accountLinked ?? false),
					)
				) {
					set.status = 403;
					return {
						error:
							"Account links are managed by verified sign-in and administrator unlinking.",
					};
				}
				if (
					!viewer.isAdmin &&
					incoming.team.some((member) => {
						const old = current.team.find(
							(candidate) => candidate.id === member.id,
						);
						return (
							!old || old.email?.toLowerCase() !== member.email?.toLowerCase()
						);
					})
				) {
					set.status = 403;
					return {
						error: "Only administrators may edit roster membership or emails.",
					};
				}
				if (!viewer.isAdmin) {
					const currentOwn = current.absences.filter(
						(absence) => absence.memberId === viewer.teamMemberId,
					);
					const incomingOwn = incoming.absences.filter(
						(absence) => absence.memberId === viewer.teamMemberId,
					);
					const currentOwnIds = new Set(
						currentOwn.map((absence) => absence.id),
					);
					if (
						incoming.absences.some(
							(absence) => absence.memberId !== viewer.teamMemberId,
						)
					) {
						set.status = 403;
						return {
							error: "Team members may only manage their own absences.",
						};
					}
					if (incomingOwn.some((absence) => !currentOwnIds.has(absence.id))) {
						set.status = 403;
						return {
							error:
								"Team members may not create absences through bulk state updates.",
						};
					}
					const submittedOwnById = new Map(
						incomingOwn.map((absence) => [absence.id, absence]),
					);
					const unrelated = current.absences.filter(
						(absence) => absence.memberId !== viewer.teamMemberId,
					);
					incoming.absences = [
						...unrelated,
						...currentOwn.flatMap((absence) => {
							const submitted = submittedOwnById.get(absence.id);
							return submitted ? [submitted] : [];
						}),
					];
				}
				if (
					incoming.team.some((member) => {
						const previous = current.team.find((old) => old.id === member.id);
						return (
							previous?.accountLinked &&
							previous.email?.toLowerCase() !== member.email?.toLowerCase()
						);
					})
				) {
					set.status = 403;
					return {
						error:
							"A linked team member's email is locked to the verified account.",
					};
				}
				if (
					incoming.team.some(
						(member) =>
							member.accountLinked !==
							(current.team.find((old) => old.id === member.id)
								?.accountLinked ?? false),
					)
				) {
					set.status = 403;
					return { error: "Account links are managed by verified sign-in." };
				}
				if (
					incoming.team.some(
						(member) =>
							member.accountLinked !==
							(current.team.find((old) => old.id === member.id)
								?.accountLinked ?? false),
					)
				) {
					set.status = 403;
					return { error: "Account links are managed by verified sign-in." };
				}
				if (
					incoming.team.length !== current.team.length ||
					incoming.team.some(
						(member) => !current.team.some((old) => old.id === member.id),
					)
				) {
					if (!viewer.isAdmin) {
						set.status = 403;
						return { error: "Only administrators may manage team membership." };
					}
				}
				if (isStateAdminOnlyChange(current, incoming, viewer)) {
					set.status = 403;
					return {
						error:
							"Only administrators may change team or schedule configuration.",
					};
				}
				if (!viewer.isAdmin) {
					incoming.team = current.team.map((member) => ({
						...member,
						name:
							incoming.team.find((changed) => changed.id === member.id)?.name ??
							member.name,
						active:
							incoming.team.find((changed) => changed.id === member.id)
								?.active ?? member.active,
						schedule:
							incoming.team.find((changed) => changed.id === member.id)
								?.schedule ?? member.schedule,
					}));
					incoming.groups = current.groups;
					incoming.teams = current.teams;
					incoming.tasks = current.tasks;
					incoming.occurrences = Object.fromEntries(
						Object.entries(incoming.occurrences).map(([id, record]) => [
							id,
							{
								...record,
								assigneeOverrideId: current.occurrences[id]?.assigneeOverrideId,
							},
						]),
					);
					for (const id of new Set([
						...Object.keys(incoming.occurrences),
						...Object.keys(current.occurrences),
					])) {
						const submitted = incoming.occurrences[id];
						const currentRecord = current.occurrences[id];
						if (
							submitted?.assigneeOverrideId !==
							currentRecord?.assigneeOverrideId
						) {
							set.status = 403;
							return {
								error: "Only administrators may change occurrence assignments.",
							};
						}
						if (submitted && currentRecord) {
							submitted.assigneeOverrideId = currentRecord.assigneeOverrideId;
						}
					}
				}
				const result = await saveState(incoming);
				if (!result.ok) {
					set.status = 409;
					return { conflict: true, state: result.state };
				}
				return { conflict: false, state: result.state };
			} catch (error) {
				set.status = 400;
				return {
					error:
						error instanceof Error ? error.message : "Unable to save the plan.",
				};
			}
		},
		{ body: stateSchema },
	)
	.onError(({ code, error, set }) => {
		console.error("Request failed:", error);
		if (code === "NOT_FOUND") set.status = 404;
		else if (code === "VALIDATION") set.status = 400;
		else set.status = 500;
		return {
			error: error instanceof Error ? error.message : "Request failed.",
		};
	});
