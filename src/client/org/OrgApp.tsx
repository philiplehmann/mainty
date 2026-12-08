import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { addDaysISO, buildPlan, getMondayISO } from "../../shared/scheduler";
import type {
	MaintenanceState,
	OrganizationSummary,
	Viewer,
} from "../../shared/types";
import { Toast } from "../components/ui";
import { fetchMaintenanceState, putMaintenanceState } from "../lib/api";
import {
	type ChangeRequest,
	OrgContext,
	type OrgContextValue,
} from "./context";
import { Shell } from "./Shell";

/** Loads one organization's plan and renders its pages inside the app shell. */
export function OrgApp({
	initialState,
	today,
	viewer,
	organizations,
}: {
	initialState: MaintenanceState;
	today: string;
	viewer: Viewer;
	organizations: OrganizationSummary[];
}) {
	const queryClient = useQueryClient();
	const router = useRouter();
	/** API calls and cache keys address the organization by its URL slug. */
	const org = viewer.organizationSlug;
	const stateKey = ["maintenance-state", org];
	const stateQuery = useQuery({
		queryKey: stateKey,
		queryFn: () => fetchMaintenanceState(org),
		initialData: initialState,
		refetchInterval: 30_000,
	});
	const state = stateQuery.data;
	const [saving, setSaving] = useState(false);
	const [toast, setToast] = useState<{
		message: string;
		error?: boolean;
	} | null>(null);
	const saveMutation = useMutation({
		mutationFn: (next: MaintenanceState) => putMaintenanceState(org, next),
	});

	useEffect(() => {
		if (!toast) return;
		const timer = window.setTimeout(() => setToast(null), 4_000);
		return () => window.clearTimeout(timer);
	}, [toast]);

	const horizonStart = getMondayISO(today);
	const horizonPlan = useMemo(
		() => buildPlan(state, horizonStart, 12),
		[state, horizonStart],
	);

	async function run(request: ChangeRequest, message: string) {
		setSaving(true);
		try {
			const result = await request();
			queryClient.setQueryData(stateKey, result.state);
			if (result.conflict) {
				setToast({
					message:
						"Another planner changed the schedule. It has been refreshed; please apply your change again.",
					error: true,
				});
				return false;
			}
			setToast({ message });
			return true;
		} catch (error) {
			setToast({
				message:
					error instanceof Error
						? error.message
						: "The change could not be saved.",
				error: true,
			});
			return false;
		} finally {
			setSaving(false);
		}
	}

	const notify = (message: string, error?: boolean) =>
		setToast({ message, error });

	const value: OrgContextValue = {
		org,
		viewer,
		state,
		today,
		organizations,
		saving,
		horizon: {
			start: horizonStart,
			end: addDaysISO(horizonStart, 12 * 7 - 1),
			plan: horizonPlan,
		},
		notify,
		run,
		save: (next, message) => {
			next.revision = state.revision;
			return run(() => saveMutation.mutateAsync(next), message);
		},
		runMembershipChange: async (request, message) => {
			const saved = await run(
				async () => ({ conflict: false, state: (await request()).state }),
				message,
			);
			if (saved) {
				await queryClient.invalidateQueries({
					queryKey: ["organization", org],
				});
				await queryClient.invalidateQueries({ queryKey: ["session"] });
				// Re-run the route guards, which depend on the viewer's role.
				await router.invalidate();
			}
			return saved;
		},
		viewProps: { org, viewer, state, today, notify },
	};

	return (
		<OrgContext.Provider value={value}>
			<Shell />
			{toast && <Toast message={toast.message} error={toast.error} />}
		</OrgContext.Provider>
	);
}
