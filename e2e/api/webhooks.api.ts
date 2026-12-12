import { createHmac } from "node:crypto";
import { request } from "@playwright/test";
import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/**
 * Tracker webhooks need no session; deliveries are signed with the
 * connection's webhook secret. They don't call the tracker, so each test uses
 * its own repository or Jira project key to stay independent.
 */
const tracker = "http://127.0.0.1:24000";
const JIRA_SITE = "https://acme.atlassian.net";

test.beforeAll(async () => {
  const context = await request.newContext();
  expect((await context.post(`${tracker}/_reset`, { data: {} })).ok()).toBe(
    true,
  );
  await context.dispose();
});

type Hook = { webhookPath: string; webhookSecret: string };

async function connect(
  api: Clients,
  org: TestOrg,
  provider: "github" | "jira",
) {
  const { integration } = await expectJson(
    await api.owner.put(
      org.path(`/integrations/${provider}`),
      provider === "github"
        ? { token: "ghp_valid", timeZone: "UTC" }
        : {
            token: "jira-token",
            baseUrl: JIRA_SITE,
            email: "bot@example.com",
            timeZone: "UTC",
          },
    ),
  );
  return integration as Hook;
}

const sign = (secret: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** Posts a raw body the way GitHub (or Jira) delivers it. */
function deliver(
  api: Clients,
  path: string,
  body: string,
  headers: Record<string, string>,
) {
  return api.anonymous.fetch(path, {
    method: "POST",
    // A Buffer goes out as is; Playwright would quote a string that isn't JSON.
    data: Buffer.from(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function github(api: Clients, hook: Hook, payload: unknown, event = "issues") {
  const body = JSON.stringify(payload);
  return deliver(api, hook.webhookPath, body, {
    "x-github-event": event,
    "x-hub-signature-256": sign(hook.webhookSecret, body),
  });
}

function jira(api: Clients, hook: Hook, payload: unknown) {
  const body = JSON.stringify(payload);
  return deliver(api, hook.webhookPath, body, {
    "x-hub-signature": sign(hook.webhookSecret, body),
  });
}

function githubIssueEvent(
  repository: string,
  action: string,
  number: number,
  title: string,
  state: "open" | "closed" = "open",
) {
  return {
    action,
    issue: { number, title, state },
    repository: { full_name: repository },
  };
}

function jiraIssueEvent(
  webhookEvent: string,
  key: string,
  summary: string,
  status = "To Do",
  category = "new",
) {
  return {
    webhookEvent,
    issue: {
      key,
      fields: {
        summary,
        status: { name: status, statusCategory: { key: category } },
      },
    },
  };
}

/** A unique Jira project key, e.g. `WHABCDEF`. */
function jiraKey() {
  return `WH${Array.from({ length: 6 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26)),
  ).join("")}`;
}

async function createProject(
  api: Clients,
  org: TestOrg,
  issueSource: { provider: string; project: string; baseUrl: string | null },
  overrides: { autoImport?: boolean; archived?: boolean } = {},
) {
  const { project } = await expectJson(
    await api.owner.post(org.path("/projects"), {
      id: uid("project"),
      name: uid("Project"),
      client: "",
      description: "",
      archived: false,
      autoImport: false,
      logWork: false,
      issueSource,
      ...overrides,
    }),
  );
  return project as { id: string };
}

async function createTask(
  api: Clients,
  org: TestOrg,
  projectId: string,
  issue: string,
  name = "Placeholder",
) {
  const { task } = await expectJson(
    await api.owner.post(org.path(`/projects/${projectId}/tasks`), {
      id: uid("task"),
      name,
      done: false,
      issue,
    }),
  );
  return task as { id: string };
}

async function tasksOf(api: Clients, org: TestOrg, projectId: string) {
  const { tasks } = await expectJson(
    await api.owner.get(org.path("/projects")),
  );
  return (tasks as { projectId: string }[]).filter(
    (task) => task.projectId === projectId,
  );
}

async function taskById(api: Clients, org: TestOrg, id: string) {
  const { tasks } = await expectJson(
    await api.owner.get(org.path("/projects")),
  );
  return (tasks as { id: string }[]).find((task) => task.id === id);
}

test.describe("POST /api/webhooks/github/:id", { tag: "@api" }, () => {
  let org: TestOrg;
  let hook: Hook;
  let jiraHook: Hook;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "GitHub Webhooks Org");
    hook = await connect(api, org, "github");
    jiraHook = await connect(api, org, "jira");
  });

  const repo = () => `acme/${uid("repo")}`;

  test("answers a ping", async ({ api }) => {
    expect(
      await expectJson(await github(api, hook, { zen: "Hi" }, "ping")),
    ).toEqual({ ok: true });
  });

  test("ignores other events and unusable payloads", async ({ api }) => {
    const repository = repo();
    const project = await createProject(api, org, {
      provider: "github",
      project: repository,
      baseUrl: null,
    });
    const task = await createTask(api, org, project.id, `${repository}#1`);
    const edited = githubIssueEvent(repository, "edited", 1, "Changed");
    for (const [payload, event] of [
      [edited, "push"],
      [edited, "issue_comment"],
      [edited, ""],
      [{ ...edited, action: 1 }, "issues"],
      [{ ...edited, repository: {} }, "issues"],
      [{ ...edited, issue: { ...edited.issue, number: "1" } }, "issues"],
      [{ ...edited, issue: { number: 1, state: "open" } }, "issues"],
      [{ ...edited, issue: { number: 1, title: "Changed" } }, "issues"],
      [[], "issues"],
      [42, "issues"],
    ] as const)
      expect(await expectJson(await github(api, hook, payload, event))).toEqual(
        { ok: true, ignored: true },
      );
    // Without the event header the delivery is ignored too.
    const body = JSON.stringify(edited);
    expect(
      await expectJson(
        await deliver(api, hook.webhookPath, body, {
          "x-hub-signature-256": sign(hook.webhookSecret, body),
        }),
      ),
    ).toEqual({ ok: true, ignored: true });
    expect(await taskById(api, org, task.id)).toMatchObject({
      name: "Placeholder",
      issueStatus: "",
    });
  });

  test("updates every task linked to an edited, closed or reopened issue", async ({
    api,
  }) => {
    const repository = repo();
    const source = { provider: "github", project: repository, baseUrl: null };
    const first = await createProject(api, org, source);
    const second = await createProject(api, org, source);
    const a = await createTask(api, org, first.id, "#7");
    const b = await createTask(api, org, second.id, `${repository}#7`);
    const other = await createTask(api, org, first.id, "#8", "Other");

    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "edited", 7, "  Fix the pump  "),
        ),
      ),
    ).toEqual({ ok: true, updated: 2, created: 0 });
    for (const id of [a.id, b.id])
      expect(await taskById(api, org, id)).toMatchObject({
        name: "Fix the pump",
        done: false,
        issueStatus: "open",
      });

    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "closed", 7, "Fix the pump", "closed"),
        ),
      ),
    ).toEqual({ ok: true, updated: 2, created: 0 });
    expect(await taskById(api, org, a.id)).toMatchObject({
      done: true,
      issueStatus: "closed",
    });

    // Another event with the same state changes nothing.
    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "edited", 7, "Fix the pump", "closed"),
        ),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });

    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "reopened", 7, "Fix the pump"),
        ),
      ),
    ).toEqual({ ok: true, updated: 2, created: 0 });
    expect(await taskById(api, org, b.id)).toMatchObject({
      done: false,
      issueStatus: "open",
    });
    expect(await taskById(api, org, other.id)).toMatchObject({
      name: "Other",
      done: false,
      issueStatus: "",
    });
  });

  test("marks tasks of deleted issues done", async ({ api }) => {
    const repository = repo();
    const project = await createProject(api, org, {
      provider: "github",
      project: repository,
      baseUrl: null,
    });
    const task = await createTask(api, org, project.id, "#3", "Doomed");
    expect(
      await expectJson(
        await github(api, hook, githubIssueEvent(repository, "deleted", 3, "")),
      ),
    ).toEqual({ ok: true, updated: 1, created: 0 });
    // An empty title keeps the task's name.
    expect(await taskById(api, org, task.id)).toMatchObject({
      name: "Doomed",
      done: true,
      issueStatus: "deleted",
    });
  });

  test("imports opened issues into projects that import automatically", async ({
    api,
  }) => {
    const repository = repo();
    const source = { provider: "github", project: repository, baseUrl: null };
    const auto = await createProject(api, org, source, { autoImport: true });
    const manual = await createProject(api, org, source);
    const archived = await createProject(api, org, source, {
      autoImport: true,
      archived: true,
    });
    const otherRepo = await createProject(
      api,
      org,
      { provider: "github", project: repo(), baseUrl: null },
      { autoImport: true },
    );
    const opened = githubIssueEvent(repository, "opened", 12, "New leak");
    expect(await expectJson(await github(api, hook, opened))).toEqual({
      ok: true,
      updated: 0,
      created: 1,
    });
    expect(await tasksOf(api, org, auto.id)).toEqual([
      {
        id: expect.stringMatching(/^project-task-/),
        projectId: auto.id,
        name: "New leak",
        done: false,
        issue: {
          provider: "github",
          key: `${repository}#12`,
          url: `https://github.com/${repository}/issues/12`,
        },
        issueStatus: "open",
      },
    ]);
    for (const project of [manual, archived, otherRepo])
      expect(await tasksOf(api, org, project.id)).toEqual([]);

    // The same delivery again is ignored, and another one for the issue
    // doesn't import it twice.
    expect(await expectJson(await github(api, hook, opened))).toEqual({
      ok: true,
      ignored: true,
    });
    expect(
      await expectJson(
        await github(api, hook, { ...opened, sender: { login: "retry" } }),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    // Issues opened as closed aren't imported.
    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "opened", 13, "Done already", "closed"),
        ),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    // Only "opened" imports.
    expect(
      await expectJson(
        await github(
          api,
          hook,
          githubIssueEvent(repository, "edited", 14, "x"),
        ),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    expect(await tasksOf(api, org, auto.id)).toHaveLength(1);
  });

  // Regression: a signed `null` body used to crash the handler with a 500.
  test("ignores a signed null payload", async ({ api }) => {
    expect(await expectJson(await github(api, hook, null))).toEqual({
      ok: true,
      ignored: true,
    });
  });

  test("only touches the connection's organization", async ({ api }) => {
    const repository = repo();
    const other = await createOrg(api, "Other GitHub Webhooks Org");
    const project = await createProject(
      api,
      other,
      { provider: "github", project: repository, baseUrl: null },
      { autoImport: true },
    );
    const task = await createTask(api, other, project.id, "#1", "Theirs");
    expect(
      await expectJson(
        await github(api, hook, githubIssueEvent(repository, "opened", 1, "x")),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    expect(await tasksOf(api, other, project.id)).toEqual([
      expect.objectContaining({ id: task.id, name: "Theirs" }),
    ]);
  });

  test("refuses deliveries without a valid signature", async ({ api }) => {
    const repository = repo();
    const project = await createProject(api, org, {
      provider: "github",
      project: repository,
      baseUrl: null,
    });
    const task = await createTask(api, org, project.id, "#1");
    const body = JSON.stringify(
      githubIssueEvent(repository, "edited", 1, "Forged"),
    );
    const good = sign(hook.webhookSecret, body);
    for (const signature of [
      undefined,
      "",
      good.slice(7),
      good.replace("sha256=", "sha1="),
      "sha256=zz",
      `${good}00`,
      sign("wrong-secret", body),
      sign(jiraHook.webhookSecret, body),
      sign(hook.webhookSecret, `${body} `),
    ])
      await expectError(
        await deliver(api, hook.webhookPath, body, {
          "x-github-event": "issues",
          ...(signature === undefined
            ? {}
            : { "x-hub-signature-256": signature }),
        }),
        403,
        "Invalid signature.",
      );
    // Jira's header doesn't count for GitHub.
    await expectError(
      await deliver(api, hook.webhookPath, body, {
        "x-github-event": "issues",
        "x-hub-signature": good,
      }),
      403,
      "Invalid signature.",
    );
    // Uppercase hex is accepted.
    expect(
      await expectJson(
        await deliver(api, hook.webhookPath, body, {
          "x-github-event": "issues",
          "x-hub-signature-256": `sha256=${good.slice(7).toUpperCase()}`,
        }),
      ),
    ).toEqual({ ok: true, updated: 1, created: 0 });
    expect(await taskById(api, org, task.id)).toMatchObject({ name: "Forged" });
  });

  test("refuses unknown connections like bad signatures", async ({ api }) => {
    const body = JSON.stringify({ zen: "Hi" });
    for (const [path, secret] of [
      ["/api/webhooks/github/integration-unknown", hook.webhookSecret],
      // A Jira connection isn't a GitHub one.
      [
        jiraHook.webhookPath.replace("/jira/", "/github/"),
        jiraHook.webhookSecret,
      ],
    ] as const)
      await expectError(
        await deliver(api, path, body, {
          "x-github-event": "ping",
          "x-hub-signature-256": sign(secret, body),
        }),
        403,
        "Invalid signature.",
      );
  });

  test("stops accepting deliveries once disconnected", async ({ api }) => {
    const fresh = await createOrg(api, "Disconnected Webhooks Org");
    const old = await connect(api, fresh, "github");
    expect(await expectJson(await github(api, old, {}, "ping"))).toEqual({
      ok: true,
    });
    await expectJson(
      await api.owner.delete(fresh.path("/integrations/github")),
    );
    await expectError(
      await github(api, old, {}, "ping"),
      403,
      "Invalid signature.",
    );
  });

  test("refuses signed bodies that aren't JSON", async ({ api }) => {
    for (const body of ["{not json", "", "undefined"])
      await expectError(
        await deliver(api, hook.webhookPath, body, {
          "x-github-event": "issues",
          "x-hub-signature-256": sign(hook.webhookSecret, body),
        }),
        400,
        "Invalid JSON.",
      );
  });

  test("refuses bodies over 1,000,000 characters", async ({ api }) => {
    const body = JSON.stringify({ padding: "x".repeat(1_000_000) });
    for (const path of [
      hook.webhookPath,
      "/api/webhooks/github/integration-unknown",
    ])
      await expectError(
        await deliver(api, path, body, {
          "x-github-event": "issues",
          "x-hub-signature-256": sign(hook.webhookSecret, body),
        }),
        413,
        "Payload too large.",
      );
    // Exactly the limit is fine.
    const limit = JSON.stringify({ zen: "x".repeat(1_000_000 - 10) });
    expect(limit).toHaveLength(1_000_000);
    expect(
      await expectJson(await github(api, hook, JSON.parse(limit), "ping")),
    ).toEqual({ ok: true });
  });

  test("applies a delivery once and refuses replays", async ({ api }) => {
    const repository = repo();
    const project = await createProject(api, org, {
      provider: "github",
      project: repository,
      baseUrl: null,
    });
    const task = await createTask(api, org, project.id, `${repository}#3`);
    const closed = githubIssueEvent(repository, "closed", 3, "Pump", "closed");
    const reopened = githubIssueEvent(repository, "reopened", 3, "Pump");
    expect(await expectJson(await github(api, hook, closed))).toEqual({
      ok: true,
      updated: 1,
      created: 0,
    });
    expect(await expectJson(await github(api, hook, reopened))).toEqual({
      ok: true,
      updated: 1,
      created: 0,
    });
    // Replaying the captured "closed" delivery must not close it again.
    expect(await expectJson(await github(api, hook, closed))).toEqual({
      ok: true,
      ignored: true,
    });
    expect(await taskById(api, org, task.id)).toMatchObject({ done: false });
  });

  test("refuses comment payloads relabelled as issue events and stale events", async ({
    api,
  }) => {
    const repository = repo();
    const project = await createProject(api, org, {
      provider: "github",
      project: repository,
      baseUrl: null,
    });
    const task = await createTask(api, org, project.id, `${repository}#4`);
    const deleted = githubIssueEvent(repository, "deleted", 4, "Pump");
    // An issue_comment "deleted" delivery sent with an "issues" event header.
    expect(
      await expectJson(
        await github(api, hook, { ...deleted, comment: { id: 1 } }),
      ),
    ).toEqual({ ok: true, ignored: true });
    const old = githubIssueEvent(repository, "closed", 4, "Pump", "closed");
    expect(
      await expectJson(
        await github(api, hook, {
          ...old,
          issue: { ...old.issue, updated_at: "2020-01-01T00:00:00Z" },
        }),
      ),
    ).toEqual({ ok: true, ignored: true });
    expect(await taskById(api, org, task.id)).toMatchObject({
      done: false,
      issueStatus: "",
    });
  });
});

test.describe("POST /api/webhooks/jira/:id", { tag: "@api" }, () => {
  let org: TestOrg;
  let hook: Hook;
  let githubHook: Hook;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Jira Webhooks Org");
    hook = await connect(api, org, "jira");
    githubHook = await connect(api, org, "github");
  });

  const source = (project: string, baseUrl = JIRA_SITE) => ({
    provider: "jira",
    project,
    baseUrl,
  });

  test("imports created issues into projects on the connected site", async ({
    api,
  }) => {
    const key = jiraKey();
    const auto = await createProject(api, org, source(key), {
      autoImport: true,
    });
    const otherSite = await createProject(
      api,
      org,
      source(key, "https://other.atlassian.net"),
      { autoImport: true },
    );
    const manual = await createProject(api, org, source(key));
    const created = jiraIssueEvent(
      "jira:issue_created",
      `${key}-5`,
      "Fix door",
    );
    expect(await expectJson(await jira(api, hook, created))).toEqual({
      ok: true,
      updated: 0,
      created: 1,
    });
    expect(await tasksOf(api, org, auto.id)).toEqual([
      {
        id: expect.stringMatching(/^project-task-/),
        projectId: auto.id,
        name: "Fix door",
        done: false,
        issue: {
          provider: "jira",
          key: `${key}-5`,
          url: `${JIRA_SITE}/browse/${key}-5`,
        },
        issueStatus: "To Do",
      },
    ]);
    for (const project of [otherSite, manual])
      expect(await tasksOf(api, org, project.id)).toEqual([]);
    // The same delivery again is ignored, and another one for the issue
    // doesn't import it twice.
    expect(await expectJson(await jira(api, hook, created))).toEqual({
      ok: true,
      ignored: true,
    });
    expect(
      await expectJson(
        await jira(api, hook, { ...created, timestamp: Date.now() }),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    // Issues created as done aren't imported.
    expect(
      await expectJson(
        await jira(
          api,
          hook,
          jiraIssueEvent(
            "jira:issue_created",
            `${key}-6`,
            "Old",
            "Done",
            "done",
          ),
        ),
      ),
    ).toEqual({ ok: true, updated: 0, created: 0 });
    expect(await tasksOf(api, org, auto.id)).toHaveLength(1);
  });

  test("updates linked tasks and marks deleted issues done", async ({
    api,
  }) => {
    const key = jiraKey();
    const project = await createProject(api, org, source(key));
    const task = await createTask(api, org, project.id, "3");
    const elsewhere = await createTask(
      api,
      org,
      (
        await createProject(
          api,
          org,
          source(key, "https://other.atlassian.net"),
        )
      ).id,
      "3",
      "Elsewhere",
    );

    expect(
      await expectJson(
        await jira(
          api,
          hook,
          jiraIssueEvent(
            "jira:issue_updated",
            `${key}-3`,
            "Paint door",
            "In Progress",
            "indeterminate",
          ),
        ),
      ),
    ).toEqual({ ok: true, updated: 1, created: 0 });
    expect(await taskById(api, org, task.id)).toMatchObject({
      name: "Paint door",
      done: false,
      issueStatus: "In Progress",
    });

    expect(
      await expectJson(
        await jira(
          api,
          hook,
          jiraIssueEvent(
            "jira:issue_updated",
            `${key}-3`,
            "Paint door",
            "Done",
            "done",
          ),
        ),
      ),
    ).toEqual({ ok: true, updated: 1, created: 0 });
    expect(await taskById(api, org, task.id)).toMatchObject({
      done: true,
      issueStatus: "Done",
    });

    expect(
      await expectJson(
        await jira(
          api,
          hook,
          jiraIssueEvent("jira:issue_deleted", `${key}-3`, "Paint door"),
        ),
      ),
    ).toEqual({ ok: true, updated: 1, created: 0 });
    expect(await taskById(api, org, task.id)).toMatchObject({
      name: "Paint door",
      done: true,
      issueStatus: "deleted",
    });
    // The task on another Jira site is a different issue.
    expect(await taskById(api, org, elsewhere.id)).toMatchObject({
      name: "Elsewhere",
      done: false,
      issueStatus: "",
    });
  });

  test("ignores deliveries that aren't about a usable issue", async ({
    api,
  }) => {
    const key = jiraKey();
    const project = await createProject(api, org, source(key), {
      autoImport: true,
    });
    const valid = jiraIssueEvent("jira:issue_created", `${key}-1`, "x");
    for (const payload of [
      { ...valid, webhookEvent: undefined },
      { ...valid, webhookEvent: 5 },
      { ...valid, issue: undefined },
      { ...valid, issue: { ...valid.issue, key: `${key.toLowerCase()}-1` } },
      { ...valid, issue: { ...valid.issue, key: key } },
      { ...valid, issue: { ...valid.issue, key: 1 } },
      { ...valid, issue: { key: `${key}-1` } },
      { ...valid, issue: { key: `${key}-1`, fields: { summary: 7 } } },
      [],
      "text",
    ])
      expect(await expectJson(await jira(api, hook, payload))).toEqual({
        ok: true,
        ignored: true,
      });
    expect(await tasksOf(api, org, project.id)).toEqual([]);
  });

  // Regression: a signed `null` body used to crash the handler with a 500.
  test("ignores a signed null payload", async ({ api }) => {
    expect(await expectJson(await jira(api, hook, null))).toEqual({
      ok: true,
      ignored: true,
    });
  });

  test("refuses deliveries without a valid signature", async ({ api }) => {
    const body = JSON.stringify(
      jiraIssueEvent("jira:issue_updated", `${jiraKey()}-1`, "x"),
    );
    const good = sign(hook.webhookSecret, body);
    const attempts: Record<string, string>[] = [
      {},
      { "x-hub-signature": "" },
      { "x-hub-signature": good.slice(7) },
      { "x-hub-signature": "sha256=123" },
      { "x-hub-signature": sign("wrong-secret", body) },
      { "x-hub-signature": sign(githubHook.webhookSecret, body) },
      // GitHub's header doesn't count for Jira.
      { "x-hub-signature-256": good },
    ];
    for (const headers of attempts)
      await expectError(
        await deliver(api, hook.webhookPath, body, headers),
        403,
        "Invalid signature.",
      );
  });

  test("refuses unknown connections like bad signatures", async ({ api }) => {
    const body = JSON.stringify({});
    for (const [path, secret] of [
      ["/api/webhooks/jira/integration-unknown", hook.webhookSecret],
      [
        githubHook.webhookPath.replace("/github/", "/jira/"),
        githubHook.webhookSecret,
      ],
    ] as const)
      await expectError(
        await deliver(api, path, body, {
          "x-hub-signature": sign(secret, body),
        }),
        403,
        "Invalid signature.",
      );
  });

  test("refuses signed bodies that aren't JSON", async ({ api }) => {
    const body = "<xml/>";
    await expectError(
      await deliver(api, hook.webhookPath, body, {
        "x-hub-signature": sign(hook.webhookSecret, body),
      }),
      400,
      "Invalid JSON.",
    );
  });

  test("refuses bodies over 1,000,000 characters", async ({ api }) => {
    const body = "x".repeat(1_000_001);
    await expectError(
      await deliver(api, hook.webhookPath, body, {
        "x-hub-signature": sign(hook.webhookSecret, body),
      }),
      413,
      "Payload too large.",
    );
  });
});
