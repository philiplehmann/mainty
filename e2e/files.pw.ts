import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

/**
 * Logos and photos in the UI. Who may upload and download which file, and
 * which files are refused, is covered by the API tests (e2e/api/files.api.ts).
 */

// A real 1×1 PNG: images are sniffed by content, so it must be complete.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("an administrator gives the organization a logo that every member sees", {
  tag: "@admin",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.getByRole("link", { name: "Organization" }).click();
  const panel = admin.getByRole("region", { name: "Logo" });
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

  // Members see it in the navigation.
  const member = await browser.newPage();
  await signIn(member, "member");
  await expect(member.locator(".planner-logo img")).toHaveAttribute("src", src);

  await panel.getByRole("button", { name: "Remove" }).click();
  await expect(admin.getByRole("status").last()).toHaveText("Logo removed.");
  await expect(logo).toHaveCount(0);
});

test("a team member uploads and removes their own photo", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByRole("link", { name: /My profile/ }).click();
  const panel = page.getByRole("region", { name: "Photo" });
  // Without a photo, the Gravatar shows, fetched through the server.
  const avatar = panel.locator("img");
  await expect(avatar).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/team\/playwright-member\/gravatar$/,
  );
  await panel.getByLabel("Upload your photo").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.getByRole("status").last()).toHaveText("Photo updated.");
  await expect(avatar).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/files\//,
  );

  await panel.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Photo removed.");
  await expect(panel.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(avatar).toHaveAttribute("src", /\/gravatar$/);
});
