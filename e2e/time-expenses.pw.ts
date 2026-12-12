import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth";

function localDate(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const today = localDate();
// A real 1×1 PNG: receipts are sniffed by content, so it must be complete.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** Opens a page from the sidebar (`nav-<page>`) and checks its title. */
async function openPage(page: Page, nav: string, title: string) {
  await page.getByTestId(`nav-${nav}`).click();
  await expect(page.getByTestId("page-title")).toHaveText(title);
}

/** Today's time entry that starts at `start`. */
function entry(page: Page, start: string) {
  return page.getByTestId(`time-entry-${today}-${start}`);
}

/** The expense with this comment. */
function expense(page: Page, comment: string) {
  return page.getByTestId(`expense-card-${comment}`);
}

test("a team member starts and stops the timer and corrects time by hand", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.clock.install({ time: new Date(`${today}T08:00:00`) });
  await page.reload();
  await openPage(page, "time", "Time tracking");

  await page.getByTestId("timer-comment").fill("Pump inspection");
  await page.getByTestId("timer-start").click();
  await expect(page.getByTestId("timer-running")).toContainText(
    "Running since 08:00",
  );
  await page.clock.fastForward("01:30:00");
  await page.getByTestId("timer-stop").click();
  await expect(page.getByTestId("toast")).toHaveText("Timer stopped.");
  await expect(entry(page, "08:00")).toContainText("08:00–09:30");
  await expect(entry(page, "08:00")).toContainText("Pump inspection");
  await expect(page.getByTestId("time-today")).toContainText("1:30 h");

  await page.getByTestId("time-add").click();
  let dialog = page.getByTestId("time-add-dialog");
  await dialog.getByTestId("time-entry-start-input").fill("13:00");
  await dialog.getByTestId("time-entry-end-input").fill("17:00");
  await dialog.getByTestId("time-entry-comment-input").fill("Filter change");
  await dialog.getByTestId("time-entry-save").click();
  await expect(entry(page, "13:00")).toContainText("13:00–17:00");
  await expect(entry(page, "13:00")).toContainText("Filter change");
  await expect(page.getByTestId("time-today")).toContainText("5:30 h");

  // Overlaps are refused.
  await page.getByTestId("time-add").click();
  dialog = page.getByTestId("time-add-dialog");
  await dialog.getByTestId("time-entry-start-input").fill("09:00");
  await dialog.getByTestId("time-entry-end-input").fill("10:00");
  await dialog.getByTestId("time-entry-save").click();
  // The reason is shown in the dialog, next to the times to correct.
  await expect(dialog.getByTestId("time-entry-error")).toHaveText(
    "This overlaps the entry from 08:00 to 09:30.",
  );
  await dialog.getByTestId("time-entry-cancel").click();

  await entry(page, "13:00").getByTestId("time-entry-edit").click();
  dialog = page.getByTestId("time-edit-dialog");
  await dialog.getByTestId("time-entry-end-input").fill("16:30");
  await dialog.getByTestId("time-entry-save").click();
  await expect(entry(page, "13:00")).toContainText("13:00–16:30");
  await expect(page.getByTestId("time-today")).toContainText("5:00 h");

  page.once("dialog", (confirm) => void confirm.accept());
  await entry(page, "13:00").getByTestId("time-entry-remove").click();
  await expect(entry(page, "13:00")).toHaveCount(0);

  // Without contract hours there is no overtime yet.
  await expect(page.getByTestId("time-no-weekly-hours")).toContainText(
    "Playwright Member has no weekly hours yet.",
  );
});

test("a team member submits an expense with a receipt and an administrator reimburses it", {
  tag: "@admin",
}, async ({ browser }) => {
  const member = await browser.newPage();
  await signIn(member, "member");
  await openPage(member, "expenses", "Expenses");
  const form = member.getByTestId("expense-form");
  await form.getByTestId("expense-amount-input").fill("12.50");
  await form.getByTestId("expense-comment-input").fill("Replacement fuse");

  // Files that aren't images or PDFs are refused, whatever they are called.
  await form.getByTestId("expense-receipt").setInputFiles({
    name: "receipt.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("<html><script>alert(1)</script>"),
  });
  await form.getByTestId("expense-save").click();
  // The reason is shown in the form, next to the file to replace.
  await expect(form.getByTestId("expense-error")).toHaveText(
    "Upload the receipt as a PDF, JPEG, PNG, WebP or HEIC file.",
  );

  await form.getByTestId("expense-receipt").setInputFiles({
    name: "fuse.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByTestId("expense-save").click();
  await expect(member.getByTestId("toast")).toHaveText("Expense submitted.");
  const row = expense(member, "Replacement fuse");
  await expect(row).toContainText(/CHF\s12\.50/);
  await expect(row).toContainText("Pending");
  const link = row.getByTestId("expense-receipt-link");
  await expect(link).toContainText("Receipt: fuse.png");
  const href = await link.getAttribute("href");
  if (!href) throw new Error("Expected a receipt link.");
  const download = await member.request.get(href);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toBe("image/png");
  expect(Buffer.from(await download.body())).toEqual(png);

  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await openPage(admin, "expenses", "Expenses");
  const adminRow = expense(admin, "Replacement fuse");
  await expect(adminRow).toContainText(/Playwright Member/);
  await adminRow.getByTestId("expense-approve").click();
  await expect(adminRow).toContainText("Approved");
  await adminRow.getByTestId("expense-reimburse").click();
  await expect(adminRow).toContainText("Reimbursed");
  expect((await admin.request.get(href)).status()).toBe(200);
  // The status tabs filter the list and show how many are in each.
  const tabs = admin.getByTestId("expense-status");
  await tabs.getByTestId("expense-status-pending").click();
  await expect(adminRow).toHaveCount(0);
  const reimbursed = tabs.getByTestId("expense-status-reimbursed");
  await expect(reimbursed).toHaveText(/^Reimbursed \(\d+\)$/);
  await reimbursed.click();
  await expect(adminRow).toBeVisible();
  await expect(reimbursed).toHaveAttribute("aria-selected", "true");

  // Once reimbursed, the owner can no longer change or remove it.
  await member.reload();
  await openPage(member, "expenses", "Expenses");
  await expect(row).toContainText("Reimbursed");
  await expect(row.getByTestId("expense-edit")).toHaveCount(0);

  // Reports: administrators download them from the dialog.
  await admin.getByTestId("expense-report-create").click();
  const reportForm = admin.getByTestId("expense-report-form");
  await reportForm
    .getByTestId("expense-report-format-input")
    .selectOption("xlsx");
  const [excel] = await Promise.all([
    admin.waitForEvent("download"),
    reportForm.getByTestId("expense-report-download").click(),
  ]);
  expect(excel.suggestedFilename()).toMatch(
    /^expenses-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}-reimbursed\.xlsx$/,
  );
  const reports = "/api/orgs/playwright-org/expenses/report";
  const pdf = await admin.request.get(`${reports}?format=pdf`);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const csv = await member.request.get(`${reports}?format=csv`);
  expect(await csv.text()).toContain('"Replacement fuse","12.50","CHF"');
  await member.close();
  await admin.close();
});

test("administrators read the audit log; team members cannot", {
  tag: "@admin",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  // Administrators track their own time too; it shows up in the log.
  for (const [action, time] of [
    ["start", "06:00"],
    ["stop", "06:30"],
  ])
    expect(
      await admin.evaluate(
        ({ action, body }) =>
          fetch(`/api/orgs/playwright-org/time/${action}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }).then((response) => response.status),
        { action, body: { date: today, time } },
      ),
    ).toBe(200);
  await openPage(admin, "audit", "Audit log");
  const log = admin.getByTestId("audit-log");
  await expect(log).toContainText(
    "Marked as reimbursed the expense of CHF 12.50 for Playwright Member",
  );
  await expect(log).toContainText("Started the timer for Playwright Manager");

  await admin.getByTestId("audit-filter-entity").selectOption("expense");
  // Newest first: the order is what this checks.
  await expect(log.getByTestId(/^audit-event-/).first()).toContainText(
    "by Playwright Manager",
  );
  await expect(log).not.toContainText("Started the timer");
  const approval = log.getByTestId(
    `audit-event-Approved the expense of CHF 12.50 for Playwright Member on ${today}`,
  );
  await approval.getByTestId("audit-details").click();
  await expect(approval.getByTestId("audit-changes")).toContainText("pending");
  await expect(approval.getByTestId("audit-changes")).toContainText("approved");
  await admin.getByTestId("audit-filter-record").fill("nonexistent-record");
  await expect(admin.getByTestId("audit-empty")).toHaveText(
    "No changes recorded yet.",
  );
  await admin.reload();
  await expect(admin.getByTestId("audit-filter-record")).toHaveValue(
    "nonexistent-record",
  );
  await admin.getByTestId("audit-clear-filters").click();
  await expect(log).toContainText("Started the timer");
  await admin.getByTestId("audit-filter-to").fill("2000-01-01");
  await expect(admin.getByTestId("audit-empty")).toHaveText(
    "No changes recorded yet.",
  );
  await admin.close();

  const member = await browser.newPage();
  await signIn(member, "member");
  await expect(member.getByTestId("nav-audit")).toHaveCount(0);
  await member.close();
});

test("bank details and finance settings feed payment and accounting files", {
  tag: "@admin",
}, async ({ browser }) => {
  const memberIban = "CH56 0483 5012 3456 7800 9";
  const member = await browser.newPage();
  await signIn(member, "member");
  await member.goto("/o/playwright-org/members/playwright-member");
  const bank = member.getByTestId("bank-form");
  await bank.getByTestId("bank-iban-input").fill("CH56 0483 5012 3456 7800 8");
  await bank.getByTestId("bank-town-input").fill("Zürich");
  await bank.getByTestId("bank-save").click();
  await expect(bank.getByTestId("bank-iban-error")).toHaveText(
    "Enter a valid IBAN for Playwright Member.",
  );
  await bank.getByTestId("bank-iban-input").fill(memberIban);
  await bank.getByTestId("bank-street-input").fill("Bahnhofstrasse 1");
  await bank.getByTestId("bank-postal-code-input").fill("8001");
  await bank.getByTestId("bank-save").click();
  await expect(member.getByTestId("toast")).toHaveText("Bank details saved.");

  const api = "/api/orgs/playwright-org";
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org/settings");
  const finance = admin.getByTestId("finance-form");
  await finance
    .getByTestId("finance-iban-input")
    .fill("CH93 0076 2011 6238 5295 7");
  await finance.getByTestId("finance-expense-account-input").fill("6500");
  await finance.getByTestId("finance-payable-account-input").fill("2030");
  await finance.getByTestId("finance-datev-consultant-input").fill("1001");
  await finance.getByTestId("finance-datev-client-input").fill("456");
  await finance.getByTestId("finance-save").click();
  await expect(admin.getByTestId("toast")).toHaveText(
    "Finance settings saved.",
  );

  // An approved expense for the member is paid through the payment file.
  const created = await admin.evaluate(async (date) => {
    const form = new FormData();
    form.set("memberId", "playwright-member");
    form.set("date", date);
    form.set("amount", "42.40");
    form.set("currency", "CHF");
    form.set("comment", "Ladder rental");
    const response = await fetch("/api/orgs/playwright-org/expenses", {
      method: "POST",
      body: form,
    });
    const { expense } = await response.json();
    await fetch(`/api/orgs/playwright-org/expenses/${expense.id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "approved", note: "" }),
    });
    return expense.id as string;
  }, today);
  expect(created).toMatch(/^expense-/);

  await admin.goto("/o/playwright-org/expenses");
  await admin.getByTestId("expense-report-create").click();
  const dialog = admin.getByTestId("expense-report-form");
  await dialog.getByTestId("expense-report-status-input").selectOption("");
  await dialog
    .getByTestId("expense-report-format-input")
    .selectOption("pain001");
  await expect(dialog.getByTestId("expense-report-pay-on-input")).toHaveValue(
    today,
  );
  const [payment] = await Promise.all([
    admin.waitForEvent("download"),
    dialog.getByTestId("expense-report-download").click(),
  ]);
  expect(payment.suggestedFilename()).toMatch(
    /^pain001-EXP-\d{14}-[0-9A-F]{4}\.xml$/,
  );
  const xml = (await readFile(await payment.path())).toString("utf8");
  expect(xml).toContain("<IBAN>CH5604835012345678009</IBAN>");
  expect(xml).toContain('<InstdAmt Ccy="CHF">42.40</InstdAmt>');
  expect(xml).toContain("<TwnNm>Zürich</TwnNm>");

  const datev = await admin.request.get(
    `${api}/expenses/report?format=datev&from=${today}&to=${today}`,
  );
  expect(datev.headers()["content-disposition"]).toContain(
    "EXTF_Buchungsstapel_",
  );
  const batch = (await datev.body()).toString("latin1");
  expect(batch).toMatch(/^"EXTF";700;21;"Buchungsstapel";13;/);
  expect(batch).toContain('42,40;"S";"CHF";;;;6500;2030;');

  // The audit log never shows a full IBAN.
  const audit = await (await admin.request.get(`${api}/audit`)).text();
  expect(audit).toContain("Changed the bank details of Playwright Member");
  expect(audit).toContain("CH56 …8009");
  expect(audit).not.toContain("CH5604835012345678009");
  await member.close();
  await admin.close();
});

test("a team member edits and removes a pending expense", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await openPage(page, "expenses", "Expenses");
  const form = page.getByTestId("expense-form");
  await form.getByTestId("expense-amount-input").fill("7.20");
  await form.getByTestId("expense-comment-input").fill("Cable ties");
  await form.getByTestId("expense-receipt").setInputFiles({
    name: "ties.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByTestId("expense-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Expense submitted.");

  const ties = expense(page, "Cable ties");
  await expect(ties).toContainText(/CHF\s7\.20/);
  await ties.getByTestId("expense-edit").click();
  const edit = page.getByTestId("expense-edit-form");
  await edit.getByTestId("expense-amount-input").fill("8.40");
  await edit.getByTestId("expense-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Expense updated.");
  await expect(ties).toContainText(/CHF\s8\.40/);
  await expect(ties).toContainText("Pending");

  page.once("dialog", (confirm) => void confirm.accept());
  await ties.getByTestId("expense-remove").click();
  await expect(page.getByTestId("toast")).toHaveText("Expense removed.");
  await expect(ties).toHaveCount(0);
});

test("an administrator records and reviews a colleague's time", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await openPage(page, "time", "Time tracking");
  await expect(
    page.getByTestId("time-team").getByTestId("time-team-playwright-member"),
  ).toBeVisible();

  await page.getByTestId("time-person").selectOption("playwright-member");
  await expect(page).toHaveURL(/[?&]member=playwright-member\b/);
  await expect(page.getByTestId("time-no-weekly-hours")).toContainText(
    "Playwright Member has no weekly hours yet.",
  );

  await page.getByTestId("time-add").click();
  const dialog = page.getByTestId("time-add-dialog");
  await dialog
    .getByTestId("time-entry-person-input")
    .selectOption("playwright-member");
  await dialog.getByTestId("time-entry-date-input").fill(today);
  await dialog.getByTestId("time-entry-start-input").fill("05:00");
  await dialog.getByTestId("time-entry-end-input").fill("05:45");
  await dialog.getByTestId("time-entry-comment-input").fill("Night call-out");
  await dialog.getByTestId("time-entry-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Time added.");
  const added = entry(page, "05:00");
  await expect(added).toContainText("05:00–05:45");
  await expect(added).toContainText("Night call-out");

  page.once("dialog", (confirm) => void confirm.accept());
  await added.getByTestId("time-entry-remove").click();
  await expect(page.getByTestId("toast")).toHaveText("Time entry removed.");
  await expect(added).toHaveCount(0);
});

/** Downloads a report through the API and returns its type, name and body. */
async function report(page: Page, query: string) {
  const response = await page.request.get(
    `/api/orgs/playwright-org/expenses/report?${query}`,
  );
  return {
    status: response.status(),
    type: response.headers()["content-type"] ?? "",
    name: response.headers()["content-disposition"] ?? "",
    body: await response.body(),
  };
}

test("a team member exports their own expenses but no accounting files", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await openPage(page, "expenses", "Expenses");
  const form = page.getByTestId("expense-form");
  await form.getByTestId("expense-amount-input").fill("19.90");
  await form.getByTestId("expense-comment-input").fill("Work gloves");
  await form.getByTestId("expense-receipt").setInputFiles({
    name: "gloves.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByTestId("expense-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Expense submitted.");

  // The report dialog offers only the plain reports, for the member alone.
  await page.getByTestId("expense-report-create").click();
  const dialog = page.getByTestId("expense-report-form");
  await expect(dialog.getByTestId("expense-report-person-input")).toHaveCount(
    0,
  );
  const formatSelect = dialog.getByTestId("expense-report-format-input");
  await expect(
    formatSelect.getByTestId("expense-report-finance-formats"),
  ).toHaveCount(0);
  await dialog.getByTestId("expense-report-status-input").selectOption("");
  await formatSelect.selectOption("csv");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByTestId("expense-report-download").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = (await readFile(await download.path())).toString("utf8");
  expect(csv).toContain("Work gloves");
  expect(csv).toContain("Playwright Member");
  expect(csv).not.toContain("Cover Colleague");

  const xlsx = await report(page, "format=xlsx");
  expect(xlsx.status).toBe(200);
  expect(xlsx.type).toContain("spreadsheetml");
  expect(xlsx.body.subarray(0, 2).toString()).toBe("PK");
  const pdf = await report(page, "format=pdf");
  expect(pdf.status).toBe(200);
  expect(pdf.type).toBe("application/pdf");
  expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
});

test("a team member saves and removes their own bank details", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.getByTestId("nav-my-profile").click();
  const bank = page.getByTestId("bank-form");
  await bank.getByTestId("bank-iban-input").fill("CH93 0076 2011 6238 5295 7");
  await bank.getByTestId("bank-town-input").fill("Bern");
  await bank.getByTestId("bank-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Bank details saved.");
  const details = async () =>
    (
      await (
        await page.request.get(
          "/api/orgs/playwright-org/members/playwright-member/payment-details",
        )
      ).json()
    ).details;
  expect(await details()).toMatchObject({ town: "Bern" });

  page.once("dialog", (confirm) => void confirm.accept());
  await bank.getByTestId("bank-remove").click();
  await expect(page.getByTestId("toast")).toHaveText("Bank details removed.");
  await expect(bank.getByTestId("bank-iban-input")).toHaveValue("");
  expect(await details()).toBeNull();

  // A colleague's page has no bank details for team members.
  await page.goto("/o/playwright-org/members/cover-member");
  await expect(page.getByTestId("page-title")).toHaveText("Cover Colleague");
  await expect(page.getByTestId("bank-form")).toHaveCount(0);
});

test("an administrator keeps a colleague's bank details and exports every format", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  const api = "/api/orgs/playwright-org";
  // Bookkeeping exports need the organization's finance settings.
  expect(
    (
      await page.request.put(`${api}/finance`, {
        data: {
          iban: "CH93 0076 2011 6238 5295 7",
          bic: null,
          expenseAccount: "6500",
          payableAccount: "2030",
          datevConsultant: 1001,
          datevClient: 456,
          fiscalYearStartMonth: 1,
          accountLength: 4,
        },
      })
    ).status(),
  ).toBe(200);

  // Administrators fill in bank details on a colleague's page.
  await page.goto("/o/playwright-org/members/cover-member");
  const bank = page.getByTestId("bank-form");
  await bank.getByTestId("bank-iban-input").fill("CH56 0483 5012 3456 7800 9");
  await bank.getByTestId("bank-town-input").fill("Basel");
  await bank.getByTestId("bank-save").click();
  await expect(page.getByTestId("toast")).toHaveText("Bank details saved.");

  // An approved expense for the colleague appears in every format.
  const comment = `Cleaning supplies ${Date.now()}`;
  const created = await page.evaluate(
    async ({ date, comment }) => {
      const form = new FormData();
      form.set("memberId", "cover-member");
      form.set("date", date);
      form.set("amount", "31.15");
      form.set("currency", "CHF");
      form.set("comment", comment);
      const response = await fetch("/api/orgs/playwright-org/expenses", {
        method: "POST",
        body: form,
      });
      const { expense } = await response.json();
      const review = await fetch(
        `/api/orgs/playwright-org/expenses/${expense.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "approved", note: "" }),
        },
      );
      return review.status;
    },
    { date: today, comment },
  );
  expect(created).toBe(200);

  const range = `from=${today}&to=${today}&memberId=cover-member`;
  const csv = await report(page, `format=csv&${range}`);
  expect(csv.status).toBe(200);
  expect(csv.body.toString("utf8")).toContain(comment);
  const xlsx = await report(page, `format=xlsx&${range}`);
  expect(xlsx.body.subarray(0, 2).toString()).toBe("PK");
  const pdf = await report(page, `format=pdf&${range}`);
  expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
  const xbrl = await report(page, `format=xbrl-gl&${range}`);
  expect(xbrl.status).toBe(200);
  expect(xbrl.type).toContain("xml");
  expect(xbrl.name).toMatch(/\.xbrl"$/);
  expect(xbrl.body.toString("utf8")).toContain("31.15");
  const journal = await report(page, `format=journal&${range}`);
  expect(journal.status).toBe(200);
  expect(journal.name).toMatch(/\.journal\.csv"$/);
  expect(journal.body.toString("utf8")).toContain("6500");
  const payment = await report(
    page,
    `format=pain001&status=approved&${range}&executionDate=${today}`,
  );
  expect(payment.status).toBe(200);
  expect(payment.body.toString("utf8")).toContain(
    "<IBAN>CH5604835012345678009</IBAN>",
  );

  page.once("dialog", (confirm) => void confirm.accept());
  await bank.getByTestId("bank-remove").click();
  await expect(page.getByTestId("toast")).toHaveText("Bank details removed.");
});

test("administrators choose the expense currencies; other amounts get a preview", {
  tag: "@admin",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org/settings");
  const list = admin.getByTestId("currency-list");
  await expect(list.getByTestId(/^currency-item-[A-Z]{3}$/)).toHaveText([
    /CHF · Swiss Franc\s*Default/,
    /EUR · Euro/,
    /USD · US Dollar/,
    /GBP · British Pound/,
  ]);
  await admin.getByTestId("currency-add").selectOption("JPY");
  await admin.getByTestId("currency-add-save").click();
  await expect(admin.getByTestId("toast")).toHaveText("JPY added.");
  await list
    .getByTestId("currency-item-GBP")
    .getByTestId("currency-item-remove")
    .click();
  await expect(admin.getByTestId("toast")).toHaveText("GBP removed.");
  await expect(list).not.toContainText("GBP");
  // The default can't be removed.
  await expect(
    list.getByTestId("currency-item-CHF").getByTestId("currency-item-remove"),
  ).toHaveCount(0);

  const member = await browser.newPage();
  await signIn(member, "member");
  await openPage(member, "expenses", "Expenses");
  const form = member.getByTestId("expense-form");
  const currency = form.getByTestId("expense-currency");
  await expect(currency).toHaveValue("CHF");
  await expect(currency.getByTestId(/^currency-option-/)).toHaveText([
    "CHF · Swiss Franc",
    "EUR · Euro",
    "USD · US Dollar",
    "JPY · Japanese Yen",
  ]);
  await form.getByTestId("expense-amount-input").fill("25");
  await currency.selectOption("EUR");
  await form.getByTestId("expense-comment-input").fill("Train ticket Milan");
  await form.getByTestId("expense-save").click();
  await expect(member.getByTestId("toast")).toHaveText("Expense submitted.");
  // The test rate service values 1 CHF at 1.25 EUR.
  const row = expense(member, "Train ticket Milan");
  await expect(row).toContainText(/EUR\s25\.00/);
  await expect(row).toContainText("≈ CHF 20.00 (preview)");
  await expect(member.getByTestId("expense-total-pending")).toContainText(
    /≈ CHF\s[\d.]+ in total \(preview\)/,
  );
  await expect(member.getByTestId("expense-preview-hint")).toContainText(
    /rough preview in CHF, converted at reference rates/,
  );

  // A new default is pre-selected for new expenses.
  await admin.getByTestId("currency-default").selectOption("EUR");
  await admin.getByTestId("currency-default-save").click();
  await expect(admin.getByTestId("toast")).toHaveText(
    "New expenses now default to EUR.",
  );
  await member.reload();
  await openPage(member, "expenses", "Expenses");
  await expect(form.getByTestId("expense-currency")).toHaveValue("EUR");

  // Clean up: the expense goes, and CHF is the default again.
  member.once("dialog", (confirm) => void confirm.accept());
  await row.getByTestId("expense-remove").click();
  await expect(member.getByTestId("toast")).toHaveText("Expense removed.");
  await admin.getByTestId("currency-default").selectOption("CHF");
  await admin.getByTestId("currency-default-save").click();
  await expect(admin.getByTestId("toast")).toHaveText(
    "New expenses now default to CHF.",
  );
  await member.close();
  await admin.close();
});

test("paid and approved expenses are corrected by request", {
  tag: "@member",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  const member = await browser.newPage();
  await signIn(member, "member");

  // Two of the member's expenses: one approved, one already paid out.
  const ids = await admin.evaluate(async () => {
    const api = "/api/orgs/playwright-org/expenses";
    const create = async (amount: string, comment: string) => {
      const form = new FormData();
      form.set("memberId", "playwright-member");
      form.set("date", "2032-06-01");
      form.set("amount", amount);
      form.set("currency", "CHF");
      form.set("comment", comment);
      const { expense } = await (
        await fetch(api, { method: "POST", body: form })
      ).json();
      return expense.id as string;
    };
    const review = (id: string, status: string) =>
      fetch(`${api}/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, note: "" }),
      });
    const approved = await create("31.10", "Duplicate taxi");
    await review(approved, "approved");
    const paid = await create("44.20", "Hotel night");
    await review(paid, "approved");
    await review(paid, "reimbursed");
    return { approved, paid };
  });
  expect(ids.approved).toMatch(/^expense-/);

  await member.goto("/o/playwright-org/expenses");
  const approved = expense(member, "Duplicate taxi");
  await expect(approved).toContainText(/CHF\s31\.10/);
  await approved.getByTestId("expense-request-remove").click();
  let form = member.getByTestId("expense-request-remove-form");
  await form
    .getByTestId("expense-request-reason-input")
    .fill("Booked it twice");
  await form.getByTestId("expense-request-send").click();
  await expect(member.getByTestId("toast")).toHaveText("Request sent.");
  await expect(approved).toContainText("Removal requested: Booked it twice");

  const paid = expense(member, "Hotel night");
  await expect(paid).toContainText(/CHF\s44\.20/);
  await paid.getByTestId("expense-request-reduce").click();
  form = member.getByTestId("expense-request-reduce-form");
  await form.getByTestId("expense-request-amount-input").fill("40.00");
  await form
    .getByTestId("expense-request-reason-input")
    .fill("Breakfast was refunded");
  await form.getByTestId("expense-request-send").click();
  await expect(paid).toContainText(
    /Lower amount of CHF\s40\.00 requested: Breakfast was refunded/,
  );

  // The administrator accepts both.
  await admin.goto("/o/playwright-org/expenses");
  const adminApproved = expense(admin, "Duplicate taxi");
  await adminApproved.getByTestId("expense-request-accept").click();
  await expect(admin.getByTestId("toast")).toHaveText("Request accepted.");
  await expect(adminApproved).toHaveCount(0);
  const adminPaid = expense(admin, "Hotel night");
  await adminPaid.getByTestId("expense-request-accept").click();
  const owed = adminPaid.getByTestId("expense-repayments");
  await expect(owed).toContainText(/CHF\s4\.20 owed back/);
  await expect(owed).toContainText("Open");

  // Paid back outside the app.
  await owed.getByTestId("expense-repayment-repaid").click();
  await expect(owed).toContainText("Paid back");

  await member.reload();
  await expect(expense(member, "Duplicate taxi")).toHaveCount(0);
  await expect(paid.getByTestId("expense-repayments")).toContainText(
    "Paid back",
  );
  await admin.close();
  await member.close();
});
