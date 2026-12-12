import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { ProjectTaskInput } from "../../../shared/api/projects";
import { parseIssueReference } from "../../../shared/issues";
import type { Project, ProjectTask } from "../../../shared/types";
import {
  Button,
  FieldWithAction,
  FormActions,
  FormGrid,
  Input,
  Modal,
} from "../../components/ui";
import { lookupIssue } from "../../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { idFor } from "../../org/format";
import { errorMessage } from "../shared";
import { sourceLabel } from "./format";

interface TaskFormValues {
  issue: string;
  name: string;
  done: boolean;
}

function taskFromForm(id: string, values: TaskFormValues): ProjectTaskInput {
  return {
    id,
    name: values.name.trim(),
    done: values.done,
    issue: values.issue.trim(),
  };
}

export function TaskEditor({
  org,
  project,
  task,
  saving,
  onCancel,
  onSave,
}: {
  org: string;
  project: Project;
  task?: ProjectTask;
  saving: boolean;
  onCancel: () => void;
  onSave: (task: ProjectTaskInput, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [id] = useState(() => task?.id ?? idFor("project-task"));
  const form = useAppForm({
    defaultValues: {
      issue: task?.issue?.url ?? "",
      name: task?.name ?? "",
      done: task?.done ?? false,
    } as TaskFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.task,
        (values: TaskFormValues) => taskFromForm(id, values),
        { fields: { issue: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(taskFromForm(id, value), setError);
    },
  });
  const issue = useStore(form.store, (state) => state.values.issue);
  const [lookup, setLookup] = useState<{
    busy: boolean;
    message: string | null;
  }>({ busy: false, message: null });
  const parsed = parseIssueReference(issue, project.issueSource);

  async function fetchTitle() {
    setLookup({ busy: true, message: null });
    try {
      const result = await lookupIssue(org, { projectId: project.id, issue });
      if (result.details) {
        form.setFieldValue("name", result.details.title.slice(0, 200));
        setLookup({
          busy: false,
          message: `${result.issue.key} · ${result.details.status}`,
        });
      } else
        setLookup({
          busy: false,
          message: `${result.issue.key} found, but its tracker didn't share the title. Enter it yourself.`,
        });
    } catch (error) {
      setLookup({ busy: false, message: errorMessage(error) });
    }
  }

  return (
    <Modal
      title={task ? "Edit task" : "Add a task"}
      eyebrow={project.name}
      description="Link a GitHub or Jira issue to see the work behind the time."
      onClose={onCancel}
      testId="task-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.Field name="issue">
            {(field) => (
              <FieldWithAction
                label="Issue (optional)"
                testId="task-form-issue"
                hint={
                  lookup.message ??
                  (issue.trim()
                    ? parsed
                      ? `Links to ${parsed.key}.`
                      : "Not a recognized issue yet."
                    : project.issueSource
                      ? `A URL, or an issue of ${sourceLabel(project.issueSource)} by ${project.issueSource.provider === "github" ? "number" : "key"}.`
                      : "A GitHub or Jira issue URL, or owner/repo#number.")
                }
                action={
                  <Button
                    size="sm"
                    data-testid="task-form-fetch-title"
                    disabled={!parsed || lookup.busy}
                    onClick={() => void fetchTitle()}
                  >
                    Fetch title
                  </Button>
                }
              >
                <Input
                  data-testid="task-form-issue-input"
                  value={field.state.value}
                  onChange={(event) => {
                    field.handleChange(event.currentTarget.value);
                    setLookup({ busy: false, message: null });
                  }}
                  onBlur={field.handleBlur}
                />
              </FieldWithAction>
            )}
          </form.Field>
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Task name" testId="task-form-name" />
            )}
          </form.AppField>
          {task && (
            <form.AppField name="done">
              {(field) => (
                <field.CheckboxField
                  label="Done"
                  hint="Done tasks keep their time but take no new entries."
                />
              )}
            </form.AppField>
          )}
          <form.AppForm>
            <form.FormErrors error={error} testId="task-form-error" />
            <FormActions>
              <Button onClick={onCancel} data-testid="task-form-cancel">
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="task-form-save">
                Save task
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
