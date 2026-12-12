import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { FinanceModel } from "../../../../shared/api/finance";

const app = new Elysia().put("/finance", ({ body }) => body, {
  body: FinanceModel.settings,
});

const settings = {
  iban: null,
  bic: null,
  expenseAccount: null,
  payableAccount: null,
  datevConsultant: null,
  datevClient: null,
  fiscalYearStartMonth: 4,
  accountLength: 4,
};

const put = (body: unknown) =>
  app.handle(
    new Request("http://localhost/finance", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("finance settings model", () => {
  test("integers must be JSON numbers", async () => {
    // Plain TypeBox, unlike Elysia's `t.Integer`, doesn't decode "4".
    expect((await put(settings)).status).toBe(200);
    expect((await put({ ...settings, fiscalYearStartMonth: "4" })).status).toBe(
      422,
    );
    expect((await put({ ...settings, accountLength: 4.5 })).status).toBe(422);
  });
});
