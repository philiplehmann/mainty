import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { MaintenanceState } from "../../../shared/types";
import { Button, FormActions, FormGrid, Modal } from "../../components/ui";
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../../lib/app-form";
import { idFor } from "../../org/format";
import type { Group } from "./format";
import { PolicyFields } from "./PolicyFields";
import {
  newDefaultPolicy,
  type PolicyFormValues,
  policyError,
  policyFormValues,
  policyFromForm,
} from "./policy-form";

interface GroupFormValues {
  name: string;
  policy: PolicyFormValues;
}

function groupFromForm(
  id: string,
  anchorDate: string,
  values: GroupFormValues,
): Group {
  return {
    id,
    name: values.name.trim(),
    policy: policyFromForm(values.policy, anchorDate),
  };
}

export function GroupEditor({
  state,
  group,
  selectedWeek,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  group?: Group;
  selectedWeek: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (group: Group, onError: (message: string) => void) => void;
}) {
  const policy = group?.policy ?? newDefaultPolicy(state, selectedWeek);
  const [id] = useState(() => group?.id ?? idFor("group"));
  const [formError, setFormError] = useState("");
  const form = useAppForm({
    defaultValues: {
      name: group?.name ?? "",
      policy: policyFormValues(state, policy),
    } as GroupFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.groups.items,
        (values: GroupFormValues) =>
          groupFromForm(id, policy.anchorDate, values),
        { check: (values) => ({ policy: policyError(values.policy) }) },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setFormError("");
      onSave(groupFromForm(id, policy.anchorDate, value), setFormError);
    },
  });
  const submitted = useStore(
    form.store,
    (formState) => formState.submissionAttempts > 0,
  );
  return (
    <Modal
      title={group ? "Edit group" : "Create a task group"}
      testId="group-dialog"
      eyebrow="Shared responsibility"
      description="Every task in this group uses the same owner rule."
      onClose={onCancel}
    >
      <form id="group-form" noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Group name" testId="group-name" />
            )}
          </form.AppField>
          <form.Field name="policy">
            {(field) => (
              <PolicyFields
                state={state}
                value={field.state.value}
                error={shownError(field.state.meta, submitted)}
                onChange={(value) => field.handleChange(value)}
              />
            )}
          </form.Field>
          <form.AppForm>
            <form.FormErrors error={formError} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="group-save">
                Save group
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
