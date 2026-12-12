import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { ExpenseModel } from "../../../../shared/api/expenses";
import { expenseForm } from "./form";

const app = new Elysia()
  .post("/form", ({ body }) => body, { body: expenseForm })
  .get("/report", ({ query }) => query, { query: ExpenseModel.report });

describe("expense request models", () => {
  test("an edit without the remove box keeps the receipt", async () => {
    const form = new FormData();
    form.set("date", "2026-03-02");
    form.set("amount", "12.50");
    form.set("currency", "CHF");
    form.set("comment", "Fuse");
    const response = await app.handle(
      new Request("http://localhost/form", { method: "POST", body: form }),
    );
    expect(await response.json()).not.toHaveProperty("removeReceipt");
  });

  test("a report without a status covers every status", async () => {
    const response = await app.handle(
      new Request("http://localhost/report?format=pdf"),
    );
    expect(await response.json()).toEqual({ format: "pdf" });
    const filtered = await app.handle(
      new Request("http://localhost/report?format=pdf&status=approved"),
    );
    expect(await filtered.json()).toEqual({
      format: "pdf",
      status: "approved",
    });
    const invalid = await app.handle(
      new Request("http://localhost/report?format=pdf&status=paid"),
    );
    expect(invalid.status).toBe(422);
  });
});
