import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { accounts, signIn } from "./auth";

const api = "/api/orgs/playwright-org";
// Monday 1 to Sunday 7 May 2034, away from other tests' time.
const from = "2034-05-01";
const to = "2034-05-07";

test("a team member reads their work hours and downloads the record", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  const memberId = accounts.member.memberId;
  for (const [startTime, endTime] of [
    ["08:00", "12:00"],
    ["12:30", "17:00"],
  ] as const)
    expect(
      (
        await page.request.post(`${api}/time`, {
          data: {
            id: `time-work-hours-${startTime.replace(":", "")}`,
            memberId,
            date: from,
            startTime,
            endTime,
            comment: "Inspection",
          },
        })
      ).status(),
    ).toBe(200);

  try {
    await page.getByTestId("nav-work-hours").click();
    await expect(page.getByTestId("page-title")).toHaveText("Work hours");
    await page.goto(`/o/playwright-org/work-hours?from=${from}&to=${to}`);
    await expect(page.getByTestId("work-hours-worked-value")).toHaveText(
      "8:30 h",
    );
    const monday = page.getByTestId(`work-hours-day-${from}`);
    await expect(monday).toContainText("08:00");
    await expect(monday).toContainText("17:00");
    await expect(monday).toContainText("12:00–12:30");
    await expect(page.getByTestId("work-hours-daily-chart-bars")).toBeVisible();
    await expect(page.getByTestId("work-hours-issues")).toContainText(
      "No statutory limits were exceeded",
    );

    await page.getByTestId("work-hours-format").selectOption("csv");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("work-hours-download").click(),
    ]);
    expect(download.suggestedFilename()).toBe(
      `work-hours-${from}-to-${to}-${memberId}.csv`,
    );
    const csv = (await readFile(await download.path())).toString("utf8");
    expect(csv).toContain(`"${from}","08:00","12:00","240","PT4H"`);
  } finally {
    for (const start of ["0800", "1230"])
      await page.request.delete(`${api}/time/time-work-hours-${start}`);
  }
});
