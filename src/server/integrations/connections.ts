import { and, eq, notLike } from "drizzle-orm";
import { isEmail, normalizeEmail } from "../../shared/email";
import { normalizeJiraBaseUrl, providerLabels } from "../../shared/issues";
import type { Actor, Integration, IssueProvider } from "../../shared/types";
import { RequestError } from "../api/utils/errors";
import { recordAudit } from "../db/audit";
import { db } from "../db/connection";
import { integrations } from "../db/schema";
import { githubAccount } from "./github";
import { TrackerError } from "./http";
import { type JiraCredentials, jiraAccount, jiraSiteAllowed } from "./jira";
import {
  decryptSecret,
  encryptSecret,
  isEncrypted,
  randomSecret,
} from "./secrets";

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

/**
 * The webhook secret in clear, or null when it can't be decrypted because
 * `INTEGRATION_SECRET` changed. Connections made before webhook secrets were
 * encrypted keep a plain one until `encryptWebhookSecrets` has run.
 */
async function webhookSecretOf(row: Row): Promise<string | null> {
  if (!isEncrypted(row.webhookSecret)) return row.webhookSecret;
  try {
    return await decryptSecret(row.webhookSecret);
  } catch {
    return null;
  }
}

const keyChanged =
  "The integration key changed. Reconnect with a new token, then enter the new webhook secret in the tracker.";

async function toIntegration(row: Row): Promise<Integration> {
  const webhookSecret = await webhookSecretOf(row);
  return {
    provider: row.provider,
    baseUrl: row.baseUrl,
    email: row.email,
    account: row.account,
    timeZone: row.timeZone,
    webhookPath: `/api/webhooks/${row.provider}/${row.id}`,
    webhookSecret: webhookSecret ?? "",
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastError: webhookSecret === null ? keyChanged : row.lastError,
  };
}

async function toConnection(row: Row): Promise<Connection> {
  const webhookSecret = await webhookSecretOf(row);
  if (webhookSecret === null) throw new Error(keyChanged);
  return {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider,
    baseUrl: row.baseUrl,
    email: row.email,
    token: await decryptSecret(row.secret),
    timeZone: row.timeZone,
    webhookSecret,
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
  // A connection whose secrets can't be read can't check a signature either.
  return row ? toConnection(row).catch(() => null) : null;
}

export async function listIntegrations(orgId: string): Promise<Integration[]> {
  const rows = await db
    .select()
    .from(integrations)
    .where(eq(integrations.organizationId, orgId));
  return Promise.all(rows.map(toIntegration));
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
  /**
   * Empty keeps the stored token, e.g. to change only the time zone. A Jira
   * token is only kept for the same site and account: otherwise an admin
   * could send a colleague's stored token to another Jira site.
   */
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
  if (!validTimeZone(input.timeZone))
    throw new RequestError(400, "Choose a valid time zone.");
  let baseUrl: string | null = null;
  let email: string | null = null;
  if (provider === "jira") {
    baseUrl = normalizeJiraBaseUrl(input.baseUrl ?? null);
    email = normalizeEmail(input.email ?? "");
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
    if (!isEmail(email))
      throw new RequestError(400, "Enter the email of the Jira account.");
  }
  const keepsToken =
    existing !== null &&
    existing.baseUrl === baseUrl &&
    existing.email === email;
  // A stored token that can't be decrypted (the integration key changed)
  // has to be entered again.
  const token =
    input.token.trim() ||
    (existing && keepsToken
      ? await decryptSecret(existing.secret).catch(() => "")
      : "");
  if (!token)
    throw new RequestError(
      400,
      !existing
        ? "Enter an API token."
        : keepsToken
          ? "Enter the API token again."
          : "Enter the API token again when you change the Jira site or account.",
    );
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
        : `${providerLabels[provider]} could not be checked.`,
    );
  }
  const values = {
    baseUrl,
    email,
    account,
    secret: await encryptSecret(token),
    timeZone: input.timeZone,
    lastError: null,
    // Reconnecting after the integration key changed also replaces the
    // webhook secret, which can't be read any more.
    ...(existing && (await webhookSecretOf(existing)) === null
      ? { webhookSecret: await encryptSecret(randomSecret()) }
      : {}),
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
            webhookSecret: await encryptSecret(randomSecret()),
            ...values,
          })
          .returning();
    if (!row) throw new Error("Saving the integration returned no row.");
    await recordAudit(tx, orgId, actor, [
      {
        action: existing ? "integration.updated" : "integration.connected",
        entityType: "integration",
        entityId: row.id,
        summary: `${existing ? "Updated" : "Connected"} ${providerLabels[provider]} as ${account}`,
        changes: {
          after: { baseUrl, email, account, timeZone: input.timeZone },
        },
      },
    ]);
    return row;
  });
  return toIntegration(saved);
}

/**
 * Replaces the webhook secret, e.g. after it leaked. Deliveries signed with
 * the old one are refused until the tracker has the new one.
 */
export async function rotateWebhookSecret(
  orgId: string,
  actor: Actor,
  provider: IssueProvider,
): Promise<Integration> {
  const existing = await findRow(orgId, provider);
  if (!existing) throw new RequestError(404, "Not connected.");
  const webhookSecret = await encryptSecret(randomSecret());
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(integrations)
      .set({ webhookSecret })
      .where(eq(integrations.id, existing.id))
      .returning();
    if (!row) throw new Error("The integration disappeared.");
    await recordAudit(tx, orgId, actor, [
      {
        action: "integration.webhook_secret_rotated",
        entityType: "integration",
        entityId: existing.id,
        summary: `Replaced the ${providerLabels[provider]} webhook secret`,
        changes: null,
      },
    ]);
    return row;
  });
  return toIntegration(saved);
}

/** Encrypts webhook secrets stored in clear by earlier versions. */
export async function encryptWebhookSecrets(): Promise<number> {
  const rows = await db
    .select({ id: integrations.id, webhookSecret: integrations.webhookSecret })
    .from(integrations)
    .where(notLike(integrations.webhookSecret, "v1:%"));
  for (const row of rows)
    await db
      .update(integrations)
      .set({ webhookSecret: await encryptSecret(row.webhookSecret) })
      .where(
        and(
          eq(integrations.id, row.id),
          eq(integrations.webhookSecret, row.webhookSecret),
        ),
      );
  return rows.length;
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
        summary: `Disconnected ${providerLabels[provider]} (${existing.account})`,
        changes: null,
      },
    ]);
  });
}
