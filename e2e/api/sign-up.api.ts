import { emailCount, linkFromEmail } from "../mail";
import {
  createOrg,
  expect,
  expectError,
  expectJson,
  newMember,
  test,
  uid,
} from "./fixtures";

const tokenOf = (link: string) => new URL(link).searchParams.get("token") ?? "";

test.describe("email and password sign-up", { tag: "@api" }, () => {
  test("POST /api/sign-up checks the address", async ({ api }) => {
    await expectError(
      await api.anonymous.post("/api/sign-up", { email: "not an email" }),
      400,
      "Enter a valid email address.",
    );
    await expectJson(await api.anonymous.post("/api/sign-up", {}), 422);
  });

  test("POST /api/sign-up/complete refuses an unknown or used link", async ({
    api,
  }) => {
    await expectError(
      await api.anonymous.post("/api/sign-up/complete", {
        token: "made-up",
        name: "Someone",
        password: "long enough",
      }),
      400,
      "This sign-up link has expired or was already used.",
    );
    await expectJson(
      await api.anonymous.post("/api/sign-up/complete", {
        token: "made-up",
        name: "Someone",
        password: "short",
      }),
      422,
    );
  });

  test("the emailed link creates a verified account that joins the roster", async ({
    api,
    request,
  }) => {
    const org = await createOrg(api, "Sign-up Org");
    const email = `${uid("signup")}@password.test`;
    await expectJson(
      await api.owner.post(org.path("/team"), newMember({ email })),
    );

    expect(
      await expectJson(
        await api.anonymous.post("/api/sign-up", {
          email: email.toUpperCase(),
        }),
      ),
    ).toEqual({
      message: "If the address can sign up, a link to finish is on its way.",
    });
    const token = tokenOf(await linkFromEmail(email, "Finish signing up"));
    // A second request right away sends nothing more.
    await expectJson(await api.anonymous.post("/api/sign-up", { email }));
    expect(await emailCount(email)).toBe(1);

    expect(
      await expectJson(
        await api.anonymous.post("/api/sign-up/complete", {
          token,
          name: "  New Person ",
          password: "correct horse",
        }),
      ),
    ).toEqual({ email });
    // The link works once.
    await expectError(
      await api.anonymous.post("/api/sign-up/complete", {
        token,
        name: "Someone Else",
        password: "another password",
      }),
      400,
    );

    // A context of its own, so the shared anonymous client stays signed out.
    const signIn = await request.post("/api/auth/sign-in/email", {
      data: { email, password: "correct horse" },
    });
    expect(signIn.status()).toBe(200);
    const session = await expectJson(await request.get("/api/session"));
    expect(session.user).toMatchObject({ email, name: "New Person" });
    expect(session.organizations).toEqual([
      expect.objectContaining({ slug: org.slug, role: "member" }),
    ]);
  });

  test("signing up with a taken address sends a sign-in reminder instead", async ({
    api,
  }) => {
    const email = `${uid("taken")}@password.test`;
    await expectJson(await api.anonymous.post("/api/sign-up", { email }));
    await expectJson(
      await api.anonymous.post("/api/sign-up/complete", {
        token: tokenOf(await linkFromEmail(email, "Finish signing up")),
        name: "Taken",
        password: "correct horse",
      }),
    );
    await expectJson(await api.anonymous.post("/api/sign-up", { email }));
    await linkFromEmail(email, "You already have");
    expect(await emailCount(email)).toBe(2);
  });

  test("addresses in an SSO domain can't use a password", async ({
    api,
    request,
  }) => {
    await expectError(
      await api.anonymous.post("/api/sign-up", {
        email: "newcomer@Example.com",
      }),
      403,
      "Sign in with your organization's single sign-on.",
    );
    for (const [path, data] of [
      ["/api/auth/request-password-reset", { email: "member@example.com" }],
      [
        "/api/auth/sign-in/email",
        { email: "member@example.com", password: "member123" },
      ],
    ] as const) {
      const response = await request.post(path, { data });
      expect(response.status()).toBe(403);
      expect(await response.json()).toMatchObject({ code: "USE_SSO" });
    }
  });

  test("Better Auth's own sign-up is turned off", async ({ api }) => {
    const response = await api.anonymous.context.post(
      "/api/auth/sign-up/email",
      {
        data: {
          email: `${uid("direct")}@example.com`,
          password: "correct horse",
          name: "Direct",
        },
      },
    );
    expect(response.status()).toBe(404);
  });
});
