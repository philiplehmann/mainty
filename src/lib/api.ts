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
