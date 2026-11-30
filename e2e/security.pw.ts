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

test("unlinking an account revokes the calendar feed URL it was given", async ({
	browser,
}) => {
	const member = await browser.newPage();
	await signIn(member, "member@example.com", "member123");
	const feedPath = () =>
		member.evaluate(async () => {
			const response = await fetch("/api/orgs/playwright-org/calendar-link");
			const { url } = (await response.json()) as { url: string };
			return new URL(url).pathname;
		});
	const feedStatus = (path: string) =>
		member.evaluate(
			(feed) => fetch(feed).then((response) => response.status),
			path,
		);
	const issued = await feedPath();
	expect(await feedStatus(issued)).toBe(200);

	const admin = await browser.newPage();
	await signIn(admin, "admin@example.com", "admin123");
	const unlinked = await admin.evaluate(() =>
		fetch("/api/orgs/playwright-org/team/playwright-member/unlink", {
			method: "POST",
		}).then((response) => response.status),
	);
	expect(unlinked).toBe(200);
	await admin.close();

	expect(await feedStatus(issued)).toBe(404);

	// The next session check re-links the verified email; the account gets a new URL.
	await member.evaluate(() => fetch("/api/session"));
	const reissued = await feedPath();
	expect(reissued).not.toBe(issued);
	expect(await feedStatus(reissued)).toBe(200);
	await member.close();
});
