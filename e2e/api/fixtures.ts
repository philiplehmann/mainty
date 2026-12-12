import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type APIRequestContext,
  type APIResponse,
  type Browser,
  test as base,
  expect,
  request,
} from "@playwright/test";
import { signInWith } from "../auth";

/**
 * API tests call the REST API directly, without the UI. Each account signs in
 * once per worker through Keycloak in a browser; its cookies then back a plain
 * request context. Every spec creates its own organization (see `createOrg`),
 * so specs neither depend on nor disturb each other or the seeded data.
 */

const baseURL = "http://localhost:3100";

const credentials = {
  /** Creates the test organizations, so it owns them. */
  owner: { email: "admin@example.com", password: "admin123" },
  admin: { email: "manager@example.com", password: "manager123" },
  member: { email: "member@example.com", password: "member123" },
  /**
   * A second team member, to check what members see of each other. Not added
   * by `createOrg`; specs that need them call `addColleague`.
   */
  colleague: { email: "colleague@example.com", password: "colleague123" },
  /** Signed in, but never on the roster of a test organization. */
  outsider: { email: "groupmember@example.com", password: "groupmember123" },
  /** In the Keycloak groups `planner-owners`; for role-mapping tests. */
  groupOwner: { email: "groupowner@example.com", password: "groupowner123" },
  /** In the Keycloak group `planner-admins`. */
  groupAdmin: { email: "groupadmin@example.com", password: "groupadmin123" },
} as const;

export type Account = keyof typeof credentials;

type Body = Record<string, unknown> | unknown[];
type Options = NonNullable<Parameters<APIRequestContext["fetch"]>[1]>;

/** Where each worker appends the requests it made, for coverage.api.ts. */
export function callLogDir(outputDir: string) {
  return join(outputDir, "api-calls");
}

/**
 * A request context with JSON helpers. Responses never throw on status. Every
 * request is logged (method, path, status) so `coverage.api.ts` can check that
 * each API route was called with success and error outcomes.
 */
export class Client {
  constructor(
    readonly context: APIRequestContext,
    private readonly log: (call: ApiCall) => void,
  ) {}

  async fetch(path: string, options: Options = {}) {
    const response = await this.context.fetch(path, options);
    this.log({
      method: (options.method ?? "GET").toUpperCase(),
      path: new URL(response.url()).pathname,
      status: response.status(),
    });
    return response;
  }
  /** `params` entries that are `undefined` are left out of the query. */
  get(
    path: string,
    params?: Record<string, string | number | boolean | undefined>,
    options: Options = {},
  ) {
    const query = params
      ? (Object.fromEntries(
          Object.entries(params).filter(([, value]) => value !== undefined),
        ) as Record<string, string | number | boolean>)
      : undefined;
    return this.fetch(path, { ...options, method: "GET", params: query });
  }
  post(path: string, data?: Body, options: Options = {}) {
    return this.fetch(path, { ...options, method: "POST", data });
  }
  put(path: string, data?: Body, options: Options = {}) {
    return this.fetch(path, { ...options, method: "PUT", data });
  }
  patch(path: string, data?: Body, options: Options = {}) {
    return this.fetch(path, { ...options, method: "PATCH", data });
  }
  delete(path: string, options: Options = {}) {
    return this.fetch(path, { ...options, method: "DELETE" });
  }
}

export type ApiCall = { method: string; path: string; status: number };

export type Clients = Record<Account, Client> & {
  /** No session at all. */
  anonymous: Client;
};

async function signedInContext(browser: Browser, account: Account) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await signInWith(page, credentials[account]);
  const storageState = await context.storageState();
  await context.close();
  return request.newContext({ baseURL, storageState });
}

export const test = base.extend<
  object,
  {
    api: Clients;
    openContexts: APIRequestContext[];
    logCall: (call: ApiCall) => void;
  }
>({
  logCall: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring.
    async ({}, use, workerInfo) => {
      const dir = callLogDir(workerInfo.project.outputDir);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${process.pid}-${workerInfo.workerIndex}.jsonl`);
      await use((call) => appendFileSync(file, `${JSON.stringify(call)}\n`));
    },
    { scope: "worker" },
  ],
  openContexts: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring.
    async ({}, use) => {
      const contexts: APIRequestContext[] = [];
      await use(contexts);
      await Promise.all(contexts.map((context) => context.dispose()));
    },
    { scope: "worker" },
  ],
  api: [
    async ({ browser, openContexts, logCall }, use) => {
      const accounts = Object.keys(credentials) as Account[];
      const clients = Object.fromEntries(
        await Promise.all(
          accounts.map(async (account) => {
            const context = await signedInContext(browser, account);
            openContexts.push(context);
            return [account, new Client(context, logCall)];
          }),
        ),
      ) as Clients;
      const anonymous = await request.newContext({ baseURL });
      openContexts.push(anonymous);
      clients.anonymous = new Client(anonymous, logCall);
      await use(clients);
    },
    { scope: "worker" },
  ],
});

export { expect };

/**
 * Asserts the status and returns the parsed JSON body. The failure message
 * includes the response body, which usually names the problem.
 */
// biome-ignore lint/suspicious/noExplicitAny: test bodies are checked by assertions.
export async function expectJson<T = any>(
  response: APIResponse,
  status = 200,
): Promise<T> {
  const text = await response.text();
  expect(
    response.status(),
    `${response.url()} answered ${response.status()}: ${text}`,
  ).toBe(status);
  return (text ? JSON.parse(text) : undefined) as T;
}

/**
 * The value, failing the test when it's missing, e.g. an index past the end
 * of a list the test expected to be longer.
 */
export function present<T>(value: T | undefined, what = "value"): T {
  if (value === undefined) throw new Error(`Expected a ${what}.`);
  return value;
}

/** Asserts an error response: the status and, optionally, the message. */
export async function expectError(
  response: APIResponse,
  status: number,
  message?: string | RegExp,
) {
  const body = await expectJson<{ error?: string }>(response, status);
  if (message !== undefined) expect(body.error).toMatch(message);
  return body;
}

const unique = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A unique ID with a readable prefix; IDs are unique across organizations. */
export function uid(prefix: string) {
  return `${prefix}-${unique()}`;
}

/** A working schedule of Monday to Friday, all day (weekday 0 is Monday). */
export function weekdaySchedule() {
  return {
    rules: [
      {
        id: "weekdays",
        weekdays: [0, 1, 2, 3, 4],
        startTime: null,
        endTime: null,
        intervalWeeks: 1,
        startDate: "2020-01-06",
        endDate: null,
      },
    ],
    exceptions: [],
  };
}

/** A roster entry as `POST /team` takes it. */
export function newMember(
  overrides: Partial<{
    id: string;
    name: string;
    email: string | null;
    active: boolean;
    weeklyHours: number | null;
    vacationDays: number | null;
  }> = {},
) {
  return {
    id: uid("member"),
    name: "Extra Member",
    email: null,
    active: true,
    schedule: weekdaySchedule(),
    weeklyHours: 40,
    vacationDays: 25,
    ...overrides,
  };
}

export type TestOrg = {
  slug: string;
  id: string;
  /** `/api/orgs/<slug>` followed by `path`. */
  path: (path?: string) => string;
  /** Roster IDs of the signed-in accounts. */
  ids: { owner: string; admin: string; member: string };
};

/**
 * A fresh organization owned by `owner`, with `admin` as administrator and
 * `member` as team member, all linked to their accounts. `outsider` is not on
 * the roster.
 */
export async function createOrg(api: Clients, name = "API Test Org") {
  const { organization } = await expectJson<{
    organization: { id: string; slug: string; teamMemberId: string };
  }>(await api.owner.post("/api/orgs", { name }));
  const path = (suffix = "") => `/api/orgs/${organization.slug}${suffix}`;
  const ids = {
    owner: organization.teamMemberId,
    admin: uid(`${organization.slug}-admin`),
    member: uid(`${organization.slug}-member`),
  };
  for (const [id, account] of [
    [ids.admin, credentials.admin],
    [ids.member, credentials.member],
  ] as const) {
    const member = newMember({ id, name: account.email, email: account.email });
    let response = await api.owner.post(path("/team"), member);
    // Another test process's session check can link these accounts into the
    // new organization mid-request, moving its revision on: retry once.
    if (response.status() === 409)
      response = await api.owner.post(path("/team"), member);
    await expectJson(response);
  }
  // The session check links roster entries to the accounts with that email.
  await expectJson(await api.admin.get("/api/session"));
  await expectJson(await api.member.get("/api/session"));
  await expectJson(
    await api.owner.put(path(`/members/${ids.admin}/role`), { role: "admin" }),
  );
  return { slug: organization.slug, id: organization.id, path, ids };
}

/** Puts the `colleague` account on the roster as a team member; returns its ID. */
export async function addColleague(api: Clients, org: TestOrg) {
  const member = newMember({
    id: uid(`${org.slug}-colleague`),
    name: credentials.colleague.email,
    email: credentials.colleague.email,
  });
  let response = await api.owner.post(org.path("/team"), member);
  // See createOrg: a concurrent session check can move the revision on.
  if (response.status() === 409)
    response = await api.owner.post(org.path("/team"), member);
  await expectJson(response);
  await expectJson(await api.colleague.get("/api/session"));
  return member.id;
}

/** The organization's current plan state, as the owner sees it. */
export async function loadState(api: Clients, org: TestOrg) {
  const { state } = await expectJson(await api.owner.get(org.path("/state")));
  return state;
}
