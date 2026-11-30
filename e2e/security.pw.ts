import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

// Regression tests for the findings of the 2026-11-30 security audit.

test("signed-in users can neither rename themselves nor register SSO providers", async ({
	page,
}) => {
	await signIn(page, "member@example.com", "member123");
	const statuses = await page.evaluate(async () => {
		const post = (path: string, body: unknown) =>
			fetch(path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}).then((response) => response.status);
		return {
			rename: await post("/api/auth/update-user", { name: "Playwright Admin" }),
			registerProvider: await post("/api/auth/sso/register", {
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
			}),
		};
	});
	expect(statuses).toEqual({ rename: 404, registerProvider: 403 });
});
