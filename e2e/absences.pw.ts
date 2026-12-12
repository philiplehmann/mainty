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
  const myAbsences = page.getByTestId("nav-absences");
  await expect(myAbsences).toHaveText("My absences");
  await myAbsences.click();
  const add = page.getByTestId("absence-new");
  await expect(add).toHaveText("Request time off");
  await add.click();
  const form = page.getByTestId("absence-dialog").getByTestId("absence-form");
  await form.getByTestId("absence-form-type-input").selectOption("vacation");
  await form.getByTestId("date-range-start").fill(monday);
  await form.getByTestId("date-range-end").fill(tuesday);
  const send = form.getByTestId("absence-form-save");
  await expect(send).toHaveText("Send request");
  await send.click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Absence requested; an administrator will review it.",
  );

  const { state } = (await call(page, `${orgApi}/state`)).body as {
    state: { absences: { id: string; startDate: string; status: string }[] };
  };
  const absence = state.absences.find(
    (candidate) => candidate.startDate === monday,
  );
  if (!absence) throw new Error("The requested absence was not saved.");
  expect(absence.status).toBe("pending");
  // Every card of this absence, on any page, has the same test ID.
  const card = page.getByTestId(`absence-card-${absence.id}`);

  await expect(card).toHaveAccessibleName(name);
  await expect(card).toContainText("Pending");
  await expect(card).toContainText("Waiting for an administrator's decision.");
  const toggle = card.getByTestId("absence-messages-toggle");
  await expect(toggle).toHaveText("Messages");
  await toggle.click();
  await card
    .getByTestId("absence-message-input")
    .fill("Is that OK? It's a family wedding.");
  await card.getByTestId("absence-message-send").click();
  await expect(card.getByTestId("absence-messages")).toContainText(
    "It's a family wedding.",
  );

  // The administrator sees the open request and rejects it with a reason.
  await page.context().clearCookies();
  await signIn(page, "admin");
  const nav = page.getByTestId("nav-absences");
  await expect(nav).toContainText("Absence requests");
  await expect(nav).toContainText(/\d/);
  await nav.click();
  await expect(page.getByTestId("page-title")).toHaveText("Absence requests");
  await expect(card).toHaveAccessibleName(name);
  await expect(card).toContainText("Pending");
  await expect(toggle).toHaveText("Messages (1)");
  await toggle.click();
  await expect(card).toContainText("It's a family wedding.");
  await card
    .getByTestId("absence-message-input")
    .fill("Sorry, we're short-staffed that week.");
  await card.getByTestId("absence-thread-reject").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Absence rejected for Playwright Member.",
  );
  // Rejected requests leave the pending list.
  await expect(card).toHaveCount(0);
  await page.getByTestId("absence-status-rejected").click();
  await expect(card).toContainText("Rejected by Playwright Manager");

  // A rejected absence doesn't hand the member's tasks to cover.
  await page.getByTestId("nav-plan").click();
  await page.getByTestId("plan-member").selectOption("all");
  await page.getByTestId("plan-week").selectOption(monday);
  const mondayTask = page
    .getByTestId(`plan-day-${monday}`)
    .getByTestId("occurrence-Daily availability check");
  await expect(mondayTask.getByTestId("occurrence-assignment")).toHaveValue(
    "__auto",
  );
  await expect(mondayTask).toContainText("Assigned to Playwright Member");

  // The member sees the decision and the reason.
  await page.context().clearCookies();
  await signIn(page, "member");
  await page.getByTestId("nav-absences").click();
  await expect(card).toHaveAccessibleName(name);
  await expect(card).toContainText("Rejected by Playwright Manager");
  await expect(toggle).toHaveText("Messages (2)");
  await toggle.click();
  await expect(card).toContainText("Sorry, we're short-staffed that week.");

  // The administrator changes their mind and approves it from the member's page.
  await page.context().clearCookies();
  await signIn(page, "admin");
  await page.goto("/o/playwright-org/members/playwright-member/absences");
  await expect(card).toHaveAccessibleName(name);
  await expect(toggle).toHaveText("Messages (2)");
  await toggle.click();
  await card.getByTestId("absence-thread-approve").click();
  await expect(page.getByTestId("toast")).toHaveText(
    "Absence approved for Playwright Member.",
  );
  await expect(card).toContainText("Approved by Playwright Manager");

  page.once("dialog", (dialog) => void dialog.accept());
  await card.getByTestId("absence-remove").click();
  await expect(card).toHaveCount(0);
});
