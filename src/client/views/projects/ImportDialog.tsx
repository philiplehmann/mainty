import { useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Project } from "../../../shared/types";
import {
  Button,
  Checkbox,
  CheckboxList,
  EmptyState,
  Field,
  FormActions,
  FormGrid,
  Input,
  Modal,
  Notice,
} from "../../components/ui";
import { fetchTrackerIssues } from "../../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { errorMessage } from "../shared";
import { sourceLabel } from "./format";

interface ImportFormValues {
  issues: string[];
}

function importFromForm(values: ImportFormValues) {
  return { issues: values.issues };
}

/** Lists the tracker's open issues to pick some as tasks. */
export function ImportDialog({
  org,
  project,
  saving,
  onCancel,
  onImport,
}: {
  org: string;
  project: Project;
  saving: boolean;
  onCancel: () => void;
  onImport: (issues: string[], onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["tracker-issues", org, project.id],
    queryFn: () => fetchTrackerIssues(org, project.id),
  });
  const form = useAppForm({
    defaultValues: { issues: [] } as ImportFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.import,
        importFromForm,
        { fields: { issues: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onImport(importFromForm(value).issues, setError);
    },
  });
  const count = useStore(form.store, (state) => state.values.issues.length);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const issues = (query.data?.issues ?? []).filter(
    (found) =>
      !needle ||
      found.title.toLowerCase().includes(needle) ||
      found.issue.key.toLowerCase().includes(needle),
  );
  const tracker = project.issueSource
    ? sourceLabel(project.issueSource)
    : "the tracker";
  return (
    <Modal
      title="Import issues"
      eyebrow={project.name}
      description={`Open issues in ${tracker}. Each becomes a task named after the issue.`}
      onClose={onCancel}
      testId="project-import-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <Field label="Filter">
            <Input
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value)}
              placeholder="Title or key"
              data-testid="project-import-filter"
            />
          </Field>
          {query.isLoading ? (
            <EmptyState>Loading issues…</EmptyState>
          ) : query.isError ? (
            <Notice tone="danger">{errorMessage(query.error)}</Notice>
          ) : issues.length ? (
            <form.Field name="issues">
              {(field) => (
                <CheckboxList>
                  {issues.map((found) => (
                    <Checkbox
                      key={found.issue.url}
                      // Keyed by the issue's key, e.g. acme/pumps#1 or OPS-7.
                      data-testid={`project-import-issue-${found.issue.key}`}
                      checked={
                        Boolean(found.taskId) ||
                        field.state.value.includes(found.issue.url)
                      }
                      disabled={Boolean(found.taskId)}
                      onChange={(event) => {
                        const rest = field.state.value.filter(
                          (url) => url !== found.issue.url,
                        );
                        field.handleChange(
                          event.currentTarget.checked
                            ? [...rest, found.issue.url]
                            : rest,
                        );
                      }}
                      label={`${found.issue.key} · ${found.title}`}
                      hint={found.taskId ? "Already a task" : found.status}
                    />
                  ))}
                </CheckboxList>
              )}
            </form.Field>
          ) : (
            <EmptyState>No open issues found.</EmptyState>
          )}
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton
                disabled={saving || !count}
                testId="project-import-submit"
              >
                Import {count || ""} issue{count === 1 ? "" : "s"}
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
