import { expect, expectJson, test } from "./fixtures";

// Regression tests for the findings of the 2026-11-30 security audit that
// aren't tied to one planner route (those are in the routes' own specs).

test.describe("security", { tag: "@api" }, () => {
  test("users can neither rename themselves nor register SSO providers", async ({
    api,
  }) => {
    expect(
      (
        await api.member.post("/api/auth/update-user", {
          name: "Playwright Admin",
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await api.member.post("/api/auth/sso/register", {
          providerId: "audit-probe",
          issuer: "https://idp.invalid",
          domain: "probe.invalid",
          oidcConfig: {
            clientId: "a",
            clientSecret: "b",
            skipDiscovery: true,
            authorizationEndpoint: "https://idp.invalid/a",
            tokenEndpoint: "https://idp.invalid/t",
            jwksEndpoint: "https://idp.invalid/j",
          },
        })
      ).status(),
    ).toBe(403);
    const { user } = await expectJson(await api.member.get("/api/session"));
    expect(user.name).not.toBe("Playwright Admin");
  });

  test("pages and API answers may not be framed by other sites", async ({
    api,
  }) => {
    for (const path of ["/", "/o/some-org", "/api/config"]) {
      const response = await api.anonymous.get(path);
      expect(response.status()).toBe(200);
      expect(response.headers()["x-frame-options"]).toBe("DENY");
      expect(response.headers()["content-security-policy"]).toContain(
        "frame-ancestors 'none'",
      );
      expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    }
  });
});
