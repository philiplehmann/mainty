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

async function openPage(page: Page, name: string) {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

function entry(page: Page, range: string) {
  return page.getByRole("article", { name: `${today} ${range}` });
}

test("a team member starts and stops the timer and corrects time by hand", {
  tag: "@member",
}, async ({ page }) => {
  await signIn(page, "member");
  await page.clock.install({ time: new Date(`${today}T08:00:00`) });
  await page.reload();
  await openPage(page, "Time tracking");

  await page
    .getByLabel("What are you working on? (optional)")
    .fill("Pump inspection");
  await page.getByRole("button", { name: "Start timer" }).click();
  await expect(
    page.getByRole("status", { name: "Timer running" }),
  ).toContainText("Running since 08:00");
  await page.clock.fastForward("01:30:00");
  await page.getByRole("button", { name: "Stop timer" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Timer stopped.");
  await expect(entry(page, "08:00–09:30")).toContainText("Pump inspection");
  await expect(page.getByRole("region", { name: "Today" })).toContainText(
    "1:30 h",
  );

  await page.getByRole("button", { name: "Add time" }).click();
  let dialog = page.getByRole("dialog", { name: "Add time" });
  await dialog.getByLabel("Start").fill("13:00");
  await dialog.getByLabel("End").fill("17:00");
  await dialog.getByLabel("What was done (optional)").fill("Filter change");
  await dialog.getByRole("button", { name: "Save time" }).click();
  await expect(entry(page, "13:00–17:00")).toContainText("Filter change");
  await expect(page.getByRole("region", { name: "Today" })).toContainText(
    "5:30 h",
  );

  // Overlaps are refused.
  await page.getByRole("button", { name: "Add time" }).click();
  dialog = page.getByRole("dialog", { name: "Add time" });
  await dialog.getByLabel("Start").fill("09:00");
  await dialog.getByLabel("End").fill("10:00");
  await dialog.getByRole("button", { name: "Save time" }).click();
  // The reason is shown in the dialog, next to the times to correct.
  await expect(dialog.getByRole("alert")).toHaveText(
    "This overlaps the entry from 08:00 to 09:30.",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await entry(page, "13:00–17:00")
    .getByRole("button", { name: "Edit time" })
    .click();
  dialog = page.getByRole("dialog", { name: "Edit time" });
  await dialog.getByLabel("End").fill("16:30");
  await dialog.getByRole("button", { name: "Save time" }).click();
  await expect(entry(page, "13:00–16:30")).toBeVisible();
  await expect(page.getByRole("region", { name: "Today" })).toContainText(
    "5:00 h",
  );

  page.once("dialog", (confirm) => void confirm.accept());
  await entry(page, "13:00–16:30")
    .getByRole("button", { name: "Remove time" })
    .click();
  await expect(entry(page, "13:00–16:30")).toHaveCount(0);

  // Without contract hours there is no overtime yet.
  await expect(
    page.getByText("Playwright Member has no weekly hours yet."),
  ).toBeVisible();
});

test("a team member submits an expense with a receipt and an administrator reimburses it", {
  tag: "@admin",
}, async ({ browser }) => {
  const member = await browser.newPage();
  await signIn(member, "member");
  await openPage(member, "Expenses");
  const form = member.getByRole("form", { name: "Submit an expense" });
  await form.getByLabel("Amount").fill("12.50");
  await form.getByLabel("Comment").fill("Replacement fuse");

  // Files that aren't images or PDFs are refused, whatever they are called.
  await form.getByLabel("Receipt").setInputFiles({
    name: "receipt.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("<html><script>alert(1)</script>"),
  });
  await form.getByRole("button", { name: "Submit expense" }).click();
  // The reason is shown in the form, next to the file to replace.
  await expect(form.getByRole("alert")).toHaveText(
    "Upload the receipt as a PDF, JPEG, PNG, WebP or HEIC file.",
  );

  await form.getByLabel("Receipt").setInputFiles({
    name: "fuse.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByRole("button", { name: "Submit expense" }).click();
  await expect(member.getByRole("status").last()).toHaveText(
    "Expense submitted.",
  );
  const row = member.getByRole("article", {
    name: /Playwright Member · CHF\s12\.50/,
  });
  await expect(row).toContainText("Pending");
  const link = row.getByRole("link", { name: /Receipt: fuse\.png/ });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("Expected a receipt link.");
  const download = await member.request.get(href);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toBe("image/png");
  expect(Buffer.from(await download.body())).toEqual(png);

  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await openPage(admin, "Expenses");
  const adminRow = admin.getByRole("article", {
    name: /Playwright Member · CHF\s12\.50/,
  });
  await adminRow.getByRole("button", { name: "Approve" }).click();
  await expect(adminRow).toContainText("Approved");
  await adminRow.getByRole("button", { name: "Mark reimbursed" }).click();
  await expect(adminRow).toContainText("Reimbursed");
  expect((await admin.request.get(href)).status()).toBe(200);
  // The status tabs filter the list and show how many are in each.
  const tabs = admin.getByRole("tablist", { name: "Filter by status" });
  await tabs.getByRole("tab", { name: /^Pending/ }).click();
  await expect(adminRow).toHaveCount(0);
  await tabs.getByRole("tab", { name: /^Reimbursed \(\d+\)$/ }).click();
  await expect(adminRow).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /^Reimbursed/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Once reimbursed, the owner can no longer change or remove it.
  await member.reload();
  await openPage(member, "Expenses");
  await expect(row).toContainText("Reimbursed");
  await expect(row.getByRole("button", { name: "Edit expense" })).toHaveCount(
    0,
  );

  // Reports: administrators download them from the dialog.
  await admin.getByRole("button", { name: "Create report" }).click();
  const reportForm = admin.getByRole("form", { name: "Create expense report" });
  await reportForm.getByLabel("Format").selectOption("xlsx");
  const [excel] = await Promise.all([
    admin.waitForEvent("download"),
    reportForm.getByRole("button", { name: "Download report" }).click(),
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
  await openPage(admin, "Audit log");
  const log = admin.getByRole("list", { name: "Audit log" });
  await expect(log).toContainText(
    "Marked as reimbursed the expense of CHF 12.50 for Playwright Member",
  );
  await expect(log).toContainText("Started the timer for Playwright Manager");

  await admin.getByLabel("Show").selectOption("expense");
  await expect(log.getByRole("listitem").first()).toContainText(
    "by Playwright Manager",
  );
  await expect(log).not.toContainText("Started the timer");
  const approval = log.getByRole("listitem").filter({
    hasText: `Approved the expense of CHF 12.50 for Playwright Member on ${today}`,
  });
  await approval.getByText("Details").click();
  await expect(approval.getByRole("table")).toContainText("pending");
  await expect(approval.getByRole("table")).toContainText("approved");
  await admin
    .getByLabel("Record ID", { exact: true })
    .fill("nonexistent-record");
  await expect(admin.getByText("No changes recorded yet.")).toBeVisible();
  await admin.reload();
  await expect(admin.getByLabel("Record ID", { exact: true })).toHaveValue(
    "nonexistent-record",
  );
  await admin.getByRole("button", { name: "Clear filters" }).click();
  await expect(log).toContainText("Started the timer");
  await admin.getByLabel("Through (UTC)").fill("2000-01-01");
  await expect(admin.getByText("No changes recorded yet.")).toBeVisible();
  await admin.close();

  const member = await browser.newPage();
  await signIn(member, "member");
  await expect(member.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await member.close();
});

test("bank details and finance settings feed payment and accounting files", {
  tag: "@admin",
}, async ({ browser }) => {
  const memberIban = "CH56 0483 5012 3456 7800 9";
  const member = await browser.newPage();
  await signIn(member, "member");
  await member.goto("/o/playwright-org/members/playwright-member");
  const bank = member.getByRole("form", { name: "Bank details" });
  await bank.getByLabel("IBAN").fill("CH56 0483 5012 3456 7800 8");
  await bank.getByLabel("Town").fill("Zürich");
  await bank.getByRole("button", { name: "Save bank details" }).click();
  await expect(bank.getByRole("alert")).toHaveText(
    "Enter a valid IBAN for Playwright Member.",
  );
  await bank.getByLabel("IBAN").fill(memberIban);
  await bank.getByLabel("Street and number").fill("Bahnhofstrasse 1");
  await bank.getByLabel("Postal code").fill("8001");
  await bank.getByRole("button", { name: "Save bank details" }).click();
  await expect(member.getByRole("status").last()).toHaveText(
    "Bank details saved.",
  );

  const api = "/api/orgs/playwright-org";
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org/settings");
  const finance = admin.getByRole("form", { name: "Finance settings" });
  await finance
    .getByLabel("Organization IBAN")
    .fill("CH93 0076 2011 6238 5295 7");
  await finance.getByLabel("Expense account").fill("6500");
  await finance.getByLabel("Payable account").fill("2030");
  await finance.getByLabel("DATEV consultant number").fill("1001");
  await finance.getByLabel("DATEV client number").fill("456");
  await finance.getByRole("button", { name: "Save finance settings" }).click();
  await expect(admin.getByRole("status").last()).toHaveText(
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
  await admin.getByRole("button", { name: "Create report" }).click();
  const dialog = admin.getByRole("form", { name: "Create expense report" });
  await dialog.getByRole("combobox", { name: /^Status/ }).selectOption("");
  await dialog
    .getByRole("combobox", { name: /^Format/ })
    .selectOption("pain001");
  await expect(dialog.getByLabel("Pay on")).toHaveValue(today);
  const [payment] = await Promise.all([
    admin.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download report" }).click(),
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
  await openPage(page, "Expenses");
  const form = page.getByRole("form", { name: "Submit an expense" });
  await form.getByLabel("Amount").fill("7.20");
  await form.getByLabel("Comment").fill("Cable ties");
  await form.getByLabel("Receipt").setInputFiles({
    name: "ties.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Expense submitted.",
  );

  await page
    .getByRole("article", { name: /Playwright Member · CHF\s7\.20/ })
    .getByRole("button", { name: "Edit expense" })
    .click();
  const edit = page.getByRole("form", { name: "Edit expense" });
  await edit.getByLabel("Amount").fill("8.40");
  await edit.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Expense updated.");
  const edited = page.getByRole("article", {
    name: /Playwright Member · CHF\s8\.40/,
  });
  await expect(edited).toContainText("Pending");

  page.once("dialog", (confirm) => void confirm.accept());
  await edited.getByRole("button", { name: "Remove expense" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Expense removed.");
  await expect(edited).toHaveCount(0);
});

test("an administrator records and reviews a colleague's time", {
  tag: "@admin",
}, async ({ page }) => {
  await signIn(page, "admin");
  await openPage(page, "Time tracking");
  await expect(
    page.getByRole("table", { name: /^Team · / }).getByRole("row", {
      name: /Playwright Member/,
    }),
  ).toBeVisible();

  await page.getByLabel("Person").selectOption("playwright-member");
  await expect(page).toHaveURL(/[?&]member=playwright-member\b/);
  await expect(
    page.getByText("Playwright Member has no weekly hours yet."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add time" }).click();
  const dialog = page.getByRole("dialog", { name: "Add time" });
  await dialog.getByLabel("Person").selectOption("playwright-member");
  await dialog.getByLabel("Date").fill(today);
  await dialog.getByLabel("Start").fill("05:00");
  await dialog.getByLabel("End").fill("05:45");
  await dialog.getByLabel("What was done (optional)").fill("Night call-out");
  await dialog.getByRole("button", { name: "Save time" }).click();
  await expect(page.getByRole("status").last()).toHaveText("Time added.");
  const added = entry(page, "05:00–05:45");
  await expect(added).toContainText("Night call-out");

  page.once("dialog", (confirm) => void confirm.accept());
  await added.getByRole("button", { name: "Remove time" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Time entry removed.",
  );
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
  await openPage(page, "Expenses");
  const form = page.getByRole("form", { name: "Submit an expense" });
  await form.getByLabel("Amount").fill("19.90");
  await form.getByLabel("Comment").fill("Work gloves");
  await form.getByLabel("Receipt").setInputFiles({
    name: "gloves.png",
    mimeType: "image/png",
    buffer: png,
  });
  await form.getByRole("button", { name: "Submit expense" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Expense submitted.",
  );

  // The report dialog offers only the plain reports, for the member alone.
  await page.getByRole("button", { name: "Create report" }).click();
  const dialog = page.getByRole("form", { name: "Create expense report" });
  await expect(dialog.getByRole("combobox", { name: /^Person/ })).toHaveCount(
    0,
  );
  const formatSelect = dialog.getByRole("combobox", { name: /^Format/ });
  await expect(
    formatSelect.locator('optgroup[label="Payment and accounting"]'),
  ).toHaveCount(0);
  await dialog.getByRole("combobox", { name: /^Status/ }).selectOption("");
  await formatSelect.selectOption("csv");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download report" }).click(),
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
  await page.getByRole("link", { name: /My profile/ }).click();
  const bank = page.getByRole("form", { name: "Bank details" });
  await bank.getByLabel("IBAN").fill("CH93 0076 2011 6238 5295 7");
  await bank.getByLabel("Town").fill("Bern");
  await bank.getByRole("button", { name: "Save bank details" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Bank details saved.",
  );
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
  await bank.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Bank details removed.",
  );
  await expect(bank.getByLabel("IBAN")).toHaveValue("");
  expect(await details()).toBeNull();

  // A colleague's page has no bank details for team members.
  await page.goto("/o/playwright-org/members/cover-member");
  await expect(
    page.getByRole("heading", { level: 1, name: "Cover Colleague" }),
  ).toBeVisible();
  await expect(page.getByRole("form", { name: "Bank details" })).toHaveCount(0);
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
  const bank = page.getByRole("form", { name: "Bank details" });
  await bank.getByLabel("IBAN").fill("CH56 0483 5012 3456 7800 9");
  await bank.getByLabel("Town").fill("Basel");
  await bank.getByRole("button", { name: "Save bank details" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Bank details saved.",
  );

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
  await bank.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("status").last()).toHaveText(
    "Bank details removed.",
  );
});

test("administrators choose the expense currencies; other amounts get a preview", {
  tag: "@admin",
}, async ({ browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "admin");
  await admin.goto("/o/playwright-org/settings");
  const list = admin.getByRole("list", { name: "Expense currencies" });
  await expect(list.getByRole("listitem")).toHaveText([
    /CHF · Swiss Franc\s*Default/,
    /EUR · Euro/,
    /USD · US Dollar/,
    /GBP · British Pound/,
  ]);
  await admin.getByLabel("Add a currency").selectOption("JPY");
  await admin.getByRole("button", { name: "Add currency" }).click();
  await expect(admin.getByRole("status").last()).toHaveText("JPY added.");
  await admin.getByRole("button", { name: "Remove GBP" }).click();
  await expect(admin.getByRole("status").last()).toHaveText("GBP removed.");
  await expect(list).not.toContainText("GBP");
  // The default can't be removed.
  await expect(list.getByRole("button", { name: "Remove CHF" })).toHaveCount(0);

  const member = await browser.newPage();
  await signIn(member, "member");
  await openPage(member, "Expenses");
  const form = member.getByRole("form", { name: "Submit an expense" });
  const currency = form.getByLabel("Currency");
  await expect(currency).toHaveValue("CHF");
  await expect(currency.getByRole("option")).toHaveText([
    "CHF · Swiss Franc",
    "EUR · Euro",
    "USD · US Dollar",
    "JPY · Japanese Yen",
  ]);
  await form.getByLabel("Amount").fill("25");
  await currency.selectOption("EUR");
  await form.getByLabel("Comment").fill("Train ticket Milan");
  await form.getByRole("button", { name: "Submit expense" }).click();
  await expect(member.getByRole("status").last()).toHaveText(
    "Expense submitted.",
  );
  // The test rate service values 1 CHF at 1.25 EUR.
  const row = member.getByRole("article", {
    name: /Playwright Member · EUR\s25\.00/,
  });
  await expect(row).toContainText("≈ CHF 20.00 (preview)");
  await expect(
    member.getByRole("region", { name: "waiting for review" }),
  ).toContainText(/≈ CHF\s[\d.]+ in total \(preview\)/);
  await expect(
    member.getByText(/rough preview in CHF, converted at reference rates/),
  ).toBeVisible();

  // A new default is pre-selected for new expenses.
  await admin.getByLabel("Default currency").selectOption("EUR");
  await admin.getByRole("button", { name: "Change default" }).click();
  await expect(admin.getByRole("status").last()).toHaveText(
    "New expenses now default to EUR.",
  );
  await member.reload();
  await openPage(member, "Expenses");
  await expect(form.getByLabel("Currency")).toHaveValue("EUR");

  // Clean up: the expense goes, and CHF is the default again.
  member.once("dialog", (confirm) => void confirm.accept());
  await row.getByRole("button", { name: "Remove expense" }).click();
  await expect(member.getByRole("status").last()).toHaveText(
    "Expense removed.",
  );
  await admin.getByLabel("Default currency").selectOption("CHF");
  await admin.getByRole("button", { name: "Change default" }).click();
  await expect(admin.getByRole("status").last()).toHaveText(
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
  const approved = member.getByRole("article", {
    name: /Playwright Member · CHF\s31\.10/,
  });
  await approved.getByRole("button", { name: "Request removal…" }).click();
  let form = member.getByRole("form", { name: "Request removal" });
  await form.getByLabel("Reason").fill("Booked it twice");
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(member.getByRole("status").last()).toHaveText("Request sent.");
  await expect(approved).toContainText("Removal requested: Booked it twice");

  const paid = member.getByRole("article", {
    name: /Playwright Member · CHF\s44\.20/,
  });
  await paid.getByRole("button", { name: "Request lower amount…" }).click();
  form = member.getByRole("form", { name: "Request a lower amount" });
  await form.getByLabel(/New amount/).fill("40.00");
  await form.getByLabel("Reason").fill("Breakfast was refunded");
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(paid).toContainText(
    /Lower amount of CHF\s40\.00 requested: Breakfast was refunded/,
  );

  // The administrator accepts both.
  await admin.goto("/o/playwright-org/expenses");
  const adminApproved = admin.getByRole("article", {
    name: /Playwright Member · CHF\s31\.10/,
  });
  await adminApproved.getByRole("button", { name: "Accept request" }).click();
  await expect(admin.getByRole("status").last()).toHaveText(
    "Request accepted.",
  );
  await expect(adminApproved).toHaveCount(0);
  const adminPaid = admin.getByRole("article", {
    name: /Playwright Member · CHF\s44\.20/,
  });
  await adminPaid.getByRole("button", { name: "Accept request" }).click();
  const owed = adminPaid.getByRole("list", { name: "Owed back" });
  await expect(owed).toContainText(/CHF\s4\.20 owed back/);
  await expect(owed).toContainText("Open");

  // Paid back outside the app.
  await owed.getByRole("button", { name: "Mark repaid" }).click();
  await expect(owed).toContainText("Paid back");

  await member.reload();
  await expect(
    member.getByRole("article", { name: /Playwright Member · CHF\s31\.10/ }),
  ).toHaveCount(0);
  await expect(paid.getByRole("list", { name: "Owed back" })).toContainText(
    "Paid back",
  );
  await admin.close();
  await member.close();
});
