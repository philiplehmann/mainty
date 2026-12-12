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
  await admin.getByTestId("nav-settings").click();
  const panel = admin.getByTestId("logo-panel");
  await panel.getByTestId("logo-upload").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(admin.getByTestId("toast")).toHaveText("Logo updated.");
  const logo = admin.getByTestId("nav-logo");
  await expect(logo).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/files\//,
  );
  const src = await logo.getAttribute("src");
  if (!src) throw new Error("Expected a logo URL.");

  // Members see it in the navigation.
  const member = await browser.newPage();
  await signIn(member, "member");
  await expect(member.getByTestId("nav-logo")).toHaveAttribute("src", src);

  await panel.getByTestId("logo-remove").click();
  await expect(admin.getByTestId("toast")).toHaveText("Logo removed.");
  await expect(logo).toHaveCount(0);
});

test("a team member uploads and removes their own photo", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByTestId("nav-my-profile").click();
  const panel = page.getByTestId("photo-panel");
  // Without a photo, the Gravatar shows, fetched through the server.
  const avatar = panel.getByTestId("photo-preview");
  await expect(avatar).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/team\/playwright-member\/gravatar$/,
  );
  await panel.getByTestId("photo-upload").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.getByTestId("toast")).toHaveText("Photo updated.");
  await expect(avatar).toHaveAttribute(
    "src",
    /\/api\/orgs\/playwright-org\/files\//,
  );

  await panel.getByTestId("photo-remove").click();
  await expect(page.getByTestId("toast")).toHaveText("Photo removed.");
  await expect(panel.getByTestId("photo-remove")).toHaveCount(0);
  await expect(avatar).toHaveAttribute("src", /\/gravatar$/);
});
