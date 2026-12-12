import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

const orgApi = "/api/orgs/playwright-org";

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

/** Records system notifications instead of showing them. */
async function fakeNotifications(page: Page) {
  await page.addInitScript(() => {
    const shown: { title: string; body: string }[] = [];
    (
      window as unknown as { shownNotifications: typeof shown }
    ).shownNotifications = shown;
    class FakeNotification {
      static permission: NotificationPermission = "default";
      static requestPermission() {
        FakeNotification.permission = "granted";
        return Promise.resolve(FakeNotification.permission);
      }
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, body: options?.body ?? "" });
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: FakeNotification });
  });
}

test("approvers hear of new requests and requesters of decisions", {
  tag: "@admin",
}, async ({ browser }) => {
  test.setTimeout(90_000);
  const admin = await browser.newPage();
  await fakeNotifications(admin);
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org");

  // The administrator turns on system notifications from the bell.
  const bell = admin.getByTestId("notifications");
  await bell.click();
  const panel = admin.getByTestId("notifications-panel");
  await panel.getByTestId("notifications-system").check();
  await expect(panel.getByTestId("notifications-system")).toBeChecked();
  await admin.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // A team member asks for time off and submits an expense.
  const member = await browser.newPage();
  await signIn(member, "member");
  const absenceId = `absence-notify-${Date.now()}`;
  expect(
    (
      await call(member, `${orgApi}/absences`, "POST", {
        id: absenceId,
        memberId: "playwright-member",
        type: "vacation",
        startDate: "2031-05-05",
        endDate: "2031-05-06",
        startTime: null,
        endTime: null,
        note: "Notification test",
      })
    ).status,
  ).toBe(200);
  const expenseId = await member.evaluate(async () => {
    const form = new FormData();
    form.set("date", "2031-05-01");
    form.set("amount", "17.25");
    form.set("currency", "CHF");
    form.set("comment", "Notification test receipt");
    const response = await fetch("/api/orgs/playwright-org/expenses", {
      method: "POST",
      body: form,
    });
    return ((await response.json()) as { expense: { id: string } }).expense.id;
  });
  try {
    // The next check (here: returning to the tab) announces both requests.
    await expect
      .poll(
        async () => {
          await admin.evaluate(() =>
            window.dispatchEvent(new Event("visibilitychange")),
          );
          return admin.evaluate(
            () =>
              (
                window as unknown as {
                  shownNotifications: { title: string }[];
                }
              ).shownNotifications,
          );
        },
        { timeout: 40_000 },
      )
      .toContainEqual(
        expect.objectContaining({ title: "2 new requests to review" }),
      );
    await expect(bell).toHaveAccessibleName(/Notifications, \d+ unread/);

    await bell.click();
    const absence = panel.getByTestId(`notification-${absenceId}-requested`);
    await expect(absence).toContainText(
      /Playwright Member requested holiday\s*May 5 – May 6, 2031 · Notification test/,
    );
    await expect(absence).toContainText("New");
    const expense = panel.getByTestId(`notification-${expenseId}-requested`);
    await expect(expense).toContainText(
      /Playwright Member submitted an expense.* Notification test receipt/,
    );
    // Opening the panel marks everything read.
    await expect(bell).toHaveAccessibleName("Notifications");

    await expense.click();
    await expect(admin).toHaveURL(
      /\/o\/playwright-org\/expenses\?status=pending/,
    );

    // The administrator approves both; the member hears about it.
    expect(
      (
        await call(admin, `${orgApi}/absences/${absenceId}/review`, "POST", {
          status: "approved",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(admin, `${orgApi}/expenses/${expenseId}/review`, "POST", {
          status: "approved",
          note: "",
        })
      ).status,
    ).toBe(200);
    await member.goto("/o/playwright-org");
    const memberBell = member.getByTestId("notifications");
    await expect
      .poll(
        async () => {
          await member.evaluate(() =>
            window.dispatchEvent(new Event("visibilitychange")),
          );
          return memberBell.getAttribute("aria-label");
        },
        { timeout: 40_000 },
      )
      .toMatch(/Notifications, \d+ unread/);
    await memberBell.click();
    const memberPanel = member.getByTestId("notifications-panel");
    await expect(
      memberPanel.getByTestId(`notification-${absenceId}-approved`),
    ).toContainText(
      /Your holiday request was approved\s*May 5 – May 6, 2031 · by Playwright Manager/,
    );
    const approved = memberPanel.getByTestId(
      `notification-${expenseId}-approved`,
    );
    await expect(approved).toContainText(
      /Your expense was approved.*Notification test receipt · by Playwright Manager/,
    );
    await approved.click();
    await expect(member).toHaveURL(
      /\/o\/playwright-org\/expenses\?status=approved/,
    );

    // Changing the approved expense sends it back for approval; it can't be
    // withdrawn any more.
    // Expense cards are keyed by their comment.
    const card = member.getByTestId("expense-card-Notification test receipt");
    await expect(card).toContainText(/CHF\s17\.25/);
    await expect(card).toContainText("Approved");
    await expect(card.getByTestId("expense-remove")).toHaveCount(0);
    await card.getByTestId("expense-edit").click();
    const dialog = member.getByTestId("expense-edit-dialog");
    const edit = dialog.getByTestId("expense-edit-form");
    await expect(dialog).toContainText(
      "This expense is approved. Changing it sends it back for approval.",
    );
    await edit.getByTestId("expense-amount-input").fill("18.75");
    await edit.getByTestId("expense-save").click();
    await expect(member.getByTestId("toast")).toHaveText("Expense updated.");
    await member.goto("/o/playwright-org/expenses?status=pending");
    const pending = member.getByTestId(
      "expense-card-Notification test receipt",
    );
    await expect(pending).toContainText(/CHF\s18\.75/);
    await expect(pending).toContainText("Pending");
  } finally {
    await call(admin, `${orgApi}/absences/${absenceId}`, "DELETE");
    await call(admin, `${orgApi}/expenses/${expenseId}`, "DELETE");
    await member.close();
    await admin.close();
  }
});
