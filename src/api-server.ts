import { and, eq, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { auth, getAuthSession, getOidcDomain, isOidcConfigured } from "./auth";
import { buildFeedEvents } from "./calendar-feed";
import {
	findMemberIdByToken,
	getOrCreateFeedToken,
	rotateFeedToken,
} from "./db/calendar-tokens";
import { db } from "./db/client";
import {
	createOrganization,
	deleteOrganization,
	findMemberOrganization,
	findMembership,
	linkRosterEntries,
	listOrganizationsForUser,
	renameOrganization,
	setMemberRole,
	transferOwnership,
} from "./db/organizations";
import {
	loadState,
	OrganizationNotFoundError,
	saveState,
} from "./db/repository";
import { organizations, teamMembers } from "./db/schema";
import { renderCalendar } from "./ical";
import {
	type Absence,
	absenceTypeValues,
	type MaintenanceState,
	orgRoleValues,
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

const organizationName = t.String({ minLength: 1, maxLength: 100 });

interface SignedInUser {
	id: string;
	name: string;
	email: string;
}

type Denied = { status: 401 | 403 | 404; body: { error: string } };

function isDenied<T extends object>(value: T | Denied): value is Denied {
	return "status" in value && "body" in value;
}

async function signedInUser(headers: Headers): Promise<SignedInUser | Denied> {
	const result = await getAuthSession(headers);
	if (!result)
		return { status: 401, body: { error: "Sign in to use the planner." } };
	return result.user;
}

/** The signed-in user's view of one organization; non-members get a 404. */
async function resolveViewer(
	headers: Headers,
	orgId: string,
): Promise<Viewer | Denied> {
	const user = await signedInUser(headers);
	if (isDenied(user)) return user;
	const membership = await findMembership(user.id, orgId);
	if (!membership)
		return { status: 404, body: { error: "Organization not found." } };
	return {
		userId: user.id,
		name: user.name,
		email: user.email,
		organizationId: membership.id,
		organizationName: membership.organizationName,
		teamMemberId: membership.teamMemberId,
		role: membership.role,
		isAdmin: membership.role !== "member",
	};
}

const crossOrigin: Denied = {
	status: 403,
	body: { error: "Cross-origin changes are not allowed." },
};

function adminsOnly(action: string): Denied {
	return {
		status: 403,
		body: { error: `Only organization administrators may ${action}.` },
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
	orgId: string,
	change: (current: MaintenanceState) => MaintenanceState | ChangeResult,
	fallbackError: string,
): Promise<ChangeResult> {
	const current = await loadState(orgId);
	const next = change(current);
	if ("status" in next) return next;
	try {
		const saved = await saveState(orgId, next);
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

/** Same as `account linked` today: what the server, not the client, decides. */
function managedFieldError(
	current: MaintenanceState,
	incoming: MaintenanceState,
): string | null {
	for (const member of incoming.team) {
		const old = current.team.find((candidate) => candidate.id === member.id);
		if (member.accountLinked !== (old?.accountLinked ?? false))
			return "Account links are managed by verified sign-in and administrator unlinking.";
		if (member.role !== undefined && member.role !== (old?.role ?? "member"))
			return "Roles change through the role and ownership settings.";
	}
	return null;
}

/**
 * Checks a full-state save against the viewer's role and returns the state to
 * persist. Team members may only change their own absences and occurrence
 * completion; everything else is reset to the current state.
 */
function prepareStateUpdate(
	current: MaintenanceState,
	incoming: MaintenanceState,
	viewer: Viewer,
): MaintenanceState | Denied {
	const forbidden = (error: string): Denied => ({
		status: 403,
		body: { error },
	});
	const managedError = managedFieldError(current, incoming);
	if (managedError) return forbidden(managedError);
	const team = incoming.team.map((member) => ({
		...member,
		role:
			current.team.find((old) => old.id === member.id)?.role ??
			("member" as const),
	}));
	// Unlink first to re-point a linked member at another address. The owner can't
	// be unlinked, so their email may change while they stay linked to their account.
	if (
		team.some((member) => {
			const previous = current.team.find((old) => old.id === member.id);
			return (
				previous?.accountLinked &&
				previous.role !== "owner" &&
				previous.email?.toLowerCase() !== member.email?.toLowerCase()
			);
		})
	)
		return forbidden(
			"A linked team member's email is locked to the verified account. Unlink the account first to change it.",
		);
	if (viewer.isAdmin) return { ...incoming, team };

	if (isStateAdminOnlyChange(current, { ...incoming, team }, viewer))
		return forbidden(
			"Only administrators may change team or schedule configuration.",
		);

	const ownId = viewer.teamMemberId;
	if (incoming.absences.some((absence) => absence.memberId !== ownId))
		return forbidden("Team members may only manage their own absences.");
	const currentOwn = current.absences.filter(
		(absence) => absence.memberId === ownId,
	);
	const currentOwnIds = new Set(currentOwn.map((absence) => absence.id));
	if (incoming.absences.some((absence) => !currentOwnIds.has(absence.id)))
		return forbidden(
			"Team members may not create absences through bulk state updates.",
		);
	const submittedOwnById = new Map(
		incoming.absences.map((absence) => [absence.id, absence]),
	);

	for (const occurrenceId of new Set([
		...Object.keys(incoming.occurrences),
		...Object.keys(current.occurrences),
	])) {
		if (
			incoming.occurrences[occurrenceId]?.assigneeOverrideId !==
			current.occurrences[occurrenceId]?.assigneeOverrideId
		)
			return forbidden(
				"Only administrators may change occurrence assignments.",
			);
	}

	return {
		...incoming,
		team: current.team,
		groups: current.groups,
		teams: current.teams,
		tasks: current.tasks,
		absences: [
			...current.absences.filter((absence) => absence.memberId !== ownId),
			...currentOwn.flatMap((absence) => {
				const submitted = submittedOwnById.get(absence.id);
				return submitted ? [submitted] : [];
			}),
		],
	};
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
		return {
			user: session.user,
			organizations: await listOrganizationsForUser(session.user.id),
		};
	})
	.get("/api/session", async ({ request }) => {
		const session = await getAuthSession(request.headers);
		if (!session) return { user: null, organizations: [] };
		const { user } = session;
		// Pick up roster entries an admin added since the user last signed in.
		await linkRosterEntries(user.id, user.email);
		return { user, organizations: await listOrganizationsForUser(user.id) };
	})
	.get("/api/orgs", async ({ request, set }) => {
		const user = await signedInUser(request.headers);
		if (isDenied(user)) {
			set.status = user.status;
			return user.body;
		}
		return { organizations: await listOrganizationsForUser(user.id) };
	})
	.post(
		"/api/orgs",
		async ({ body, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const user = await signedInUser(request.headers);
			if (isDenied(user)) {
				set.status = user.status;
				return user.body;
			}
			const name = body.name.trim();
			if (!name) {
				set.status = 400;
				return { error: "Give the organization a name." };
			}
			return { organization: await createOrganization(name, user) };
		},
		{ body: t.Object({ name: organizationName }) },
	)
	.patch(
		"/api/orgs/:orgId",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			const denied = isDenied(viewer)
				? viewer
				: viewer.isAdmin
					? null
					: adminsOnly("rename the organization");
			if (denied) {
				set.status = denied.status;
				return denied.body;
			}
			const name = body.name.trim();
			if (!name) {
				set.status = 400;
				return { error: "Give the organization a name." };
			}
			await renameOrganization(params.orgId, name);
			return { id: params.orgId, name };
		},
		{ body: t.Object({ name: organizationName }) },
	)
	.delete("/api/orgs/:orgId", async ({ params, request, set }) => {
		if (!isSameOrigin(request)) {
			set.status = crossOrigin.status;
			return crossOrigin.body;
		}
		const viewer = await resolveViewer(request.headers, params.orgId);
		if (isDenied(viewer)) {
			set.status = viewer.status;
			return viewer.body;
		}
		if (viewer.role !== "owner") {
			set.status = 403;
			return { error: "Only the owner may delete the organization." };
		}
		await deleteOrganization(params.orgId);
		return { deleted: true };
	})
	.put(
		"/api/orgs/:orgId/members/:memberId/role",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			const denied = isDenied(viewer)
				? viewer
				: viewer.isAdmin
					? null
					: adminsOnly("change roles");
			if (denied) {
				set.status = denied.status;
				return denied.body;
			}
			if (!(await setMemberRole(params.orgId, params.memberId, body.role))) {
				set.status = 404;
				return {
					error:
						"Team member not found, or they own the organization. Transfer ownership to change the owner's role.",
				};
			}
			return { state: await loadState(params.orgId) };
		},
		{ body: t.Object({ role: t.UnionEnum(["admin", "member"]) }) },
	)
	.post(
		"/api/orgs/:orgId/transfer-ownership",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			if (viewer.role !== "owner") {
				set.status = 403;
				return { error: "Only the owner may transfer ownership." };
			}
			const error = await transferOwnership(params.orgId, body.memberId);
			if (error) {
				set.status = 400;
				return { error };
			}
			return { state: await loadState(params.orgId) };
		},
		{ body: t.Object({ memberId: id }) },
	)
	.post(
		"/api/orgs/:orgId/team/:memberId/unlink",
		async ({ params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			const denied = isDenied(viewer)
				? viewer
				: viewer.isAdmin
					? null
					: adminsOnly("unlink team accounts");
			if (denied) {
				set.status = denied.status;
				return denied.body;
			}
			const memberInOrg = and(
				eq(teamMembers.id, params.memberId),
				eq(teamMembers.organizationId, params.orgId),
			);
			const [member] = await db
				.select({ role: teamMembers.role })
				.from(teamMembers)
				.where(memberInOrg);
			if (!member) {
				set.status = 404;
				return { error: "Team member not found." };
			}
			if (member.role === "owner") {
				set.status = 400;
				return {
					error: "Transfer ownership before unlinking the owner's account.",
				};
			}
			await db.transaction(async (tx) => {
				await tx.update(teamMembers).set({ userId: null }).where(memberInOrg);
				await tx
					.update(organizations)
					.set({ revision: sql`${organizations.revision} + 1` })
					.where(eq(organizations.id, params.orgId));
			});
			return { state: await loadState(params.orgId) };
		},
	)
	.get("/api/calendar/:file", async ({ params, set }) => {
		const token = params.file.endsWith(".ics")
			? params.file.slice(0, -4)
			: params.file;
		const memberId = token ? await findMemberIdByToken(token) : null;
		const orgId = memberId ? await findMemberOrganization(memberId) : null;
		const state = orgId ? await loadState(orgId) : null;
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
	.get("/api/orgs/:orgId/calendar-link", async ({ params, request, set }) => {
		const viewer = await resolveViewer(request.headers, params.orgId);
		if (isDenied(viewer)) {
			set.status = viewer.status;
			return viewer.body;
		}
		return {
			url: calendarUrl(await getOrCreateFeedToken(viewer.teamMemberId)),
		};
	})
	.post(
		"/api/orgs/:orgId/calendar-link/rotate",
		async ({ params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			return { url: calendarUrl(await rotateFeedToken(viewer.teamMemberId)) };
		},
	)
	.get("/api/orgs/:orgId/state", async ({ params, request, set }) => {
		const viewer = await resolveViewer(request.headers, params.orgId);
		if (isDenied(viewer)) {
			set.status = viewer.status;
			return viewer.body;
		}
		return { state: await loadState(params.orgId), viewer };
	})
	.post(
		"/api/orgs/:orgId/team",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			const denied = isDenied(viewer)
				? viewer
				: viewer.isAdmin
					? null
					: adminsOnly("add team members");
			if (denied) {
				set.status = denied.status;
				return denied.body;
			}
			const result = await saveChange(
				params.orgId,
				(current) => ({
					...current,
					team: [
						...current.team,
						{
							...body,
							schedule: body.schedule as WorkSchedule,
							accountLinked: false,
							role: "member",
						},
					],
				}),
				"Unable to add team member.",
			);
			set.status = result.status;
			return result.body;
		},
		{ body: teamMemberSchema },
	)
	.post(
		"/api/orgs/:orgId/absences",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			if (!canManageAbsence(viewer, body)) {
				set.status = 403;
				return { error: "Team members may only add their own absences." };
			}
			const result = await saveChange(
				params.orgId,
				(current) => ({ ...current, absences: [...current.absences, body] }),
				"Unable to add absence.",
			);
			set.status = result.status;
			return result.body;
		},
		{ body: absenceSchema },
	)
	.put(
		"/api/orgs/:orgId/absences/:absenceId",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			const result = await saveChange(
				params.orgId,
				(current) => {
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
							body: {
								error: "Team members may only edit their own absences.",
							},
						};
					}
					return {
						...current,
						absences: current.absences.map((absence) =>
							absence.id === existing.id
								? { ...body, id: existing.id }
								: absence,
						),
					};
				},
				"Unable to update absence.",
			);
			set.status = result.status;
			return result.body;
		},
		{ body: absenceSchema },
	)
	.delete(
		"/api/orgs/:orgId/absences/:absenceId",
		async ({ params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			const result = await saveChange(
				params.orgId,
				(current) => {
					const existing = current.absences.find(
						(absence) => absence.id === params.absenceId,
					);
					if (!existing)
						return { status: 404, body: { error: "Absence not found." } };
					if (!canManageAbsence(viewer, existing)) {
						return {
							status: 403,
							body: {
								error: "Team members may only remove their own absences.",
							},
						};
					}
					return {
						...current,
						absences: current.absences.filter(
							(absence) => absence.id !== existing.id,
						),
					};
				},
				"Unable to remove absence.",
			);
			set.status = result.status;
			return result.body;
		},
	)
	.put(
		"/api/orgs/:orgId/team/:memberId/schedule",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			if (!viewer.isAdmin && params.memberId !== viewer.teamMemberId) {
				set.status = 403;
				return {
					error: "Team members may only change their own working schedule.",
				};
			}
			const result = await saveChange(
				params.orgId,
				(current) => {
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
				},
				"Unable to save the working schedule.",
			);
			set.status = result.status;
			return result.body;
		},
		{ body: scheduleSchema },
	)
	.put(
		"/api/orgs/:orgId/state",
		async ({ body, params, request, set }) => {
			if (!isSameOrigin(request)) {
				set.status = crossOrigin.status;
				return crossOrigin.body;
			}
			const viewer = await resolveViewer(request.headers, params.orgId);
			if (isDenied(viewer)) {
				set.status = viewer.status;
				return viewer.body;
			}
			try {
				const current = await loadState(params.orgId);
				const next = prepareStateUpdate(
					current,
					body as MaintenanceState,
					viewer,
				);
				if (isDenied(next)) {
					set.status = next.status;
					return next.body;
				}
				const result = await saveState(params.orgId, next);
				if (!result.ok) set.status = 409;
				return { conflict: !result.ok, state: result.state };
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
		if (error instanceof OrganizationNotFoundError) {
			set.status = 404;
			return { error: error.message };
		}
		console.error("Request failed:", error);
		if (code === "NOT_FOUND") set.status = 404;
		else if (code === "VALIDATION") set.status = 400;
		else set.status = 500;
		return {
			error: error instanceof Error ? error.message : "Request failed.",
		};
	});
