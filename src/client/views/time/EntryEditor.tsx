import { useState } from "react";
import type { ProjectCatalog, TimeEntry } from "../../../shared/types";
import { Button, FormActions, FormGrid, Modal } from "../../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { type Booking, BookingSelects } from "./booking";
import type { Member } from "./helpers";

interface EntryFormValues {
  memberId: string;
  date: string;
  startTime: string;
  endTime: string;
  comment: string;
  booking: Booking;
}

function entryFromForm(
  entry: TimeEntry,
  running: boolean,
  values: EntryFormValues,
): TimeEntry {
  return {
    ...entry,
    memberId: values.memberId,
    date: values.date,
    startTime: values.startTime,
    endTime: running ? null : values.endTime,
    comment: values.comment.trim(),
    ...values.booking,
  };
}

function entryErrors(running: boolean, values: EntryFormValues) {
  const { date, startTime, endTime } = values;
  return {
    date: date ? undefined : "The date is required.",
    startTime: startTime ? undefined : "The start time is required.",
    endTime: running
      ? undefined
      : !endTime
        ? "The end time is required."
        : startTime && endTime <= startTime
          ? "The end time must be after the start time."
          : undefined,
  };
}

export function EntryEditor({
  entry,
  members,
  catalog,
  canChooseMember,
  saving,
  onCancel,
  onSave,
}: {
  entry: TimeEntry;
  members: Member[];
  catalog: ProjectCatalog | undefined;
  canChooseMember: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (entry: TimeEntry, onError: (message: string) => void) => void;
}) {
  const running = entry.endTime === null && entry.startTime !== "";
  // A new entry gets its ID here, so the schema check sees a complete entry.
  const [id] = useState(() => entry.id || `time-${crypto.randomUUID()}`);
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: {
      memberId: entry.memberId,
      date: entry.date,
      startTime: entry.startTime,
      endTime: entry.endTime ?? "",
      comment: entry.comment,
      booking: { projectId: entry.projectId, taskId: entry.taskId },
    } as EntryFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.entry,
        (values: EntryFormValues) =>
          entryFromForm({ ...entry, id }, running, values),
        {
          fields: { projectId: "booking", taskId: "booking" },
          check: (values) => entryErrors(running, values),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(entryFromForm({ ...entry, id }, running, value), setError);
    },
  });
  return (
    <Modal
      title={entry.startTime ? "Edit time" : "Add time"}
      testId={entry.startTime ? "time-edit-dialog" : "time-add-dialog"}
      eyebrow="Time tracking"
      description={
        running
          ? "The timer is still running; stop it to set the end time."
          : "Record a block of working time. Split the day into several entries around breaks."
      }
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={2}>
          {canChooseMember && (
            <form.AppField name="memberId">
              {(field) => (
                <field.SelectField
                  label="Person"
                  wide
                  testId="time-entry-person"
                >
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </field.SelectField>
              )}
            </form.AppField>
          )}
          <form.AppField name="date">
            {(field) => (
              <field.TextField
                label="Date"
                type="date"
                wide
                testId="time-entry-date"
              />
            )}
          </form.AppField>
          <form.AppField name="startTime">
            {(field) => (
              <field.TextField
                label="Start"
                type="time"
                testId="time-entry-start"
              />
            )}
          </form.AppField>
          {!running && (
            <form.AppField name="endTime">
              {(field) => (
                <field.TextField
                  label="End"
                  type="time"
                  testId="time-entry-end"
                />
              )}
            </form.AppField>
          )}
          {catalog && catalog.projects.length > 0 && (
            <form.Field name="booking">
              {(field) => (
                <BookingSelects
                  catalog={catalog}
                  value={field.state.value}
                  keep={entry}
                  labelled
                  onChange={(value) => field.handleChange(value)}
                />
              )}
            </form.Field>
          )}
          <form.AppField name="comment">
            {(field) => (
              <field.TextareaField
                label="What was done (optional)"
                wide
                rows={3}
                testId="time-entry-comment"
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} testId="time-entry-error" />
            <FormActions>
              <Button data-testid="time-entry-cancel" onClick={onCancel}>
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="time-entry-save">
                Save time
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
