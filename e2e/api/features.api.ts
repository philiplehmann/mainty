import type { APIResponse } from "@playwright/test";
import {
  type Client,
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  loadState,
  newMember,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/**
 * Organizations choose their features; administrators turn single features on
 * or off per member. Routes of a feature answer 403 to anyone without it, and
 * a role and its features are per organization.
 */

const allFeatures = [
  "planning",
  "teams",
  "absences",
  "time",
  "projects",
  "expenses",
] as const;
type Feature = (typeof allFeatures)[number];

const labels: Record<Feature, string> = {
  planning: "Maintenance plan",
  teams: "Teams",
  absences: "Absences",
  time: "Time tracking",
  projects: "Projects",
  expenses: "Expenses",
};

const turnedOff = (feature: Feature) =>
  `${labels[feature]} is turned off for you in this organization.`;

async function setOrgFeatures(
  api: Clients,
  org: TestOrg,
  features: readonly Feature[],
) {
  return expectJson(await api.owner.put(org.path("/features"), { features }));
}

async function setMemberFeatures(
  api: Clients,
  org: TestOrg,
  memberId: string,
  enabled: readonly Feature[],
  disabled: readonly Feature[] = [],
) {
  return expectJson(
    await api.owner.put(org.path(`/members/${memberId}/features`), {
      enabled,
      disabled,
    }),
  );
}

/** The viewer's features as `GET /state` reports them. */
async function featuresOf(client: Client, org: TestOrg) {
  const { viewer } = await expectJson(await client.get(org.path("/state")));
  return {
    organization: viewer.organizationFeatures as Feature[],
    own: viewer.features as Feature[],
  };
}

function expenseForm() {
  return {
    date: "2031-05-05",
    amount: "12.50",
    currency: "CHF",
    comment: "Parking",
  };
}

type Call = (client: Client, org: TestOrg) => Promise<APIResponse>;

/**
 * A valid request to every route that needs a feature. Bodies are valid, so the
 * answer can only be about access: the request schema is checked first.
 */
function gatedRoutes(memberId: string): Record<Feature, [string, Call][]> {
  // IDs are unique across organizations, and allowed calls may create records.
  const ids = {
    absence: uid("absence-gate"),
    entry: uid("time-gate"),
    project: uid("project-gate"),
    task: uid("task-gate"),
    expense: uid("expense-gate"),
  };
  const absence = {
    id: ids.absence,
    memberId,
    type: "vacation",
    startDate: "2031-05-05",
    endDate: "2031-05-05",
    startTime: null,
    endTime: null,
    note: "",
  };
  const entry = {
    id: ids.entry,
    memberId,
    date: "2031-05-05",
    startTime: "08:00",
    endTime: "09:00",
    comment: "",
  };
  const project = {
    id: ids.project,
    name: "Gate",
    client: "",
    description: "",
    archived: false,
    issueSource: null,
  };
  const task = { id: ids.task, name: "Gate", done: false, issue: "" };
  const integration = { token: "ghp_valid", timeZone: "Europe/Zurich" };
  const finance = {
    iban: null,
    bic: null,
    expenseAccount: null,
    payableAccount: null,
    datevConsultant: null,
    datevClient: null,
    fiscalYearStartMonth: 1,
    accountLength: 4,
  };
  const payment = {
    iban: "CH9300762011623852957",
    bic: null,
    street: null,
    postalCode: null,
    town: "Zürich",
    country: "CH",
  };
  return {
    planning: [
      [
        "GET /plan",
        (c, o) => c.get(o.path("/plan"), { start: "2031-05-05", weeks: 1 }),
      ],
    ],
    // Teams have no routes of their own; see the calendar and state tests.
    teams: [],
    absences: [
      ["POST /absences", (c, o) => c.post(o.path("/absences"), absence)],
      ["GET /absences/messages", (c, o) => c.get(o.path("/absences/messages"))],
      [
        "PUT /absences/:id",
        (c, o) => c.put(o.path(`/absences/${ids.absence}`), absence),
      ],
      [
        "DELETE /absences/:id",
        (c, o) => c.delete(o.path(`/absences/${ids.absence}`)),
      ],
      [
        "POST /absences/:id/review",
        (c, o) =>
          c.post(o.path(`/absences/${ids.absence}/review`), {
            status: "approved",
          }),
      ],
      [
        "POST /absences/:id/messages",
        (c, o) =>
          c.post(o.path(`/absences/${ids.absence}/messages`), { body: "Hi" }),
      ],
    ],
    time: [
      [
        "GET /time",
        (c, o) =>
          c.get(o.path("/time"), { from: "2031-05-01", to: "2031-05-31" }),
      ],
      ["POST /time", (c, o) => c.post(o.path("/time"), entry)],
      ["PUT /time/:id", (c, o) => c.put(o.path(`/time/${ids.entry}`), entry)],
      ["DELETE /time/:id", (c, o) => c.delete(o.path(`/time/${ids.entry}`))],
      [
        "POST /time/start",
        (c, o) =>
          c.post(o.path("/time/start"), { date: "2031-05-05", time: "08:00" }),
      ],
      [
        "POST /time/stop",
        (c, o) =>
          c.post(o.path("/time/stop"), { date: "2031-05-05", time: "09:00" }),
      ],
    ],
    projects: [
      ["GET /projects", (c, o) => c.get(o.path("/projects"))],
      ["POST /projects", (c, o) => c.post(o.path("/projects"), project)],
      [
        "PUT /projects/:id",
        (c, o) => c.put(o.path(`/projects/${ids.project}`), project),
      ],
      [
        "DELETE /projects/:id",
        (c, o) => c.delete(o.path(`/projects/${ids.project}`)),
      ],
      [
        "POST /projects/:id/tasks",
        (c, o) => c.post(o.path(`/projects/${ids.project}/tasks`), task),
      ],
      [
        "PUT /projects/:id/tasks/:taskId",
        (c, o) =>
          c.put(o.path(`/projects/${ids.project}/tasks/${ids.task}`), task),
      ],
      [
        "DELETE /projects/:id/tasks/:taskId",
        (c, o) =>
          c.delete(o.path(`/projects/${ids.project}/tasks/${ids.task}`)),
      ],
      [
        "GET /projects/:id/issues",
        (c, o) => c.get(o.path(`/projects/${ids.project}/issues`)),
      ],
      [
        "POST /projects/:id/import",
        (c, o) =>
          c.post(o.path(`/projects/${ids.project}/import`), { issues: ["#1"] }),
      ],
      [
        "POST /projects/:id/sync",
        (c, o) => c.post(o.path(`/projects/${ids.project}/sync`)),
      ],
      [
        "POST /projects/issue-lookup",
        (c, o) => c.post(o.path("/projects/issue-lookup"), { issue: "#1" }),
      ],
      ["GET /integrations", (c, o) => c.get(o.path("/integrations"))],
      [
        "PUT /integrations/:provider",
        (c, o) => c.put(o.path("/integrations/github"), integration),
      ],
      [
        "DELETE /integrations/:provider",
        (c, o) => c.delete(o.path("/integrations/github")),
      ],
    ],
    expenses: [
      ["GET /expenses", (c, o) => c.get(o.path("/expenses"))],
      [
        "GET /expenses/report",
        (c, o) => c.get(o.path("/expenses/report"), { format: "csv" }),
      ],
      [
        "GET /expenses/exchange-rates",
        (c, o) => c.get(o.path("/expenses/exchange-rates")),
      ],
      [
        "POST /expenses",
        (c, o) =>
          c.fetch(o.path("/expenses"), {
            method: "POST",
            multipart: expenseForm(),
          }),
      ],
      [
        "PUT /expenses/:id",
        (c, o) =>
          c.fetch(o.path(`/expenses/${ids.expense}`), {
            method: "PUT",
            multipart: expenseForm(),
          }),
      ],
      [
        "DELETE /expenses/:id",
        (c, o) => c.delete(o.path(`/expenses/${ids.expense}`)),
      ],
      [
        "POST /expenses/:id/review",
        (c, o) =>
          c.post(o.path(`/expenses/${ids.expense}/review`), {
            status: "approved",
            note: "",
          }),
      ],
      [
        "GET /expenses/:id/receipt",
        (c, o) => c.get(o.path(`/expenses/${ids.expense}/receipt`)),
      ],
      ["GET /finance", (c, o) => c.get(o.path("/finance"))],
      ["PUT /finance", (c, o) => c.put(o.path("/finance"), finance)],
      [
        "PUT /finance/currencies",
        (c, o) => c.put(o.path("/finance/currencies"), { currency: "CHF" }),
      ],
      [
        "GET /members/:id/payment-details",
        (c, o) => c.get(o.path(`/members/${memberId}/payment-details`)),
      ],
      [
        "PUT /members/:id/payment-details",
        (c, o) =>
          c.put(o.path(`/members/${memberId}/payment-details`), payment),
      ],
      [
        "DELETE /members/:id/payment-details",
        (c, o) => c.delete(o.path(`/members/${memberId}/payment-details`)),
      ],
    ],
  };
}

/** Calls every route of `feature` and expects the feature's 403 from each. */
async function expectFeatureRefused(
  client: Client,
  org: TestOrg,
  memberId: string,
  feature: Feature,
) {
  for (const [name, call] of gatedRoutes(memberId)[feature])
    await test.step(`${name} without ${feature}`, async () =>
      expectError(await call(client, org), 403, turnedOff(feature)));
}

/** The statuses of a feature's routes; none may be the feature's 403. */
async function expectFeatureAllowed(
  client: Client,
  org: TestOrg,
  memberId: string,
  feature: Feature,
) {
  for (const [name, call] of gatedRoutes(memberId)[feature]) {
    const response = await call(client, org);
    const text = await response.text();
    expect(text, `${name} with ${feature}`).not.toContain("is turned off");
  }
}

test.describe("GET /api/orgs/:org/features", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Feature Read Org");
  });

  test("a new organization has every feature and no overrides", async ({
    api,
  }) => {
    for (const client of [api.owner, api.admin])
      expect(await expectJson(await client.get(org.path("/features")))).toEqual(
        { features: [...allFeatures], overrides: {} },
      );
    for (const client of [api.owner, api.admin, api.member])
      expect(await featuresOf(client, org)).toEqual({
        organization: [...allFeatures],
        own: [...allFeatures],
      });
  });

  test("only administrators see the features", async ({ api }) => {
    await expectError(
      await api.member.get(org.path("/features")),
      403,
      "Only organization administrators may see which features members have.",
    );
    await expectError(
      await api.anonymous.get(org.path("/features")),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(org.path("/features")),
      404,
      "Organization not found.",
    );
  });
});

test.describe("PUT /api/orgs/:org/features", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Feature Choice Org");
  });

  test("chooses the organization's features in a fixed order", async ({
    api,
  }) => {
    expect(
      await expectJson(
        await api.admin.put(org.path("/features"), {
          features: ["expenses", "time", "planning"],
        }),
      ),
    ).toEqual({ features: ["planning", "time", "expenses"], overrides: {} });
    expect(await featuresOf(api.member, org)).toEqual({
      organization: ["planning", "time", "expenses"],
      own: ["planning", "time", "expenses"],
    });
    // None at all is allowed: members, settings and the audit log stay.
    expect(await setOrgFeatures(api, org, [])).toEqual({
      features: [],
      overrides: {},
    });
    expect((await featuresOf(api.member, org)).own).toEqual([]);
    await expectJson(await api.member.get(org.path("/state")));
    await setOrgFeatures(api, org, allFeatures);
  });

  test("records the change in the audit log, once", async ({ api }) => {
    const audited = await createOrg(api, "Feature Audit Org");
    await setOrgFeatures(api, audited, ["planning", "absences"]);
    await setOrgFeatures(api, audited, ["absences", "planning"]);
    const { events } = await expectJson(
      await api.owner.get(audited.path("/audit"), {
        entityType: "organization",
        limit: 5,
      }),
    );
    const changes = events.filter(
      ({ action }: { action: string }) =>
        action === "organization.features_changed",
    );
    expect(changes[0]).toMatchObject({
      summary: "Set the organization's features to Maintenance plan, Absences",
      changes: {
        features: { from: [...allFeatures], to: ["planning", "absences"] },
      },
    });
    // Saving the same features again records nothing.
    expect(changes).toHaveLength(1);
  });

  test("validates the features", async ({ api }) => {
    for (const body of [
      {},
      { features: null },
      { features: "time" },
      { features: ["time", "time"] },
      { features: ["payroll"] },
      { features: ["TIME"] },
      { features: [...allFeatures, "time"] },
    ])
      await expectError(await api.owner.put(org.path("/features"), body), 422);
    expect((await featuresOf(api.owner, org)).organization).toEqual([
      ...allFeatures,
    ]);
  });

  test("only administrators choose the features", async ({ api }) => {
    await expectError(
      await api.member.put(org.path("/features"), { features: [] }),
      403,
      "Only organization administrators may choose the organization's features.",
    );
    await expectError(
      await api.anonymous.put(org.path("/features"), { features: [] }),
      401,
    );
    await expectError(
      await api.outsider.put(org.path("/features"), { features: [] }),
      404,
    );
    expect((await featuresOf(api.member, org)).own).toEqual([...allFeatures]);
  });
});

test.describe("PUT /api/orgs/:org/members/:memberId/features", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Member Feature Org");
  });

  test("turns features on and off for one member", async ({ api }) => {
    await setOrgFeatures(api, org, ["planning", "absences"]);
    const settings = await expectJson(
      await api.admin.put(org.path(`/members/${org.ids.member}/features`), {
        enabled: ["expenses", "time"],
        disabled: ["planning"],
      }),
    );
    expect(settings).toEqual({
      features: ["planning", "absences"],
      overrides: {
        [org.ids.member]: {
          enabled: ["time", "expenses"],
          disabled: ["planning"],
        },
      },
    });
    expect(await featuresOf(api.member, org)).toEqual({
      organization: ["planning", "absences"],
      own: ["absences", "time", "expenses"],
    });
    // Clearing the overrides removes the member from the list.
    expect(await setMemberFeatures(api, org, org.ids.member, [])).toEqual({
      features: ["planning", "absences"],
      overrides: {},
    });
    expect((await featuresOf(api.member, org)).own).toEqual([
      "planning",
      "absences",
    ]);
    await setOrgFeatures(api, org, allFeatures);
  });

  test("records the change in the audit log", async ({ api }) => {
    const member = uid("audited");
    await expectJson(
      await api.owner.post(
        org.path("/team"),
        newMember({ id: member, name: "Audited" }),
      ),
    );
    await setMemberFeatures(api, org, member, [], ["expenses"]);
    // The same overrides again change nothing.
    await setMemberFeatures(api, org, member, [], ["expenses"]);
    const { events } = await expectJson(
      await api.owner.get(org.path("/audit"), { entityId: member }),
    );
    const changes = events.filter(
      ({ action }: { action: string }) => action === "member.features_changed",
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      summary: "Changed the features of Audited (on: none; off: Expenses)",
      changes: { disabledFeatures: { from: [], to: ["expenses"] } },
    });
  });

  test("a feature can't be both on and off", async ({ api }) => {
    await expectError(
      await api.owner.put(org.path(`/members/${org.ids.member}/features`), {
        enabled: ["time"],
        disabled: ["time"],
      }),
      400,
      "A feature can't be both on and off for the same person.",
    );
  });

  test("the member must be on this organization's roster", async ({ api }) => {
    const other = await createOrg(api, "Other Member Feature Org");
    for (const memberId of ["nobody", other.ids.member])
      await expectError(
        await api.owner.put(org.path(`/members/${memberId}/features`), {
          enabled: [],
          disabled: ["time"],
        }),
        404,
        "Team member not found.",
      );
    expect(
      await expectJson(await api.owner.get(other.path("/features"))),
    ).toEqual({ features: [...allFeatures], overrides: {} });
  });

  test("validates the overrides", async ({ api }) => {
    for (const body of [
      {},
      { enabled: [] },
      { disabled: [] },
      { enabled: ["payroll"], disabled: [] },
      { enabled: [], disabled: ["time", "time"] },
      { enabled: "time", disabled: [] },
    ])
      await expectError(
        await api.owner.put(
          org.path(`/members/${org.ids.member}/features`),
          body,
        ),
        422,
      );
  });

  test("only administrators choose a member's features", async ({ api }) => {
    const body = { enabled: [], disabled: ["time"] };
    // Not even their own.
    await expectError(
      await api.member.put(
        org.path(`/members/${org.ids.member}/features`),
        body,
      ),
      403,
      "Only organization administrators may choose a member's features.",
    );
    await expectError(
      await api.anonymous.put(
        org.path(`/members/${org.ids.member}/features`),
        body,
      ),
      401,
    );
    await expectError(
      await api.outsider.put(
        org.path(`/members/${org.ids.member}/features`),
        body,
      ),
      404,
    );
  });
});

test.describe("feature access", { tag: "@api" }, () => {
  test("with a feature off for the organization, nobody may use its routes", async ({
    api,
  }) => {
    const org = await createOrg(api, "Features Off Org");
    await setOrgFeatures(api, org, []);
    for (const client of [api.owner, api.admin, api.member])
      for (const feature of allFeatures)
        await expectFeatureRefused(client, org, org.ids.member, feature);
    // What isn't a feature stays available.
    await expectJson(await api.member.get(org.path("/state")));
    await expectJson(await api.member.get(org.path("/calendar-link")));
    await expectJson(await api.admin.get(org.path("/audit")));
    await expectJson(await api.admin.get(org.path("/features")));
    await expectJson(
      await api.admin.post(org.path("/team"), newMember({ id: uid("staff") })),
    );
    await expectJson(
      await api.member.get(org.path(`/members/${org.ids.member}/summary`), {
        today: "2031-05-05",
      }),
    );
  });

  test("a feature turned off for one member is refused to them only", async ({
    api,
  }) => {
    const org = await createOrg(api, "Member Off Org");
    const ownRoutes: Feature[] = ["planning", "absences", "time", "expenses"];
    await setMemberFeatures(api, org, org.ids.member, [], ownRoutes);
    // Projects need time tracking, so only teams are left.
    expect((await featuresOf(api.member, org)).own).toEqual(["teams"]);
    for (const feature of ownRoutes)
      await expectFeatureRefused(api.member, org, org.ids.member, feature);
    await expectFeatureRefused(api.member, org, org.ids.member, "projects");
    // Administrators keep everything.
    for (const feature of allFeatures)
      await expectFeatureAllowed(api.admin, org, org.ids.member, feature);
  });

  test("a feature turned on for one member opens its routes to them", async ({
    api,
  }) => {
    const org = await createOrg(api, "Member On Org");
    await setOrgFeatures(api, org, []);
    await setMemberFeatures(api, org, org.ids.member, ["time", "expenses"]);
    expect((await featuresOf(api.member, org)).own).toEqual([
      "time",
      "expenses",
    ]);
    const { entry } = await expectJson(
      await api.member.post(org.path("/time/start"), {
        date: "2031-05-05",
        time: "08:00",
      }),
    );
    expect(entry).toMatchObject({ memberId: org.ids.member, endTime: null });
    await expectJson(
      await api.member.fetch(org.path("/expenses"), {
        method: "POST",
        multipart: expenseForm(),
      }),
    );
    await expectFeatureRefused(api.member, org, org.ids.member, "absences");
    await expectFeatureRefused(api.member, org, org.ids.member, "planning");
  });

  test("administrators get the features their active members use", async ({
    api,
  }) => {
    const org = await createOrg(api, "Admin Review Org");
    await setOrgFeatures(api, org, ["planning"]);
    await setMemberFeatures(api, org, org.ids.member, ["expenses"]);
    // To review the member's claims, administrators get expenses too…
    expect((await featuresOf(api.admin, org)).own).toEqual([
      "planning",
      "expenses",
    ]);
    expect((await featuresOf(api.owner, org)).own).toEqual([
      "planning",
      "expenses",
    ]);
    const { expense } = await expectJson(
      await api.member.fetch(org.path("/expenses"), {
        method: "POST",
        multipart: expenseForm(),
      }),
    );
    expect(
      await expectJson(
        await api.admin.post(org.path(`/expenses/${expense.id}/review`), {
          status: "approved",
          note: "",
        }),
      ),
    ).toMatchObject({ expense: { status: "approved" } });
    // …and once the member is inactive, administrators lose it again.
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        team: state.team.map((member: { id: string }) =>
          member.id === org.ids.member ? { ...member, active: false } : member,
        ),
      }),
    );
    expect((await featuresOf(api.admin, org)).own).toEqual(["planning"]);
    await expectFeatureRefused(api.admin, org, org.ids.member, "expenses");
  });

  test("projects need time tracking", async ({ api }) => {
    const org = await createOrg(api, "Projects Need Time Org");
    await setOrgFeatures(api, org, ["projects"]);
    for (const client of [api.owner, api.member]) {
      expect((await featuresOf(client, org)).own).toEqual([]);
      await expectFeatureRefused(client, org, org.ids.member, "projects");
    }
    // A member who has time tracking gets the organization's projects.
    await setMemberFeatures(api, org, org.ids.member, ["time"]);
    expect((await featuresOf(api.member, org)).own).toEqual([
      "time",
      "projects",
    ]);
    expect(
      await expectJson(await api.member.get(org.path("/projects"))),
    ).toMatchObject({ projects: [] });
  });

  test("plan saves respect the member's features", async ({ api }) => {
    const org = await createOrg(api, "Feature Plan Save Org");
    const taskId = uid("task");
    const absenceId = uid("absence");
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        tasks: [
          {
            id: taskId,
            title: "Daily check",
            description: "",
            groupId: null,
            policy: {
              mode: "fixed",
              memberIds: [org.ids.member],
              rotationCycle: "week",
              anchorDate: "2026-01-05",
            },
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            intervalWeeks: 1,
            startDate: "2026-01-05",
            time: null,
          },
        ],
      }),
    );
    await expectJson(
      await api.member.post(org.path("/absences"), {
        id: absenceId,
        memberId: org.ids.member,
        type: "vacation",
        startDate: "2031-05-05",
        endDate: "2031-05-05",
        startTime: null,
        endTime: null,
        note: "",
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    const complete = (current: Record<string, unknown>) => ({
      ...current,
      occurrences: { [`${taskId}:${today}`]: { completed: true } },
    });
    const note = (current: { absences: { id: string }[] }, text: string) => ({
      ...current,
      absences: current.absences.map((absence) =>
        absence.id === absenceId ? { ...absence, note: text } : absence,
      ),
    });
    const memberState = async () =>
      (await expectJson(await api.member.get(org.path("/state")))).state;

    await setMemberFeatures(api, org, org.ids.member, [], ["planning"]);
    await expectError(
      await api.member.put(org.path("/state"), complete(await memberState())),
      403,
      "The maintenance plan is turned off for you in this organization.",
    );
    // A save that leaves the occurrences alone is fine.
    await expectJson(
      await api.member.put(
        org.path("/state"),
        note(await memberState(), "First"),
      ),
    );

    await setMemberFeatures(api, org, org.ids.member, [], ["absences"]);
    await expectError(
      await api.member.put(
        org.path("/state"),
        note(await memberState(), "Second"),
      ),
      403,
      "Absences are turned off for you in this organization.",
    );
    await expectJson(
      await api.member.put(org.path("/state"), complete(await memberState())),
    );
  });

  test("calendar feeds leave out what the member doesn't have", async ({
    api,
  }) => {
    const org = await createOrg(api, "Feature Feed Org");
    const taskId = uid("feed-task");
    const teamId = uid("team");
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        tasks: [
          {
            id: taskId,
            title: "Weekday check",
            description: "",
            groupId: null,
            policy: {
              mode: "fixed",
              memberIds: [org.ids.member],
              rotationCycle: "week",
              anchorDate: "2026-01-05",
            },
            weekdays: [0, 1, 2, 3, 4],
            intervalWeeks: 1,
            startDate: "2026-01-05",
            time: null,
          },
        ],
        teams: [
          {
            id: teamId,
            name: "Sharing",
            shareAbsences: true,
            memberIds: [org.ids.member, org.ids.admin],
          },
        ],
      }),
    );
    const soon = new Date(Date.now() + 10 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const absence = (id: string, memberId: string) => ({
      id,
      memberId,
      type: "vacation",
      startDate: soon,
      endDate: soon,
      startTime: null,
      endTime: null,
      note: "",
    });
    const own = uid("own");
    const colleague = uid("colleague");
    await expectJson(
      await api.member.post(
        org.path("/absences"),
        absence(own, org.ids.member),
      ),
    );
    await expectJson(
      await api.admin.post(
        org.path("/absences"),
        absence(colleague, org.ids.admin),
      ),
    );
    const { url } = await expectJson(
      await api.member.get(org.path("/calendar-link")),
    );
    const feed = async () =>
      (await api.anonymous.get(new URL(url).pathname)).text();
    const has = (text: string, prefix: string) =>
      text.includes(`UID:${prefix}`);
    const absenceUid = (id: string) => `absence-${id}@`;

    let text = await feed();
    expect(has(text, `occurrence-${taskId}:`)).toBe(true);
    expect(has(text, absenceUid(own))).toBe(true);
    expect(has(text, absenceUid(colleague))).toBe(true);

    // Without teams only one's own absences are in the feed.
    await setMemberFeatures(api, org, org.ids.member, [], ["teams"]);
    text = await feed();
    expect(has(text, absenceUid(own))).toBe(true);
    expect(has(text, absenceUid(colleague))).toBe(false);

    // Without absences none are; without the plan no tasks.
    await setMemberFeatures(
      api,
      org,
      org.ids.member,
      [],
      ["absences", "planning"],
    );
    text = await feed();
    expect(has(text, `occurrence-${taskId}:`)).toBe(false);
    expect(has(text, absenceUid(own))).toBe(false);
    expect(has(text, absenceUid(colleague))).toBe(false);
    expect(text).toContain("BEGIN:VCALENDAR");
  });
});

test.describe("permissions per organization", { tag: "@api" }, () => {
  test("one account has its own role and features in each organization", async ({
    api,
  }) => {
    // member@example.com is a team member here…
    const shared = await createOrg(api, "Shared Org");
    await setMemberFeatures(api, shared, shared.ids.member, [], ["expenses"]);
    // …and owns an organization of its own, where nothing is turned off.
    const { organization } = await expectJson(
      await api.member.post("/api/orgs", { name: "Member's Own Org" }),
    );
    const own = `/api/orgs/${organization.slug}`;
    try {
      const { viewer } = await expectJson(await api.member.get(`${own}/state`));
      expect(viewer).toMatchObject({
        role: "owner",
        isAdmin: true,
        features: [...allFeatures],
      });
      expect(
        (await expectJson(await api.member.get(shared.path("/state")))).viewer,
      ).toMatchObject({
        role: "member",
        isAdmin: false,
        features: ["planning", "teams", "absences", "time", "projects"],
      });

      // Expenses: refused in one, allowed in the other.
      await expectError(
        await api.member.get(shared.path("/expenses")),
        403,
        turnedOff("expenses"),
      );
      await expectJson(await api.member.get(`${own}/expenses`));
      // Administration: allowed where they own it, refused where they don't.
      await expectJson(await api.member.get(`${own}/audit`));
      await expectError(
        await api.member.get(shared.path("/audit")),
        403,
        "Only organization administrators may read the audit log.",
      );
      await expectJson(
        await api.member.put(`${own}/features`, { features: ["time"] }),
      );
      await expectError(
        await api.member.put(shared.path("/features"), { features: ["time"] }),
        403,
      );
      // Its own organization's settings don't reach the shared one.
      expect(
        (await expectJson(await api.member.get(shared.path("/state")))).viewer
          .organizationFeatures,
      ).toEqual([...allFeatures]);
      // Neither can be reached through the other's member IDs.
      await expectError(
        await api.member.put(`${own}/members/${shared.ids.member}/features`, {
          enabled: [],
          disabled: [],
        }),
        404,
        "Team member not found.",
      );
    } finally {
      await expectJson(await api.member.delete(own));
    }
  });

  test("a role change in one organization leaves the others alone", async ({
    api,
  }) => {
    const first = await createOrg(api, "First Role Org");
    const second = await createOrg(api, "Second Role Org");
    await expectJson(
      await api.owner.put(first.path(`/members/${first.ids.member}/role`), {
        role: "admin",
      }),
    );
    await expectJson(await api.member.get(first.path("/audit")));
    await expectError(
      await api.member.get(second.path("/audit")),
      403,
      "Only organization administrators may read the audit log.",
    );
    // An administrator of one organization can't act on another's roster.
    await expectError(
      await api.member.put(first.path(`/members/${second.ids.admin}/role`), {
        role: "member",
      }),
      404,
    );
    expect(
      (await expectJson(await api.admin.get(second.path("/state")))).viewer,
    ).toMatchObject({ role: "admin" });
  });
});
