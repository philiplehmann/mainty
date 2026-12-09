import { expect, test } from "@playwright/test";
import { signIn } from "./auth";

test("plans require membership and validate their requested window", async ({
  page,
  request,
}) => {
  const path = "/api/orgs/playwright-org/plan";
  expect((await request.get(`${path}?start=2026-10-05&weeks=1`)).ok()).toBe(
    false,
  );
  await signIn(page, "admin@example.com", "admin123");
  const result = await page.evaluate(async (path) => {
    const valid = await fetch(`${path}?start=2026-10-05&weeks=1`);
    const body = await valid.json();
    const invalid = [];
    for (const query of [
      "start=2026-02-30&weeks=1",
      "start=2026-10-05&weeks=0",
      "start=2026-10-05&weeks=53",
      "start=2026-10-05&weeks=1.5",
    ]) {
      invalid.push((await fetch(`${path}?${query}`)).status);
    }
    return { status: valid.status, plan: body.plan, invalid };
  }, path);
  expect(result.status).toBe(200);
  expect(Array.isArray(result.plan)).toBe(true);
  expect(result.invalid).toEqual([422, 422, 422, 422]);
});
