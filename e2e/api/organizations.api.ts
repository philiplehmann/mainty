import {
  createOrg,
  expect,
  expectError,
  expectJson,
  newMember,
  type TestOrg,
  test,
  uid,
} from "./fixtures";

test.describe("session and configuration", { tag: "@api" }, () => {
  test("GET /health and /ready report a working server", async ({ api }) => {
    expect(await expectJson(await api.anonymous.get("/health"))).toEqual({
      status: "ok",
    });
    expect(await expectJson(await api.anonymous.get("/ready"))).toEqual({
      status: "ready",
    });
  });

  test("GET /api/config answers without a session", async ({ api }) => {
    expect(await expectJson(await api.anonymous.get("/api/config"))).toEqual({
      sso: [
        { providerId: "maintenance-oidc", protocol: "oidc" },
        { providerId: "maintenance-saml", protocol: "saml" },
      ],
      social: [],
      password: true,
    });
  });

  test("GET /api/session is empty without a session", async ({ api }) => {
    expect(await expectJson(await api.anonymous.get("/api/session"))).toEqual({
      user: null,
      organizations: [],
    });
  });

  test("GET /api/session returns the user and their organizations", async ({
    api,
  }) => {
    const org = await createOrg(api, "Session Org");
    const body = await expectJson(await api.member.get("/api/session"));
    expect(body.user).toMatchObject({ email: "member@example.com" });
    expect(body.organizations).toContainEqual({
      id: org.id,
      name: "Session Org",
      slug: org.slug,
      logoFileId: null,
      role: "member",
      teamMemberId: org.ids.member,
    });
  });

  test("GET /api/session links roster entries added since sign-in", async ({
    api,
  }) => {
    const { organization } = await expectJson(
      await api.owner.post("/api/orgs", { name: "Late Link Org" }),
    );
    const before = await expectJson(await api.outsider.get("/api/orgs"));
    expect(
      before.organizations.map(({ id }: { id: string }) => id),
    ).not.toContain(organization.id);
    const memberId = uid("late");
    await expectJson(
      await api.owner.post(
        `/api/orgs/${organization.slug}/team`,
        newMember({ id: memberId, email: "GroupMember@Example.com" }),
      ),
    );
    const after = await expectJson(await api.outsider.get("/api/session"));
    expect(after.organizations).toContainEqual(
      expect.objectContaining({
        id: organization.id,
        role: "member",
        teamMemberId: memberId,
      }),
    );
    // Leave the outsider off every other spec's roster.
    await expectJson(await api.owner.delete(`/api/orgs/${organization.slug}`));
  });
});

test.describe("organizations", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Organizations Org");
  });

  test.describe("authentication", () => {
    test("every route needs a session", async ({ api }) => {
      const { anonymous } = api;
      for (const response of [
        await anonymous.get("/api/orgs"),
        await anonymous.post("/api/orgs", { name: "Nope" }),
        await anonymous.patch(org.path(), { name: "Nope" }),
        await anonymous.delete(org.path()),
        await anonymous.put(org.path(`/members/${org.ids.member}/role`), {
          role: "admin",
        }),
        await anonymous.post(org.path("/transfer-ownership"), {
          memberId: org.ids.admin,
        }),
        await anonymous.get(org.path("/role-mapping")),
        await anonymous.put(org.path("/role-mapping"), {
          ownerGroup: null,
          adminGroup: null,
        }),
      ])
        await expectError(response, 401, "Sign in to use the planner.");
    });

    test("non-members get 404 for the organization's routes", async ({
      api,
    }) => {
      const { outsider } = api;
      for (const response of [
        await outsider.patch(org.path(), { name: "Taken over" }),
        await outsider.delete(org.path()),
        await outsider.put(org.path(`/members/${org.ids.member}/role`), {
          role: "admin",
        }),
        await outsider.post(org.path("/transfer-ownership"), {
          memberId: org.ids.admin,
        }),
        await outsider.get(org.path("/role-mapping")),
      ])
        await expectError(response, 404, "Organization not found.");
    });

    test("an unknown organization is 404", async ({ api }) => {
      await expectError(
        await api.owner.get("/api/orgs/no-such-org/state"),
        404,
        "Organization not found.",
      );
    });

    test("changes from another origin are refused before anything else", async ({
      api,
    }) => {
      const headers = { origin: "https://evil.example" };
      for (const response of [
        await api.owner.post("/api/orgs", { name: "Cross" }, { headers }),
        await api.owner.patch(org.path(), { name: "Cross" }, { headers }),
        // Even without a session, the origin check comes first.
        await api.anonymous.delete(org.path(), { headers }),
      ])
        await expectError(
          response,
          403,
          "Cross-origin changes are not allowed.",
        );
      // Reads from other origins are allowed, and same-origin changes too.
      await expectJson(
        await api.owner.get("/api/orgs", undefined, { headers }),
      );
      await expectJson(
        await api.owner.patch(
          org.path(),
          { name: "Organizations Org" },
          { headers: { origin: "http://localhost:3100" } },
        ),
      );
    });
  });

  test.describe("GET /api/orgs", () => {
    test("lists the organizations the user is an active member of", async ({
      api,
    }) => {
      const { organizations } = await expectJson(
        await api.admin.get("/api/orgs"),
      );
      expect(organizations).toContainEqual({
        id: org.id,
        name: "Organizations Org",
        slug: org.slug,
        logoFileId: null,
        role: "admin",
        teamMemberId: org.ids.admin,
      });
      const outsiders = await expectJson(await api.outsider.get("/api/orgs"));
      expect(
        outsiders.organizations.map(({ id }: { id: string }) => id),
      ).not.toContain(org.id);
    });

    test("omits organizations where the member was deactivated", async ({
      api,
    }) => {
      const other = await createOrg(api, "Inactive Member Org");
      const { state } = await expectJson(
        await api.owner.get(other.path("/state")),
      );
      await expectJson(
        await api.owner.put(other.path("/state"), {
          ...state,
          team: state.team.map((member: { id: string }) =>
            member.id === other.ids.member
              ? { ...member, active: false }
              : member,
          ),
        }),
      );
      const { organizations } = await expectJson(
        await api.member.get("/api/orgs"),
      );
      expect(organizations.map(({ id }: { id: string }) => id)).not.toContain(
        other.id,
      );
      await expectError(
        await api.member.get(other.path("/state")),
        404,
        "Organization not found.",
      );
    });
  });

  test.describe("POST /api/orgs", () => {
    test("creates an organization owned by the caller", async ({ api }) => {
      const { organization } = await expectJson(
        await api.member.post("/api/orgs", { name: "  Créme Brûlée Team  " }),
      );
      expect(organization).toMatchObject({
        name: "Créme Brûlée Team",
        slug: expect.stringMatching(/^creme-brulee-team(-\d+)?$/),
        role: "owner",
      });
      const { viewer, state } = await expectJson(
        await api.member.get(`/api/orgs/${organization.slug}/state`),
      );
      expect(viewer).toMatchObject({ role: "owner", isAdmin: true });
      expect(state.team).toHaveLength(1);
      expect(state.team[0]).toMatchObject({
        email: "member@example.com",
        accountLinked: true,
        role: "owner",
      });
      await expectJson(
        await api.member.delete(`/api/orgs/${organization.slug}`),
      );
    });

    test("picks a free web address when the name's is taken", async ({
      api,
    }) => {
      const first = await expectJson(
        await api.owner.post("/api/orgs", { name: "Twin Org" }),
      );
      const second = await expectJson(
        await api.owner.post("/api/orgs", { name: "Twin Org" }),
      );
      expect(second.organization.slug).not.toBe(first.organization.slug);
      expect(second.organization.slug).toMatch(/^twin-org(-\d+)?$/);
    });

    test("a name without letters or digits gets a fallback address", async ({
      api,
    }) => {
      const { organization } = await expectJson(
        await api.owner.post("/api/orgs", { name: "!!!" }),
      );
      expect(organization.slug).toMatch(/^org(-\d+)?$/);
    });

    test("rejects a blank or invalid name", async ({ api }) => {
      await expectError(
        await api.owner.post("/api/orgs", { name: "   " }),
        400,
        "Give the organization a name.",
      );
      for (const body of [
        {},
        { name: "" },
        { name: "x".repeat(101) },
        { name: 42 },
      ])
        await expectError(await api.owner.post("/api/orgs", body), 422);
    });
  });

  test.describe("PATCH /api/orgs/:org", () => {
    test("renames the organization and changes its web address", async ({
      api,
    }) => {
      const target = await createOrg(api, "Rename Me");
      const slug = uid("renamed");
      expect(
        await expectJson(
          await api.admin.patch(target.path(), { name: " Renamed ", slug }),
        ),
      ).toEqual({ id: target.id, name: "Renamed", slug });
      // The old address no longer resolves; the new one does.
      await expectError(await api.admin.get(target.path("/state")), 404);
      const { viewer } = await expectJson(
        await api.admin.get(`/api/orgs/${slug}/state`),
      );
      expect(viewer).toMatchObject({
        organizationName: "Renamed",
        organizationSlug: slug,
      });
      // Only the name, or only the address.
      expect(
        await expectJson(
          await api.owner.patch(`/api/orgs/${slug}`, { name: "Only Name" }),
        ),
      ).toEqual({ id: target.id, name: "Only Name", slug });
      expect(
        await expectJson(
          await api.owner.patch(`/api/orgs/${slug}`, { slug: `${slug}-x` }),
        ),
      ).toEqual({ id: target.id, name: "Only Name", slug: `${slug}-x` });
    });

    test("refuses a web address another organization uses", async ({ api }) => {
      const other = await createOrg(api, "Address Holder");
      await expectError(
        await api.owner.patch(org.path(), { slug: other.slug }),
        409,
        "That web address is already taken.",
      );
    });

    test("validates the name and address", async ({ api }) => {
      await expectError(
        await api.owner.patch(org.path(), { name: "  " }),
        400,
        "Give the organization a name.",
      );
      for (const body of [
        {},
        { slug: "Upper-Case" },
        { slug: "double--hyphen" },
        { slug: "-leading" },
        { slug: "x".repeat(61) },
        { name: "" },
      ])
        await expectError(await api.owner.patch(org.path(), body), 422);
    });

    test("team members may not rename", async ({ api }) => {
      await expectError(
        await api.member.patch(org.path(), { name: "Mine now" }),
        403,
        "Only organization administrators may change the organization's name or web address.",
      );
    });
  });

  test.describe("PUT /api/orgs/:org/members/:memberId/role", () => {
    test("switches a member between administrator and team member", async ({
      api,
    }) => {
      const target = await createOrg(api, "Role Org");
      const { state } = await expectJson(
        await api.admin.put(target.path(`/members/${target.ids.member}/role`), {
          role: "admin",
        }),
      );
      expect(
        state.team.find(({ id }: { id: string }) => id === target.ids.member),
      ).toMatchObject({ role: "admin" });
      const { viewer } = await expectJson(
        await api.member.get(target.path("/state")),
      );
      expect(viewer).toMatchObject({ role: "admin", isAdmin: true });

      await expectJson(
        await api.owner.put(target.path(`/members/${target.ids.member}/role`), {
          role: "member",
        }),
      );
      const after = await expectJson(
        await api.member.get(target.path("/state")),
      );
      expect(after.viewer).toMatchObject({ role: "member", isAdmin: false });
    });

    test("can't change the owner's role or an unknown member's", async ({
      api,
    }) => {
      const message =
        "Team member not found, or they own the organization. Transfer ownership to change the owner's role.";
      await expectError(
        await api.admin.put(org.path(`/members/${org.ids.owner}/role`), {
          role: "member",
        }),
        404,
        message,
      );
      await expectError(
        await api.admin.put(org.path("/members/nobody/role"), {
          role: "admin",
        }),
        404,
        message,
      );
    });

    test("only accepts admin or member", async ({ api }) => {
      for (const role of ["owner", "boss", null])
        await expectError(
          await api.owner.put(org.path(`/members/${org.ids.member}/role`), {
            role,
          }),
          422,
        );
    });

    test("team members may not change roles", async ({ api }) => {
      await expectError(
        await api.member.put(org.path(`/members/${org.ids.member}/role`), {
          role: "admin",
        }),
        403,
        "Only organization administrators may change roles.",
      );
    });
  });

  test.describe("POST /api/orgs/:org/transfer-ownership", () => {
    test("hands ownership to a signed-in member", async ({ api }) => {
      const target = await createOrg(api, "Transfer Org");
      const { state } = await expectJson(
        await api.owner.post(target.path("/transfer-ownership"), {
          memberId: target.ids.member,
        }),
      );
      const roleOf = (id: string) =>
        state.team.find((member: { id: string }) => member.id === id)?.role;
      expect(roleOf(target.ids.member)).toBe("owner");
      expect(roleOf(target.ids.owner)).toBe("admin");
      // The previous owner lost owner-only rights; the new owner has them.
      await expectError(
        await api.owner.post(target.path("/transfer-ownership"), {
          memberId: target.ids.owner,
        }),
        403,
        "Only the owner may transfer ownership.",
      );
      await expectJson(
        await api.member.post(target.path("/transfer-ownership"), {
          memberId: target.ids.owner,
        }),
      );
    });

    test("refuses targets that can't own the organization", async ({ api }) => {
      const target = await createOrg(api, "Transfer Refusals");
      const unlinked = uid("unlinked");
      await expectJson(
        await api.owner.post(target.path("/team"), newMember({ id: unlinked })),
      );
      await expectError(
        await api.owner.post(target.path("/transfer-ownership"), {
          memberId: "nobody",
        }),
        404,
        "Team member not found.",
      );
      for (const [memberId, message] of [
        [target.ids.owner, "This person already owns the organization."],
        [
          unlinked,
          "Ownership can only go to an active member who has signed in.",
        ],
      ])
        await expectError(
          await api.owner.post(target.path("/transfer-ownership"), {
            memberId,
          }),
          400,
          message,
        );
      await expectError(
        await api.owner.post(target.path("/transfer-ownership"), {
          memberId: "",
        }),
        422,
      );
    });

    test("only the owner may transfer", async ({ api }) => {
      for (const client of [api.admin, api.member])
        await expectError(
          await client.post(org.path("/transfer-ownership"), {
            memberId: org.ids.member,
          }),
          403,
          "Only the owner may transfer ownership.",
        );
    });
  });

  test.describe("role mapping", () => {
    test("GET shows the mapping, the claim and the owner's groups", async ({
      api,
    }) => {
      const { organization } = await expectJson(
        await api.groupOwner.post("/api/orgs", { name: "Mapping Read Org" }),
      );
      expect(
        await expectJson(
          await api.groupOwner.get(
            `/api/orgs/${organization.slug}/role-mapping`,
          ),
        ),
      ).toEqual({
        mapping: null,
        ssoConfigured: true,
        groupsClaim: "groups",
        yourGroups: ["planner-owners"],
      });
    });

    test("PUT maps groups to roles and locks roles in the app", async ({
      api,
    }) => {
      const { organization } = await expectJson(
        await api.groupOwner.post("/api/orgs", { name: "Mapping Org" }),
      );
      const path = (suffix = "") => `/api/orgs/${organization.slug}${suffix}`;
      // groupadmin is in planner-admins, groupmember in no group.
      for (const email of ["groupadmin@example.com", "groupmember@example.com"])
        await expectJson(
          await api.groupOwner.post(
            path("/team"),
            newMember({ id: uid("grouped"), email }),
          ),
        );
      await expectJson(await api.groupAdmin.get("/api/session"));
      await expectJson(await api.outsider.get("/api/session"));

      const saved = await expectJson(
        await api.groupOwner.put(path("/role-mapping"), {
          ownerGroup: " planner-owners ",
          adminGroup: "planner-admins",
        }),
      );
      expect(saved.mapping).toEqual({
        ownerGroup: "planner-owners",
        adminGroup: "planner-admins",
      });
      const roleOf = (email: string) =>
        saved.state.team.find(
          (member: { email: string }) => member.email === email,
        )?.role;
      expect(roleOf("groupowner@example.com")).toBe("owner");
      expect(roleOf("groupadmin@example.com")).toBe("admin");
      expect(roleOf("groupmember@example.com")).toBe("member");

      // While groups decide roles, the app can't change them.
      const { viewer } = await expectJson(
        await api.groupAdmin.get(path("/state")),
      );
      expect(viewer).toMatchObject({ role: "admin", rolesFromGroups: true });
      const memberId = saved.state.team.find(
        (member: { email: string }) =>
          member.email === "groupmember@example.com",
      ).id;
      const locked =
        /Roles follow identity provider groups in this organization/;
      await expectError(
        await api.groupAdmin.put(path(`/members/${memberId}/role`), {
          role: "admin",
        }),
        409,
        locked,
      );
      await expectError(
        await api.groupOwner.post(path("/transfer-ownership"), { memberId }),
        409,
        locked,
      );

      // Clearing the owner group hands roles back; everyone keeps theirs.
      const cleared = await expectJson(
        await api.groupOwner.put(path("/role-mapping"), {
          ownerGroup: "  ",
          adminGroup: null,
        }),
      );
      expect(cleared.mapping).toBeNull();
      await expectJson(
        await api.groupOwner.put(path(`/members/${memberId}/role`), {
          role: "admin",
        }),
      );
      // Leave the outsider off every other spec's roster.
      await expectJson(await api.groupOwner.delete(path()));
    });

    test("PUT validates the groups", async ({ api }) => {
      const { organization } = await expectJson(
        await api.groupOwner.post("/api/orgs", { name: "Mapping Errors" }),
      );
      const path = `/api/orgs/${organization.slug}/role-mapping`;
      await expectError(
        await api.groupOwner.put(path, {
          ownerGroup: null,
          adminGroup: "planner-admins",
        }),
        400,
        "Name an owner group to map an administrator group.",
      );
      await expectError(
        await api.groupOwner.put(path, {
          ownerGroup: "planner-owners",
          adminGroup: "planner-owners",
        }),
        400,
        "Use different groups for owners and administrators.",
      );
      await expectError(
        await api.groupOwner.put(path, {
          ownerGroup: "planner-admins",
          adminGroup: null,
        }),
        400,
        /Your latest sign-in didn't include the group “planner-admins”/,
      );
      for (const body of [
        {},
        { ownerGroup: "", adminGroup: null },
        { ownerGroup: "x".repeat(201), adminGroup: null },
      ])
        await expectError(await api.groupOwner.put(path, body), 422);
    });

    test("only the owner may read or change the mapping", async ({ api }) => {
      for (const client of [api.admin, api.member]) {
        await expectError(
          await client.get(org.path("/role-mapping")),
          403,
          "Only the owner may see how identity provider groups map to roles.",
        );
        await expectError(
          await client.put(org.path("/role-mapping"), {
            ownerGroup: null,
            adminGroup: null,
          }),
          403,
          "Only the owner may change how identity provider groups map to roles.",
        );
      }
    });
  });

  test.describe("DELETE /api/orgs/:org", () => {
    test("only the owner may delete", async ({ api }) => {
      for (const client of [api.admin, api.member])
        await expectError(
          await client.delete(org.path()),
          403,
          "Only the owner may delete the organization.",
        );
    });

    test("deletes the organization with everything in it", async ({ api }) => {
      const target = await createOrg(api, "Doomed Org");
      expect(await expectJson(await api.owner.delete(target.path()))).toEqual({
        deleted: true,
      });
      for (const client of [api.owner, api.member])
        await expectError(
          await client.get(target.path("/state")),
          404,
          "Organization not found.",
        );
      const { organizations } = await expectJson(
        await api.member.get("/api/orgs"),
      );
      expect(organizations.map(({ id }: { id: string }) => id)).not.toContain(
        target.id,
      );
      await expectError(await api.owner.delete(target.path()), 404);
    });
  });
});
