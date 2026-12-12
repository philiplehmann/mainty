import { Elysia } from "elysia";
import type { IssueProvider } from "../../../../shared/types";
import { connectionById } from "../../../integrations/connections";
import { githubWebhookIssue } from "../../../integrations/github";
import { jiraWebhookIssue } from "../../../integrations/jira";
import { validSignature } from "../../../integrations/secrets";
import { applyIssueEvent } from "../../../integrations/sync";
import { RequestError } from "../../utils/errors";
import { applyOnce } from "./deliveries";

const MAX_BODY = 1_000_000;

/** The body as text, refusing more than `MAX_BODY` bytes. */
async function readBody(request: Request): Promise<string> {
  const tooLarge = new RequestError(413, "Payload too large.");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
    throw tooLarge;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY) throw tooLarge;
  return new TextDecoder().decode(bytes);
}

async function verified(
  provider: IssueProvider,
  id: string,
  request: Request,
  signatureHeader: string,
) {
  const body = await readBody(request);
  const connection = await connectionById(id, provider);
  // Unknown connections and bad signatures look the same to the sender.
  if (
    !connection ||
    !(await validSignature(
      connection.webhookSecret,
      body,
      request.headers.get(signatureHeader),
    ))
  )
    throw new RequestError(403, "Invalid signature.");
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new RequestError(400, "Invalid JSON.");
  }
  return { connection, body, payload };
}

/** When the payload says it was sent, in milliseconds, if it says so. */
function timeOf(value: unknown): number | null {
  const time =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Date.parse(value)
        : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/**
 * Tracker webhooks. GitHub signs deliveries in `X-Hub-Signature-256`, Jira in
 * `X-Hub-Signature`, both as `sha256=<hex HMAC of the body>` with the
 * connection's webhook secret. Deliveries need no session.
 */
export const webhooks = new Elysia({ prefix: "/api/webhooks" })
  .post(
    "/github/:id",
    async ({ params, request }) => {
      const { connection, body, payload } = await verified(
        "github",
        params.id,
        request,
        "x-hub-signature-256",
      );
      // The event header isn't signed: only a payload without a comment can
      // be an issue event, so a comment delivery can't pass as one.
      const event = request.headers.get("x-github-event");
      if (event === "ping") return { ok: true };
      const issue =
        event === "issues" &&
        !(payload && typeof payload === "object" && "comment" in payload)
          ? githubWebhookIssue(payload)
          : null;
      if (!issue) return { ok: true, ignored: true };
      // A deleted issue can't come back, so only other events go stale.
      const sentAt =
        issue.action === "deleted"
          ? null
          : timeOf(
              (payload as { issue?: { updated_at?: unknown } }).issue
                ?.updated_at,
            );
      return {
        ok: true,
        ...(await applyOnce(connection.id, body, sentAt, () =>
          applyIssueEvent(
            connection,
            issue.key,
            issue.action === "opened",
            issue.details,
          ),
        )),
      };
    },
    { parse: "none" },
  )
  .post(
    "/jira/:id",
    async ({ params, request }) => {
      const { connection, body, payload } = await verified(
        "jira",
        params.id,
        request,
        "x-hub-signature",
      );
      const issue = jiraWebhookIssue(payload);
      if (!issue) return { ok: true, ignored: true };
      return {
        ok: true,
        ...(await applyOnce(
          connection.id,
          body,
          timeOf((payload as { timestamp?: unknown }).timestamp),
          () =>
            applyIssueEvent(
              connection,
              issue.key,
              issue.event === "jira:issue_created",
              issue.details,
            ),
        )),
      };
    },
    { parse: "none" },
  );
