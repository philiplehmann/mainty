import { Elysia } from "elysia";
import type { IssueProvider } from "../../../../shared/types";
import { connectionById } from "../../../integrations/connections";
import { githubWebhookIssue } from "../../../integrations/github";
import { jiraWebhookIssue } from "../../../integrations/jira";
import { validSignature } from "../../../integrations/secrets";
import { applyIssueEvent } from "../../../integrations/sync";
import { RequestError } from "../../utils/errors";

const MAX_BODY = 1_000_000;

async function verified(
  provider: IssueProvider,
  id: string,
  request: Request,
  signatureHeader: string,
) {
  const body = await request.text();
  if (body.length > MAX_BODY) throw new RequestError(413, "Payload too large.");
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
  return { connection, payload };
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
      const { connection, payload } = await verified(
        "github",
        params.id,
        request,
        "x-hub-signature-256",
      );
      const event = request.headers.get("x-github-event");
      if (event === "ping") return { ok: true };
      const issue = event === "issues" ? githubWebhookIssue(payload) : null;
      if (!issue) return { ok: true, ignored: true };
      return {
        ok: true,
        ...(await applyIssueEvent(
          connection,
          issue.key,
          issue.action === "opened",
          issue.details,
        )),
      };
    },
    { parse: "none" },
  )
  .post(
    "/jira/:id",
    async ({ params, request }) => {
      const { connection, payload } = await verified(
        "jira",
        params.id,
        request,
        "x-hub-signature",
      );
      const issue = jiraWebhookIssue(payload);
      if (!issue) return { ok: true, ignored: true };
      return {
        ok: true,
        ...(await applyIssueEvent(
          connection,
          issue.key,
          issue.event === "jira:issue_created",
          issue.details,
        )),
      };
    },
    { parse: "none" },
  );
