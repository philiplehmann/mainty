import {
  type Client,
  createOrg,
  expect,
  expectError,
  expectJson,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

type IssueSource = {
  provider: string;
  project: string;
  baseUrl: string | null;
} | null;

/** A project as `POST /projects` takes it. */
function newProject(
  overrides: Partial<{
    id: string;
    name: string;
    client: string;
    description: string;
    archived: boolean;
    autoImport: boolean;
    logWork: boolean;
    issueSource: IssueSource;
  }> = {},
) {
  return {
    id: uid("project"),
    name: uid("Project"),
    client: "",
    description: "",
    archived: false,
    issueSource: null as IssueSource,
    ...overrides,
  };
}

/** A task as `POST /projects/:id/tasks` takes it. */
function newTask(
  overrides: Partial<{
    id: string;
    name: string;
    done: boolean;
    issue: string;
  }> = {},
) {
  return {
    id: uid("task"),
    name: uid("Task"),
    done: false,
    issue: "",
    ...overrides,
  };
}

async function addProject(
  org: TestOrg,
  client: Client,
  overrides: Parameters<typeof newProject>[0] = {},
) {
  const body = newProject(overrides);
  const { project } = await expectJson(
    await client.post(org.path("/projects"), body),
  );
  return project;
}

async function addTask(
  org: TestOrg,
  client: Client,
  projectId: string,
  overrides: Parameters<typeof newTask>[0] = {},
) {
  const { task } = await expectJson(
    await client.post(
      org.path(`/projects/${projectId}/tasks`),
      newTask(overrides),
    ),
  );
  return task;
}

async function catalog(org: TestOrg, client: Client) {
  return expectJson<{
    projects: { id: string }[];
    tasks: { id: string; projectId: string }[];
    minutes: Record<string, number>;
  }>(await client.get(org.path("/projects")));
}

let dayCounter = 0;
/** A date of its own for each entry, far from the real "today". */
function freshDate() {
  const date = new Date(Date.UTC(2032, 0, 1 + dayCounter++));
  return date.toISOString().slice(0, 10);
}

async function bookTime(
  org: TestOrg,
  client: Client,
  memberId: string,
  booking: { projectId: string; taskId?: string },
  startTime = "09:00",
  endTime = "10:00",
) {
  await expectJson(
    await client.post(org.path("/time"), {
      id: uid("time"),
      memberId,
      date: freshDate(),
      startTime,
      endTime,
      comment: "",
      ...booking,
    }),
  );
}

test.describe("projects", { tag: "@api" }, () => {
  let org: TestOrg;
  /** For checks across organizations; also owned by `api.owner`. */
  let other: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Projects Org");
    other = await createOrg(api, "Other Projects Org");
  });

  test.describe("authentication", () => {
    test("every route needs a session", async ({ api }) => {
      const { anonymous } = api;
      for (const response of [
        await anonymous.get(org.path("/projects")),
        await anonymous.post(org.path("/projects"), newProject()),
        await anonymous.put(org.path("/projects/some"), newProject()),
        await anonymous.delete(org.path("/projects/some")),
        await anonymous.post(org.path("/projects/some/tasks"), newTask()),
        await anonymous.put(org.path("/projects/some/tasks/task"), newTask()),
        await anonymous.delete(org.path("/projects/some/tasks/task")),
      ])
        await expectError(response, 401, "Sign in to use the planner.");
    });

    test("non-members get 404", async ({ api }) => {
      const { outsider } = api;
      for (const response of [
        await outsider.get(org.path("/projects")),
        await outsider.post(org.path("/projects"), newProject()),
        await outsider.put(org.path("/projects/some"), newProject()),
        await outsider.delete(org.path("/projects/some")),
        await outsider.post(org.path("/projects/some/tasks"), newTask()),
        await outsider.put(org.path("/projects/some/tasks/task"), newTask()),
        await outsider.delete(org.path("/projects/some/tasks/task")),
      ])
        await expectError(response, 404, "Organization not found.");
    });

    test("team members may not manage projects", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      const { member } = api;
      for (const response of [
        await member.post(org.path("/projects"), newProject()),
        await member.put(org.path(`/projects/${project.id}`), {
          ...project,
          name: "Mine now",
        }),
        await member.delete(org.path(`/projects/${project.id}`)),
        await member.post(org.path(`/projects/${project.id}/tasks`), newTask()),
        await member.put(org.path(`/projects/${project.id}/tasks/${task.id}`), {
          ...newTask(),
          id: task.id,
        }),
        await member.delete(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
        ),
      ])
        await expectError(
          response,
          403,
          "Only organization administrators may manage projects.",
        );
      // Nothing changed.
      const { projects, tasks } = await catalog(org, api.member);
      expect(projects).toContainEqual(project);
      expect(tasks.map(({ id }) => id)).toContain(task.id);
    });
  });

  test.describe("GET /projects", () => {
    test("lists projects, tasks and booked minutes", async ({ api }) => {
      const target = await createOrg(api, "Project Hours Org");
      // An organization starts without projects.
      expect(await catalog(target, api.member)).toEqual({
        projects: [],
        tasks: [],
        minutes: {},
      });
      const beta = await addProject(target, api.admin, { name: "beta" });
      const alpha = await addProject(target, api.admin, {
        name: "Alpha",
        client: "ACME",
        description: "First",
      });
      const first = await addTask(target, api.admin, alpha.id, {
        name: "First task",
      });
      const second = await addTask(target, api.admin, alpha.id, {
        name: "Second task",
        issue: "https://github.com/acme/app/issues/1",
      });
      await bookTime(target, api.member, target.ids.member, {
        projectId: alpha.id,
        taskId: first.id,
      });
      await bookTime(
        target,
        api.member,
        target.ids.member,
        { projectId: alpha.id },
        "09:00",
        "09:30",
      );
      await bookTime(
        target,
        api.admin,
        target.ids.admin,
        { projectId: alpha.id, taskId: first.id },
        "09:00",
        "11:00",
      );
      // A running timer doesn't count.
      await expectJson(
        await api.owner.post(target.path("/time/start"), {
          date: freshDate(),
          time: "08:00",
          projectId: beta.id,
        }),
      );

      const admins = await catalog(target, api.admin);
      // Sorted by name, ignoring case.
      expect(admins.projects).toEqual([
        {
          id: alpha.id,
          name: "Alpha",
          client: "ACME",
          description: "First",
          archived: false,
          autoImport: false,
          logWork: false,
          issueSource: null,
        },
        expect.objectContaining({ id: beta.id, name: "beta" }),
      ]);
      expect(admins.tasks).toEqual([
        {
          id: first.id,
          projectId: alpha.id,
          name: "First task",
          done: false,
          issue: null,
          issueStatus: "",
        },
        {
          id: second.id,
          projectId: alpha.id,
          name: "Second task",
          done: false,
          issue: {
            provider: "github",
            key: "acme/app#1",
            url: "https://github.com/acme/app/issues/1",
          },
          issueStatus: "",
        },
      ]);
      // Administrators see the whole team's time.
      expect(admins.minutes).toEqual({ [alpha.id]: 210, [first.id]: 180 });
      // Team members see the same projects, with their own time only.
      const members = await catalog(target, api.member);
      expect(members.projects).toEqual(admins.projects);
      expect(members.tasks).toEqual(admins.tasks);
      expect(members.minutes).toEqual({ [alpha.id]: 90, [first.id]: 60 });
    });
  });

  test.describe("POST /projects", () => {
    test("administrators create projects", async ({ api }) => {
      for (const client of [api.admin, api.owner]) {
        const body = newProject({
          name: "  Spaced name  ",
          client: " Client ",
          description: " About it ",
        });
        body.name = `  ${uid("Spaced")}  `;
        const { project } = await expectJson(
          await client.post(org.path("/projects"), body),
        );
        const expected = {
          id: body.id,
          name: body.name.trim(),
          client: "Client",
          description: "About it",
          archived: false,
          autoImport: false,
          logWork: false,
          issueSource: null,
        };
        expect(project).toEqual(expected);
        const { projects } = await catalog(org, api.member);
        expect(projects).toContainEqual(expected);
      }
    });

    test("stores a GitHub or Jira issue source", async ({ api }) => {
      const github = await addProject(org, api.admin, {
        issueSource: {
          provider: "github",
          project: " acme/app ",
          // GitHub takes no site address; it is dropped.
          baseUrl: "https://github.com",
        },
        autoImport: true,
        // Logging work is for Jira only.
        logWork: true,
      });
      expect(github).toMatchObject({
        issueSource: { provider: "github", project: "acme/app", baseUrl: null },
        autoImport: true,
        logWork: false,
      });
      const jira = await addProject(org, api.admin, {
        issueSource: {
          provider: "jira",
          project: "OPS",
          baseUrl: " https://Acme.Atlassian.net// ",
        },
        logWork: true,
      });
      expect(jira).toMatchObject({
        issueSource: {
          provider: "jira",
          project: "OPS",
          baseUrl: "https://acme.atlassian.net",
        },
        autoImport: false,
        logWork: true,
      });
      const { projects } = await catalog(org, api.admin);
      expect(projects).toContainEqual(github);
      expect(projects).toContainEqual(jira);
    });

    test("import and work logging need an issue source", async ({ api }) => {
      const project = await addProject(org, api.admin, {
        autoImport: true,
        logWork: true,
      });
      expect(project).toMatchObject({
        issueSource: null,
        autoImport: false,
        logWork: false,
      });
    });

    test("refuses an invalid issue source", async ({ api }) => {
      for (const [issueSource, message] of [
        [
          { provider: "github", project: "acme", baseUrl: null },
          "Enter the GitHub repository as owner/name.",
        ],
        [
          { provider: "github", project: "acme/app/extra", baseUrl: null },
          "Enter the GitHub repository as owner/name.",
        ],
        [
          { provider: "github", project: "acme/..", baseUrl: null },
          "Enter the GitHub repository as owner/name.",
        ],
        [
          {
            provider: "jira",
            project: "ops",
            baseUrl: "https://acme.atlassian.net",
          },
          "Enter the Jira project key in capitals, e.g. OPS.",
        ],
        [
          { provider: "jira", project: "OPS", baseUrl: null },
          "Enter the Jira site as https://your-site.atlassian.net.",
        ],
        [
          {
            provider: "jira",
            project: "OPS",
            baseUrl: "http://acme.atlassian.net",
          },
          "Enter the Jira site as https://your-site.atlassian.net.",
        ],
        [
          {
            provider: "jira",
            project: "OPS",
            baseUrl: "https://acme.atlassian.net/wiki",
          },
          "Enter the Jira site as https://your-site.atlassian.net.",
        ],
      ] as const)
        await expectError(
          await api.admin.post(
            org.path("/projects"),
            newProject({ issueSource }),
          ),
          400,
          message,
        );
    });

    test("a name of only spaces is refused", async ({ api }) => {
      await expectError(
        await api.admin.post(
          org.path("/projects"),
          newProject({ name: "   " }),
        ),
        400,
        "Enter a project name.",
      );
    });

    test("project IDs are unique across organizations", async ({ api }) => {
      const project = await addProject(org, api.admin);
      await expectError(
        await api.admin.post(
          org.path("/projects"),
          newProject({ id: project.id }),
        ),
        409,
        "This project ID is already in use.",
      );
      await expectError(
        await api.owner.post(
          other.path("/projects"),
          newProject({ id: project.id }),
        ),
        409,
        "This project ID is already in use.",
      );
    });

    test("project names are unique per organization, ignoring case", async ({
      api,
    }) => {
      const project = await addProject(org, api.admin);
      await expectError(
        await api.admin.post(
          org.path("/projects"),
          newProject({ name: project.name.toUpperCase() }),
        ),
        409,
        "Another project already has this name.",
      );
      // Another organization may use the name.
      await expectJson(
        await api.owner.post(
          other.path("/projects"),
          newProject({ name: project.name }),
        ),
      );
    });

    test("rejects malformed bodies", async ({ api }) => {
      const valid = newProject();
      const { archived: _archived, ...withoutArchived } = valid;
      const { issueSource: _source, ...withoutSource } = valid;
      const { name: _name, ...withoutName } = valid;
      for (const body of [
        {},
        withoutArchived,
        withoutSource,
        withoutName,
        { ...valid, id: "" },
        { ...valid, id: "x".repeat(121) },
        { ...valid, name: "" },
        { ...valid, name: "x".repeat(101) },
        { ...valid, client: "x".repeat(101) },
        { ...valid, client: null },
        { ...valid, description: "x".repeat(1001) },
        { ...valid, archived: "yes" },
        { ...valid, autoImport: "true" },
        { ...valid, logWork: 1 },
        { ...valid, issueSource: "acme/app" },
        {
          ...valid,
          issueSource: { provider: "gitlab", project: "a/b", baseUrl: null },
        },
        {
          ...valid,
          issueSource: { provider: "github", project: "", baseUrl: null },
        },
        {
          ...valid,
          issueSource: {
            provider: "github",
            project: "x".repeat(202),
            baseUrl: null,
          },
        },
        {
          ...valid,
          issueSource: {
            provider: "jira",
            project: "OPS",
            baseUrl: `https://${"x".repeat(200)}`,
          },
        },
        { ...valid, issueSource: { provider: "github", project: "a/b" } },
      ])
        await expectError(
          await api.admin.post(org.path("/projects"), body),
          422,
        );
      // Nothing was created.
      const { projects } = await catalog(org, api.admin);
      expect(projects.map(({ id }) => id)).not.toContain(valid.id);
    });
  });

  test.describe("PUT /projects/:projectId", () => {
    test("changes and archives a project", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const change = {
        ...project,
        // The ID in the path wins.
        id: "ignored",
        name: uid("Renamed"),
        client: "New client",
        description: "Now archived",
        archived: true,
        issueSource: { provider: "github", project: "acme/app", baseUrl: null },
        autoImport: true,
      };
      const { project: saved } = await expectJson(
        await api.admin.put(org.path(`/projects/${project.id}`), change),
      );
      expect(saved).toEqual({ ...change, id: project.id, logWork: false });
      const { projects } = await catalog(org, api.member);
      expect(projects).toContainEqual(saved);
      // And back, dropping the issue source.
      const { project: restored } = await expectJson(
        await api.owner.put(org.path(`/projects/${project.id}`), {
          ...saved,
          archived: false,
          issueSource: null,
        }),
      );
      expect(restored).toMatchObject({
        archived: false,
        issueSource: null,
        autoImport: false,
      });
      expect((await catalog(org, api.admin)).projects).toContainEqual(restored);
    });

    test("an unknown project, or another organization's, is 404", async ({
      api,
    }) => {
      const foreign = await addProject(other, api.owner);
      for (const id of ["no-such-project", foreign.id])
        await expectError(
          await api.admin.put(org.path(`/projects/${id}`), newProject()),
          404,
          "Project not found.",
        );
    });

    test("may not take another project's name", async ({ api }) => {
      const first = await addProject(org, api.admin);
      const second = await addProject(org, api.admin);
      await expectError(
        await api.admin.put(org.path(`/projects/${second.id}`), {
          ...second,
          name: first.name.toLowerCase(),
        }),
        409,
        "Another project already has this name.",
      );
      // Its own name in another case is fine.
      await expectJson(
        await api.admin.put(org.path(`/projects/${second.id}`), {
          ...second,
          name: second.name.toUpperCase(),
        }),
      );
    });

    test("validates the project", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const path = org.path(`/projects/${project.id}`);
      await expectError(
        await api.admin.put(path, { ...project, name: " " }),
        400,
        "Enter a project name.",
      );
      await expectError(
        await api.admin.put(path, {
          ...project,
          issueSource: { provider: "jira", project: "OPS-1", baseUrl: null },
        }),
        400,
        "Enter the Jira project key in capitals, e.g. OPS.",
      );
      await expectError(
        await api.admin.put(path, { ...project, name: "x".repeat(101) }),
        422,
      );
      await expectError(
        await api.admin.put(path, { ...project, archived: null }),
        422,
      );
    });
  });

  test.describe("DELETE /projects/:projectId", () => {
    test("deletes a project and its tasks", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      expect(
        await expectJson(
          await api.admin.delete(org.path(`/projects/${project.id}`)),
        ),
      ).toEqual({ deleted: true });
      const { projects, tasks } = await catalog(org, api.admin);
      expect(projects.map(({ id }) => id)).not.toContain(project.id);
      expect(tasks.map(({ id }) => id)).not.toContain(task.id);
      await expectError(
        await api.admin.delete(org.path(`/projects/${project.id}`)),
        404,
        "Project not found.",
      );
    });

    test("an unknown project, or another organization's, is 404", async ({
      api,
    }) => {
      const foreign = await addProject(other, api.owner);
      for (const id of ["no-such-project", foreign.id])
        await expectError(
          await api.owner.delete(org.path(`/projects/${id}`)),
          404,
          "Project not found.",
        );
      expect((await catalog(other, api.owner)).projects).toContainEqual(
        foreign,
      );
    });

    test("projects with tracked time are kept", async ({ api }) => {
      const project = await addProject(org, api.admin);
      await bookTime(org, api.member, org.ids.member, {
        projectId: project.id,
      });
      await expectError(
        await api.admin.delete(org.path(`/projects/${project.id}`)),
        409,
        "This project has tracked time. Archive it instead of deleting it.",
      );
      expect((await catalog(org, api.admin)).projects).toContainEqual(project);
    });
  });

  test.describe("POST /projects/:projectId/tasks", () => {
    test("adds a task", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const body = newTask({ name: "  Spaced task  ", done: true });
      const { task } = await expectJson(
        await api.admin.post(org.path(`/projects/${project.id}/tasks`), body),
      );
      const expected = {
        id: body.id,
        projectId: project.id,
        name: "Spaced task",
        done: true,
        issue: null,
        issueStatus: "",
      };
      expect(task).toEqual(expected);
      expect((await catalog(org, api.member)).tasks).toContainEqual(expected);
      // Archived projects take new tasks by hand, too.
      const archived = await addProject(org, api.owner, { archived: true });
      await addTask(org, api.owner, archived.id);
    });

    test("reads issue references", async ({ api }) => {
      const plain = await addProject(org, api.admin);
      const github = await addProject(org, api.admin, {
        issueSource: { provider: "github", project: "acme/app", baseUrl: null },
      });
      const jira = await addProject(org, api.admin, {
        issueSource: {
          provider: "jira",
          project: "OPS",
          baseUrl: "https://acme.atlassian.net",
        },
      });
      const githubIssue = (repository: string, number: number) => ({
        provider: "github",
        key: `${repository}#${number}`,
        url: `https://github.com/${repository}/issues/${number}`,
      });
      const jiraIssue = (base: string, key: string) => ({
        provider: "jira",
        key,
        url: `${base}/browse/${key}`,
      });
      for (const [project, issue, expected] of [
        [
          plain,
          "https://github.com/acme/app/issues/12",
          githubIssue("acme/app", 12),
        ],
        // Pull requests link as issues.
        [
          plain,
          "https://github.com/acme/app/pull/13#discussion",
          githubIssue("acme/app", 13),
        ],
        [plain, " other/lib#4 ", githubIssue("other/lib", 4)],
        [
          plain,
          "https://Site.Atlassian.net/jira/software/browse/abc-7?focus=1",
          jiraIssue("https://site.atlassian.net", "ABC-7"),
        ],
        [github, "#21", githubIssue("acme/app", 21)],
        [github, "22", githubIssue("acme/app", 22)],
        [github, "elsewhere/repo#5", githubIssue("elsewhere/repo", 5)],
        [jira, "31", jiraIssue("https://acme.atlassian.net", "OPS-31")],
        [jira, "#32", jiraIssue("https://acme.atlassian.net", "OPS-32")],
        [jira, "web-9", jiraIssue("https://acme.atlassian.net", "WEB-9")],
      ] as const) {
        const { task } = await expectJson(
          await api.admin.post(
            org.path(`/projects/${project.id}/tasks`),
            newTask({ issue }),
          ),
        );
        expect(task.issue, issue).toEqual(expected);
      }
      const { tasks } = await catalog(org, api.admin);
      expect(
        tasks.filter(({ projectId }) => projectId === jira.id),
      ).toHaveLength(3);
    });

    test("refuses issue references it can't read", async ({ api }) => {
      const plain = await addProject(org, api.admin);
      const github = await addProject(org, api.admin, {
        issueSource: { provider: "github", project: "acme/app", baseUrl: null },
      });
      const jira = await addProject(org, api.admin, {
        issueSource: {
          provider: "jira",
          project: "OPS",
          baseUrl: "https://acme.atlassian.net",
        },
      });
      for (const issue of [
        "#12",
        "12",
        "OPS-1",
        "not an issue",
        "https://github.com/acme/app/issues/0",
        "https://gitlab.com/acme/app/issues/1",
        "http://acme.atlassian.net/browse/OPS-1",
      ])
        await expectError(
          await api.admin.post(
            org.path(`/projects/${plain.id}/tasks`),
            newTask({ issue }),
          ),
          400,
          "Enter a GitHub or Jira issue URL, or owner/repo#number.",
        );
      for (const [project, issue] of [
        [github, "OPS-1"],
        [github, "#0x1"],
        [jira, "0"],
        [jira, "ops"],
        [jira, "just words"],
      ] as const)
        await expectError(
          await api.admin.post(
            org.path(`/projects/${project.id}/tasks`),
            newTask({ issue }),
          ),
          400,
          "Enter a GitHub or Jira issue URL, or an issue number or key of this project's tracker.",
        );
    });

    test("an issue links to one task per project", async ({ api }) => {
      const project = await addProject(org, api.admin, {
        issueSource: { provider: "github", project: "acme/app", baseUrl: null },
      });
      await addTask(org, api.admin, project.id, {
        issue: "https://github.com/acme/app/issues/40",
      });
      // The same issue, written differently.
      for (const issue of ["#40", "acme/app#40"])
        await expectError(
          await api.admin.post(
            org.path(`/projects/${project.id}/tasks`),
            newTask({ issue }),
          ),
          409,
          "Another task in this project is already linked to this issue.",
        );
      // Another project may link it too.
      const other = await addProject(org, api.admin);
      await addTask(org, api.admin, other.id, { issue: "acme/app#40" });
    });

    test("an unknown project, or another organization's, is 404", async ({
      api,
    }) => {
      const foreign = await addProject(other, api.owner);
      for (const id of ["no-such-project", foreign.id])
        await expectError(
          await api.admin.post(org.path(`/projects/${id}/tasks`), newTask()),
          404,
          "Project not found.",
        );
    });

    test("task IDs are unique", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const second = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      for (const projectId of [project.id, second.id])
        await expectError(
          await api.admin.post(
            org.path(`/projects/${projectId}/tasks`),
            newTask({ id: task.id }),
          ),
          409,
          "This task ID is already in use.",
        );
    });

    test("a name of only spaces is refused", async ({ api }) => {
      const project = await addProject(org, api.admin);
      await expectError(
        await api.admin.post(
          org.path(`/projects/${project.id}/tasks`),
          newTask({ name: "  " }),
        ),
        400,
        "Enter a task name.",
      );
    });

    test("rejects malformed bodies", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const valid = newTask();
      const { issue: _issue, ...withoutIssue } = valid;
      const { done: _done, ...withoutDone } = valid;
      for (const body of [
        {},
        withoutIssue,
        withoutDone,
        { ...valid, id: "" },
        { ...valid, id: "x".repeat(121) },
        { ...valid, name: "" },
        { ...valid, name: "x".repeat(201) },
        { ...valid, done: "no" },
        { ...valid, issue: null },
        { ...valid, issue: `https://github.com/${"a".repeat(500)}` },
      ])
        await expectError(
          await api.admin.post(org.path(`/projects/${project.id}/tasks`), body),
          422,
        );
      expect(
        (await catalog(org, api.admin)).tasks.map(({ id }) => id),
      ).not.toContain(valid.id);
    });
  });

  test.describe("PUT /projects/:projectId/tasks/:taskId", () => {
    test("changes a task and marks it done", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      const { task: saved } = await expectJson(
        await api.admin.put(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
          {
            // The ID in the path wins.
            id: "ignored",
            name: " Renamed ",
            done: true,
            issue: "acme/app#7",
          },
        ),
      );
      const expected = {
        id: task.id,
        projectId: project.id,
        name: "Renamed",
        done: true,
        issue: {
          provider: "github",
          key: "acme/app#7",
          url: "https://github.com/acme/app/issues/7",
        },
        issueStatus: "",
      };
      expect(saved).toEqual(expected);
      expect((await catalog(org, api.member)).tasks).toContainEqual(expected);
      // Reopened, without the issue.
      const { task: reopened } = await expectJson(
        await api.owner.put(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
          { id: task.id, name: "Renamed", done: false, issue: "" },
        ),
      );
      expect(reopened).toEqual({ ...expected, done: false, issue: null });
      expect((await catalog(org, api.admin)).tasks).toContainEqual(reopened);
    });

    test("an unknown task, or one of another project, is 404", async ({
      api,
    }) => {
      const project = await addProject(org, api.admin);
      const second = await addProject(org, api.admin);
      const elsewhere = await addTask(org, api.admin, second.id);
      for (const taskId of ["no-such-task", elsewhere.id])
        await expectError(
          await api.admin.put(
            org.path(`/projects/${project.id}/tasks/${taskId}`),
            newTask(),
          ),
          404,
          "Task not found.",
        );
      await expectError(
        await api.admin.put(
          org.path(`/projects/no-such-project/tasks/${elsewhere.id}`),
          newTask(),
        ),
        404,
        "Project not found.",
      );
    });

    test("may not link an issue another task has", async ({ api }) => {
      const project = await addProject(org, api.admin);
      await addTask(org, api.admin, project.id, { issue: "acme/app#50" });
      const task = await addTask(org, api.admin, project.id);
      await expectError(
        await api.admin.put(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
          {
            id: task.id,
            name: task.name,
            done: false,
            issue: "https://github.com/acme/app/issues/50",
          },
        ),
        409,
        "Another task in this project is already linked to this issue.",
      );
    });

    test("validates the task", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      const path = org.path(`/projects/${project.id}/tasks/${task.id}`);
      const body = { id: task.id, name: task.name, done: false, issue: "" };
      await expectError(
        await api.admin.put(path, { ...body, name: " " }),
        400,
        "Enter a task name.",
      );
      await expectError(
        await api.admin.put(path, { ...body, issue: "#3" }),
        400,
        "Enter a GitHub or Jira issue URL, or owner/repo#number.",
      );
      await expectError(
        await api.admin.put(path, { ...body, done: undefined }),
        422,
      );
      await expectError(
        await api.admin.put(path, { ...body, name: "x".repeat(201) }),
        422,
      );
    });
  });

  test.describe("DELETE /projects/:projectId/tasks/:taskId", () => {
    test("deletes a task", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      const path = org.path(`/projects/${project.id}/tasks/${task.id}`);
      expect(await expectJson(await api.admin.delete(path))).toEqual({
        deleted: true,
      });
      expect(
        (await catalog(org, api.admin)).tasks.map(({ id }) => id),
      ).not.toContain(task.id);
      await expectError(await api.admin.delete(path), 404, "Task not found.");
    });

    test("an unknown task, or one of another project, is 404", async ({
      api,
    }) => {
      const project = await addProject(org, api.admin);
      const second = await addProject(org, api.admin);
      const elsewhere = await addTask(org, api.admin, second.id);
      for (const path of [
        `/projects/${project.id}/tasks/no-such-task`,
        `/projects/${project.id}/tasks/${elsewhere.id}`,
        `/projects/no-such-project/tasks/${elsewhere.id}`,
      ])
        await expectError(
          await api.owner.delete(org.path(path)),
          404,
          "Task not found.",
        );
      expect(
        (await catalog(org, api.admin)).tasks.map(({ id }) => id),
      ).toContain(elsewhere.id);
    });

    test("tasks with tracked time are kept", async ({ api }) => {
      const project = await addProject(org, api.admin);
      const task = await addTask(org, api.admin, project.id);
      await bookTime(org, api.member, org.ids.member, {
        projectId: project.id,
        taskId: task.id,
      });
      await expectError(
        await api.admin.delete(
          org.path(`/projects/${project.id}/tasks/${task.id}`),
        ),
        409,
        "This task has tracked time. Mark it done instead of deleting it.",
      );
      expect((await catalog(org, api.admin)).tasks).toContainEqual(task);
    });
  });
});
