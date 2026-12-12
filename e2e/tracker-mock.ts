/**
 * A fake GitHub and Jira for end-to-end tests. The app sends every tracker call
 * here (`TRACKER_API_OVERRIDE`) with the original host as the first path
 * segment, e.g. `/api.github.com/user`. Tests reset and inspect it through the
 * `/_…` endpoints. It runs as the `tracker-mock` service in compose.test.yaml.
 */

interface MockIssue {
  title: string;
  state: "open" | "closed";
  pullRequest?: boolean;
}

interface MockJiraIssue {
  summary: string;
  status: string;
  category: "new" | "indeterminate" | "done";
}

interface Worklog {
  id: string;
  issue: string;
  started: string;
  timeSpentSeconds: number;
  comment: string;
}

const GITHUB_TOKEN = "Bearer ghp_valid";
const JIRA_AUTH = `Basic ${btoa("bot@example.com:jira-token")}`;

function initialState() {
  return {
    github: new Map<number, MockIssue>([
      [1, { title: "Leaking valve", state: "open" }],
      [2, { title: "Noisy motor", state: "open" }],
      [3, { title: "Bump dependencies", state: "open", pullRequest: true }],
      [4, { title: "Old bug", state: "closed" }],
    ]),
    jira: new Map<string, MockJiraIssue>([
      [
        "OPS-7",
        {
          summary: "Check boiler",
          status: "In Progress",
          category: "indeterminate",
        },
      ],
      ["OPS-8", { summary: "Order filters", status: "To Do", category: "new" }],
      ["OPS-9", { summary: "Paint fence", status: "Done", category: "done" }],
    ]),
    worklogs: [] as Worklog[],
    failJira: false,
    nextWorklog: 100,
  };
}

let state = initialState();

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function githubIssue(number: number, issue: MockIssue) {
  return {
    number,
    title: issue.title,
    state: issue.state,
    html_url: `https://github.com/acme/pumps/issues/${number}`,
    ...(issue.pullRequest ? { pull_request: {} } : {}),
  };
}

function jiraIssue(key: string, issue: MockJiraIssue) {
  return {
    key,
    fields: {
      summary: issue.summary,
      status: { name: issue.status, statusCategory: { key: issue.category } },
    },
  };
}

function adfText(comment: unknown): string {
  return JSON.stringify(comment).match(/"text":"([^"]*)"/)?.[1] ?? "";
}

async function github(request: Request, path: string): Promise<Response> {
  const auth = request.headers.get("authorization");
  if (auth && auth !== GITHUB_TOKEN)
    return json({ message: "Bad credentials" }, 401);
  if (path === "/user")
    return auth ? json({ login: "mock-bot" }) : json({}, 401);
  if (path === "/repos/acme/pumps/issues")
    return json(
      [...state.github]
        .filter(([, issue]) => issue.state === "open")
        .reverse()
        .map(([number, issue]) => githubIssue(number, issue)),
    );
  const single = path.match(/^\/repos\/acme\/pumps\/issues\/(\d+)$/);
  const issue = single && state.github.get(Number(single[1]));
  if (single && issue) return json(githubIssue(Number(single[1]), issue));
  return json({ message: "Not Found" }, 404);
}

async function jira(request: Request, path: string): Promise<Response> {
  if (request.headers.get("authorization") !== JIRA_AUTH)
    return json({ errorMessages: ["Unauthorized"] }, 401);
  if (path === "/rest/api/3/myself") return json({ displayName: "Mock Jira" });
  if (path === "/rest/api/3/search/jql" && request.method === "POST") {
    const { jql } = (await request.json()) as { jql: string };
    const keys = jql.match(/^key in \((.*)\)$/)?.[1]?.split(",");
    const issues = [...state.jira].filter(([key, issue]) =>
      keys ? keys.includes(key) : issue.category !== "done",
    );
    return json({
      issues: issues.map(([key, issue]) => jiraIssue(key, issue)),
    });
  }
  const single = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/);
  if (single) {
    const [, key = ""] = single;
    const issue = state.jira.get(key);
    return issue ? json(jiraIssue(key, issue)) : json({}, 404);
  }
  const worklog = path.match(
    /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/worklog(?:\/(\d+))?$/,
  );
  if (worklog) {
    if (state.failJira) return json({ errorMessages: ["Boom"] }, 500);
    const [, issue = "", id] = worklog;
    if (request.method === "DELETE") {
      state.worklogs = state.worklogs.filter((entry) => entry.id !== id);
      return new Response(null, { status: 204 });
    }
    const body = (await request.json()) as {
      started: string;
      timeSpentSeconds: number;
      comment: unknown;
    };
    const saved: Worklog = {
      id: id ?? String(state.nextWorklog++),
      issue,
      started: body.started,
      timeSpentSeconds: body.timeSpentSeconds,
      comment: adfText(body.comment),
    };
    if (id && !state.worklogs.some((entry) => entry.id === id))
      return json({}, 404);
    state.worklogs = [
      ...state.worklogs.filter((entry) => entry.id !== saved.id),
      saved,
    ];
    return json({ id: saved.id }, id ? 200 : 201);
  }
  return json({}, 404);
}

Bun.serve({
  port: 4000,
  async fetch(request) {
    const url = new URL(request.url);
    const [, host = "", ...rest] = url.pathname.split("/");
    const path = `/${rest.join("/")}`;
    if (url.pathname === "/_health") return json({ ok: true });
    if (url.pathname === "/_reset") {
      state = initialState();
      return json({ ok: true });
    }
    if (url.pathname === "/_state") return json({ worklogs: state.worklogs });
    if (url.pathname === "/_jira/fail") {
      state.failJira = ((await request.json()) as { fail: boolean }).fail;
      return json({ ok: true });
    }
    const githubChange = url.pathname.match(/^\/_github\/issues\/(\d+)$/);
    if (githubChange) {
      state.github.set(
        Number(githubChange[1]),
        (await request.json()) as MockIssue,
      );
      return json({ ok: true });
    }
    if (host === "api.github.com") return github(request, path);
    if (host === "acme.atlassian.net") return jira(request, path);
    return json({ message: `Unknown host ${host}` }, 404);
  },
});
