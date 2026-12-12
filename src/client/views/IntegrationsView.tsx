import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { IntegrationConnect } from "../../shared/api/integrations";
import { normalizeEmail } from "../../shared/email";
import { normalizeJiraBaseUrl, providerLabels } from "../../shared/issues";
import type { Integration, IssueProvider } from "../../shared/types";
import {
  Button,
  DetailList,
  EmptyState,
  FormActions,
  FormGrid,
  Hint,
  Notice,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
import {
  connectIntegration,
  disconnectIntegration,
  fetchIntegrations,
  rotateWebhookSecret,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { keys } from "../lib/queries";
import { useAction } from "../lib/use-action";
import { errorMessage, type ViewProps } from "./shared";

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "Never";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

const setup: Record<IssueProvider, string> = {
  github:
    "In each repository (or the organization) open Settings → Webhooks → Add webhook. Use the payload URL and secret below, content type application/json, and choose the “Issues” event.",
  jira: "In Jira open Settings → System → WebHooks → Create a WebHook. Use the URL and secret below and select the issue created, updated and deleted events.",
};

function Code({ children }: { children: string }) {
  return (
    <code className="break-all rounded bg-stone-100 px-1.5 py-0.5 text-left font-mono text-[11px]">
      {children}
    </code>
  );
}

type Connect = (
  input: IntegrationConnect,
  onError: (message: string) => void,
) => Promise<boolean>;

interface ConnectionFormValues {
  baseUrl: string;
  email: string;
  token: string;
  timeZone: string;
}

function connectionFromForm(
  provider: IssueProvider,
  values: ConnectionFormValues,
): IntegrationConnect {
  return {
    token: values.token.trim(),
    timeZone: provider === "jira" ? values.timeZone.trim() : browserTimeZone(),
    ...(provider === "jira"
      ? { baseUrl: values.baseUrl.trim(), email: values.email.trim() }
      : {}),
  };
}

/**
 * Whether the stored token can be kept: the server only reuses a Jira token
 * for the same site and account, so it can't be sent to another site.
 */
function keepsToken(
  integration: Integration | undefined,
  values: ConnectionFormValues,
): boolean {
  if (!integration) return false;
  return (
    integration.provider === "github" ||
    (integration.baseUrl === normalizeJiraBaseUrl(values.baseUrl) &&
      integration.email === normalizeEmail(values.email))
  );
}

function connectionErrors(
  provider: IssueProvider,
  integration: Integration | undefined,
  values: ConnectionFormValues,
) {
  const baseUrl = values.baseUrl.trim();
  const email = values.email.trim();
  return {
    token:
      keepsToken(integration, values) || values.token.trim()
        ? undefined
        : integration
          ? "Enter the API token again for a new site or account."
          : provider === "github"
            ? "The access token is required."
            : "The API token is required.",
    ...(provider === "jira"
      ? {
          baseUrl: !baseUrl
            ? "The Jira site is required."
            : URL.canParse(baseUrl)
              ? undefined
              : "Enter the site's address, like https://your-site.atlassian.net.",
          email: !email
            ? "The account email is required."
            : email.includes("@")
              ? undefined
              : "Enter the account's email address.",
        }
      : {}),
  };
}

/** Connects the tracker, or updates the connection's settings. */
function ConnectionForm({
  provider,
  integration,
  busy,
  onConnect,
}: {
  provider: IssueProvider;
  integration: Integration | undefined;
  busy: boolean;
  onConnect: Connect;
}) {
  const name = providerLabels[provider];
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: {
      baseUrl: integration?.baseUrl ?? "",
      email: integration?.email ?? "",
      token: "",
      timeZone: integration?.timeZone ?? browserTimeZone(),
    } as ConnectionFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.IntegrationModel.connect,
        (values: ConnectionFormValues) => connectionFromForm(provider, values),
        {
          check: (values) => connectionErrors(provider, integration, values),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      setError("");
      if (await onConnect(connectionFromForm(provider, value), setError))
        form.reset();
    },
  });
  return (
    <form
      aria-label={integration ? `Update ${name}` : `Connect ${name}`}
      noValidate
      onSubmit={submitForm(form)}
    >
      <FormGrid columns={2}>
        {provider === "jira" && (
          <>
            <form.AppField name="baseUrl">
              {(field) => (
                <field.TextField
                  label="Jira site"
                  testId="integration-jira-base-url"
                  type="url"
                  placeholder="https://your-site.atlassian.net"
                />
              )}
            </form.AppField>
            <form.AppField name="email">
              {(field) => (
                <field.TextField
                  label="Account email"
                  testId="integration-jira-email"
                  type="email"
                />
              )}
            </form.AppField>
          </>
        )}
        <form.AppField name="token">
          {(field) => (
            <field.TextField
              label={provider === "github" ? "Access token" : "API token"}
              testId={`integration-${provider}-token`}
              wide={provider === "github"}
              hint={
                integration
                  ? provider === "jira"
                    ? "Leave empty to keep the current token. A new site or account needs the token again."
                    : "Leave empty to keep the current token."
                  : provider === "github"
                    ? "A fine-grained token with read access to issues."
                    : "Create one at id.atlassian.com → Security → API tokens. Worklogs are written as this account."
              }
              type="password"
              autoComplete="off"
            />
          )}
        </form.AppField>
        {provider === "jira" && (
          <form.AppField name="timeZone">
            {(field) => (
              <field.TextField
                label="Time zone"
                testId="integration-jira-time-zone"
                hint="Time entries are local times; worklogs start in this zone."
              />
            )}
          </form.AppField>
        )}
        <form.AppForm>
          <form.FormErrors
            error={error}
            testId={`integration-${provider}-form-error`}
          />
          <FormActions>
            <form.SubmitButton
              disabled={busy}
              testId={`integration-${provider}-connect`}
            >
              {integration ? `Update ${name}` : `Connect ${name}`}
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
  );
}

function ConnectionPanel({
  provider,
  integration,
  busy,
  onConnect,
  onDisconnect,
  onRotateSecret,
}: {
  provider: IssueProvider;
  integration: Integration | undefined;
  busy: boolean;
  onConnect: Connect;
  onDisconnect: () => void;
  onRotateSecret: () => void;
}) {
  const name = providerLabels[provider];
  return (
    <Panel
      title={name}
      testId={`integration-${provider}`}
      subtitle={
        provider === "github"
          ? "Import issues as tasks and keep their titles and status in step. Public repositories work without a connection; a token adds private ones and higher rate limits."
          : "Import issues as tasks, keep their status in step, and log booked time on the issue as worklogs."
      }
      actions={
        integration && (
          <Button size="sm" disabled={busy} onClick={onDisconnect}>
            Disconnect
          </Button>
        )
      }
    >
      <Stack>
        {integration && (
          <>
            <DetailList
              items={[
                { label: "Connected as", value: integration.account },
                ...(integration.baseUrl
                  ? [{ label: "Site", value: integration.baseUrl }]
                  : []),
                ...(provider === "jira"
                  ? [
                      {
                        label: "Worklog time zone",
                        value: integration.timeZone,
                      },
                    ]
                  : []),
                {
                  label: "Webhook URL",
                  value: (
                    <Code>{`${window.location.origin}${integration.webhookPath}`}</Code>
                  ),
                },
                {
                  label: "Webhook secret",
                  value: (
                    <span className="flex flex-wrap items-center gap-2">
                      <Code>{integration.webhookSecret}</Code>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={onRotateSecret}
                      >
                        Replace secret
                      </Button>
                    </span>
                  ),
                },
                {
                  label: "Last sync",
                  value: formatTimestamp(integration.lastSyncAt),
                },
              ]}
            />
            {integration.lastError && (
              <Notice tone="danger">
                Last sync failed: {integration.lastError}
              </Notice>
            )}
            <Hint>{setup[provider]}</Hint>
          </>
        )}
        <ConnectionForm
          key={
            integration
              ? [integration.account, integration.baseUrl, integration.email]
                  .concat(integration.timeZone)
                  .join("|")
              : "new"
          }
          provider={provider}
          integration={integration}
          busy={busy}
          onConnect={onConnect}
        />
      </Stack>
    </Panel>
  );
}

/** The organization's GitHub and Jira connections. */
export function IntegrationsView({ org, notify }: ViewProps) {
  const query = useQuery({
    queryKey: keys.integrations(org),
    queryFn: () => fetchIntegrations(org),
  });
  const { busy, act } = useAction(notify, [keys.integrations(org)]);

  return (
    <>
      <PageHeader
        eyebrow="Administration · Integrations"
        title="Integrations"
        subtitle="Connect GitHub and Jira to import issues as project tasks, keep them up to date, and log time in Jira."
      />
      {query.isLoading ? (
        <EmptyState>Loading integrations…</EmptyState>
      ) : query.isError ? (
        <EmptyState>{errorMessage(query.error)}</EmptyState>
      ) : (
        <Stack>
          {(["github", "jira"] as const).map((provider) => (
            <ConnectionPanel
              key={provider}
              provider={provider}
              integration={query.data?.integrations.find(
                (integration) => integration.provider === provider,
              )}
              busy={busy}
              onConnect={(input, onError) =>
                act(
                  () => connectIntegration(org, provider, input),
                  `${providerLabels[provider]} connected.`,
                  onError,
                )
              }
              onDisconnect={() => {
                if (
                  !window.confirm(
                    `Disconnect ${providerLabels[provider]}? Linked tasks stay, but stop syncing.`,
                  )
                )
                  return;
                void act(
                  () => disconnectIntegration(org, provider),
                  `${providerLabels[provider]} disconnected.`,
                );
              }}
              onRotateSecret={() => {
                if (
                  !window.confirm(
                    `Replace the ${providerLabels[provider]} webhook secret? Deliveries are refused until you enter the new secret in ${providerLabels[provider]}.`,
                  )
                )
                  return;
                void act(
                  () => rotateWebhookSecret(org, provider),
                  "Webhook secret replaced. Enter the new one in the tracker.",
                );
              }}
            />
          ))}
        </Stack>
      )}
    </>
  );
}
