import {
  type APIRequestContext,
  type Browser,
  expect,
  test,
} from "@playwright/test";
import { accounts, type Role, signIn } from "./auth";

// A real 1×1 PNG: images are sniffed by content, so it must be complete.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const orgApi = "/api/orgs/playwright-org";

function localDate(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Signed-in API clients for every seeded role, plus one without a session. */
async function clients(browser: Browser) {
  const roles: Role[] = ["owner", "admin", "member", "colleague"];
  const signedIn = Object.fromEntries(
    await Promise.all(
      roles.map(async (role) => {
        const page = await browser.newPage();
        await signIn(page, role);
        return [role, page.request] as const;
      }),
    ),
  ) as Record<Role, APIRequestContext>;
  const anonymous = (await browser.newPage()).request;
  return { ...signedIn, anonymous };
}

type Client = keyof Awaited<ReturnType<typeof clients>>;

/** Asserts the status each client gets when downloading the file. */
async function expectDownloads(
  all: Record<Client, APIRequestContext>,
  url: string,
  expected: Record<Client, number>,
) {
  const actual: Record<string, number> = {};
  for (const client of Object.keys(expected) as Client[])
    actual[client] = (await all[client].get(url)).status();
  expect(actual, url).toEqual(expected);
}

const fileUrl = (id: string) => `${orgApi}/files/${encodeURIComponent(id)}`;
const image = (name: string) => ({
  file: { name, mimeType: "image/png", buffer: png },
});

test("an administrator gives the organization a logo that every member sees", {
  tag: "@admin",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.getByRole("link", { name: "Organization" }).click();
  const panel = admin.getByRole("region", { name: "Logo" });

  // SVG can carry scripts and is refused, whatever its name says.
  await panel.getByLabel("Upload a logo").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: svg,
  });
  await expect(panel.getByRole("alert")).toHaveText(
    "Upload the image as a JPEG, PNG, WebP or GIF file.",
  );

  await panel.getByLabel("Upload a logo").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(admin.getByRole("status").last()).toHaveText("Logo updated.");
  const logo = admin.locator(".planner-logo img");
  await expect(logo).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/files\//,
  );
  const src = await logo.getAttribute("src");
  if (!src) throw new Error("Expected a logo URL.");

  // Members see it, but may not change it.
  const member = await browser.newPage();
  await signIn(member, "member");
  await expect(member.locator(".planner-logo img")).toHaveAttribute("src", src);
  const download = await member.request.get(src);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toBe("image/png");
  expect(download.headers()["x-content-type-options"]).toBe("nosniff");
  expect(Buffer.from(await download.body())).toEqual(png);
  const denied = await member.request.put(`${orgApi}/logo`, {
    multipart: {
      file: { name: "logo.png", mimeType: "image/png", buffer: png },
    },
  });
  expect(denied.status()).toBe(403);

  await panel.getByRole("button", { name: "Remove" }).click();
  await expect(admin.getByRole("status").last()).toHaveText("Logo removed.");
  await expect(logo).toHaveCount(0);
  expect((await member.request.get(src)).status()).toBe(404);
});

test("a team member uploads and removes their own photo", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByRole("link", { name: /My profile/ }).click();
  const panel = page.getByRole("region", { name: "Photo" });
  await panel.getByLabel("Upload your photo").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.getByRole("status").last()).toHaveText("Photo updated.");
  const photo = panel.locator('img[src*="/api/orgs/"]');
  await expect(photo).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/files\//,
  );
  const src = await photo.getAttribute("src");
  if (!src) throw new Error("Expected a photo URL.");
  expect((await page.request.get(src)).status()).toBe(200);

  // Someone else's photo is off limits to a team member.
  const denied = await page.request.put(
    `${orgApi}/team/${accounts.admin.memberId}/avatar`,
    {
      multipart: {
        file: { name: "x.png", mimeType: "image/png", buffer: png },
      },
    },
  );
  expect(denied.status()).toBe(403);

  await panel.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Photo removed.");
  await expect(panel.getByRole("button", { name: "Remove" })).toHaveCount(0);
  expect((await page.request.get(src)).status()).toBe(404);
});

test("files are only visible to the members allowed to see them", {
  tag: "@admin",
}, async ({ browser }) => {
  const all = await clients(browser);
  const { owner, admin, member, colleague } = all;

  // The member submits an expense with a receipt and uploads a photo.
  const submitted = await member.post(`${orgApi}/expenses`, {
    multipart: {
      date: localDate(),
      amount: "7.20",
      currency: "CHF",
      comment: "Access check receipt",
      receipt: { name: "private.png", mimeType: "image/png", buffer: png },
    },
  });
  expect(submitted.status()).toBe(200);
  const expense = (
    (await submitted.json()) as {
      expense: { id: string; receipt: { fileId: string } | null };
    }
  ).expense;
  const receiptFileId = expense.receipt?.fileId;
  if (!receiptFileId) throw new Error("Expected a receipt file.");
  const receipt = fileUrl(receiptFileId);

  const photoFileId = async (client: APIRequestContext) => {
    const { state } = (await (await client.get(`${orgApi}/state`)).json()) as {
      state: { team: { id: string; avatarFileId: string | null }[] };
    };
    return (
      state.team.find((person) => person.id === accounts.member.memberId)
        ?.avatarFileId ?? null
    );
  };
  const ownPhoto = await member.put(
    `${orgApi}/team/${accounts.member.memberId}/avatar`,
    { multipart: image("me.png") },
  );
  expect(ownPhoto.status()).toBe(200);
  const firstPhotoId = await photoFileId(member);
  if (!firstPhotoId) throw new Error("Expected a photo.");
  const photo = fileUrl(firstPhotoId);

  const logoUpload = await owner.put(`${orgApi}/logo`, {
    multipart: image("logo.png"),
  });
  expect(logoUpload.status()).toBe(200);
  const { logoFileId } = (await logoUpload.json()) as { logoFileId: string };
  const logo = fileUrl(logoFileId);

  try {
    // A receipt is private to its member and the administrators; photos and
    // logos are for everyone in the organization. Without a session, nothing.
    await expectDownloads(all, receipt, {
      owner: 200,
      admin: 200,
      member: 200,
      colleague: 404,
      anonymous: 401,
    });
    for (const url of [photo, logo])
      await expectDownloads(all, url, {
        owner: 200,
        admin: 200,
        member: 200,
        colleague: 200,
        anonymous: 401,
      });
    // Receipts are never cached; shared images may be.
    expect((await member.get(receipt)).headers()["cache-control"]).toBe(
      "private, no-store",
    );
    expect((await colleague.get(photo)).headers()["cache-control"]).toContain(
      "immutable",
    );

    // A colleague can't change or remove the member's photo or expense.
    expect(
      (
        await colleague.put(
          `${orgApi}/team/${accounts.member.memberId}/avatar`,
          { multipart: image("prank.png") },
        )
      ).status(),
    ).toBe(403);
    expect(
      (
        await colleague.delete(
          `${orgApi}/team/${accounts.member.memberId}/avatar`,
        )
      ).status(),
    ).toBe(403);
    expect(
      (await colleague.delete(`${orgApi}/expenses/${expense.id}`)).status(),
    ).toBe(404);
    // Team members can't change the logo either.
    expect(
      (
        await colleague.put(`${orgApi}/logo`, { multipart: image("x.png") })
      ).status(),
    ).toBe(403);
    expect(await photoFileId(colleague)).toBe(firstPhotoId);

    // Files of another organization can't be reached, by either address.
    await expectDownloads(all, fileUrl("other-org-receipt"), {
      owner: 404,
      admin: 404,
      member: 404,
      colleague: 404,
      anonymous: 401,
    });
    expect(
      (await owner.get("/api/orgs/other-org/files/other-org-receipt")).status(),
    ).toBe(404);

    // Receipts follow the expenses feature: without it, not even the member
    // who submitted one can open it.
    const features = `${orgApi}/members/${accounts.member.memberId}/features`;
    expect(
      (
        await owner.put(features, {
          data: { enabled: [], disabled: ["expenses"] },
        })
      ).status(),
    ).toBe(200);
    try {
      expect((await member.get(receipt)).status()).toBe(404);
      expect((await member.get(photo)).status()).toBe(200);
    } finally {
      await owner.put(features, { data: { enabled: [], disabled: [] } });
    }
    expect((await member.get(receipt)).status()).toBe(200);

    // An administrator may replace the member's photo; the old one is gone.
    expect(
      (
        await admin.put(`${orgApi}/team/${accounts.member.memberId}/avatar`, {
          multipart: image("new.png"),
        })
      ).status(),
    ).toBe(200);
    const secondPhotoId = await photoFileId(colleague);
    expect(secondPhotoId).not.toBeNull();
    expect(secondPhotoId).not.toBe(firstPhotoId);
    await expectDownloads(all, photo, {
      owner: 404,
      admin: 404,
      member: 404,
      colleague: 404,
      anonymous: 401,
    });
    expect((await colleague.get(fileUrl(secondPhotoId ?? ""))).status()).toBe(
      200,
    );
  } finally {
    // Removing the expense, photo and logo deletes their files.
    expect(
      (await member.delete(`${orgApi}/expenses/${expense.id}`)).status(),
    ).toBe(200);
    expect(
      (
        await member.delete(`${orgApi}/team/${accounts.member.memberId}/avatar`)
      ).status(),
    ).toBe(200);
    expect((await owner.delete(`${orgApi}/logo`)).status()).toBe(200);
  }
  expect((await admin.get(receipt)).status()).toBe(404);
  expect((await admin.get(logo)).status()).toBe(404);
  expect(await photoFileId(admin)).toBeNull();
});
