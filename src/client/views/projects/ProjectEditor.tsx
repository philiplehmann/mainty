import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { IssueProvider, Project } from "../../../shared/types";
import { Button, FormActions, FormGrid, Modal } from "../../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { idFor } from "../../org/format";

interface ProjectFormValues {
  name: string;
  client: string;
  description: string;
  provider: IssueProvider | "";
  issueProject: string;
  issueBaseUrl: string;
  autoImport: boolean;
  logWork: boolean;
  archived: boolean;
}

function projectFromForm(id: string, values: ProjectFormValues): Project {
  const { provider } = values;
  return {
    id,
    name: values.name.trim(),
    client: values.client.trim(),
    description: values.description.trim(),
    archived: values.archived,
    autoImport: provider !== "" && values.autoImport,
    logWork: provider === "jira" && values.logWork,
    issueSource: provider
      ? {
          provider,
          project: values.issueProject.trim(),
          baseUrl: provider === "jira" ? values.issueBaseUrl.trim() : null,
        }
      : null,
  };
}

function jiraSiteError({ provider, issueBaseUrl }: ProjectFormValues) {
  if (provider !== "jira") return undefined;
  if (!issueBaseUrl.trim()) return "The Jira site is required.";
  return URL.canParse(issueBaseUrl.trim())
    ? undefined
    : "Enter the site's address, like https://your-site.atlassian.net.";
}

export function ProjectEditor({
  project,
  saving,
  onCancel,
  onSave,
}: {
  project?: Project;
  saving: boolean;
  onCancel: () => void;
  onSave: (project: Project, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [id] = useState(() => project?.id ?? idFor("project"));
  const form = useAppForm({
    defaultValues: {
      name: project?.name ?? "",
      client: project?.client ?? "",
      description: project?.description ?? "",
      provider: project?.issueSource?.provider ?? "",
      issueProject: project?.issueSource?.project ?? "",
      issueBaseUrl: project?.issueSource?.baseUrl ?? "",
      autoImport: project?.autoImport ?? false,
      logWork: project?.logWork ?? false,
      archived: project?.archived ?? false,
    } as ProjectFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ProjectModel.project,
        (values: ProjectFormValues) => projectFromForm(id, values),
        {
          fields: {
            "issueSource/project": "issueProject",
            "issueSource/baseUrl": "issueBaseUrl",
          },
          check: (values) => ({ issueBaseUrl: jiraSiteError(values) }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(projectFromForm(id, value), setError);
    },
  });
  const provider = useStore(form.store, (state) => state.values.provider);
  return (
    <Modal
      title={project ? "Edit project" : "Create a project"}
      eyebrow="Projects"
      description="People book their time to a project and, optionally, one of its tasks."
      onClose={onCancel}
      testId="project-dialog"
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={2}>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Project name"
                wide
                testId="project-form-name"
              />
            )}
          </form.AppField>
          <form.AppField name="client">
            {(field) => (
              <field.TextField
                label="Client (optional)"
                wide
                testId="project-form-client"
              />
            )}
          </form.AppField>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label="Description (optional)"
                wide
                rows={2}
                testId="project-form-description"
              />
            )}
          </form.AppField>
          <form.AppField name="provider">
            {(field) => (
              <field.SelectField
                label="Issue tracker"
                wide
                testId="project-form-provider"
                hint="Lets you link tasks by issue number or key instead of the full URL."
              >
                <option value="">None</option>
                <option value="github">GitHub repository</option>
                <option value="jira">Jira project</option>
              </field.SelectField>
            )}
          </form.AppField>
          {provider === "github" && (
            <form.AppField name="issueProject">
              {(field) => (
                <field.TextField
                  label="Repository"
                  wide
                  placeholder="owner/repository"
                  testId="project-form-issue-project"
                />
              )}
            </form.AppField>
          )}
          {provider === "jira" && (
            <>
              <form.AppField name="issueBaseUrl">
                {(field) => (
                  <field.TextField
                    label="Jira site"
                    type="url"
                    placeholder="https://your-site.atlassian.net"
                    testId="project-form-issue-base-url"
                  />
                )}
              </form.AppField>
              <form.AppField name="issueProject">
                {(field) => (
                  <field.TextField
                    label="Project key"
                    placeholder="OPS"
                    testId="project-form-issue-project"
                  />
                )}
              </form.AppField>
            </>
          )}
          {provider && (
            <form.AppField name="autoImport">
              {(field) => (
                <field.CheckboxField
                  label="Import new issues automatically"
                  data-testid="project-form-auto-import"
                  hint="Sync and webhooks add new open issues as tasks."
                />
              )}
            </form.AppField>
          )}
          {provider === "jira" && (
            <form.AppField name="logWork">
              {(field) => (
                <field.CheckboxField
                  label="Log time in Jira"
                  data-testid="project-form-log-work"
                  hint="Time booked to a task's issue becomes a worklog on it."
                />
              )}
            </form.AppField>
          )}
          {project && (
            <form.AppField name="archived">
              {(field) => (
                <field.CheckboxField
                  label="Archived"
                  data-testid="project-form-archived"
                  hint="Archived projects keep their time but take no new entries."
                />
              )}
            </form.AppField>
          )}
          <form.AppForm>
            <form.FormErrors error={error} testId="project-form-error" />
            <FormActions>
              <Button onClick={onCancel} data-testid="project-form-cancel">
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="project-form-save">
                Save project
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}
