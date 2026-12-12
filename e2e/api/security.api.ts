import { connect } from "node:net";
import { expect, expectJson, test } from "./fixtures";

/**
 * The status the server answers to a POST that announces a `length`-byte body
 * but doesn't send it.
 */
function statusForDeclaredBody(path: string, length: number): Promise<number> {
  const url = new URL(path, "http://localhost:3100");
  return new Promise((resolve, reject) => {
    const socket = connect(Number(url.port), url.hostname, () =>
      socket.write(
        [
          `POST ${url.pathname} HTTP/1.1`,
          `Host: ${url.host}`,
          "Content-Type: application/json",
          `Content-Length: ${length}`,
          "Connection: close",
          "",
          "",
        ].join("\r\n"),
      ),
    );
    let head = "";
    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => {
      head += chunk;
      const status = /^HTTP\/1\.1 (\d{3})/.exec(head);
      if (!status) return;
      socket.destroy();
      resolve(Number(status[1]));
    });
    socket.on("error", reject);
    socket.setTimeout(10_000, () => {
      socket.destroy();
      reject(
        new Error("The server waited for the body instead of refusing it."),
      );
    });
  });
}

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

  test("refuses request bodies larger than the biggest upload before signing in", async () => {
    // Only the headers are sent: the server answers from Content-Length and
    // closes the connection, so uploading the body would race that close.
    expect(
      await statusForDeclaredBody(
        "/api/webhooks/github/integration-unknown",
        12 * 1024 * 1024,
      ),
    ).toBe(413);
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
      // Only the app's own scripts run.
      expect(response.headers()["content-security-policy"]).toContain(
        "script-src 'self'",
      );
      expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    }
  });
});
