import {
  type Clients,
  createOrg,
  expect,
  expectError,
  expectJson,
  newMember,
  present,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

type AuditEvent = {
  id: number;
  at: string;
  actorUserId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  changes: Record<string, unknown> | null;
};

type AuditPage = { events: AuditEvent[]; hasMore: boolean };

async function readAudit(
  api: Clients,
  org: TestOrg,
  params: Record<string, string | number | undefined> = {},
): Promise<AuditPage> {
  return expectJson(await api.owner.get(org.path("/audit"), params));
}

/** Adds a roster entry without an account; returns its ID. */
async function addMember(api: Clients, org: TestOrg, name: string) {
  const member = newMember({ id: uid(`${org.slug}-audited`), name });
  await expectJson(await api.owner.post(org.path("/team"), member));
  return member.id;
}

/** The UTC day of an ISO timestamp, shifted by `days`. */
function day(at: string, days = 0) {
  const date = new Date(at);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test.describe("GET /api/orgs/:org/audit", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Audit Org");
  });

  test.describe("access", () => {
    test("needs a session", async ({ api }) => {
      await expectError(
        await api.anonymous.get(org.path("/audit")),
        401,
        "Sign in to use the planner.",
      );
    });

    test("non-members get 404", async ({ api }) => {
      await expectError(
        await api.outsider.get(org.path("/audit")),
        404,
        "Organization not found.",
      );
      await expectError(
        await api.owner.get("/api/orgs/no-such-org/audit"),
        404,
        "Organization not found.",
      );
    });

    test("team members may not read it", async ({ api }) => {
      await expectError(
        await api.member.get(org.path("/audit")),
        403,
        "Only organization administrators may read the audit log.",
      );
      await expectError(
        await api.member.get(org.path("/audit"), { limit: 1 }),
        403,
        "Only organization administrators may read the audit log.",
      );
    });

    test("owners and administrators read the same log", async ({ api }) => {
      const owner = await readAudit(api, org);
      const admin: AuditPage = await expectJson(
        await api.admin.get(org.path("/audit")),
      );
      expect(admin.events.map(({ id }) => id)).toEqual(
        owner.events.map(({ id }) => id),
      );
    });
  });

  test.describe("events", () => {
    test("a new organization's setup, newest first", async ({ api }) => {
      const fresh = await createOrg(api, "Audit Setup Org");
      const { events, hasMore } = await readAudit(api, fresh);
      expect(hasMore).toBe(false);
      expect(events.map(({ id }) => id)).toEqual(
        events.map(({ id }) => id).sort((a, b) => b - a),
      );
      // The two account links may happen in either order (any session check links).
      expect(events.map(({ action }) => action).sort()).toEqual(
        [
          "member.created",
          "member.created",
          "member.linked",
          "member.linked",
          "member.role_changed",
          "organization.created",
        ].sort(),
      );
      const owner = (await expectJson(await api.owner.get("/api/session")))
        .user;
      expect(events.at(-1)).toEqual({
        id: expect.any(Number),
        at: expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        ),
        actorUserId: owner.id,
        actorName: "Playwright Admin",
        action: "organization.created",
        entityType: "organization",
        entityId: fresh.id,
        summary: "Created the organization “Audit Setup Org”",
        changes: null,
      });
      expect(events[0]).toMatchObject({
        actorUserId: owner.id,
        action: "member.role_changed",
        entityType: "member",
        entityId: fresh.ids.admin,
        summary: "Made manager@example.com an administrator",
        changes: { role: { from: "member", to: "admin" } },
      });
      expect(events).toContainEqual(
        expect.objectContaining({
          action: "member.created",
          entityId: fresh.ids.member,
          summary: "Added team member “member@example.com”",
          changes: {
            after: expect.objectContaining({
              name: "member@example.com",
              email: "member@example.com",
            }),
          },
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          action: "member.linked",
          entityId: fresh.ids.member,
          summary:
            "Linked member@example.com to their account through a verified sign-in",
          changes: null,
        }),
      );
    });

    test("records a rename by the actor's roster name", async ({ api }) => {
      const admin = (await expectJson(await api.admin.get("/api/session")))
        .user;
      const previous = uid("Before");
      await expectJson(await api.owner.patch(org.path(), { name: previous }));
      const before = present(
        (await readAudit(api, org, { limit: 1 })).events[0],
      ).id;
      const name = uid("Renamed");
      await expectJson(await api.admin.patch(org.path(), { name }));
      const { events } = await readAudit(api, org);
      const added = events.filter(({ id }) => id > before);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        actorUserId: admin.id,
        // The admin's roster entry is named after their email in createOrg.
        actorName: "manager@example.com",
        action: "organization.renamed",
        entityType: "organization",
        entityId: org.id,
        summary: `Renamed the organization to “${name}”`,
        changes: { name: { from: previous, to: name } },
      });
      // Renaming to the same name records nothing.
      await expectJson(await api.admin.patch(org.path(), { name }));
      expect(
        present((await readAudit(api, org, { limit: 1 })).events[0]).id,
      ).toBe(present(added[0]).id);
    });

    test("records added members and role changes", async ({ api }) => {
      const before = present(
        (await readAudit(api, org, { limit: 1 })).events[0],
      ).id;
      const memberId = await addMember(api, org, "Audited Person");
      // Only account-linked members can change roles; use the team member.
      await expectJson(
        await api.owner.put(org.path(`/members/${org.ids.member}/role`), {
          role: "admin",
        }),
      );
      await expectJson(
        await api.owner.put(org.path(`/members/${org.ids.member}/role`), {
          role: "member",
        }),
      );
      const added = (await readAudit(api, org)).events.filter(
        ({ id }) => id > before,
      );
      expect(added.map(({ action }) => action)).toEqual([
        "member.role_changed",
        "member.role_changed",
        "member.created",
      ]);
      expect(added[2]).toMatchObject({
        entityType: "member",
        entityId: memberId,
        summary: "Added team member “Audited Person”",
      });
      expect(added[1]).toMatchObject({
        entityId: org.ids.member,
        summary: "Made member@example.com an administrator",
        changes: { role: { from: "member", to: "admin" } },
      });
      expect(added[0]).toMatchObject({
        entityId: org.ids.member,
        summary: "Made member@example.com a team member",
        changes: { role: { from: "admin", to: "member" } },
      });
    });

    test("never shows another organization's events", async ({ api }) => {
      const other = await createOrg(api, "Audit Other Org");
      const otherName = uid("Other");
      await expectJson(
        await api.owner.patch(other.path(), { name: otherName }),
      );
      const otherIds = new Set(
        (await readAudit(api, other, { limit: 200 })).events.map(
          ({ id }) => id,
        ),
      );
      const { events } = await readAudit(api, org, { limit: 200 });
      expect(events.length).toBeGreaterThan(0);
      for (const event of events) {
        expect(otherIds.has(event.id)).toBe(false);
        expect(event.entityId).not.toBe(other.id);
        expect(event.summary).not.toContain(otherName);
      }
      for (const params of [
        { entityId: other.id },
        { entityId: other.ids.member },
      ])
        expect(await readAudit(api, org, params)).toEqual({
          events: [],
          hasMore: false,
        });
    });
  });

  test.describe("filters", () => {
    test("by entity", async ({ api }) => {
      const memberId = await addMember(api, org, "Filtered Person");
      const byId = await readAudit(api, org, { entityId: memberId });
      expect(byId.hasMore).toBe(false);
      expect(byId.events).toHaveLength(1);
      expect(byId.events[0]).toMatchObject({
        action: "member.created",
        entityId: memberId,
      });

      const { events } = await readAudit(api, org, {
        entityType: "organization",
        limit: 200,
      });
      expect(events.length).toBeGreaterThan(0);
      expect(events.map(({ entityType }) => entityType)).toEqual(
        events.map(() => "organization"),
      );
      expect(events.at(-1)?.action).toBe("organization.created");

      expect(
        await readAudit(api, org, { entityId: memberId, entityType: "task" }),
      ).toEqual({ events: [], hasMore: false });
      expect(await readAudit(api, org, { entityType: "no-such-type" })).toEqual(
        { events: [], hasMore: false },
      );
    });

    test("by actor, using the name at the time", async ({ api }) => {
      const admin = (await expectJson(await api.admin.get("/api/session")))
        .user;
      await expectJson(
        await api.admin.patch(org.path(), { name: uid("By Admin") }),
      );
      // The admin's account name is stored, even though their roster name is shown.
      const { events } = await readAudit(api, org, {
        actor: admin.name,
        limit: 200,
      });
      expect(events.length).toBeGreaterThan(0);
      for (const event of events)
        expect(event).toMatchObject({
          actorUserId: admin.id,
          actorName: "manager@example.com",
        });
      expect(events[0]?.action).toBe("organization.renamed");

      const byOwner = await readAudit(api, org, {
        actor: "Playwright Admin",
        limit: 200,
      });
      expect(byOwner.events.at(-1)?.action).toBe("organization.created");
      for (const event of byOwner.events)
        expect(event.actorName).toBe("Playwright Admin");

      expect(await readAudit(api, org, { actor: "Nobody At All" })).toEqual({
        events: [],
        hasMore: false,
      });
    });

    test("by date range", async ({ api }) => {
      const { events } = await readAudit(api, org, { limit: 200 });
      const newest = present(events[0], "audit event");
      const today = day(newest.at);
      const sameDay = events.filter((event) => day(event.at) === today);

      expect(
        (await readAudit(api, org, { from: today, to: today, limit: 200 }))
          .events,
      ).toEqual(sameDay);
      expect(
        (await readAudit(api, org, { from: today, limit: 200 })).events,
      ).toEqual(sameDay);
      expect(
        (await readAudit(api, org, { to: today, limit: 200 })).events.map(
          ({ id }) => id,
        ),
      ).toContain(newest.id);
      for (const params of [
        { from: day(newest.at, 1) },
        { to: day(events.at(-1)?.at ?? newest.at, -1) },
        // An empty range.
        { from: day(newest.at, 1), to: day(newest.at, -1) },
      ])
        expect(await readAudit(api, org, params)).toEqual({
          events: [],
          hasMore: false,
        });
    });
  });

  test.describe("pagination", () => {
    test("pages with limit and before", async ({ api }) => {
      const all = (await readAudit(api, org, { limit: 200 })).events;
      expect(all.length).toBeGreaterThan(4);

      const seen: number[] = [];
      let before: number | undefined;
      for (;;) {
        const page = await readAudit(api, org, {
          limit: 2,
          ...(before ? { before } : {}),
        });
        expect(page.events.length).toBeLessThanOrEqual(2);
        seen.push(...page.events.map(({ id }) => id));
        if (!page.hasMore) break;
        expect(page.events).toHaveLength(2);
        before = page.events.at(-1)?.id;
      }
      expect(seen).toEqual(all.map(({ id }) => id));

      // A page that ends exactly at the last event has nothing more.
      const lastTwo = await readAudit(api, org, {
        limit: 2,
        before: present(all.at(-3)).id,
      });
      expect(lastTwo).toEqual({ events: all.slice(-2), hasMore: false });
      // Nothing comes before the oldest event.
      expect(
        await readAudit(api, org, { before: present(all.at(-1)).id }),
      ).toEqual({
        events: [],
        hasMore: false,
      });
      expect(await readAudit(api, org, { before: 1 })).toEqual({
        events: [],
        hasMore: false,
      });
      // The bounds of limit are allowed.
      expect((await readAudit(api, org, { limit: 1 })).events).toEqual(
        all.slice(0, 1),
      );
      expect(await readAudit(api, org, { limit: 200 })).toEqual({
        events: all,
        hasMore: false,
      });
    });

    test("filters and paging combine", async ({ api }) => {
      const { events } = await readAudit(api, org, {
        entityType: "member",
        limit: 200,
      });
      expect(events.length).toBeGreaterThan(2);
      const first = await readAudit(api, org, {
        entityType: "member",
        limit: 1,
      });
      expect(first).toEqual({ events: events.slice(0, 1), hasMore: true });
      const second = await readAudit(api, org, {
        entityType: "member",
        limit: 1,
        before: present(first.events[0]).id,
      });
      expect(second).toEqual({ events: events.slice(1, 2), hasMore: true });
    });

    test("returns 50 events by default", async ({ api }) => {
      const busy = await createOrg(api, "Audit Busy Org");
      // Each role change is one event; the setup recorded six.
      for (let i = 0; i < 23; i++)
        for (const role of ["admin", "member"])
          await expectJson(
            await api.owner.put(busy.path(`/members/${busy.ids.member}/role`), {
              role,
            }),
          );
      const all = (await readAudit(api, busy, { limit: 200 })).events;
      expect(all).toHaveLength(52);
      expect(await readAudit(api, busy)).toEqual({
        events: all.slice(0, 50),
        hasMore: true,
      });
      expect(
        await readAudit(api, busy, { before: present(all[49]).id }),
      ).toEqual({
        events: all.slice(50),
        hasMore: false,
      });
    });
  });

  test.describe("validation", () => {
    test("rejects invalid queries", async ({ api }) => {
      for (const params of [
        { limit: 0 },
        { limit: -5 },
        { limit: 201 },
        { limit: "many" },
        { limit: 2.5 },
        { before: 0 },
        { before: 1.5 },
        { before: -1 },
        { before: "latest" },
        { from: "yesterday" },
        { from: "2026-1-1" },
        { from: "2026-01-01T00:00:00Z" },
        { to: "20261212" },
        { to: "" },
        { actor: "a".repeat(201) },
        { entityId: "e".repeat(201) },
        { entityType: "t".repeat(41) },
      ])
        await expectError(await api.owner.get(org.path("/audit"), params), 422);
    });

    test("accepts filters at their length limits", async ({ api }) => {
      expect(
        await readAudit(api, org, {
          actor: "a".repeat(200),
          entityId: "e".repeat(200),
          entityType: "t".repeat(40),
        }),
      ).toEqual({ events: [], hasMore: false });
    });

    test("rejects dates that don't exist", async ({ api }) => {
      // The schema only checks the YYYY-MM-DD shape; the route checks the date.
      for (const params of [{ from: "2026-13-45" }, { to: "0000-00-00" }])
        await expectError(
          await api.owner.get(org.path("/audit"), params),
          400,
          "Invalid date.",
        );
    });
  });
});
