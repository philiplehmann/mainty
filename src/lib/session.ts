import { fetchSession } from "./api";

/** Shared session query: the signed-in user and their organizations. */
export const sessionQuery = {
	queryKey: ["session"] as const,
	queryFn: fetchSession,
};
