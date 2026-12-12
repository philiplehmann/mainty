import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";
import { linkFromEmail } from "./mail";

// Sign-in methods besides OIDC (which every other test signs in with). They
// need no organization role; they run with the member tests.

const unique = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function identity(page: Page) {
  return page.evaluate(() =>
    fetch("/api/test/identity").then((response) => response.json()),
  ) as Promise<{ user: { email: string; name: string } }>;
}

async function expectTitle(page: Page, title: string) {
  await expect(page.getByTestId("page-title")).toHaveText(title);
}

async function signOut(page: Page) {
  await page.getByTestId("sign-out").click();
  await expectTitle(page, "Sign in to continue");
}

async function signInWithPassword(page: Page, email: string, password: string) {
  const form = page.getByTestId("password-sign-in");
  await form.getByTestId("sign-in-email-input").fill(email);
  await form.getByTestId("sign-in-password-input").fill(password);
  await form.getByTestId("sign-in-submit").click();
}

test("sign up with a password, reset it and sign in again", {
  tag: "@member",
}, async ({ page }) => {
  // Not example.com: addresses in an SSO domain must use SSO.
  const email = `pw-${unique()}@password.test`;
  await page.goto("/");
  await page.getByTestId("create-account").click();
  const request = page.getByTestId("sign-up-request-form");
  await request.getByTestId("sign-up-request-email-input").fill(email);
  await request.getByTestId("sign-up-request-submit").click();
  await expect(page.getByTestId("sign-up-request-sent")).toContainText(
    `If ${email} can use this`,
  );

  await page.goto(await linkFromEmail(email, "Finish signing up"));
  const finish = page.getByTestId("sign-up-form");
  await finish.getByTestId("sign-up-name-input").fill("Pat Password");
  const password = finish.getByTestId("sign-up-password-input");
  await password.fill("short");
  await password.blur();
  await expect(finish.getByTestId("sign-up-password-error")).toHaveText(
    "Use at least 8 characters.",
  );
  await password.fill("first password");
  await finish.getByTestId("sign-up-submit").click();
  await expectTitle(page, "Choose an organization");
  expect((await identity(page)).user).toMatchObject({
    email,
    name: "Pat Password",
  });
  await signOut(page);

  await page.getByTestId("forgot-password").click();
  const forgot = page.getByTestId("forgot-form");
  await forgot.getByTestId("forgot-email-input").fill(email);
  await forgot.getByTestId("forgot-submit").click();
  await expect(page.getByTestId("forgot-sent")).toContainText(
    `If ${email} can use this`,
  );
  await page.goto(await linkFromEmail(email, "Reset your"));
  const reset = page.getByTestId("reset-form");
  await reset.getByTestId("reset-password-input").fill("second password");
  await reset.getByTestId("reset-submit").click();
  await expect(page.getByTestId("reset-done")).toBeVisible();

  await page.getByTestId("reset-back").click();
  await signInWithPassword(page, email, "first password");
  await expect(page.getByTestId("sign-in-error")).toContainText(/invalid/i);
  await signInWithPassword(page, email, "second password");
  await expectTitle(page, "Choose an organization");
});

test("sign in with SAML", { tag: "@member" }, async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("sign-in-saml").click();
  await page.waitForURL("**/realms/maintenance/protocol/saml**");
  // Keycloak's sign-in page has no test IDs; its stable element IDs stand in.
  await page.locator("#username").fill("saml@example.com");
  await page.locator("#password").fill("saml123");
  await page.locator("#kc-login").click();
  await expectTitle(page, "Choose an organization");
  expect((await identity(page)).user).toMatchObject({
    email: "saml@example.com",
    name: "Sam Saml",
  });
});

/** Signs up `email` with `password` through the emailed link; ends signed in. */
async function signUp(page: Page, email: string, password: string) {
  const response = await page.request.post("/api/sign-up", {
    data: { email },
  });
  expect(response.status()).toBe(200);
  await page.goto(await linkFromEmail(email, "Finish signing up"));
  const finish = page.getByTestId("sign-up-form");
  await finish.getByTestId("sign-up-name-input").fill("Kim Passkey");
  await finish.getByTestId("sign-up-password-input").fill(password);
  await finish.getByTestId("sign-up-submit").click();
  await expectTitle(page, "Choose an organization");
}

test("a passkey becomes the second step of password sign-in", {
  tag: "@member",
}, async ({ page }) => {
  // Chromium's virtual authenticator stands in for a device's screen lock.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const email = `passkey-${unique()}@password.test`;
  await signUp(page, email, "password one");

  await page.getByTestId("account-link").click();
  await expect(page.getByTestId("passkeys-empty")).toBeVisible();
  const add = page.getByTestId("passkey-add-form");
  await add.getByTestId("passkey-name-input").fill("Work laptop");
  await add.getByTestId("passkey-add").click();
  const keys = page.getByTestId("passkey-list").getByTestId("passkey");
  await expect(keys).toHaveCount(1);
  await expect(keys).toContainText("Work laptop");

  await page.goto("/");
  await signOut(page);
  // Passkeys alone don't sign anyone in.
  const direct = await page.request.get(
    "/api/auth/passkey/generate-authenticate-options",
  );
  expect(direct.status()).toBe(403);

  await signInWithPassword(page, email, "password one");
  await expectTitle(page, "Confirm it's you");
  // The password alone made no session.
  expect(
    await page.evaluate(() =>
      fetch("/api/test/identity").then((response) => response.status),
    ),
  ).toBe(401);
  // Only this account's passkeys are offered, so keys that don't store the
  // account work too.
  const offered = await page.request.get(
    "/api/auth/passkey/generate-authenticate-options",
  );
  expect((await offered.json()).allowCredentials).toHaveLength(1);
  await page.getByTestId("passkey-verify").click();
  await expectTitle(page, "Choose an organization");
  expect((await identity(page)).user.email).toBe(email);

  // Without passkeys, the password signs in on its own again.
  await page.getByTestId("account-link").click();
  page.once("dialog", (confirm) => void confirm.accept());
  await keys.getByTestId("passkey-remove").click();
  await expect(page.getByTestId("passkeys-empty")).toBeVisible();
  await page.goto("/");
  await signOut(page);
  await signInWithPassword(page, email, "password one");
  await expectTitle(page, "Choose an organization");
});

test("passkeys are only for accounts with a password", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.goto("/account");
  await expect(page.getByTestId("account-no-password")).toBeVisible();
  const options = await page.request.get(
    "/api/auth/passkey/generate-register-options",
  );
  expect(options.status()).toBe(403);
});
