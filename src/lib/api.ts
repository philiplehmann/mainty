import type {
	MaintenanceState,
	OrganizationSummary,
	OrgRole,
	Viewer,
} from "../types";

const serverApiOrigin =
	(typeof process !== "undefined" && process.env.API_ORIGIN) ||
	"http://127.0.0.1:3001";

function apiUrl(path: string): string {
	return typeof window === "undefined" ? `${serverApiOrigin}${path}` : path;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(apiUrl(path), {
		...init,
		credentials: "include",
		headers: {
			Accept: "application/json",
			...init?.headers,
		},
	});
	if (!response.ok) {
		const body = (await response.json().catch(() => null)) as {
			error?: string;
		} | null;
		throw new Error(body?.error ?? `Request failed (${response.status}).`);
	}
	return (await response.json()) as T;
}

/** Base path for an organization's API routes. */
export function orgPath(orgId: string, path = ""): string {
	return `/api/orgs/${encodeURIComponent(orgId)}${path}`;
}

export class HttpError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

export interface OrganizationContext {
	state: MaintenanceState;
	viewer: Viewer;
}

/** The plan together with the signed-in user's role in the organization. */
export async function fetchOrganization(
	orgId: string,
): Promise<OrganizationContext> {
	const response = await fetch(apiUrl(orgPath(orgId, "/state")), {
		credentials: "include",
		headers: { Accept: "application/json" },
	});
	const body = (await response.json().catch(() => null)) as
		| (OrganizationContext & { error?: string })
		| null;
	if (!response.ok || !body?.state)
		throw new HttpError(
			body?.error ?? `Request failed (${response.status}).`,
			response.status,
		);
	return { state: body.state, viewer: body.viewer };
}

export async function fetchMaintenanceState(
	orgId: string,
): Promise<MaintenanceState> {
	return (await fetchOrganization(orgId)).state;
}

export function fetchSession(): Promise<{
	user: { id: string; name: string; email: string } | null;
	organizations: OrganizationSummary[];
}> {
	return request("/api/session");
}

export function putMaintenanceState(
	orgId: string,
	state: MaintenanceState,
): Promise<{
	conflict: boolean;
	state: MaintenanceState;
}> {
	return sendChange(orgPath(orgId, "/state"), "PUT", state);
}

function jsonRequest<T>(
	path: string,
	method: "POST" | "PUT" | "PATCH" | "DELETE",
	body?: unknown,
): Promise<T> {
	return request<T>(path, {
		method,
		...(body === undefined
			? {}
			: {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}),
	});
}

export function createOrganization(
	name: string,
): Promise<{ organization: OrganizationSummary }> {
	return jsonRequest("/api/orgs", "POST", { name });
}

export function renameOrganization(
	orgId: string,
	name: string,
): Promise<{ id: string; name: string }> {
	return jsonRequest(orgPath(orgId), "PATCH", { name });
}

export function deleteOrganization(orgId: string): Promise<{ deleted: true }> {
	return jsonRequest(orgPath(orgId), "DELETE");
}

export function setMemberRole(
	orgId: string,
	memberId: string,
	role: Exclude<OrgRole, "owner">,
): Promise<{ state: MaintenanceState }> {
	return jsonRequest(
		orgPath(orgId, `/members/${encodeURIComponent(memberId)}/role`),
		"PUT",
		{ role },
	);
}

export function transferOwnership(
	orgId: string,
	memberId: string,
): Promise<{ state: MaintenanceState }> {
	return jsonRequest(orgPath(orgId, "/transfer-ownership"), "POST", {
		memberId,
	});
}

/** Sends a targeted change; a 409 conflict resolves with the latest state. */
export async function sendChange(
	path: string,
	method: "POST" | "PUT" | "DELETE",
	body?: unknown,
): Promise<{ conflict: boolean; state: MaintenanceState }> {
	const response = await fetch(apiUrl(path), {
		method,
		credentials: "include",
		headers: {
			Accept: "application/json",
			...(body === undefined ? {} : { "Content-Type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const result = (await response.json().catch(() => null)) as {
		conflict?: boolean;
		state?: MaintenanceState;
		error?: string;
	} | null;
	if (!result?.state || (!response.ok && response.status !== 409))
		throw new Error(result?.error ?? `Request failed (${response.status}).`);
	return { conflict: Boolean(result.conflict), state: result.state };
}

/** The signed-in member's private calendar subscription URL for one organization. */
export function fetchCalendarLink(orgId: string): Promise<{ url: string }> {
	return request(orgPath(orgId, "/calendar-link"));
}

/** Issues a new calendar URL; the previous one stops working. */
export function rotateCalendarLink(orgId: string): Promise<{ url: string }> {
	return request(orgPath(orgId, "/calendar-link/rotate"), { method: "POST" });
}
