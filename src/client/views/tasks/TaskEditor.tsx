import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { MaintenanceState, Weekday } from "../../../shared/types";
import {
  Button,
  ChipCheckbox,
  FieldGroup,
  FormActions,
  FormGrid,
  Hint,
  Modal,
} from "../../components/ui";
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../../lib/app-form";
import { idFor, weekdayNames } from "../../org/format";
import type { Task } from "./format";
import { PolicyFields } from "./PolicyFields";
import {
  newDefaultPolicy,
  type PolicyFormValues,
  policyError,
  policyFormValues,
  policyFromForm,
} from "./policy-form";

const allWeekdays: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

interface TaskFormValues {
  title: string;
  description: string;
  groupId: string;
  weekdays: Weekday[];
  intervalWeeks: string;
  startDate: string;
  time: string;
  policy: PolicyFormValues;
}

function taskFromForm(
  id: string,
  anchorDate: string,
  values: TaskFormValues,
): Task {
  const groupId = values.groupId || null;
  return {
    id,
    title: values.title.trim(),
    description: values.description.trim(),
    groupId,
    policy: groupId ? null : policyFromForm(values.policy, anchorDate),
    weekdays: [...values.weekdays].sort((a, b) => a - b),
    intervalWeeks: Number(values.intervalWeeks),
    startDate: values.startDate,
    time: values.time || null,
  };
}

export function TaskEditor({
  state,
  task,
  selectedWeek,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  task?: Task;
  selectedWeek: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (task: Task, onError: (message: string) => void) => void;
}) {
  const policy = task?.policy ?? newDefaultPolicy(state, selectedWeek);
  const [id] = useState(() => task?.id ?? idFor("task"));
  const [formError, setFormError] = useState("");
  const form = useAppForm({
    defaultValues: {
      title: task?.title ?? "",
      description: task?.description ?? "",
      // New tasks start standalone; joining a group is a deliberate choice.
      groupId: task?.groupId ?? "",
      weekdays: task?.weekdays ?? [0, 1, 2, 3, 4],
      intervalWeeks: String(task?.intervalWeeks ?? 1),
      startDate: task?.startDate ?? selectedWeek,
      time: task?.time ?? "",
      policy: policyFormValues(state, policy),
    } as TaskFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.tasks.items,
        (values: TaskFormValues) => taskFromForm(id, policy.anchorDate, values),
        {
          fields: { weekdays: "" },
          check: (values) => ({
            startDate: values.startDate
              ? undefined
              : "The start date is required.",
            policy: values.groupId ? undefined : policyError(values.policy),
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setFormError("");
      onSave(taskFromForm(id, policy.anchorDate, value), setFormError);
    },
  });
  const groupId = useStore(form.store, (formState) => formState.values.groupId);
  const submitted = useStore(
    form.store,
    (formState) => formState.submissionAttempts > 0,
  );

  return (
    <Modal
      title={task ? "Edit task" : "Create a task"}
      testId="task-editor"
      eyebrow="Task configuration"
      description="Choose when it happens and where its assignment comes from."
      onClose={onCancel}
    >
      <form id="task-form" noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={3}>
          <form.AppField name="title">
            {(field) => (
              <field.TextField
                label="Task name"
                wide
                testId="task-editor-name"
              />
            )}
          </form.AppField>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label="Notes, links or instructions"
                wide
                rows={3}
              />
            )}
          </form.AppField>
          <form.AppField name="groupId">
            {(field) => (
              <field.SelectField
                wide
                label="Assignment group"
                testId="task-editor-group"
                hint="Tasks in a group share its assignment policy."
              >
                <option value="">Standalone · use this task's policy</option>
                {state.groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </field.SelectField>
            )}
          </form.AppField>
          <form.Field name="weekdays">
            {(field) => (
              <FieldGroup
                wide
                legend="Scheduled weekdays"
                hint="Leave all days unchecked to keep the task unscheduled for now."
              >
                <div className="flex flex-wrap gap-1.5">
                  {allWeekdays.map((day) => (
                    <ChipCheckbox
                      key={day}
                      label={weekdayNames[day].slice(0, 3)}
                      testId={`task-editor-day-${weekdayNames[day].slice(0, 3).toLowerCase()}`}
                      name="weekdays"
                      value={day}
                      checked={field.state.value.includes(day)}
                      onChange={(event) =>
                        field.handleChange(
                          event.currentTarget.checked
                            ? [...field.state.value, day]
                            : field.state.value.filter(
                                (other) => other !== day,
                              ),
                        )
                      }
                    />
                  ))}
                </div>
              </FieldGroup>
            )}
          </form.Field>
          <form.AppField name="intervalWeeks">
            {(field) => (
              <field.TextField label="Repeat every (weeks)" type="number" />
            )}
          </form.AppField>
          <form.AppField name="startDate">
            {(field) => <field.TextField label="Schedule starts" type="date" />}
          </form.AppField>
          <form.AppField name="time">
            {(field) => (
              <field.TextField label="Due time (optional)" type="time" />
            )}
          </form.AppField>
          <Hint>
            With a due time, only people whose working hours include it are
            assigned.
          </Hint>
          {!groupId && (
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
          )}
          <form.AppForm>
            <form.FormErrors error={formError} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="task-editor-save">
                Save task
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
