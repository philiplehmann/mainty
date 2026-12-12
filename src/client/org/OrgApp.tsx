import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { addDaysISO, getMondayISO } from "../../shared/dates";
import { canManageMember } from "../../shared/permissions";
import type {
  MaintenanceState,
  OrganizationSummary,
  Viewer,
} from "../../shared/types";
import {
  Button,
  DIALOG_OPENED,
  FormActions,
  Modal,
  Notice,
  Textarea,
  Toast,
} from "../components/ui";
import { fetchMaintenanceState, putMaintenanceState } from "../lib/api";
import { mergePlan } from "../lib/merge-plan";
import { keys } from "../lib/queries";
import {
  type ChangeOptions,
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
  const stateKey = keys.state(org);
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

  // A dialog opening clears the last message so it never covers the dialog.
  useEffect(() => {
    const clear = () => setToast(null);
    window.addEventListener(DIALOG_OPENED, clear);
    return () => window.removeEventListener(DIALOG_OPENED, clear);
  }, []);

  // Confirmations fade out; errors stay until they are dismissed.
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = window.setTimeout(() => setToast(null), 4_000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const horizonStart = getMondayISO(today);

  async function run(
    request: ChangeRequest,
    message: string,
    options: ChangeOptions = {},
  ) {
    const fail = (text: string) => {
      if (options.onError) {
        options.onError(text);
        setToast(null);
      } else setToast({ message: text, error: true });
    };
    setSaving(true);
    try {
      const result = await request();
      queryClient.setQueryData(stateKey, result.state);
      if (result.conflict) {
        fail(
          "Another planner changed the schedule. It has been refreshed; please apply your change again.",
        );
        return false;
      }
      setToast({ message });
      return true;
    } catch (error) {
      fail(
        error instanceof Error
          ? error.message
          : "The change could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveDraft(
    base: MaintenanceState,
    draft: MaintenanceState,
    message: string,
    options?: ChangeOptions,
  ) {
    return run(
      async () => {
        const result = await saveMutation.mutateAsync({
          ...draft,
          // Team members may only send their own absences; the server keeps
          // everyone else's as they are.
          absences: draft.absences.filter((absence) =>
            canManageMember(viewer, absence.memberId),
          ),
          revision: base.revision,
        });
        if (result.conflict) {
          setDraftConflict({ base, draft, latest: result.state, message });
          setShowConflict(true);
        } else setDraftConflict(null);
        return result;
      },
      message,
      options,
    );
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
    save: (next, message, options) => saveDraft(state, next, message, options),
    runMembershipChange: async (request, message, options) => {
      const saved = await run(
        async () => ({ conflict: false, state: (await request()).state }),
        message,
        options,
      );
      if (saved) {
        await queryClient.invalidateQueries({
          queryKey: keys.organization(org),
        });
        await queryClient.invalidateQueries({ queryKey: keys.session });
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
      {toast && (
        <Toast
          message={toast.message}
          error={toast.error}
          onDismiss={() => setToast(null)}
        />
      )}
    </OrgContext.Provider>
  );
}
