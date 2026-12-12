import { and, eq } from "drizzle-orm";
import type { Actor, Integration, IssueProvider } from "../../shared/types";
import { RequestError } from "../api/utils/errors";
import { recordAudit } from "../db/audit";
import { db } from "../db/connection";
import { integrations } from "../db/schema";
import { githubAccount } from "./github";
import { TrackerError } from "./http";
import { type JiraCredentials, jiraAccount, jiraSiteAllowed } from "./jira";
import { decryptSecret, encryptSecret, randomSecret } from "./secrets";

type Row = typeof integrations.$inferSelect;

/** A connection with its decrypted token, for server-side calls only. */
export interface Connection {
  id: string;
  organizationId: string;
  provider: IssueProvider;
  baseUrl: string | null;
  email: string | null;
  token: string;
  timeZone: string;
  webhookSecret: string;
}

export const trackerNames: Record<IssueProvider, string> = {
  github: "GitHub",
  jira: "Jira",
};

function toIntegration(row: Row): Integration {
  return {
    provider: row.provider,
    baseUrl: row.baseUrl,
    email: row.email,
    account: row.account,
    timeZone: row.timeZone,
    webhookPath: `/api/webhooks/${row.provider}/${row.id}`,
    webhookSecret: row.webhookSecret,
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastError: row.lastError,
  };
}

async function toConnection(row: Row): Promise<Connection> {
  return {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider,
    baseUrl: row.baseUrl,
    email: row.email,
    token: await decryptSecret(row.secret),
    timeZone: row.timeZone,
    webhookSecret: row.webhookSecret,
  };
}

export function jiraCredentials(connection: Connection): JiraCredentials {
  return {
    baseUrl: connection.baseUrl ?? "",
    email: connection.email ?? "",
    token: connection.token,
  };
}

async function findRow(
  orgId: string,
  provider: IssueProvider,
): Promise<Row | null> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.organizationId, orgId),
        eq(integrations.provider, provider),
      ),
    );
  return row ?? null;
}

export async function loadConnection(
  orgId: string,
  provider: IssueProvider,
): Promise<Connection | null> {
  const row = await findRow(orgId, provider);
  return row ? toConnection(row) : null;
}

/** The connection a webhook delivery is addressed to. */
export async function connectionById(
  id: string,
  provider: IssueProvider,
): Promise<Connection | null> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.id, id), eq(integrations.provider, provider)));
  return row ? toConnection(row) : null;
}

export async function listIntegrations(orgId: string): Promise<Integration[]> {
  const rows = await db
    .select()
    .from(integrations)
    .where(eq(integrations.organizationId, orgId));
  return rows.map(toIntegration);
}

export async function recordSync(
  id: string,
  error: string | null,
): Promise<void> {
  await db
    .update(integrations)
    .set({ lastSyncAt: new Date(), lastError: error })
    .where(eq(integrations.id, id));
}

export interface ConnectInput {
  /** Empty keeps the stored token, e.g. to change only the time zone. */
  token: string;
  baseUrl?: string | null;
  email?: string | null;
  timeZone: string;
}

function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Checks the credentials with the tracker, then stores them. */
export async function connect(
  orgId: string,
  actor: Actor,
  provider: IssueProvider,
  input: ConnectInput,
): Promise<Integration> {
  const existing = await findRow(orgId, provider);
  const token =
    input.token.trim() ||
    (existing ? await decryptSecret(existing.secret) : "");
  if (!token) throw new RequestError(400, "Enter an API token.");
  if (!validTimeZone(input.timeZone))
    throw new RequestError(400, "Choose a valid time zone.");
  let baseUrl: string | null = null;
  let email: string | null = null;
  if (provider === "jira") {
    baseUrl = (input.baseUrl ?? "").trim().replace(/\/+$/, "").toLowerCase();
    email = (input.email ?? "").trim().toLowerCase();
    let allowed = false;
    try {
      allowed = new URL(baseUrl).origin === baseUrl && jiraSiteAllowed(baseUrl);
    } catch {
      allowed = false;
    }
    if (!allowed)
      throw new RequestError(
        400,
        "Enter your Jira Cloud site as https://your-site.atlassian.net.",
      );
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new RequestError(400, "Enter the email of the Jira account.");
  }
  let account: string;
  try {
    account =
      provider === "github"
        ? await githubAccount(token)
        : await jiraAccount({
            baseUrl: baseUrl ?? "",
            email: email ?? "",
            token,
          });
  } catch (error) {
    throw new RequestError(
      400,
      error instanceof TrackerError
        ? error.message
        : `${trackerNames[provider]} could not be checked.`,
    );
  }
  const values = {
    baseUrl,
    email,
    account,
    secret: await encryptSecret(token),
    timeZone: input.timeZone,
    lastError: null,
  };
  const saved = await db.transaction(async (tx) => {
    const [row] = existing
      ? await tx
          .update(integrations)
          .set(values)
          .where(eq(integrations.id, existing.id))
          .returning()
      : await tx
          .insert(integrations)
          .values({
            id: `integration-${crypto.randomUUID()}`,
            organizationId: orgId,
            provider,
            webhookSecret: randomSecret(),
            ...values,
          })
          .returning();
    await recordAudit(tx, orgId, actor, [
      {
        action: existing ? "integration.updated" : "integration.connected",
        entityType: "integration",
        entityId: row.id,
        summary: `${existing ? "Updated" : "Connected"} ${trackerNames[provider]} as ${account}`,
        changes: {
          after: { baseUrl, email, account, timeZone: input.timeZone },
        },
      },
    ]);
    return row;
  });
  return toIntegration(saved);
}

export async function disconnect(
  orgId: string,
  actor: Actor,
  provider: IssueProvider,
): Promise<void> {
  const existing = await findRow(orgId, provider);
  if (!existing) throw new RequestError(404, "Not connected.");
  await db.transaction(async (tx) => {
    await tx.delete(integrations).where(eq(integrations.id, existing.id));
    await recordAudit(tx, orgId, actor, [
      {
        action: "integration.disconnected",
        entityType: "integration",
        entityId: existing.id,
        summary: `Disconnected ${trackerNames[provider]} (${existing.account})`,
        changes: null,
      },
    ]);
  });
}
