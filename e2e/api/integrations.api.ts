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
 * The fake GitHub and Jira (e2e/tracker-mock.ts). It accepts the GitHub token
 * `ghp_valid` and the Jira account `bot@example.com` / `jira-token` on
 * `https://acme.atlassian.net`. GitHub `acme/pumps` has the open issues #1 and
 * #2, the pull request #3 and the closed issue #4; Jira has OPS-7 (In
 * Progress), OPS-8 (To Do) and OPS-9 (Done). These tests only read it.
 */
const tracker = "http://127.0.0.1:24000";
const JIRA_SITE = "https://acme.atlassian.net";
const github = { token: "ghp_valid", timeZone: "Europe/Berlin" };
const jira = {
  token: "jira-token",
  baseUrl: JIRA_SITE,
  email: "bot@example.com",
  timeZone: "Europe/Berlin",
};

test.beforeAll(async () => {
  const context = await request.newContext();
  expect((await context.post(`${tracker}/_reset`, { data: {} })).ok()).toBe(
    true,
  );
  await context.dispose();
});

async function connect(
  api: Clients,
  org: TestOrg,
  provider: "github" | "jira",
) {
  const { integration } = await expectJson(
    await api.owner.put(
      org.path(`/integrations/${provider}`),
      provider === "github" ? github : jira,
    ),
  );
  return integration;
}

async function integrationOf(
  api: Clients,
  org: TestOrg,
  provider: "github" | "jira",
) {
  const { integrations } = await expectJson(
    await api.owner.get(org.path("/integrations")),
  );
  return integrations.find(
    (candidate: { provider: string }) => candidate.provider === provider,
  );
}

type Source = {
  provider: "github" | "jira";
  project: string;
  baseUrl: string | null;
};

async function createProject(
  api: Clients,
  org: TestOrg,
  overrides: Partial<{
    issueSource: Source | null;
    autoImport: boolean;
    archived: boolean;
  }> = {},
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
      issueSource: null,
      ...overrides,
    }),
  );
  return project as { id: string; name: string };
}

const githubSource = (project = "acme/pumps"): Source => ({
  provider: "github",
  project,
  baseUrl: null,
});
const jiraSource = (baseUrl = JIRA_SITE): Source => ({
  provider: "jira",
  project: "OPS",
  baseUrl,
});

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

const githubLink = (number: number) => ({
  provider: "github",
  key: `acme/pumps#${number}`,
  url: `https://github.com/acme/pumps/issues/${number}`,
});
const jiraLink = (key: string, site = JIRA_SITE) => ({
  provider: "jira",
  key,
  url: `${site}/browse/${key}`,
});

const adminOnly = (action: string) =>
  `Only organization administrators may ${action}.`;

test.describe("GET /integrations", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Integrations List Org");
  });

  test("is empty without connections", async ({ api }) => {
    const empty = await createOrg(api, "No Integrations Org");
    expect(
      await expectJson(await api.admin.get(empty.path("/integrations"))),
    ).toEqual({ integrations: [] });
  });

  test("shows connections with their webhook but never the token", async ({
    api,
  }) => {
    await connect(api, org, "github");
    await connect(api, org, "jira");
    for (const client of [api.owner, api.admin]) {
      const { integrations } = await expectJson(
        await client.get(org.path("/integrations")),
      );
      expect(integrations).toHaveLength(2);
      const byProvider = Object.fromEntries(
        integrations.map((entry: { provider: string }) => [
          entry.provider,
          entry,
        ]),
      );
      expect(byProvider.github).toEqual({
        provider: "github",
        baseUrl: null,
        email: null,
        account: "mock-bot",
        timeZone: "Europe/Berlin",
        webhookPath: expect.stringMatching(
          /^\/api\/webhooks\/github\/integration-[0-9a-f-]{36}$/,
        ),
        webhookSecret: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
        lastSyncAt: null,
        lastError: null,
      });
      expect(byProvider.jira).toEqual({
        provider: "jira",
        baseUrl: JIRA_SITE,
        email: "bot@example.com",
        account: "Mock Jira",
        timeZone: "Europe/Berlin",
        webhookPath: expect.stringMatching(
          /^\/api\/webhooks\/jira\/integration-[0-9a-f-]{36}$/,
        ),
        webhookSecret: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/),
        lastSyncAt: null,
        lastError: null,
      });
      const text = JSON.stringify(integrations);
      expect(text).not.toContain("ghp_valid");
      expect(text).not.toContain("jira-token");
    }
  });

  test("needs a session", async ({ api }) => {
    await expectError(
      await api.anonymous.get(org.path("/integrations")),
      401,
      "Sign in to use the planner.",
    );
  });

  test("is 404 for non-members", async ({ api }) => {
    await expectError(
      await api.outsider.get(org.path("/integrations")),
      404,
      "Organization not found.",
    );
  });

  test("is for administrators only", async ({ api }) => {
    await expectError(
      await api.member.get(org.path("/integrations")),
      403,
      adminOnly("manage integrations"),
    );
  });
});

test.describe("PUT /integrations/:provider", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Integrations Connect Org");
  });

  test("connects GitHub after checking the token", async ({ api }) => {
    const fresh = await createOrg(api, "GitHub Connect Org");
    const body = await expectJson(
      await api.admin.put(fresh.path("/integrations/github"), {
        token: "  ghp_valid  ",
        // GitHub ignores the Jira fields.
        baseUrl: "https://ignored.example",
        email: "ignored@example.com",
        timeZone: "America/New_York",
      }),
    );
    expect(body).toEqual({
      integration: {
        provider: "github",
        baseUrl: null,
        email: null,
        account: "mock-bot",
        timeZone: "America/New_York",
        webhookPath: expect.stringMatching(/^\/api\/webhooks\/github\//),
        webhookSecret: expect.any(String),
        lastSyncAt: null,
        lastError: null,
      },
    });
    expect(await integrationOf(api, fresh, "github")).toEqual(body.integration);
  });

  test("reconnecting with an empty token keeps the token and the webhook", async ({
    api,
  }) => {
    const fresh = await createOrg(api, "GitHub Reconnect Org");
    const first = await connect(api, fresh, "github");
    const { integration } = await expectJson(
      await api.owner.put(fresh.path("/integrations/github"), {
        token: "   ",
        timeZone: "Asia/Tokyo",
      }),
    );
    expect(integration).toEqual({ ...first, timeZone: "Asia/Tokyo" });
    expect(await integrationOf(api, fresh, "github")).toEqual(integration);
    // A new token is checked again, and a bad one leaves the connection as it was.
    await expectError(
      await api.owner.put(fresh.path("/integrations/github"), {
        token: "ghp_revoked",
        timeZone: "UTC",
      }),
      400,
      "GitHub rejected the credentials.",
    );
    expect(await integrationOf(api, fresh, "github")).toEqual(integration);
  });

  test("keeps a Jira token only for the same site and account", async ({
    api,
  }) => {
    const fresh = await createOrg(api, "Jira Reconnect Org");
    const first = await connect(api, fresh, "jira");
    // Same site and account (as typed differently): the token is kept.
    const { integration } = await expectJson(
      await api.owner.put(fresh.path("/integrations/jira"), {
        ...jira,
        token: "",
        baseUrl: "https://ACME.atlassian.net/",
        email: "BOT@example.com",
        timeZone: "UTC",
      }),
    );
    expect(integration).toEqual({ ...first, timeZone: "UTC" });
    // Another site or account must not receive the stored token.
    for (const change of [
      { baseUrl: "https://other.atlassian.net" },
      { email: "someone@example.com" },
    ])
      await expectError(
        await api.owner.put(fresh.path("/integrations/jira"), {
          ...jira,
          ...change,
          token: "",
        }),
        400,
        "Enter the API token again when you change the Jira site or account.",
      );
    expect(await integrationOf(api, fresh, "jira")).toEqual(integration);
  });

  test("connects Jira with the site and email normalized", async ({ api }) => {
    const fresh = await createOrg(api, "Jira Connect Org");
    const { integration } = await expectJson(
      await api.owner.put(fresh.path("/integrations/jira"), {
        token: "jira-token",
        baseUrl: " https://ACME.atlassian.net/ ",
        email: " Bot@Example.com ",
        timeZone: "UTC",
      }),
    );
    expect(integration).toEqual({
      provider: "jira",
      baseUrl: JIRA_SITE,
      email: "bot@example.com",
      account: "Mock Jira",
      timeZone: "UTC",
      webhookPath: expect.stringMatching(/^\/api\/webhooks\/jira\//),
      webhookSecret: expect.any(String),
      lastSyncAt: null,
      lastError: null,
    });
    expect(await integrationOf(api, fresh, "jira")).toEqual(integration);
  });

  test("refuses a token the tracker rejects", async ({ api }) => {
    await expectError(
      await api.owner.put(org.path("/integrations/github"), {
        token: "ghp_wrong",
        timeZone: "UTC",
      }),
      400,
      "GitHub rejected the credentials.",
    );
    await expectError(
      await api.owner.put(org.path("/integrations/jira"), {
        ...jira,
        token: "wrong-token",
      }),
      400,
      "Jira rejected the credentials.",
    );
    expect(
      await expectJson(await api.owner.get(org.path("/integrations"))),
    ).toEqual({ integrations: [] });
  });

  test("needs a token", async ({ api }) => {
    for (const token of ["", "   "])
      await expectError(
        await api.owner.put(org.path("/integrations/github"), {
          token,
          timeZone: "UTC",
        }),
        400,
        "Enter an API token.",
      );
  });

  test("needs a valid time zone", async ({ api }) => {
    await expectError(
      await api.owner.put(org.path("/integrations/github"), {
        token: "ghp_valid",
        timeZone: "Mars/Olympus_Mons",
      }),
      400,
      "Choose a valid time zone.",
    );
  });

  test("only calls Jira Cloud sites", async ({ api }) => {
    for (const baseUrl of [
      null,
      "",
      "acme.atlassian.net",
      "http://acme.atlassian.net",
      "https://jira.example.com",
      "https://acme.atlassian.net.evil.example",
      "https://acme.atlassian.net/jira",
      "https://user@acme.atlassian.net",
    ])
      await expectError(
        await api.owner.put(org.path("/integrations/jira"), {
          ...jira,
          baseUrl,
        }),
        400,
        "Enter your Jira Cloud site as https://your-site.atlassian.net.",
      );
    const { baseUrl: _, ...withoutSite } = jira;
    await expectError(
      await api.owner.put(org.path("/integrations/jira"), withoutSite),
      400,
      "Enter your Jira Cloud site as https://your-site.atlassian.net.",
    );
  });

  test("needs the Jira account's email", async ({ api }) => {
    const { email: _, ...withoutEmail } = jira;
    for (const body of [
      withoutEmail,
      { ...jira, email: null },
      { ...jira, email: "" },
      { ...jira, email: "bot" },
      { ...jira, email: "bot@example" },
      { ...jira, email: "b ot@example.com" },
    ])
      await expectError(
        await api.owner.put(org.path("/integrations/jira"), body),
        400,
        "Enter the email of the Jira account.",
      );
  });

  test("reports a Jira site the tracker doesn't know", async ({ api }) => {
    // The fake Jira only knows acme.atlassian.net and answers 404 for others.
    await expectError(
      await api.owner.put(org.path("/integrations/jira"), {
        ...jira,
        baseUrl: "https://unknown.atlassian.net",
      }),
      400,
      "Jira doesn't know this item.",
    );
  });

  test("validates the provider and the body", async ({ api }) => {
    await expectError(
      await api.owner.put(org.path("/integrations/gitlab"), github),
      422,
    );
    for (const body of [
      {},
      { timeZone: "UTC" },
      { token: "ghp_valid" },
      { token: 42, timeZone: "UTC" },
      { token: "x".repeat(501), timeZone: "UTC" },
      { token: "ghp_valid", timeZone: "" },
      { token: "ghp_valid", timeZone: "x".repeat(65) },
      { token: "ghp_valid", timeZone: 1 },
      { ...jira, baseUrl: `https://${"a".repeat(190)}.atlassian.net` },
      { ...jira, baseUrl: 5 },
      { ...jira, email: `${"a".repeat(243)}@example.com` },
      { ...jira, email: false },
    ])
      await expectError(
        await api.owner.put(org.path("/integrations/jira"), body),
        422,
      );
    expect(
      await expectJson(await api.owner.get(org.path("/integrations"))),
    ).toEqual({ integrations: [] });
  });

  test("needs a session", async ({ api }) => {
    await expectError(
      await api.anonymous.put(org.path("/integrations/github"), github),
      401,
      "Sign in to use the planner.",
    );
  });

  test("is 404 for non-members", async ({ api }) => {
    await expectError(
      await api.outsider.put(org.path("/integrations/github"), github),
      404,
      "Organization not found.",
    );
  });

  test("is for administrators only", async ({ api }) => {
    await expectError(
      await api.member.put(org.path("/integrations/github"), github),
      403,
      adminOnly("manage integrations"),
    );
    expect(await integrationOf(api, org, "github")).toBeUndefined();
  });
});

test.describe("DELETE /integrations/:provider", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Integrations Delete Org");
  });

  test("disconnects one tracker and keeps the other", async ({ api }) => {
    await connect(api, org, "github");
    const jiraConnection = await connect(api, org, "jira");
    expect(
      await expectJson(
        await api.admin.delete(org.path("/integrations/github")),
      ),
    ).toEqual({ deleted: true });
    expect(
      await expectJson(await api.owner.get(org.path("/integrations"))),
    ).toEqual({ integrations: [jiraConnection] });
    await expectError(
      await api.owner.delete(org.path("/integrations/github")),
      404,
      "Not connected.",
    );
    expect(
      await expectJson(await api.owner.delete(org.path("/integrations/jira"))),
    ).toEqual({ deleted: true });
    expect(
      await expectJson(await api.owner.get(org.path("/integrations"))),
    ).toEqual({ integrations: [] });
  });

  test("is 404 when not connected", async ({ api }) => {
    const empty = await createOrg(api, "Nothing Connected Org");
    for (const provider of ["github", "jira"])
      await expectError(
        await api.owner.delete(empty.path(`/integrations/${provider}`)),
        404,
        "Not connected.",
      );
  });

  test("validates the provider", async ({ api }) => {
    await expectError(
      await api.owner.delete(org.path("/integrations/gitlab")),
      422,
    );
  });

  test("checks access before deleting", async ({ api }) => {
    const connected = await createOrg(api, "Keep Connection Org");
    const integration = await connect(api, connected, "github");
    await expectError(
      await api.anonymous.delete(connected.path("/integrations/github")),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.delete(connected.path("/integrations/github")),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.delete(connected.path("/integrations/github")),
      403,
      adminOnly("manage integrations"),
    );
    expect(await integrationOf(api, connected, "github")).toEqual(integration);
  });
});

test.describe("POST /integrations/:provider/webhook-secret", {
  tag: "@api",
}, () => {
  test("replaces the webhook secret and nothing else", async ({ api }) => {
    const org = await createOrg(api, "Rotate Secret Org");
    const before = await connect(api, org, "github");
    const { integration } = await expectJson(
      await api.admin.post(org.path("/integrations/github/webhook-secret")),
    );
    expect(integration).toEqual({
      ...before,
      webhookSecret: expect.any(String),
    });
    expect(integration.webhookSecret).not.toBe(before.webhookSecret);
    expect(await integrationOf(api, org, "github")).toEqual(integration);
  });

  test("is 404 when not connected and validates the provider", async ({
    api,
  }) => {
    const org = await createOrg(api, "Rotate Nothing Org");
    await expectError(
      await api.owner.post(org.path("/integrations/jira/webhook-secret")),
      404,
      "Not connected.",
    );
    await expectError(
      await api.owner.post(org.path("/integrations/gitlab/webhook-secret")),
      422,
    );
  });

  test("checks access before replacing", async ({ api }) => {
    const org = await createOrg(api, "Rotate Access Org");
    const integration = await connect(api, org, "github");
    const path = org.path("/integrations/github/webhook-secret");
    await expectError(
      await api.anonymous.post(path),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(path),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.post(path),
      403,
      adminOnly("manage integrations"),
    );
    expect(await integrationOf(api, org, "github")).toEqual(integration);
  });
});

test.describe("GET /projects/:projectId/issues", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Tracker Issues Org");
    await connect(api, org, "github");
    await connect(api, org, "jira");
  });

  test("lists open GitHub issues without pull requests, marking linked ones", async ({
    api,
  }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const task = await createTask(api, org, project.id, "#1");
    const { issues } = await expectJson(
      await api.admin.get(org.path(`/projects/${project.id}/issues`)),
    );
    expect(issues).toContainEqual({
      title: "Leaking valve",
      status: "open",
      closed: false,
      issue: githubLink(1),
      taskId: task.id,
    });
    expect(issues).toContainEqual({
      title: "Noisy motor",
      status: "open",
      closed: false,
      issue: githubLink(2),
      taskId: null,
    });
    const keys = issues.map(
      (entry: { issue: { key: string } }) => entry.issue.key,
    );
    expect(keys).not.toContain("acme/pumps#3");
    expect(keys).not.toContain("acme/pumps#4");
    for (const entry of issues) expect(entry.closed).toBe(false);
  });

  test("lists GitHub issues of public repositories without a connection", async ({
    api,
  }) => {
    const unconnected = await createOrg(api, "Public Repo Org");
    const project = await createProject(api, unconnected, {
      issueSource: githubSource(),
    });
    const { issues } = await expectJson(
      await api.owner.get(unconnected.path(`/projects/${project.id}/issues`)),
    );
    expect(issues).toContainEqual(
      expect.objectContaining({ issue: githubLink(2), taskId: null }),
    );
  });

  test("lists Jira issues that aren't done", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: jiraSource(),
    });
    const task = await createTask(api, org, project.id, "OPS-8");
    const { issues } = await expectJson(
      await api.owner.get(org.path(`/projects/${project.id}/issues`)),
    );
    expect(issues).toEqual([
      {
        title: "Check boiler",
        status: "In Progress",
        closed: false,
        issue: jiraLink("OPS-7"),
        taskId: null,
      },
      {
        title: "Order filters",
        status: "To Do",
        closed: false,
        issue: jiraLink("OPS-8"),
        taskId: task.id,
      },
    ]);
  });

  test("needs the project's issue tracker", async ({ api }) => {
    const project = await createProject(api, org);
    await expectError(
      await api.owner.get(org.path(`/projects/${project.id}/issues`)),
      400,
      "Choose the project's issue tracker first.",
    );
  });

  test("needs a Jira connection for Jira projects", async ({ api }) => {
    const unconnected = await createOrg(api, "No Jira Org");
    const project = await createProject(api, unconnected, {
      issueSource: jiraSource(),
    });
    await expectError(
      await api.owner.get(unconnected.path(`/projects/${project.id}/issues`)),
      409,
      "Connect Jira under Integrations first.",
    );
  });

  test("only reads the connected Jira site", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: jiraSource("https://other.atlassian.net"),
    });
    await expectError(
      await api.owner.get(org.path(`/projects/${project.id}/issues`)),
      409,
      `Only issues on the connected Jira site (${JIRA_SITE}) can be read.`,
    );
  });

  test("reports a repository the tracker doesn't know", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource("acme/missing"),
    });
    await expectError(
      await api.owner.get(org.path(`/projects/${project.id}/issues`)),
      404,
      "GitHub doesn't know this item.",
    );
  });

  test("is 404 for an unknown project", async ({ api }) => {
    await expectError(
      await api.owner.get(org.path("/projects/no-such-project/issues")),
      404,
      "Project not found.",
    );
    // Projects of other organizations are unknown too.
    const other = await createOrg(api, "Other Issues Org");
    const foreign = await createProject(api, other, {
      issueSource: githubSource(),
    });
    await expectError(
      await api.owner.get(org.path(`/projects/${foreign.id}/issues`)),
      404,
      "Project not found.",
    );
  });

  test("checks access", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const path = org.path(`/projects/${project.id}/issues`);
    await expectError(
      await api.anonymous.get(path),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(path),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.get(path),
      403,
      adminOnly("manage projects"),
    );
  });
});

test.describe("POST /projects/:projectId/import", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Tracker Import Org");
    await connect(api, org, "jira");
  });

  test("imports GitHub issues as tasks named after them", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const { tasks } = await expectJson(
      await api.admin.post(org.path(`/projects/${project.id}/import`), {
        issues: ["#1", "https://github.com/acme/pumps/issues/4"],
      }),
    );
    expect(tasks).toEqual([
      {
        id: expect.stringMatching(/^project-task-/),
        projectId: project.id,
        name: "Leaking valve",
        done: false,
        issue: githubLink(1),
        issueStatus: "open",
      },
      {
        id: expect.stringMatching(/^project-task-/),
        projectId: project.id,
        name: "Old bug",
        done: true,
        issue: githubLink(4),
        issueStatus: "closed",
      },
    ]);
    expect(await tasksOf(api, org, project.id)).toEqual(
      expect.arrayContaining(tasks),
    );
  });

  test("imports Jira issues by key or number", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: jiraSource(),
    });
    const { tasks } = await expectJson(
      await api.owner.post(org.path(`/projects/${project.id}/import`), {
        issues: ["ops-8", "9"],
      }),
    );
    expect(tasks).toEqual([
      expect.objectContaining({
        name: "Order filters",
        done: false,
        issue: jiraLink("OPS-8"),
        issueStatus: "To Do",
      }),
      expect.objectContaining({
        name: "Paint fence",
        done: true,
        issue: jiraLink("OPS-9"),
        issueStatus: "Done",
      }),
    ]);
    expect(await tasksOf(api, org, project.id)).toHaveLength(2);
  });

  test("skips issues already linked in the project", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const linked = await createTask(api, org, project.id, "#2", "Mine");
    const { tasks } = await expectJson(
      await api.owner.post(org.path(`/projects/${project.id}/import`), {
        issues: ["acme/pumps#2", "#1"],
      }),
    );
    expect(tasks).toEqual([
      expect.objectContaining({ name: "Leaking valve", issue: githubLink(1) }),
    ]);
    // Importing again adds nothing, and the linked task keeps its name.
    expect(
      await expectJson(
        await api.owner.post(org.path(`/projects/${project.id}/import`), {
          issues: ["#1", "#2"],
        }),
      ),
    ).toEqual({ tasks: [] });
    const all = await tasksOf(api, org, project.id);
    expect(all).toHaveLength(2);
    expect(all).toContainEqual(
      expect.objectContaining({ id: linked.id, name: "Mine" }),
    );
  });

  test("refuses references that aren't issues", async ({ api }) => {
    const project = await createProject(api, org);
    for (const reference of ["12", "hello", "https://example.com/x", " "])
      await expectError(
        await api.owner.post(org.path(`/projects/${project.id}/import`), {
          issues: ["acme/pumps#1", reference],
        }),
        400,
        `${reference} is not an issue.`,
      );
    expect(await tasksOf(api, org, project.id)).toEqual([]);
  });

  test("reports issues the tracker doesn't know", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    await expectError(
      await api.owner.post(org.path(`/projects/${project.id}/import`), {
        issues: ["#1", "#999999"],
      }),
      404,
      "GitHub doesn't know this item.",
    );
    expect(await tasksOf(api, org, project.id)).toEqual([]);
  });

  test("needs the issue's Jira site connected", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: jiraSource(),
    });
    await expectError(
      await api.owner.post(org.path(`/projects/${project.id}/import`), {
        issues: ["https://other.atlassian.net/browse/OPS-7"],
      }),
      409,
      `Only issues on the connected Jira site (${JIRA_SITE}) can be read.`,
    );
    const unconnected = await createOrg(api, "Import Without Jira Org");
    const elsewhere = await createProject(api, unconnected);
    await expectError(
      await api.owner.post(
        unconnected.path(`/projects/${elsewhere.id}/import`),
        {
          issues: [`${JIRA_SITE}/browse/OPS-7`],
        },
      ),
      409,
      "Connect Jira under Integrations first.",
    );
  });

  test("refuses archived projects", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
      archived: true,
    });
    await expectError(
      await api.owner.post(org.path(`/projects/${project.id}/import`), {
        issues: ["#1"],
      }),
      400,
      "Archived projects take no new tasks.",
    );
  });

  test("is 404 for an unknown project", async ({ api }) => {
    await expectError(
      await api.owner.post(org.path("/projects/no-such-project/import"), {
        issues: ["acme/pumps#1"],
      }),
      404,
      "Project not found.",
    );
  });

  test("validates the issue list", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    for (const body of [
      {},
      { issues: [] },
      { issues: "#1" },
      { issues: [1] },
      { issues: ["x".repeat(501)] },
      { issues: Array.from({ length: 101 }, (_, index) => `#${index + 1}`) },
    ])
      await expectError(
        await api.owner.post(org.path(`/projects/${project.id}/import`), body),
        422,
      );
    expect(await tasksOf(api, org, project.id)).toEqual([]);
  });

  test("checks access", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const path = org.path(`/projects/${project.id}/import`);
    const body = { issues: ["#1"] };
    await expectError(
      await api.anonymous.post(path, body),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(path, body),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.post(path, body),
      403,
      adminOnly("manage projects"),
    );
    expect(await tasksOf(api, org, project.id)).toEqual([]);
  });
});

test.describe("POST /projects/:projectId/sync", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Tracker Sync Org");
    await connect(api, org, "github");
    await connect(api, org, "jira");
  });

  test("refreshes linked GitHub tasks, marking deleted issues", async ({
    api,
  }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const closed = await createTask(api, org, project.id, "#4", "Renamed");
    const deleted = await createTask(api, org, project.id, "#999999", "Gone");
    const unlinked = await createTask(api, org, project.id, "", "Plain");
    expect(
      await expectJson(
        await api.admin.post(org.path(`/projects/${project.id}/sync`)),
      ),
    ).toEqual({ created: 0, updated: 2, worklogs: 0, failed: 0 });
    const tasks = await tasksOf(api, org, project.id);
    expect(tasks).toContainEqual(
      expect.objectContaining({
        id: closed.id,
        name: "Old bug",
        done: true,
        issueStatus: "closed",
      }),
    );
    expect(tasks).toContainEqual(
      expect.objectContaining({
        id: deleted.id,
        name: "Gone",
        done: true,
        issueStatus: "deleted",
      }),
    );
    expect(tasks).toContainEqual(
      expect.objectContaining({
        id: unlinked.id,
        name: "Plain",
        done: false,
        issueStatus: "",
      }),
    );
    // Nothing changed since, so a second sync updates nothing.
    expect(
      await expectJson(
        await api.owner.post(org.path(`/projects/${project.id}/sync`)),
      ),
    ).toEqual({ created: 0, updated: 0, worklogs: 0, failed: 0 });
    const integration = await integrationOf(api, org, "github");
    expect(integration.lastSyncAt).not.toBeNull();
    expect(integration.lastError).toBeNull();
  });

  test("imports new open issues when the project asks for it", async ({
    api,
  }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
      autoImport: true,
    });
    await createTask(api, org, project.id, "#1", "Already here");
    const result = await expectJson(
      await api.owner.post(org.path(`/projects/${project.id}/sync`)),
    );
    expect(result.created).toBeGreaterThanOrEqual(1);
    const tasks = await tasksOf(api, org, project.id);
    expect(tasks).toContainEqual(
      expect.objectContaining({
        name: "Noisy motor",
        done: false,
        issue: githubLink(2),
        issueStatus: "open",
      }),
    );
    expect(tasks).toContainEqual(
      expect.objectContaining({ name: "Leaking valve", issue: githubLink(1) }),
    );
    expect(tasks).toHaveLength(result.created + 1);
    expect(tasks).not.toContainEqual(
      expect.objectContaining({ issue: githubLink(3) }),
    );
    // Issues already linked are not imported twice.
    expect(
      (
        await expectJson(
          await api.owner.post(org.path(`/projects/${project.id}/sync`)),
        )
      ).created,
    ).toBe(0);
  });

  test("refreshes linked Jira tasks on the connected site only", async ({
    api,
  }) => {
    const project = await createProject(api, org, {
      issueSource: jiraSource(),
    });
    const done = await createTask(api, org, project.id, "OPS-9", "Fence");
    const elsewhere = await createTask(
      api,
      org,
      project.id,
      "https://other.atlassian.net/browse/OPS-7",
      "Elsewhere",
    );
    const missing = await createTask(api, org, project.id, "OPS-404", "Lost");
    expect(
      await expectJson(
        await api.owner.post(org.path(`/projects/${project.id}/sync`)),
      ),
    ).toEqual({ created: 0, updated: 1, worklogs: 0, failed: 0 });
    const tasks = await tasksOf(api, org, project.id);
    expect(tasks).toContainEqual(
      expect.objectContaining({
        id: done.id,
        name: "Paint fence",
        done: true,
        issueStatus: "Done",
      }),
    );
    for (const [task, name] of [
      [elsewhere, "Elsewhere"],
      [missing, "Lost"],
    ] as const)
      expect(tasks).toContainEqual(
        expect.objectContaining({
          id: task.id,
          name,
          done: false,
          issueStatus: "",
        }),
      );
  });

  test("records a failed sync on the connection", async ({ api }) => {
    const fresh = await createOrg(api, "Sync Failure Org");
    await connect(api, fresh, "github");
    const broken = await createProject(api, fresh, {
      issueSource: githubSource("acme/missing"),
      autoImport: true,
    });
    await expectError(
      await api.owner.post(fresh.path(`/projects/${broken.id}/sync`)),
      404,
      "GitHub doesn't know this item.",
    );
    const failed = await integrationOf(api, fresh, "github");
    expect(failed.lastError).toBe("GitHub doesn't know this item.");
    expect(failed.lastSyncAt).not.toBeNull();
    // The next successful sync clears it.
    const working = await createProject(api, fresh, {
      issueSource: githubSource(),
    });
    await expectJson(
      await api.owner.post(fresh.path(`/projects/${working.id}/sync`)),
    );
    expect((await integrationOf(api, fresh, "github")).lastError).toBeNull();
  });

  test("needs the project's issue tracker", async ({ api }) => {
    const project = await createProject(api, org);
    await expectError(
      await api.owner.post(org.path(`/projects/${project.id}/sync`)),
      400,
      "Choose the project's issue tracker first.",
    );
  });

  test("needs a matching Jira connection", async ({ api }) => {
    const unconnected = await createOrg(api, "Sync Without Jira Org");
    const project = await createProject(api, unconnected, {
      issueSource: jiraSource(),
    });
    await expectError(
      await api.owner.post(unconnected.path(`/projects/${project.id}/sync`)),
      409,
      "Connect Jira under Integrations first.",
    );
    const otherSite = await createProject(api, org, {
      issueSource: jiraSource("https://other.atlassian.net"),
    });
    await expectError(
      await api.owner.post(org.path(`/projects/${otherSite.id}/sync`)),
      409,
      `Only issues on the connected Jira site (${JIRA_SITE}) can be read.`,
    );
  });

  test("is 404 for an unknown project", async ({ api }) => {
    await expectError(
      await api.owner.post(org.path("/projects/no-such-project/sync")),
      404,
      "Project not found.",
    );
  });

  test("checks access", async ({ api }) => {
    const project = await createProject(api, org, {
      issueSource: githubSource(),
    });
    const path = org.path(`/projects/${project.id}/sync`);
    await expectError(
      await api.anonymous.post(path),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(path),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.post(path),
      403,
      adminOnly("manage projects"),
    );
  });
});

test.describe("POST /projects/issue-lookup", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Issue Lookup Org");
    await connect(api, org, "jira");
  });

  test("reads a full reference without a project", async ({ api }) => {
    expect(
      await expectJson(
        await api.admin.post(org.path("/projects/issue-lookup"), {
          issue: " acme/pumps#1 ",
        }),
      ),
    ).toEqual({
      issue: githubLink(1),
      details: { title: "Leaking valve", status: "open", closed: false },
    });
    expect(
      await expectJson(
        await api.owner.post(org.path("/projects/issue-lookup"), {
          // Pull request URLs link to the issue of the same number.
          issue: "https://github.com/acme/pumps/pull/4#discussion",
        }),
      ),
    ).toEqual({
      issue: githubLink(4),
      details: { title: "Old bug", status: "closed", closed: true },
    });
    expect(
      await expectJson(
        await api.owner.post(org.path("/projects/issue-lookup"), {
          issue: "https://ACME.atlassian.net/browse/ops-9",
        }),
      ),
    ).toEqual({
      issue: jiraLink("OPS-9"),
      details: { title: "Paint fence", status: "Done", closed: true },
    });
  });

  test("reads short references with the project's tracker", async ({ api }) => {
    const githubProject = await createProject(api, org, {
      issueSource: githubSource(),
    });
    expect(
      await expectJson(
        await api.owner.post(org.path("/projects/issue-lookup"), {
          projectId: githubProject.id,
          issue: "#2",
        }),
      ),
    ).toEqual({
      issue: githubLink(2),
      details: { title: "Noisy motor", status: "open", closed: false },
    });
    const jiraProject = await createProject(api, org, {
      issueSource: jiraSource(),
    });
    expect(
      await expectJson(
        await api.owner.post(org.path("/projects/issue-lookup"), {
          projectId: jiraProject.id,
          issue: "7",
        }),
      ),
    ).toEqual({
      issue: jiraLink("OPS-7"),
      details: { title: "Check boiler", status: "In Progress", closed: false },
    });
  });

  test("has no details when the tracker can't tell", async ({ api }) => {
    for (const [issue, link] of [
      ["acme/pumps#999999", githubLink(999999)],
      // Not the connected Jira site.
      [
        "https://other.atlassian.net/browse/OPS-7",
        jiraLink("OPS-7", "https://other.atlassian.net"),
      ],
      [`${JIRA_SITE}/browse/OPS-404`, jiraLink("OPS-404")],
    ] as const)
      expect(
        await expectJson(
          await api.owner.post(org.path("/projects/issue-lookup"), { issue }),
        ),
      ).toEqual({ issue: link, details: null });
    // Without a Jira connection, Jira issues have no details either.
    const unconnected = await createOrg(api, "Lookup Without Jira Org");
    expect(
      await expectJson(
        await api.owner.post(unconnected.path("/projects/issue-lookup"), {
          issue: `${JIRA_SITE}/browse/OPS-7`,
        }),
      ),
    ).toEqual({ issue: jiraLink("OPS-7"), details: null });
  });

  test("refuses references it can't read", async ({ api }) => {
    const plain = await createProject(api, org);
    for (const body of [
      { issue: "12" },
      { issue: "OPS-7" },
      { issue: "" },
      { issue: "hello world" },
      { issue: "https://github.com/acme/pumps/issues/0" },
      { projectId: plain.id, issue: "#12" },
    ])
      await expectError(
        await api.owner.post(org.path("/projects/issue-lookup"), body),
        400,
        "This is not a recognized issue.",
      );
  });

  test("is 404 for an unknown project", async ({ api }) => {
    await expectError(
      await api.owner.post(org.path("/projects/issue-lookup"), {
        projectId: "no-such-project",
        issue: "acme/pumps#1",
      }),
      404,
      "Project not found.",
    );
  });

  test("validates the body", async ({ api }) => {
    for (const body of [
      {},
      { issue: 1 },
      { issue: "x".repeat(501) },
      { projectId: "", issue: "acme/pumps#1" },
      { projectId: "x".repeat(121), issue: "acme/pumps#1" },
      { projectId: 1, issue: "acme/pumps#1" },
    ])
      await expectError(
        await api.owner.post(org.path("/projects/issue-lookup"), body),
        422,
      );
  });

  test("checks access", async ({ api }) => {
    const path = org.path("/projects/issue-lookup");
    const body = { issue: "acme/pumps#1" };
    await expectError(
      await api.anonymous.post(path, body),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.post(path, body),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.member.post(path, body),
      403,
      adminOnly("manage projects"),
    );
  });
});
