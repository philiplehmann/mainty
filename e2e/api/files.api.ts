import {
  addColleague,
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
 * Uploaded files: the central download route, the organization logo and
 * member photos. Receipt uploads are covered with the expenses.
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(20)]);
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
);
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

type Upload = { name: string; mimeType: string; buffer: Buffer };
const image = (buffer = PNG, name = "image.png", mimeType = "image/png") => ({
  file: { name, mimeType, buffer } satisfies Upload,
});

const filePath = (org: TestOrg, id: string) =>
  org.path(`/files/${encodeURIComponent(id)}`);

function putLogo(client: Client, org: TestOrg, form = image()) {
  return client.fetch(org.path("/logo"), { method: "PUT", multipart: form });
}

function putPhoto(
  client: Client,
  org: TestOrg,
  memberId: string,
  form = image(),
) {
  return client.fetch(org.path(`/team/${memberId}/avatar`), {
    method: "PUT",
    multipart: form,
  });
}

async function uploadLogo(client: Client, org: TestOrg) {
  const { logoFileId } = await expectJson<{ logoFileId: string }>(
    await putLogo(client, org),
  );
  expect(logoFileId).toEqual(expect.any(String));
  return logoFileId;
}

/** The member's photo, as everyone in the organization sees it. */
async function photoOf(api: Clients, org: TestOrg, memberId: string) {
  const state = await loadState(api, org);
  return (
    (state.team as { id: string; avatarFileId: string | null }[]).find(
      (person) => person.id === memberId,
    )?.avatarFileId ?? null
  );
}

async function uploadPhoto(
  client: Client,
  api: Clients,
  org: TestOrg,
  memberId: string,
) {
  await expectJson(await putPhoto(client, org, memberId));
  const fileId = await photoOf(api, org, memberId);
  if (!fileId) throw new Error("Expected a photo.");
  return fileId;
}

async function submitReceipt(client: Client, org: TestOrg) {
  const { expense } = await expectJson<{
    expense: { id: string; receipt: { fileId: string } };
  }>(
    await client.fetch(org.path("/expenses"), {
      method: "POST",
      multipart: {
        date: "2026-03-14",
        amount: "12.50",
        currency: "CHF",
        comment: "Taxi",
        receipt: {
          name: "Quittung Zürich.pdf",
          mimeType: "application/pdf",
          buffer: PDF,
        },
      },
    }),
  );
  return expense.receipt.fileId;
}

/** The status each client gets when downloading the file. */
async function downloads(
  clients: Record<string, Client>,
  org: TestOrg,
  fileId: string,
) {
  const statuses: Record<string, number> = {};
  for (const [name, client] of Object.entries(clients))
    statuses[name] = (await client.get(filePath(org, fileId))).status();
  return statuses;
}

test.describe("GET /files/:fileId", { tag: "@api" }, () => {
  let org: TestOrg;
  let receipt: string;
  let photo: string;
  let logo: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Files Org");
    await addColleague(api, org);
    receipt = await submitReceipt(api.member, org);
    photo = await uploadPhoto(api.member, api, org, org.ids.member);
    logo = await uploadLogo(api.admin, org);
  });

  test("a receipt is for its member and the administrators only", async ({
    api,
  }) => {
    const { owner, admin, member, colleague } = api;
    expect(
      await downloads({ owner, admin, member, colleague }, org, receipt),
    ).toEqual({ owner: 200, admin: 200, member: 200, colleague: 404 });
    await expectError(
      await colleague.get(filePath(org, receipt)),
      404,
      "File not found.",
    );
    const response = await member.get(filePath(org, receipt));
    const headers = response.headers();
    expect(headers["content-type"]).toBe("application/pdf");
    expect(headers["content-disposition"]).toBe(
      "inline; filename*=UTF-8''Quittung%20Z%C3%BCrich.pdf",
    );
    // Not kept once access might be revoked; PDFs aren't sandboxed, so the
    // browser's viewer still opens them.
    expect(headers["cache-control"]).toBe("private, no-store");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"] ?? "").not.toContain("sandbox");
    expect(Buffer.from(await response.body()).equals(PDF)).toBe(true);
  });

  test("photos and logos are for everyone in the organization", async ({
    api,
  }) => {
    const { owner, admin, member, colleague } = api;
    for (const fileId of [photo, logo]) {
      expect(
        await downloads({ owner, admin, member, colleague }, org, fileId),
      ).toEqual({ owner: 200, admin: 200, member: 200, colleague: 200 });
      const response = await colleague.get(filePath(org, fileId));
      const headers = response.headers();
      expect(headers["content-type"]).toBe("image/png");
      // A new upload gets a new ID, so shared images may be cached.
      expect(headers["cache-control"]).toBe(
        "private, max-age=31536000, immutable",
      );
      expect(headers["content-security-policy"]).toBe(
        "default-src 'none'; sandbox",
      );
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.from(await response.body()).equals(PNG)).toBe(true);
    }
  });

  test("needs a session and membership", async ({ api }) => {
    for (const fileId of [receipt, photo, logo]) {
      await expectError(
        await api.anonymous.get(filePath(org, fileId)),
        401,
        "Sign in to use the planner.",
      );
      await expectError(
        await api.outsider.get(filePath(org, fileId)),
        404,
        "Organization not found.",
      );
    }
  });

  test("files of another organization can't be reached", async ({ api }) => {
    const other = await createOrg(api, "Other Files Org");
    const otherLogo = await uploadLogo(api.owner, other);
    // Asked for through this organization, by an administrator of both.
    await expectError(
      await api.owner.get(filePath(org, otherLogo)),
      404,
      "File not found.",
    );
    // A member of this organization only.
    await expectError(
      await api.colleague.get(filePath(other, otherLogo)),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.owner.get(filePath(other, receipt)),
      404,
      "File not found.",
    );
  });

  test("an unknown file is 404", async ({ api }) => {
    await expectError(
      await api.owner.get(filePath(org, uid("file"))),
      404,
      "File not found.",
    );
  });

  test("receipts follow the expenses feature", async ({ api }) => {
    const features = org.path(`/members/${org.ids.member}/features`);
    await expectJson(
      await api.owner.put(features, { enabled: [], disabled: ["expenses"] }),
    );
    try {
      // Not even the member who submitted it; photos stay visible.
      await expectError(
        await api.member.get(filePath(org, receipt)),
        404,
        "File not found.",
      );
      expect((await api.member.get(filePath(org, photo))).status()).toBe(200);
    } finally {
      await expectJson(
        await api.owner.put(features, { enabled: [], disabled: [] }),
      );
    }
    expect((await api.member.get(filePath(org, receipt))).status()).toBe(200);
  });

  test("administrators need expenses themselves to open receipts", async ({
    api,
  }) => {
    const features = org.path(`/members/${org.ids.admin}/features`);
    await expectJson(
      await api.owner.put(features, { enabled: [], disabled: ["expenses"] }),
    );
    try {
      // They still review the others' expenses, since members use them…
      const { viewer } = await expectJson(
        await api.admin.get(org.path("/state")),
      );
      expect(viewer.features).toContain("expenses");
      expect(viewer.ownFeatures).not.toContain("expenses");
      expect((await api.admin.get(org.path("/expenses"))).status()).toBe(200);
      // …but can't open the receipts. Photos and logos stay visible.
      await expectError(
        await api.admin.get(filePath(org, receipt)),
        404,
        "File not found.",
      );
      expect((await api.admin.get(filePath(org, photo))).status()).toBe(200);
      expect((await api.admin.get(filePath(org, logo))).status()).toBe(200);
    } finally {
      await expectJson(
        await api.owner.put(features, { enabled: [], disabled: [] }),
      );
    }
    expect((await api.admin.get(filePath(org, receipt))).status()).toBe(200);
  });
});

test.describe("PUT and DELETE /logo", { tag: "@api" }, () => {
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Logo Org");
  });

  test("administrators upload, replace and remove the logo", async ({
    api,
  }) => {
    const first = await uploadLogo(api.admin, org);
    // Members see it in their organization list and session.
    const session = await expectJson(await api.member.get("/api/session"));
    expect(
      (session.organizations as { slug: string; logoFileId: string }[]).find(
        (organization) => organization.slug === org.slug,
      )?.logoFileId,
    ).toBe(first);
    const { viewer } = await expectJson(
      await api.member.get(org.path("/state")),
    );
    expect(viewer.organizationLogoFileId).toBe(first);

    // A new logo replaces the old one, whose file is deleted.
    const second = await uploadLogo(api.owner, org);
    expect(second).not.toBe(first);
    await expectError(
      await api.member.get(filePath(org, first)),
      404,
      "File not found.",
    );

    expect(await expectJson(await api.admin.delete(org.path("/logo")))).toEqual(
      { logoFileId: null },
    );
    await expectError(
      await api.member.get(filePath(org, second)),
      404,
      "File not found.",
    );
    // Removing it again changes nothing.
    expect(await expectJson(await api.admin.delete(org.path("/logo")))).toEqual(
      { logoFileId: null },
    );
  });

  test("team members can't change the logo", async ({ api }) => {
    const logo = await uploadLogo(api.admin, org);
    const refused =
      "Only organization administrators may change the organization's logo.";
    await expectError(await putLogo(api.member, org), 403, refused);
    await expectError(await api.member.delete(org.path("/logo")), 403, refused);
    const { viewer } = await expectJson(
      await api.member.get(org.path("/state")),
    );
    expect(viewer.organizationLogoFileId).toBe(logo);
  });

  test("needs a session and membership", async ({ api }) => {
    await expectError(
      await putLogo(api.anonymous, org),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.anonymous.delete(org.path("/logo")),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await putLogo(api.outsider, org),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.outsider.delete(org.path("/logo")),
      404,
      "Organization not found.",
    );
  });

  test("accepts raster images and refuses anything else", async ({ api }) => {
    expect(
      (
        await putLogo(api.admin, org, image(GIF, "logo.gif", "image/gif"))
      ).status(),
    ).toBe(200);
    // Types are checked by content, whatever the name and type claim.
    for (const [buffer, name] of [
      [SVG, "logo.svg"],
      [SVG, "logo.png"],
      [PDF, "logo.pdf"],
    ] as const)
      await expectError(
        await putLogo(api.admin, org, image(buffer, name, "image/png")),
        415,
        "Upload the image as a JPEG, PNG, WebP or GIF file.",
      );
    await expectError(
      await putLogo(api.admin, org, image(Buffer.alloc(0), "empty.png")),
      400,
      "The image file is empty.",
    );
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);
    await expectError(
      await putLogo(api.admin, org, image(big, "big.png")),
      413,
      "Images may be at most 2 MB.",
    );
    await expectError(
      await api.admin.fetch(org.path("/logo"), {
        method: "PUT",
        multipart: { file: "not a file" },
      }),
      422,
    );
  });
});

test.describe("PUT and DELETE /team/:memberId/avatar", { tag: "@api" }, () => {
  let org: TestOrg;
  let colleagueId: string;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Photo Org");
    colleagueId = await addColleague(api, org);
  });

  test("members change their own photo, and everyone sees it", async ({
    api,
  }) => {
    const first = await uploadPhoto(api.member, api, org, org.ids.member);
    expect((await api.colleague.get(filePath(org, first))).status()).toBe(200);

    const second = await uploadPhoto(api.member, api, org, org.ids.member);
    expect(second).not.toBe(first);
    await expectError(
      await api.colleague.get(filePath(org, first)),
      404,
      "File not found.",
    );

    const { state } = await expectJson(
      await api.member.delete(org.path(`/team/${org.ids.member}/avatar`)),
    );
    expect(
      (state.team as { id: string; avatarFileId: string | null }[]).find(
        (person) => person.id === org.ids.member,
      )?.avatarFileId,
    ).toBeNull();
    await expectError(
      await api.colleague.get(filePath(org, second)),
      404,
      "File not found.",
    );
  });

  test("administrators change anyone's photo", async ({ api }) => {
    const mine = await uploadPhoto(api.colleague, api, org, colleagueId);
    const theirs = await uploadPhoto(api.admin, api, org, colleagueId);
    expect(theirs).not.toBe(mine);
    await expectJson(
      await api.owner.delete(org.path(`/team/${colleagueId}/avatar`)),
    );
    expect(await photoOf(api, org, colleagueId)).toBeNull();
  });

  test("team members can't change someone else's photo", async ({ api }) => {
    const photo = await uploadPhoto(api.member, api, org, org.ids.member);
    const refused = "Team members may only change their own photo.";
    await expectError(
      await putPhoto(api.colleague, org, org.ids.member),
      403,
      refused,
    );
    await expectError(
      await api.colleague.delete(org.path(`/team/${org.ids.member}/avatar`)),
      403,
      refused,
    );
    await expectError(
      await putPhoto(api.member, org, org.ids.admin),
      403,
      refused,
    );
    expect(await photoOf(api, org, org.ids.member)).toBe(photo);
  });

  test("an unknown member is 404", async ({ api }) => {
    const unknown = uid("member");
    await expectError(
      await putPhoto(api.admin, org, unknown),
      404,
      "Team member not found.",
    );
    await expectError(
      await api.admin.delete(org.path(`/team/${unknown}/avatar`)),
      404,
      "Team member not found.",
    );
  });

  test("needs a session and membership", async ({ api }) => {
    const path = org.path(`/team/${org.ids.member}/avatar`);
    await expectError(
      await putPhoto(api.anonymous, org, org.ids.member),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.anonymous.delete(path),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await putPhoto(api.outsider, org, org.ids.member),
      404,
      "Organization not found.",
    );
    await expectError(
      await api.outsider.delete(path),
      404,
      "Organization not found.",
    );
  });

  test("refuses files that aren't images", async ({ api }) => {
    await expectError(
      await putPhoto(
        api.member,
        org,
        org.ids.member,
        image(SVG, "me.svg", "image/svg+xml"),
      ),
      415,
      "Upload the image as a JPEG, PNG, WebP or GIF file.",
    );
  });

  test("removing someone from the roster deletes their photo", async ({
    api,
  }) => {
    const extra = newMember({ name: "Leaving Member" });
    await expectJson(await api.owner.post(org.path("/team"), extra));
    const photo = await uploadPhoto(api.admin, api, org, extra.id);
    const state = await loadState(api, org);
    await expectJson(
      await api.owner.put(org.path("/state"), {
        ...state,
        team: (state.team as { id: string }[]).filter(
          (person) => person.id !== extra.id,
        ),
      }),
    );
    await expectError(
      await api.owner.get(filePath(org, photo)),
      404,
      "File not found.",
    );
  });
});

test.describe("GET /team/:memberId/gravatar", { tag: "@api" }, () => {
  // The test stand-in (GRAVATAR_URL in compose.test.yaml) has an image for
  // member@example.com, a non-image for manager@example.com and nothing else.
  let org: TestOrg;
  test.beforeAll(async ({ api }) => {
    org = await createOrg(api, "Gravatar Org");
  });

  const gravatarPath = (memberId: string) =>
    org.path(`/team/${memberId}/gravatar`);

  test("serves a member's Gravatar through the server", async ({ api }) => {
    for (const client of [api.owner, api.admin, api.member]) {
      const response = await client.get(gravatarPath(org.ids.member));
      expect(response.status()).toBe(200);
      const headers = response.headers();
      expect(headers["content-type"]).toBe("image/png");
      expect(headers["cache-control"]).toBe("private, max-age=3600");
      expect(headers["content-security-policy"]).toBe(
        "default-src 'none'; sandbox",
      );
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.from(await response.body()).equals(PNG)).toBe(true);
    }
  });

  test("is 404 without a Gravatar, so avatars show initials", async ({
    api,
  }) => {
    // No Gravatar for the owner's address.
    await expectError(
      await api.member.get(gravatarPath(org.ids.owner)),
      404,
      "No Gravatar for this member.",
    );
    // The service answered something that isn't an image.
    await expectError(
      await api.member.get(gravatarPath(org.ids.admin)),
      404,
      "No Gravatar for this member.",
    );
    // No email at all.
    const unlinked = newMember({ name: "No Email" });
    await expectJson(await api.owner.post(org.path("/team"), unlinked));
    await expectError(
      await api.member.get(gravatarPath(unlinked.id)),
      404,
      "No Gravatar for this member.",
    );
  });

  test("an unknown member is 404", async ({ api }) => {
    await expectError(
      await api.member.get(gravatarPath(uid("member"))),
      404,
      "Team member not found.",
    );
  });

  test("needs a session and membership", async ({ api }) => {
    await expectError(
      await api.anonymous.get(gravatarPath(org.ids.member)),
      401,
      "Sign in to use the planner.",
    );
    await expectError(
      await api.outsider.get(gravatarPath(org.ids.member)),
      404,
      "Organization not found.",
    );
  });
});
