import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import type { Integration, IssueProvider } from "../../shared/types";
import {
  Button,
  DetailList,
  EmptyState,
  Field,
  FormActions,
  FormError,
  FormGrid,
  Hint,
  Input,
  Notice,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
import {
  connectIntegration,
  disconnectIntegration,
  fetchIntegrations,
} from "../lib/api";
import { providerLabels } from "../org/format";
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

function ConnectionPanel({
  provider,
  integration,
  busy,
  onConnect,
  onDisconnect,
}: {
  provider: IssueProvider;
  integration: Integration | undefined;
  busy: boolean;
  onConnect: (
    input: {
      token: string;
      baseUrl?: string;
      email?: string;
      timeZone: string;
    },
    onError: (message: string) => void,
  ) => Promise<boolean>;
  onDisconnect: () => void;
}) {
  const name = providerLabels[provider];
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (field: string) => String(data.get(field) ?? "").trim();
    setError("");
    void onConnect(
      {
        token: text("token"),
        timeZone: text("timeZone") || browserTimeZone(),
        ...(provider === "jira"
          ? { baseUrl: text("baseUrl"), email: text("email") }
          : {}),
      },
      setError,
    ).then((saved) => saved && form.reset());
  }
  return (
    <Panel
      title={name}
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
                  value: <Code>{integration.webhookSecret}</Code>,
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
        <form
          key={
            integration
              ? [integration.account, integration.baseUrl, integration.email]
                  .concat(integration.timeZone)
                  .join("|")
              : "new"
          }
          aria-label={integration ? `Update ${name}` : `Connect ${name}`}
          onSubmit={submit}
        >
          <FormGrid columns={2}>
            {provider === "jira" && (
              <>
                <Field label="Jira site">
                  <Input
                    name="baseUrl"
                    type="url"
                    required
                    placeholder="https://your-site.atlassian.net"
                    defaultValue={integration?.baseUrl ?? ""}
                  />
                </Field>
                <Field label="Account email">
                  <Input
                    name="email"
                    type="email"
                    required
                    defaultValue={integration?.email ?? ""}
                  />
                </Field>
              </>
            )}
            <Field
              label={provider === "github" ? "Access token" : "API token"}
              wide={provider === "github"}
              hint={
                integration
                  ? "Leave empty to keep the current token."
                  : provider === "github"
                    ? "A fine-grained token with read access to issues."
                    : "Create one at id.atlassian.com → Security → API tokens. Worklogs are written as this account."
              }
            >
              <Input
                name="token"
                type="password"
                autoComplete="off"
                required={!integration}
              />
            </Field>
            {provider === "jira" && (
              <Field
                label="Time zone"
                hint="Time entries are local times; worklogs start in this zone."
              >
                <Input
                  name="timeZone"
                  required
                  defaultValue={integration?.timeZone ?? browserTimeZone()}
                />
              </Field>
            )}
            {error && <FormError>{error}</FormError>}
            <FormActions>
              <Button variant="primary" type="submit" disabled={busy}>
                {integration ? `Update ${name}` : `Connect ${name}`}
              </Button>
            </FormActions>
          </FormGrid>
        </form>
      </Stack>
    </Panel>
  );
}

/** The organization's GitHub and Jira connections. */
export function IntegrationsView({ org, notify }: ViewProps) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["integrations", org],
    queryFn: () => fetchIntegrations(org),
  });
  const [busy, setBusy] = useState(false);

  async function act(
    action: () => Promise<unknown>,
    message: string,
    onError?: (message: string) => void,
  ) {
    setBusy(true);
    try {
      await action();
      notify(message);
      await queryClient.invalidateQueries({ queryKey: ["integrations", org] });
      return true;
    } catch (error) {
      if (onError) onError(errorMessage(error));
      else notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }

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
            />
          ))}
        </Stack>
      )}
    </>
  );
}
