import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { log } from "./logger";

const output = spyOn(console, "error").mockImplementation(() => {});

afterEach(() => output.mockClear());

function lastEntry(): Record<string, unknown> {
  return JSON.parse(String(output.mock.calls.at(-1)?.[0]));
}

describe("log", () => {
  test("expands errors with their cause", () => {
    log.error("Failed", {
      error: new Error("outer", { cause: new Error("inner") }),
    });
    expect(lastEntry()).toMatchObject({
      level: "error",
      msg: "Failed",
      error: { message: "outer", cause: { message: "inner" } },
    });
  });

  test("never throws on values JSON can't hold", () => {
    const circular: Record<string, unknown> = { code: 1n };
    circular.self = circular;
    expect(() => log.warn("Odd", { error: circular })).not.toThrow();
    expect(lastEntry()).toMatchObject({
      msg: "Odd",
      error: { code: "1", self: "[Circular]" },
    });
  });
});
