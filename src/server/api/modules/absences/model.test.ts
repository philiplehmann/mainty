import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { AbsenceModel } from "../../../../shared/api/absences";
import { StateModel } from "../state/model";

// The schemas are Zod; these check that Elysia validates with them the way it
// did with TypeBox.
const app = new Elysia()
  .post("/absence", ({ body }) => body, { body: AbsenceModel.absence })
  .post("/state-absence", ({ body }) => body, { body: StateModel.absence })
  .post("/review", ({ body }) => body, { body: AbsenceModel.review })
  .get("/messages", ({ query }) => query, {
    query: AbsenceModel.messagesQuery,
  });

const valid = {
  id: "absence-1",
  memberId: "member-1",
  type: "vacation",
  startDate: "2031-03-03",
  endDate: "2031-03-07",
  startTime: "08:00",
  endTime: "24:00",
  note: "",
};

const { type: _type, ...withoutType } = valid;
const invalidAbsences = [
  withoutType,
  { ...valid, id: "" },
  { ...valid, memberId: "x".repeat(121) },
  { ...valid, type: "holiday" },
  { ...valid, memberId: 42 },
  { ...valid, startDate: "2031-3-3" },
  { ...valid, endDate: null },
  { ...valid, startTime: "24:00" },
  { ...valid, endTime: "24:01" },
  { ...valid, note: null },
  { ...valid, note: "n".repeat(181) },
];

function post(path: string, body: unknown) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("absence request models", () => {
  test("accepts a valid absence and drops unknown fields", async () => {
    const response = await post("/absence", { ...valid, status: "approved" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(valid);
  });

  test("rejects invalid absences with a 422", async () => {
    for (const body of invalidAbsences)
      expect((await post("/absence", body)).status).toBe(422);
  });

  test("PUT /state checks absences by the same rules", async () => {
    // State saves still use a TypeBox copy of the absence schema.
    expect((await post("/state-absence", valid)).status).toBe(200);
    for (const body of invalidAbsences)
      expect((await post("/state-absence", body)).status).toBe(422);
  });

  test("a review needs a status", async () => {
    // Regression: `t.UnionEnum` filled a missing status with its first value.
    for (const body of [{}, { message: "Just a note" }])
      expect((await post("/review", body)).status).toBe(422);
    const response = await post("/review", { status: "approved" });
    expect(await response.json()).toEqual({ status: "approved" });
  });

  test("validates the messages query", async () => {
    const all = await app.handle(new Request("http://localhost/messages"));
    expect(await all.json()).toEqual({});
    const tooLong = await app.handle(
      new Request(`http://localhost/messages?memberId=${"x".repeat(121)}`),
    );
    expect(tooLong.status).toBe(422);
  });
});
