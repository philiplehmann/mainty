import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { TimerStop } from "../../../shared/api/time";
import { addDaysISO } from "../../../shared/dates";
import type { TimeEntry } from "../../../shared/types";
import {
  Button,
  FormActions,
  FormGrid,
  Modal,
  Notice,
} from "../../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { localNow } from "../shared";

function stopErrors(running: TimeEntry, { date, time }: TimerStop) {
  const now = localNow();
  return {
    date: !date
      ? "The end date is required."
      : date < running.date
        ? "The end date cannot be before the timer started."
        : date > addDaysISO(running.date, 1)
          ? "The end date can be at most one day after the start."
          : undefined,
    time: !time
      ? "The end time is required."
      : `${date}T${time}` > `${now.date}T${now.time}`
        ? "The end time cannot be in the future."
        : undefined,
  };
}

/** Sets when a long-running timer ended. */
export function TimerEndEditor({
  running,
  initial,
  saving,
  onCancel,
  onSave,
}: {
  running: TimeEntry;
  initial: TimerStop;
  saving: boolean;
  onCancel: () => void;
  onSave: (stop: TimerStop, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: initial,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.stop,
        (values: TimerStop) => values,
        { check: (values) => stopErrors(running, values) },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(value, setError);
    },
  });
  const discards = useStore(
    form.store,
    ({ values }) =>
      values.date === running.date && values.time === running.startTime,
  );
  return (
    <Modal
      title="Review timer end"
      testId="timer-review-dialog"
      eyebrow="Time tracking"
      description="Choose when you finished. Overnight work is split at midnight. For longer periods, save this shift and add other days separately."
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="date">
            {(field) => (
              <field.TextField
                label="End date"
                type="date"
                testId="timer-review-date"
              />
            )}
          </form.AppField>
          <form.AppField name="time">
            {(field) => (
              <field.TextField
                label="End time"
                type="time"
                testId="timer-review-time"
              />
            )}
          </form.AppField>
        </FormGrid>
        {discards && (
          <Notice>Stopping at the start time discards this entry.</Notice>
        )}
        <form.AppForm>
          <form.FormErrors error={error} />
          <FormActions>
            <Button data-testid="timer-review-cancel" onClick={onCancel}>
              Cancel
            </Button>
            <form.SubmitButton disabled={saving} testId="timer-review-save">
              Save end time
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </form>
    </Modal>
  );
}
