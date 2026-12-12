import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  loadState,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

const feedUrl = /^https?:\/\/[^/]+\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/;

/** A date `offset` days from today (feeds cover about 4 weeks back, 26 ahead). */
function day(offset: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

const compact = (date: string) => date.replaceAll("-", "");

/** The member's feed URL in the organization. */
async function calendarLink(api: Clients, org: TestOrg, as: keyof Clients) {
  const { url } = await expectJson<{ url: string }>(
    await api[as].get(org.path("/calendar-link")),
  );
  expect(url).toMatch(feedUrl);
  return url;
}

/** The feed's path, served by this server whatever origin the URL names. */
const feedPath = (url: string) => new URL(url).pathname;

/** Fetches the public feed without a session and returns its unfolded text. */
async function readFeed(api: Clients, url: string) {
  const response = await api.anonymous.get(feedPath(url));
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return text.replace(/\r\n /g, "");
}

/** The VEVENT whose UID starts with `uid`, as its content lines. */
function event(feed: string, uidPrefix: string) {
  return feed
    .split("BEGIN:VEVENT\r\n")
    .slice(1)
    .map((block) => {
      const lines = block.split("\r\n");
      return lines.slice(0, lines.indexOf("END:VEVENT") + 1);
    })
    .find((lines) => lines.some((line) => line.startsWith(`UID:${uidPrefix}`)));
}

const absenceUid = (id: string) => `absence-${id}@maintenance-planner`;

function newAbsence(
  memberId: string,
  overrides: Partial<{
    type: string;
    startDate: string;
    endDate: string;
    startTime: string | null;
    endTime: string | null;
    note: string;
  }> = {},
) {
  return {
    id: uid("absence"),
    memberId,
    type: "vacation",
    startDate: day(10),
    endDate: day(12),
    startTime: null as string | null,
    endTime: null as string | null,
    note: "",
    ...overrides,
  };
}

async function addAbsence(
  api: Clients,
  org: TestOrg,
  as: keyof Clients,
  body: ReturnType<typeof newAbsence>,
) {
  await expectJson(await api[as].post(org.path("/absences"), body));
  return body.id;
}

/** Applies `change` to the owner's view of the plan and saves it. */
async function changeState(
  api: Clients,
  org: TestOrg,
  // biome-ignore lint/suspicious/noExplicitAny: plan state is checked by the server.
  change: (state: any) => void,
) {
  const state = await loadState(api, org);
  change(state);
  return expectJson(await api.owner.put(org.path("/state"), state));
}

test.describe("calendar link access", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Calendar Access Org");
  });

  test("the link routes need a session", async ({ api }) => {
    for (const response of [
      await api.anonymous.get(org.path("/calendar-link")),
      await api.anonymous.post(org.path("/calendar-link/rotate")),
    ])
      await expectError(response, 401, "Sign in to use the planner.");
  });

  test("non-members get 404 for the link routes", async ({ api }) => {
    for (const response of [
      await api.outsider.get(org.path("/calendar-link")),
      await api.outsider.post(org.path("/calendar-link/rotate")),
      await api.owner.get("/api/orgs/no-such-org/calendar-link"),
    ])
      await expectError(response, 404, "Organization not found.");
  });
});

test.describe("GET /api/orgs/:org/calendar-link", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Calendar Link Org");
  });

  test("returns the same URL on every call", async ({ api }) => {
    for (const account of ["owner", "admin", "member"] as const) {
      const first = await calendarLink(api, org, account);
      expect(await calendarLink(api, org, account)).toBe(first);
    }
  });

  test("gives every person their own URL", async ({ api }) => {
    const urls = await Promise.all(
      (["owner", "admin", "member"] as const).map((account) =>
        calendarLink(api, org, account),
      ),
    );
    expect(new Set(urls).size).toBe(3);
  });

  test("gives a person a separate URL in each organization", async ({
    api,
  }) => {
    const other = await createOrg(api, "Calendar Link Other Org");
    const here = await calendarLink(api, org, "member");
    const there = await calendarLink(api, other, "member");
    expect(there).not.toBe(here);
    const absenceId = await addAbsence(
      api,
      other,
      "member",
      newAbsence(other.ids.member),
    );
    expect(
      event(await readFeed(api, there), absenceUid(absenceId)),
    ).toBeDefined();
    expect(
      event(await readFeed(api, here), absenceUid(absenceId)),
    ).toBeUndefined();
  });
});

test.describe("POST /api/orgs/:org/calendar-link/rotate", {
  tag: "@api",
}, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Calendar Rotate Org");
  });

  test("issues a new URL and revokes the old one", async ({ api }) => {
    const old = await calendarLink(api, org, "member");
    await readFeed(api, old);
    const { url } = await expectJson<{ url: string }>(
      await api.member.post(org.path("/calendar-link/rotate")),
    );
    expect(url).toMatch(feedUrl);
    expect(url).not.toBe(old);
    expect(await calendarLink(api, org, "member")).toBe(url);
    await expectError(
      await api.anonymous.get(feedPath(old)),
      404,
      "Calendar not found.",
    );
    expect(await readFeed(api, url)).toContain("BEGIN:VCALENDAR");
  });

  test("issues a different URL every time", async ({ api }) => {
    const urls = new Set<string>();
    for (let index = 0; index < 3; index++) {
      const { url } = await expectJson<{ url: string }>(
        await api.admin.post(org.path("/calendar-link/rotate")),
      );
      urls.add(url);
    }
    expect(urls.size).toBe(3);
  });

  test("creates a URL for someone who never had one", async ({ api }) => {
    const fresh = await createOrg(api, "Calendar Rotate Fresh Org");
    const { url } = await expectJson<{ url: string }>(
      await api.owner.post(fresh.path("/calendar-link/rotate")),
    );
    expect(url).toMatch(feedUrl);
    expect(await calendarLink(api, fresh, "owner")).toBe(url);
  });

  test("only rotates the caller's own URL", async ({ api }) => {
    const memberUrl = await calendarLink(api, org, "member");
    await expectJson(await api.owner.post(org.path("/calendar-link/rotate")));
    expect(await calendarLink(api, org, "member")).toBe(memberUrl);
    await readFeed(api, memberUrl);
  });
});

test.describe("GET /api/calendar/:file", { tag: "@api" }, () => {
  let org: TestOrg;
  let url: string;
  const taskId = uid("feed-task");
  const timedTaskId = uid("feed-timed-task");
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Calendar Feed Org");
    url = await calendarLink(api, org, "member");
    const policy = {
      mode: "fixed",
      memberIds: [org.ids.member],
      rotationCycle: "week",
      anchorDate: "2026-01-05",
    };
    await changeState(api, org, (state) => {
      state.tasks.push(
        {
          id: taskId,
          title: "Check the boiler",
          description: "Pressure, leaks",
          groupId: null,
          policy,
          weekdays: [0, 1, 2, 3, 4],
          intervalWeeks: 1,
          startDate: "2026-01-05",
          time: null,
        },
        {
          id: timedTaskId,
          title: "Morning backup",
          description: "",
          groupId: null,
          policy,
          weekdays: [0, 1, 2, 3, 4],
          intervalWeeks: 1,
          startDate: "2026-01-05",
          time: "09:30",
        },
      );
    });
  });

  test("serves the feed as iCalendar without caching or referrers", async ({
    api,
  }) => {
    const response = await api.anonymous.get(feedPath(url));
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["content-type"]).toBe("text/calendar; charset=utf-8");
    expect(headers["cache-control"]).toBe("no-store");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["content-disposition"]).toBe(
      'inline; filename="maintenance.ics"',
    );
    const text = await response.text();
    expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(text.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    expect(text).toContain("PRODID:-//Maintenance planner//Calendar feed//EN");
    expect(text).toContain("METHOD:PUBLISH");
    expect(text).toContain("X-WR-CALNAME:Maintenance – member@example.com");
  });

  test("answers the same with or without the .ics extension", async ({
    api,
  }) => {
    const path = feedPath(url);
    const withoutExtension = path.slice(0, -".ics".length);
    const response = await api.anonymous.get(withoutExtension);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(
      "text/calendar; charset=utf-8",
    );
    const strip = (text: string) => text.replace(/^DTSTAMP:.*$/gm, "");
    expect(strip(await response.text())).toBe(
      strip(await (await api.anonymous.get(path)).text()),
    );
  });

  test("works with a signed-in session too", async ({ api }) => {
    const response = await api.outsider.get(feedPath(url));
    expect(response.status()).toBe(200);
  });

  test("lists the person's task occurrences", async ({ api }) => {
    const feed = await readFeed(api, url);
    const allDay = event(feed, `occurrence-${taskId}:`);
    expect(allDay).toBeDefined();
    expect(allDay).toContain("SUMMARY:Check the boiler");
    expect(allDay).toContain("DESCRIPTION:Pressure\\, leaks");
    expect(allDay?.some((line) => line.startsWith("DTSTART;VALUE=DATE:"))).toBe(
      true,
    );
    const timed = event(feed, `occurrence-${timedTaskId}:`);
    expect(timed).toContain("SUMMARY:Morning backup");
    expect(timed).toContain("DURATION:PT30M");
    expect(timed?.find((line) => line.startsWith("DTSTART:"))).toMatch(
      /^DTSTART:\d{8}T093000$/,
    );
    // Other people's feeds don't get them.
    const adminFeed = await readFeed(
      api,
      await calendarLink(api, org, "admin"),
    );
    expect(event(adminFeed, `occurrence-${taskId}:`)).toBeUndefined();
  });

  test("lists the person's own absences, pending ones marked", async ({
    api,
  }) => {
    const pending = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member, {
        startDate: day(20),
        endDate: day(22),
        note: "Wedding; family",
      }),
    );
    const approved = await addAbsence(
      api,
      org,
      "admin",
      newAbsence(org.ids.member, {
        type: "sick",
        startDate: day(30),
        endDate: day(30),
      }),
    );
    const feed = await readFeed(api, url);
    expect(event(feed, absenceUid(pending))).toEqual([
      `UID:${absenceUid(pending)}`,
      expect.stringMatching(/^DTSTAMP:\d{8}T\d{6}Z$/),
      `DTSTART;VALUE=DATE:${compact(day(20))}`,
      `DTEND;VALUE=DATE:${compact(day(23))}`,
      "TRANSP:TRANSPARENT",
      "SUMMARY:Holiday (pending approval)",
      "DESCRIPTION:Wedding\\; family",
      "END:VEVENT",
    ]);
    const approvedEvent = event(feed, absenceUid(approved));
    expect(approvedEvent).toContain("SUMMARY:Sick");
    expect(approvedEvent).toContain(`DTSTART;VALUE=DATE:${compact(day(30))}`);
    expect(approvedEvent).toContain(`DTEND;VALUE=DATE:${compact(day(31))}`);

    // Approving it drops the pending mark.
    await expectJson(
      await api.admin.post(org.path(`/absences/${pending}/review`), {
        status: "approved",
      }),
    );
    expect(event(await readFeed(api, url), absenceUid(pending))).toContain(
      "SUMMARY:Holiday",
    );
  });

  test("repeats partial-day absences on each date", async ({ api }) => {
    const id = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member, {
        type: "training",
        startDate: day(40),
        endDate: day(42),
        startTime: "09:00",
        endTime: "12:00",
      }),
    );
    const lines = event(await readFeed(api, url), absenceUid(id));
    expect(lines).toContain(`DTSTART:${compact(day(40))}T090000`);
    expect(lines).toContain("DURATION:PT180M");
    expect(lines).toContain("RRULE:FREQ=DAILY;COUNT=3");
    expect(lines).toContain("SUMMARY:Training (pending approval)");
  });

  test("leaves out rejected absences and those outside the window", async ({
    api,
  }) => {
    const rejected = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member, { startDate: day(50), endDate: day(50) }),
    );
    await expectJson(
      await api.admin.post(org.path(`/absences/${rejected}/review`), {
        status: "rejected",
      }),
    );
    const farFuture = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member, {
        startDate: "2031-03-03",
        endDate: "2031-03-07",
      }),
    );
    const longAgo = await addAbsence(
      api,
      org,
      "member",
      newAbsence(org.ids.member, {
        startDate: "2020-03-02",
        endDate: "2020-03-06",
      }),
    );
    const feed = await readFeed(api, url);
    for (const id of [rejected, farFuture, longAgo])
      expect(event(feed, absenceUid(id))).toBeUndefined();
  });

  test("shows teammates' absences without notes only in absence-sharing teams", async ({
    api,
  }) => {
    const teamOrg = await createOrg(api, "Calendar Feed Team Org");
    const memberUrl = await calendarLink(api, teamOrg, "member");
    const adminAbsence = await addAbsence(
      api,
      teamOrg,
      "admin",
      newAbsence(teamOrg.ids.admin, { note: "Private reason" }),
    );
    const ownerAbsence = await addAbsence(
      api,
      teamOrg,
      "owner",
      newAbsence(teamOrg.ids.owner),
    );
    expect(
      event(await readFeed(api, memberUrl), absenceUid(adminAbsence)),
    ).toBeUndefined();

    const teamId = uid("team");
    await changeState(api, teamOrg, (state) => {
      state.teams.push({
        id: teamId,
        name: "Not sharing",
        shareAbsences: false,
        memberIds: [teamOrg.ids.member, teamOrg.ids.admin],
      });
    });
    expect(
      event(await readFeed(api, memberUrl), absenceUid(adminAbsence)),
    ).toBeUndefined();

    await changeState(api, teamOrg, (state) => {
      for (const team of state.teams)
        if (team.id === teamId) team.shareAbsences = true;
    });
    const feed = await readFeed(api, memberUrl);
    const shared = event(feed, absenceUid(adminAbsence));
    expect(shared).toContain("SUMMARY:manager@example.com – Holiday");
    expect(shared?.some((line) => line.startsWith("DESCRIPTION:"))).toBe(false);
    expect(feed).not.toContain("Private reason");
    // The owner is not in the team.
    expect(event(feed, absenceUid(ownerAbsence))).toBeUndefined();
    // The admin sees the member's absences the same way.
    const memberAbsence = await addAbsence(
      api,
      teamOrg,
      "member",
      newAbsence(teamOrg.ids.member),
    );
    expect(
      event(
        await readFeed(api, await calendarLink(api, teamOrg, "admin")),
        absenceUid(memberAbsence),
      ),
    ).toContain("SUMMARY:member@example.com – Holiday (pending approval)");
  });

  test("an unknown token is 404", async ({ api }) => {
    for (const file of [
      "unknown-token.ics",
      "unknown-token",
      ".ics",
      `${"A".repeat(43)}.ics`,
    ])
      await expectError(
        await api.anonymous.get(`/api/calendar/${file}`),
        404,
        "Calendar not found.",
      );
  });
});

test.describe("calendar feed revocation", { tag: "@api" }, () => {
  test("unlinking the account revokes the feed", async ({ api }) => {
    const org = await createOrg(api, "Calendar Unlink Org");
    const old = await calendarLink(api, org, "member");
    await readFeed(api, old);
    await expectJson(
      await api.owner.post(org.path(`/team/${org.ids.member}/unlink`)),
    );
    await expectError(
      await api.anonymous.get(feedPath(old)),
      404,
      "Calendar not found.",
    );
    // Signing in again links the account and issues a new URL.
    await expectJson(await api.member.get("/api/session"));
    const renewed = await calendarLink(api, org, "member");
    expect(renewed).not.toBe(old);
    await readFeed(api, renewed);
    await expectError(
      await api.anonymous.get(feedPath(old)),
      404,
      "Calendar not found.",
    );
  });

  test("deactivating the member revokes the feed", async ({ api }) => {
    const org = await createOrg(api, "Calendar Deactivate Org");
    const old = await calendarLink(api, org, "member");
    await readFeed(api, old);
    const setActive = (active: boolean) =>
      changeState(api, org, (state) => {
        for (const member of state.team)
          if (member.id === org.ids.member) member.active = active;
      });
    await setActive(false);
    await expectError(
      await api.anonymous.get(feedPath(old)),
      404,
      "Calendar not found.",
    );
    await expectError(
      await api.member.get(org.path("/calendar-link")),
      404,
      "Organization not found.",
    );
    // Reactivating issues a new URL; the old one stays revoked.
    await setActive(true);
    const renewed = await calendarLink(api, org, "member");
    expect(renewed).not.toBe(old);
    await readFeed(api, renewed);
    await expectError(
      await api.anonymous.get(feedPath(old)),
      404,
      "Calendar not found.",
    );
  });

  test("deleting the organization revokes its feeds", async ({ api }) => {
    const org = await createOrg(api, "Calendar Delete Org");
    const url = await calendarLink(api, org, "member");
    await readFeed(api, url);
    await expectJson(await api.owner.delete(org.path()));
    await expectError(
      await api.anonymous.get(feedPath(url)),
      404,
      "Calendar not found.",
    );
  });
});
