import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  loadState,
  present,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

/**
 * Public holiday calendars, one per region: administrators import holidays
 * from a source (date-holidays is built in; OpenHolidays is served by the
 * app's test stand-in) or enter them by hand, and assign members to a region.
 * A member's public holidays are days off in the plan, contract targets and
 * holiday balances.
 */

type Calendar = {
  id: string;
  name: string;
  source: { provider: string; country: string; region: string | null } | null;
  holidays: { date: string; name: string; custom: boolean }[];
};

async function calendars(api: Clients, org: TestOrg): Promise<Calendar[]> {
  return (await loadState(api, org)).holidayCalendars;
}

async function createCalendar(
  api: Clients,
  org: TestOrg,
  body: { name: string; source: Calendar["source"]; memberIds?: string[] },
) {
  const { calendarId } = await expectJson<{ calendarId: string }>(
    await api.owner.post(org.path("/holidays"), body),
  );
  return calendarId;
}

async function assign(
  api: Clients,
  org: TestOrg,
  memberId: string,
  calendarId: string | null,
  client = api.owner,
) {
  const state = await loadState(api, org);
  return client.put(org.path("/state"), {
    ...state,
    team: state.team.map((member: { id: string }) =>
      member.id === memberId
        ? { ...member, holidayCalendarId: calendarId }
        : member,
    ),
  });
}

test.describe("GET /api/orgs/:org/holidays/sources", { tag: "@api" }, () => {
  test("lists the sources for administrators", async ({ api }) => {
    const org = await createOrg(api, "Holiday Sources Org");
    expect(
      await expectJson(await api.admin.get(org.path("/holidays/sources"))),
    ).toEqual({
      sources: [
        { provider: "date-holidays", available: true },
        { provider: "openholidays", available: true },
      ],
    });
    await expectError(
      await api.member.get(org.path("/holidays/sources")),
      403,
      /administrators/i,
    );
    await expectError(
      await api.outsider.get(org.path("/holidays/sources")),
      404,
    );
  });
});

test.describe("GET /api/orgs/:org/holidays/countries", { tag: "@api" }, () => {
  test("lists each source's countries", async ({ api }) => {
    const org = await createOrg(api, "Holiday Countries Org");
    const builtIn = await expectJson(
      await api.owner.get(org.path("/holidays/countries"), {
        provider: "date-holidays",
      }),
    );
    expect(builtIn.countries).toContainEqual({
      code: "CH",
      name: "Switzerland",
    });
    expect(
      await expectJson(
        await api.owner.get(org.path("/holidays/countries"), {
          provider: "openholidays",
        }),
      ),
    ).toEqual({
      countries: [
        { code: "PL", name: "Poland" },
        { code: "CH", name: "Switzerland" },
      ],
    });
    await expectError(
      await api.owner.get(org.path("/holidays/countries"), {
        provider: "nowhere",
      }),
      422,
    );
    await expectError(
      await api.member.get(org.path("/holidays/countries"), {
        provider: "date-holidays",
      }),
      403,
    );
  });
});

test.describe("GET /api/orgs/:org/holidays/regions", { tag: "@api" }, () => {
  test("lists regions down to towns where the source has them", async ({
    api,
  }) => {
    const org = await createOrg(api, "Holiday Regions Org");
    const cantons = await expectJson(
      await api.owner.get(org.path("/holidays/regions"), {
        provider: "date-holidays",
        country: "CH",
      }),
    );
    expect(cantons.regions).toContainEqual({
      code: "AG",
      name: "Canton of Aargau",
    });
    expect(
      await expectJson(
        await api.owner.get(org.path("/holidays/regions"), {
          provider: "openholidays",
          country: "CH",
        }),
      ),
    ).toEqual({
      regions: [
        { code: "CH-AG", name: "Aargau" },
        { code: "CH-AG-AA", name: "Aargau › Aarau" },
        { code: "CH-AG-AA-AA", name: "Aargau › Aarau › Aarau" },
      ],
    });
    await expectError(
      await api.owner.get(org.path("/holidays/regions"), {
        provider: "openholidays",
        country: "FR",
      }),
      400,
      /doesn't know/,
    );
    await expectError(
      await api.member.get(org.path("/holidays/regions"), {
        provider: "date-holidays",
        country: "CH",
      }),
      403,
    );
  });
});

test.describe("GET /api/orgs/:org/holidays/suggestions", {
  tag: "@api",
}, () => {
  test("lists a year's holidays of a region", async ({ api }) => {
    const org = await createOrg(api, "Holiday Suggestions Org");
    const aargau = await expectJson(
      await api.owner.get(org.path("/holidays/suggestions"), {
        provider: "date-holidays",
        country: "CH",
        region: "AG",
        year: 2031,
      }),
    );
    expect(aargau.holidays).toContainEqual({
      date: "2031-01-02",
      name: "Berchtoldstag",
      type: "public",
    });
    const aarau = await expectJson(
      await api.owner.get(org.path("/holidays/suggestions"), {
        provider: "openholidays",
        country: "CH",
        region: "CH-AG-AA-AA",
        year: 2031,
      }),
    );
    expect(
      aarau.holidays.map((holiday: { date: string }) => holiday.date),
    ).toEqual(["2031-01-01", "2031-01-02", "2031-08-01", "2031-12-25"]);
    await expectError(
      await api.owner.get(org.path("/holidays/suggestions"), {
        provider: "date-holidays",
        country: "CH",
        region: "XX",
        year: 2031,
      }),
      400,
      /doesn't know/,
    );
    await expectError(
      await api.owner.get(org.path("/holidays/suggestions"), {
        provider: "date-holidays",
        country: "CH",
        year: 1500,
      }),
      422,
    );
    await expectError(
      await api.member.get(org.path("/holidays/suggestions"), {
        provider: "date-holidays",
        country: "CH",
        year: 2031,
      }),
      403,
    );
  });
});

test.describe("POST /api/orgs/:org/holidays", { tag: "@api" }, () => {
  test("adds a region with or without a source", async ({ api }) => {
    const org = await createOrg(api, "Holiday Create Org");
    const aarau = await createCalendar(api, org, {
      name: "  Aarau ",
      source: {
        provider: "openholidays",
        country: "CH",
        region: "CH-AG-AA-AA",
      },
    });
    const own = await createCalendar(api, org, {
      name: "Head office",
      source: null,
    });
    expect(await calendars(api, org)).toEqual([
      {
        id: aarau,
        name: "Aarau",
        source: {
          provider: "openholidays",
          country: "CH",
          region: "CH-AG-AA-AA",
        },
        holidays: [],
      },
      { id: own, name: "Head office", source: null, holidays: [] },
    ]);
  });

  test("refuses duplicates, bad input and non-administrators", async ({
    api,
  }) => {
    const org = await createOrg(api, "Holiday Create Errors Org");
    await createCalendar(api, org, { name: "Katowice", source: null });
    await expectError(
      await api.owner.post(org.path("/holidays"), {
        name: "katowice",
        source: null,
      }),
      409,
      /already/,
    );
    await expectError(
      await api.owner.post(org.path("/holidays"), {
        name: "   ",
        source: null,
      }),
      400,
      /name/,
    );
    await expectError(
      await api.owner.post(org.path("/holidays"), {
        name: "Nowhere",
        source: {
          provider: "date-holidays",
          country: "Switzerland",
          region: null,
        },
      }),
      422,
    );
    await expectError(
      await api.member.post(org.path("/holidays"), {
        name: "Mine",
        source: null,
      }),
      403,
    );
  });
});

test.describe("PUT /api/orgs/:org/holidays/:calendarId", {
  tag: "@api",
}, () => {
  test("renames a region and changes its source", async ({ api }) => {
    const org = await createOrg(api, "Holiday Update Org");
    const id = await createCalendar(api, org, { name: "Polska", source: null });
    const { state } = await expectJson(
      await api.admin.put(org.path(`/holidays/${id}`), {
        name: "Katowice",
        source: { provider: "date-holidays", country: "PL", region: null },
      }),
    );
    expect(state.holidayCalendars).toEqual([
      {
        id,
        name: "Katowice",
        source: { provider: "date-holidays", country: "PL", region: null },
        holidays: [],
      },
    ]);
    await expectError(
      await api.owner.put(org.path(`/holidays/${uid("missing")}`), {
        name: "Gone",
        source: null,
      }),
      404,
    );
    await expectError(
      await api.member.put(org.path(`/holidays/${id}`), {
        name: "Mine",
        source: null,
      }),
      403,
    );
  });

  test("assigns exactly the given members, moving them between regions", async ({
    api,
  }) => {
    const org = await createOrg(api, "Holiday Assign Members Org");
    const aarau = await createCalendar(api, org, {
      name: "Aarau",
      source: null,
      memberIds: [org.ids.member, org.ids.admin],
    });
    const katowice = await createCalendar(api, org, {
      name: "Katowice",
      source: null,
    });
    const regionOf = (state: {
      team: { id: string; holidayCalendarId: string | null }[];
    }) =>
      Object.fromEntries(
        state.team.map((member) => [member.id, member.holidayCalendarId]),
      );
    expect(regionOf(await loadState(api, org))).toEqual({
      [org.ids.owner]: null,
      [org.ids.admin]: aarau,
      [org.ids.member]: aarau,
    });
    const { state } = await expectJson(
      await api.owner.put(org.path(`/holidays/${katowice}`), {
        name: "Katowice",
        source: null,
        memberIds: [org.ids.member],
      }),
    );
    expect(regionOf(state)).toEqual({
      [org.ids.owner]: null,
      [org.ids.admin]: aarau,
      [org.ids.member]: katowice,
    });
    // Leaving the list out keeps everyone where they are.
    await expectJson(
      await api.owner.put(org.path(`/holidays/${aarau}`), {
        name: "Aarau AG",
        source: null,
      }),
    );
    expect(regionOf(await loadState(api, org))[org.ids.admin]).toBe(aarau);
    await expectError(
      await api.owner.put(org.path(`/holidays/${aarau}`), {
        name: "Aarau AG",
        source: null,
        memberIds: [uid("stranger")],
      }),
      400,
      /roster/,
    );
  });
});

test.describe("PUT /api/orgs/:org/holidays/:calendarId/years/:year", {
  tag: "@api",
}, () => {
  test("replaces one year's holidays", async ({ api }) => {
    const org = await createOrg(api, "Holiday Year Org");
    const id = await createCalendar(api, org, {
      name: "Aarau",
      source: { provider: "date-holidays", country: "CH", region: "AG" },
    });
    const day = (date: string, name: string, custom = false) => ({
      date,
      name,
      custom,
    });
    await expectJson(
      await api.owner.put(org.path(`/holidays/${id}/years/2030`), {
        holidays: [day("2030-12-25", "Christmas Day")],
      }),
    );
    await expectJson(
      await api.owner.put(org.path(`/holidays/${id}/years/2031`), {
        holidays: [
          day("2031-08-01", "Bundesfeiertag"),
          day("2031-01-01", " New Year's Day "),
          day("2031-06-12", "Maienzug", true),
        ],
      }),
    );
    // Saving 2031 again replaces only 2031.
    await expectJson(
      await api.owner.put(org.path(`/holidays/${id}/years/2031`), {
        holidays: [
          day("2031-01-01", "New Year's Day"),
          day("2031-08-01", "Bundesfeiertag"),
        ],
      }),
    );
    expect(present((await calendars(api, org))[0]).holidays).toEqual([
      day("2030-12-25", "Christmas Day"),
      day("2031-01-01", "New Year's Day"),
      day("2031-08-01", "Bundesfeiertag"),
    ]);
  });

  test("refuses bad years and days", async ({ api }) => {
    const org = await createOrg(api, "Holiday Year Errors Org");
    const id = await createCalendar(api, org, { name: "HQ", source: null });
    const put = (year: string, holidays: unknown[], client = api.owner) =>
      client.put(org.path(`/holidays/${id}/years/${year}`), { holidays });
    await expectError(await put("20x1", []), 400, /year/);
    await expectError(
      await put("2031", [
        { date: "2032-01-01", name: "Next year", custom: true },
      ]),
      400,
      /not a date in 2031/,
    );
    await expectError(
      await put("2031", [
        { date: "2031-01-01", name: "One", custom: true },
        { date: "2031-01-01", name: "Two", custom: true },
      ]),
      400,
      /twice/,
    );
    await expectError(
      await put("2031", [{ date: "2031-01-01", name: "", custom: true }]),
      422,
    );
    await expectError(
      await api.owner.put(org.path(`/holidays/${uid("missing")}/years/2031`), {
        holidays: [],
      }),
      404,
    );
    await expectError(await put("2031", [], api.member), 403);
  });
});

test.describe("DELETE /api/orgs/:org/holidays/:calendarId", {
  tag: "@api",
}, () => {
  test("removes a region and its members' holidays", async ({ api }) => {
    const org = await createOrg(api, "Holiday Delete Org");
    const id = await createCalendar(api, org, { name: "Aarau", source: null });
    await expectJson(await assign(api, org, org.ids.member, id));
    await expectError(
      await api.member.delete(org.path(`/holidays/${id}`)),
      403,
    );
    const { state } = await expectJson(
      await api.owner.delete(org.path(`/holidays/${id}`)),
    );
    expect(state.holidayCalendars).toEqual([]);
    expect(
      state.team.find((member: { id: string }) => member.id === org.ids.member)
        .holidayCalendarId,
    ).toBeNull();
    await expectError(await api.owner.delete(org.path(`/holidays/${id}`)), 404);
  });
});

test.describe("Members and public holidays", { tag: "@api" }, () => {
  test("public holidays are days off for the region's members", async ({
    api,
  }) => {
    const org = await createOrg(api, "Holiday Members Org");
    const id = await createCalendar(api, org, {
      name: "Aarau",
      source: {
        provider: "openholidays",
        country: "CH",
        region: "CH-AG-AA-AA",
      },
    });
    // Friday 1 August 2031 is the Swiss National Day.
    await expectJson(
      await api.owner.put(org.path(`/holidays/${id}/years/2031`), {
        holidays: [
          { date: "2031-08-01", name: "Bundesfeiertag", custom: false },
        ],
      }),
    );
    // A week of holiday from Monday to Friday.
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        absences: [
          {
            id: uid("absence"),
            memberId: org.ids.member,
            type: "vacation",
            startDate: "2031-07-28",
            endDate: "2031-08-01",
            startTime: null,
            endTime: null,
            note: "",
          },
        ],
      }),
    );
    const used = async () =>
      (
        await expectJson(
          await api.member.get(org.path(`/members/${org.ids.member}/summary`), {
            today: "2031-09-01",
          }),
        )
      ).usedVacationDays;
    expect(await used()).toBe(5);
    await expectJson(await assign(api, org, org.ids.member, id));
    expect(await used()).toBe(4);
    expect(
      (await loadState(api, org)).team.find(
        (member: { id: string }) => member.id === org.ids.member,
      ).holidayCalendarId,
    ).toBe(id);
  });

  test("only administrators assign regions, and only existing ones", async ({
    api,
  }) => {
    const org = await createOrg(api, "Holiday Assign Org");
    const id = await createCalendar(api, org, { name: "Aarau", source: null });
    await expectError(
      await assign(api, org, org.ids.member, uid("missing")),
      400,
      /doesn't exist/,
    );
    await expectError(
      await assign(api, org, org.ids.member, id, api.member),
      403,
    );
    // Another organization's calendar is unknown here.
    const other = await createOrg(api, "Holiday Assign Other Org");
    const foreign = await createCalendar(api, other, {
      name: "Elsewhere",
      source: null,
    });
    await expectError(
      await assign(api, org, org.ids.member, foreign),
      400,
      /doesn't exist/,
    );
    // Leaving the field out keeps the member's region.
    await expectJson(await assign(api, org, org.ids.member, id));
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        team: state.team.map(
          ({
            holidayCalendarId: _,
            ...member
          }: {
            holidayCalendarId: string | null;
          }) => member,
        ),
      }),
    );
    expect(
      (await loadState(api, org)).team.find(
        (member: { id: string }) => member.id === org.ids.member,
      ).holidayCalendarId,
    ).toBe(id);
  });
});
