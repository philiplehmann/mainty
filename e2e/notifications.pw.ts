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

test("administrators are notified of new absence requests and expenses", {
  tag: "@admin",
}, async ({ browser }) => {
  test.setTimeout(90_000);
  const admin = await browser.newPage();
  await fakeNotifications(admin);
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org");

  // The administrator turns on system notifications from the bell.
  const bell = admin.getByRole("button", { name: /^Notifications/ });
  await bell.click();
  const panel = admin.getByRole("region", { name: /^Notifications/ });
  await panel
    .getByRole("checkbox", { name: /System notifications in this browser/ })
    .check();
  await expect(
    panel.getByRole("checkbox", { name: /System notifications/ }),
  ).toBeChecked();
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
  // Requests waiting for approval are for approvers only.
  const memberFeed = (await call(member, `${orgApi}/notifications`)).body as {
    items: { event: string }[];
  };
  expect(memberFeed.items.every((item) => item.event !== "requested")).toBe(
    true,
  );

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
    const absence = panel.getByRole("button", {
      name: /Playwright Member requested holiday May 5 – May 6, 2031 · Notification test/,
    });
    await expect(absence).toContainText("New");
    const expense = panel.getByRole("button", {
      name: /Playwright Member submitted an expense .* Notification test receipt/,
    });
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
    const memberBell = member.getByRole("button", { name: /^Notifications/ });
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
    const memberPanel = member.getByRole("region", { name: /^Notifications/ });
    await expect(
      memberPanel.getByRole("button", {
        name: /Your holiday request was approved May 5 – May 6, 2031 · by Playwright Manager/,
      }),
    ).toBeVisible();
    const approved = memberPanel.getByRole("button", {
      name: /Your expense was approved .*Notification test receipt · by Playwright Manager/,
    });
    await expect(approved).toBeVisible();
    await approved.click();
    await expect(member).toHaveURL(
      /\/o\/playwright-org\/expenses\?status=approved/,
    );

    // Changing the approved expense asks for approval again.
    const resubmitted = await member.evaluate(async (id) => {
      const form = new FormData();
      form.set("date", "2031-05-01");
      form.set("amount", "13.00");
      form.set("currency", "CHF");
      form.set("comment", "Notification test receipt");
      const response = await fetch(`/api/orgs/playwright-org/expenses/${id}`, {
        method: "PUT",
        body: form,
      });
      return ((await response.json()) as { expense: { status: string } })
        .expense.status;
    }, expenseId);
    expect(resubmitted).toBe("pending");
    const adminFeed = (await call(admin, `${orgApi}/notifications`)).body as {
      items: { id: string; event: string }[];
    };
    expect(adminFeed.items).toContainEqual(
      expect.objectContaining({ id: expenseId, event: "requested" }),
    );
  } finally {
    await call(member, `${orgApi}/absences/${absenceId}`, "DELETE");
    await call(member, `${orgApi}/expenses/${expenseId}`, "DELETE");
    await member.close();
    await admin.close();
  }
});
