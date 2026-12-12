import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

const orgApi = "/api/orgs/playwright-org";

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

const today = new Date().toISOString().slice(0, 10);
const thisMonday = addDays(
  today,
  -((new Date(`${today}T00:00:00.000Z`).getUTCDay() + 6) % 7),
);

function format(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", options).format(
    new Date(`${date}T12:00:00`),
  );
}

function call(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return page.evaluate(
    async ({ path, method, body }) => {
      const response = await fetch(path, {
        method,
        headers:
          body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        body: await response.json().catch(() => ({})),
      };
    },
    { path, method, body },
  );
}

test("a requested absence is rejected with a message and then approved", {
  tag: "@admin",
}, async ({ page }) => {
  const monday = addDays(thisMonday, 11 * 7);
  const tuesday = addDays(monday, 1);
  const name = `Playwright Member · Holiday · ${format(monday, { month: "short", day: "numeric" })} – ${format(tuesday, { month: "short", day: "numeric", year: "numeric" })}`;

  // The team member asks for two days off and writes to the administrators.
  await signIn(page, "member");
  await page.getByRole("link", { name: "My absences" }).click();
  await page.getByRole("button", { name: "Request time off" }).click();
  const form = page.getByRole("dialog").locator("form.absence-form");
  await form.getByLabel("Reason").selectOption("vacation");
  await form.getByLabel("From", { exact: true }).fill(monday);
  await form.getByLabel("Through").fill(tuesday);
  await form.getByRole("button", { name: "Send request" }).click();
  const request = page.getByRole("article", { name });
  await expect(request).toContainText("Pending");
  await expect(request).toContainText(
    "Waiting for an administrator's decision.",
  );
  await request.getByRole("button", { name: "Messages" }).click();
  await request
    .getByRole("textbox", { name: "Message" })
    .fill("Is that OK? It's a family wedding.");
  await request.getByRole("button", { name: "Send message" }).click();
  await expect(request.getByRole("listitem")).toContainText(
    "It's a family wedding.",
  );

  const { state } = (await call(page, `${orgApi}/state`)).body as {
    state: { absences: { id: string; startDate: string; status: string }[] };
  };
  const absence = state.absences.find(
    (candidate) => candidate.startDate === monday,
  );
  if (!absence) throw new Error("The requested absence was not saved.");
  expect(absence.status).toBe("pending");
  // Team members can't decide on their own requests.
  expect(
    (
      await call(page, `${orgApi}/absences/${absence.id}/review`, "POST", {
        status: "approved",
      })
    ).status,
  ).toBe(403);
  // ...nor read the conversation about a colleague's absences.
  expect(
    (await call(page, `${orgApi}/absences/messages?memberId=cover-member`)).body
      .messages,
  ).toEqual([]);

  // The administrator sees the open request and rejects it with a reason.
  await page.context().clearCookies();
  await signIn(page, "admin");
  const nav = page.getByRole("link", { name: /^Absence requests/ });
  await expect(nav).toContainText(/\d/);
  await nav.click();
  await expect(
    page.getByRole("heading", { name: "Absence requests" }),
  ).toBeVisible();
  const card = page.getByRole("article", { name });
  await expect(card).toContainText("Pending");
  await card.getByRole("button", { name: "Messages (1)" }).click();
  await expect(card).toContainText("It's a family wedding.");
  await card
    .getByRole("textbox", { name: "Message" })
    .fill("Sorry, we're short-staffed that week.");
  await card.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Absence rejected for Playwright Member.",
  );
  // Rejected requests leave the pending list.
  await expect(card).toHaveCount(0);
  await page.getByRole("tab", { name: /^Rejected/ }).click();
  await expect(card).toContainText("Rejected by Playwright Manager");

  // A rejected absence doesn't hand the member's tasks to cover.
  await page.getByRole("link", { name: "Plan ahead" }).click();
  await page
    .getByRole("combobox", { name: "Show plan for" })
    .selectOption("all");
  await page
    .getByRole("combobox", { name: "Choose a week" })
    .selectOption(monday);
  const mondayTask = page
    .getByRole("region", {
      name: format(monday, {
        weekday: "long",
        month: "long",
        day: "numeric",
      }),
    })
    .getByRole("article")
    .filter({ hasText: "Daily availability check" });
  await expect(
    mondayTask.getByRole("combobox", {
      name: "Assignment for Daily availability check",
    }),
  ).toHaveValue("__auto");
  await expect(mondayTask).toContainText("Assigned to Playwright Member");

  // The member sees the decision and the reason.
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.getByRole("link", { name: "My absences" }).click();
  const own = page.getByRole("article", { name });
  await expect(own).toContainText("Rejected by Playwright Manager");
  await own.getByRole("button", { name: "Messages (2)" }).click();
  await expect(own).toContainText("Sorry, we're short-staffed that week.");

  // The administrator changes their mind and approves it from the member's page.
  await page.context().clearCookies();
  await signIn(page, "admin");
  await page.goto("/o/playwright-org/members/playwright-member/absences");
  const again = page.getByRole("article", { name });
  await again.getByRole("button", { name: "Messages (2)" }).click();
  await again.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Absence approved for Playwright Member.",
  );
  await expect(again).toContainText("Approved by Playwright Manager");

  page.once("dialog", (dialog) => void dialog.accept());
  await again.getByRole("button", { name: "Remove absence" }).click();
  await expect(again).toHaveCount(0);
});
