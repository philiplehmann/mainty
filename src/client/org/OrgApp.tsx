import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { addDaysISO, getMondayISO } from "../../shared/dates";
import type {
  MaintenanceState,
  OrganizationSummary,
  Viewer,
} from "../../shared/types";
import {
  Button,
  FormActions,
  Modal,
  Notice,
  Textarea,
  Toast,
} from "../components/ui";
import { fetchMaintenanceState, putMaintenanceState } from "../lib/api";
import { mergePlan } from "../lib/merge-plan";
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
  const [draftConflict, setDraftConflict] = useState<{
    base: MaintenanceState;
    draft: MaintenanceState;
    latest: MaintenanceState;
    message: string;
  } | null>(null);
  const [showConflict, setShowConflict] = useState(false);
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

  async function saveDraft(
    base: MaintenanceState,
    draft: MaintenanceState,
    message: string,
  ) {
    return run(async () => {
      const result = await saveMutation.mutateAsync({
        ...draft,
        // Team members may only send their own absences; the server keeps
        // everyone else's as they are.
        absences: viewer.isAdmin
          ? draft.absences
          : draft.absences.filter(
              (absence) => absence.memberId === viewer.teamMemberId,
            ),
        revision: base.revision,
      });
      if (result.conflict) {
        setDraftConflict({ base, draft, latest: result.state, message });
        setShowConflict(true);
      } else setDraftConflict(null);
      return result;
    }, message);
  }
  const rebased = draftConflict
    ? mergePlan(draftConflict.base, draftConflict.draft, draftConflict.latest)
    : null;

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
    },
    notify,
    run,
    save: (next, message) => saveDraft(state, next, message),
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
      {draftConflict && !showConflict && (
        <Notice>
          Your unsaved draft is preserved for this session.{" "}
          <Button onClick={() => setShowConflict(true)}>Review draft</Button>
        </Notice>
      )}
      {draftConflict && rebased && showConflict && (
        <Modal
          title="Review concurrent changes"
          eyebrow="Draft preserved"
          description="Your draft is kept here. Independent edits can be retried against the refreshed plan. Overlapping edits need to be reapplied in the editor."
          onClose={() => setShowConflict(false)}
          wide
        >
          <Notice>
            {rebased.conflicts.length
              ? `Overlapping fields: ${rebased.conflicts.join(", ")}`
              : "Your edits do not overlap the other planner’s changes."}
          </Notice>
          <Textarea
            aria-label="Your draft"
            readOnly
            rows={8}
            value={JSON.stringify(draftConflict.draft, null, 2)}
          />
          <Textarea
            aria-label="Latest saved plan"
            readOnly
            rows={8}
            value={JSON.stringify(draftConflict.latest, null, 2)}
          />
          <FormActions>
            <Button onClick={() => setDraftConflict(null)}>
              Discard saved draft
            </Button>
            <Button onClick={() => setShowConflict(false)}>
              Return to editor
            </Button>
            <Button
              variant="primary"
              disabled={saving || rebased.conflicts.length > 0}
              onClick={() =>
                void saveDraft(
                  draftConflict.latest,
                  rebased.state,
                  draftConflict.message,
                )
              }
            >
              Retry independent edits
            </Button>
          </FormActions>
        </Modal>
      )}
      {toast && <Toast message={toast.message} error={toast.error} />}
    </OrgContext.Provider>
  );
}
