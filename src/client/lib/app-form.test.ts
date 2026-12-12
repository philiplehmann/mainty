import { describe, expect, test } from "bun:test";
import { schemaValidator } from "./app-form";

const validate = schemaValidator(
  (m) => m.ProjectModel.task,
  (values: { name: string; issue: string }) => ({
    id: "task-1",
    done: false,
    ...values,
  }),
  {
    check: (values) => ({
      name: values.name === "taken" ? "That name is taken." : undefined,
      "": values.issue === "#0" ? "There is no issue #0." : undefined,
    }),
  },
);

describe("schemaValidator", () => {
  test("is undefined for valid input", async () => {
    expect(await validate({ value: { name: "Seals", issue: "" } })).toBe(
      undefined,
    );
  });

  test("puts schema errors on the fields", async () => {
    expect(await validate({ value: { name: "", issue: "" } })).toEqual({
      form: undefined,
      fields: { name: "The name is required." },
    });
  });

  test("a check that finds nothing keeps the schema's error", async () => {
    // `check` answers `name: undefined` here; the schema error must stay.
    const result = await validate({ value: { name: "", issue: "" } });
    expect(result?.fields.name).toBe("The name is required.");
  });

  test('check errors win, and "" is about the whole form', async () => {
    expect(await validate({ value: { name: "taken", issue: "#0" } })).toEqual({
      form: "There is no issue #0.",
      fields: { name: "That name is taken." },
    });
  });

  test("errors on fields the form doesn't render go on the form line", async () => {
    const formApi = { fieldInfo: { issue: { instance: {} } } };
    expect(await validate({ value: { name: "", issue: "" }, formApi })).toEqual(
      { form: "The name is required.", fields: {} },
    );
  });
});
