import { expect, test } from "@playwright/test";

async function signIn(
	page: import("@playwright/test").Page,
	email: string,
	password: string,
) {
	await page.goto("/");
	await page
		.getByRole("button", { name: "Continue with organization SSO" })
		.click();
	await page.waitForURL("**/realms/maintenance/protocol/openid-connect/auth**");
	await page.locator("#username").fill(email);
	await page.locator("#password").fill(password);
	await page.locator("#kc-login").click();
	await page.waitForURL("http://localhost:3100/**");
	await expect
		.poll(async () =>
			page.evaluate(async () =>
				fetch("/api/test/identity").then((response) => response.status),
			),
		)
		.toBe(200);
	await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

test("loads the planner shell and renders sign-in when unauthenticated", async ({
	page,
}) => {
	const consoleErrors: string[] = [];
	page.on("pageerror", (error) => consoleErrors.push(error.message));

	await page.goto("/");
	await expect(
		page.getByRole("heading", { name: "Sign in to continue" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Continue with organization SSO" }),
	).toBeVisible();
	await expect.poll(() => consoleErrors).toEqual([]);
});

test("REST endpoints return JSON through the Vite dev origin", async ({
	request,
}) => {
	for (const path of ["/api/session", "/api/state", "/api/config"]) {
		const response = await request.get(path);
		expect(response.headers()["content-type"]).toContain("application/json");
		const body = await response.json();
		expect(body).toBeTruthy();
	}

	const stateResponse = await request.get("/api/state");
	expect(stateResponse.status()).toBe(401);
	expect(await stateResponse.text()).not.toMatch(/<!doctype html>/i);
});

test("unknown routes show the app not-found page", async ({ page }) => {
	await page.goto("/route-that-does-not-exist");
	await expect(
		page.getByRole("heading", { name: "Page not found" }),
	).toBeVisible();
});

test("Keycloak administrator signs in and reaches the planner", async ({
	page,
}) => {
	await signIn(page, "admin@example.com", "admin123");
	await expect(page.getByText("Administrator", { exact: false })).toBeVisible();
	await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

	const session = await page.evaluate(async () => {
		const response = await fetch("/api/session");
		return response.json();
	});
	expect(session.viewer.isAdmin).toBe(true);
});

test("verified roster email links the Keycloak member and opens planner access", async ({
	page,
}) => {
	await signIn(page, "member@example.com", "member123");
	await expect(page.getByText("Team member", { exact: false })).toBeVisible();
	await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

	const [session, _state, linkedAccount] = await page.evaluate(async () => {
		return Promise.all([
			fetch("/api/session").then((response) => response.json()),
			fetch("/api/state").then((response) => response.json()),
			fetch("/api/test/linked-member").then((response) => response.json()),
		]);
	});
	expect(session.viewer?.isAdmin).toBe(false);
	expect(session.viewer?.teamMemberId).toBe("playwright-member");
	expect(linkedAccount.linked).toBe(true);
	expect(linkedAccount.linkedTeamMemberId).toBe("playwright-member");
});

test("team members can record their own absence but cannot manage the roster", async ({
	page,
}) => {
	await signIn(page, "member@example.com", "member123");
	await page.getByRole("button", { name: "Team & absences" }).click();
	await expect(page.getByRole("button", { name: "Add absence" })).toBeVisible();
	await expect(page.getByPlaceholder("Add a team member")).toHaveCount(0);

	const before = await page.evaluate(
		async () => (await (await fetch("/api/state")).json()).absences.length,
	);
	await page.locator('input[name="startDate"]').fill("2026-10-12");
	await page.locator('input[name="endDate"]').fill("2026-10-12");
	await expect(page.locator('input[name="memberId"]')).toHaveValue(
		"playwright-member",
	);
	const saveResponse = page.waitForResponse(
		(response) =>
			response.url().endsWith("/api/absences") &&
			response.request().method() === "POST",
	);
	await page.getByRole("button", { name: "Add absence" }).click();
	const saved = await saveResponse;
	expect(saved.status(), await saved.text()).toBe(200);
	await expect
		.poll(async () =>
			page.evaluate(
				async () => (await (await fetch("/api/state")).json()).absences.length,
			),
		)
		.toBe(before + 1);

	const deniedTeamEdit = await page.evaluate(async () => {
		const state = await fetch("/api/state").then((response) => response.json());
		const person = state.team.find(
			(member: { id: string }) => member.id === "playwright-member",
		);
		person.email = "attacker@example.com";
		return fetch("/api/state", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(state),
		}).then((response) => response.status);
	});
	expect(deniedTeamEdit).toBe(403);
});
