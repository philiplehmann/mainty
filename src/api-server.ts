import { eq, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
	auth,
	getAuthSession,
	getOidcDomain,
	isAdministrator,
	isOidcConfigured,
} from "./auth";
import { db } from "./db/client";
import { initializeDatabase, loadState, saveState } from "./db/repository";
import { appMetadata, teamMembers } from "./db/schema";
import type { MaintenanceState, Viewer, Weekday } from "./types";

const policySchema = t.Object({
	mode: t.Union([t.Literal("fixed"), t.Literal("rotation")]),
	memberIds: t.Array(t.String()),
	rotationCycle: t.Union([t.Literal("week"), t.Literal("occurrence")]),
	anchorDate: t.String(),
});

const stateSchema = t.Object({
	schemaVersion: t.Literal(1),
	revision: t.Number(),
	team: t.Array(
		t.Object({
			id: t.String(),
			name: t.String(),
			email: t.Union([t.String(), t.Null()]),
			accountLinked: t.Boolean(),
			active: t.Boolean(),
			workingDays: t.Array(t.Number()),
		}),
	),
	groups: t.Array(
		t.Object({ id: t.String(), name: t.String(), policy: policySchema }),
	),
	tasks: t.Array(
		t.Object({
			id: t.String(),
			title: t.String(),
			description: t.String(),
			groupId: t.Union([t.String(), t.Null()]),
			policy: t.Union([policySchema, t.Null()]),
			weekdays: t.Array(t.Number()),
			intervalWeeks: t.Number(),
			startDate: t.String(),
		}),
	),
	absences: t.Array(
		t.Object({
			id: t.String(),
			memberId: t.String(),
			startDate: t.String(),
			endDate: t.String(),
			reason: t.String(),
		}),
	),
	occurrences: t.Record(
		t.String(),
		t.Object({
			completed: t.Optional(t.Boolean()),
			assigneeOverrideId: t.Optional(t.String()),
		}),
	),
});

const teamMemberSchema = t.Object({
	id: t.String(),
	name: t.String(),
	email: t.Union([t.String(), t.Null()]),
	active: t.Boolean(),
	workingDays: t.Array(t.Number()),
});

const absenceSchema = t.Object({
	id: t.String(),
	memberId: t.String(),
	startDate: t.String(),
	endDate: t.String(),
	reason: t.String(),
});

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

function isStateAdminOnlyChange(
	current: MaintenanceState,
	incoming: MaintenanceState,
	viewer: Viewer,
): boolean {
	if (viewer.isAdmin) return false;
	return (
		JSON.stringify(current.team) !== JSON.stringify(incoming.team) ||
		JSON.stringify(current.groups) !== JSON.stringify(incoming.groups) ||
		JSON.stringify(current.tasks) !== JSON.stringify(incoming.tasks)
	);
}

const app = new Elysia()
	.mount(auth.handler)
	.get("/health", () => ({ status: "ok" }))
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
						workingDays: body.workingDays as Weekday[],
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
			console.info("absence route hit");
			const viewer = await resolveViewer(request.headers);
			if (!viewer) {
				set.status = 401;
				return {
					error: "Sign in with an authorized team or administrator account.",
				};
			}
			if (!viewer.isAdmin && body.memberId !== viewer.teamMemberId) {
				set.status = 403;
				return { error: "Team members may only add their own absences." };
			}
			const current = await loadState();
			const next: MaintenanceState = {
				...current,
				revision: current.revision,
				absences: [...current.absences, body],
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
						error instanceof Error ? error.message : "Unable to add absence.",
				};
			}
		},
		{ body: absenceSchema },
	)
	.put(
		"/api/state",
		async ({ body, request, set }) => {
			const requestOrigin = request.headers.get("origin");
			const expectedOrigin = new URL(
				process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
			).origin;
			if (requestOrigin && requestOrigin !== expectedOrigin) {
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
						workingDays:
							incoming.team.find((changed) => changed.id === member.id)
								?.workingDays ?? member.workingDays,
					}));
					incoming.groups = current.groups;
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

const port = Number(process.env.API_PORT ?? 3001);
const hostname = process.env.API_HOST ?? "127.0.0.1";
const _server = app.listen({ port, hostname });
console.info(`Maintenance API running at http://${hostname}:${port}`);
