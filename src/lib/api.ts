import type { MaintenanceState, Viewer } from "../types";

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

export function fetchMaintenanceState(): Promise<MaintenanceState> {
	return request<MaintenanceState>("/api/state");
}

export function fetchSession(): Promise<{
	user: { id: string; name: string; email: string } | null;
	viewer: Viewer | null;
	error?: string;
}> {
	return request("/api/session");
}

export function putMaintenanceState(state: MaintenanceState): Promise<{
	conflict: boolean;
	state: MaintenanceState;
}> {
	return request("/api/state", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(state),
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

/** The signed-in member's private calendar subscription URL. */
export function fetchCalendarLink(): Promise<{ url: string }> {
	return request("/api/calendar-link");
}

/** Issues a new calendar URL; the previous one stops working. */
export function rotateCalendarLink(): Promise<{ url: string }> {
	return request("/api/calendar-link/rotate", { method: "POST" });
}
