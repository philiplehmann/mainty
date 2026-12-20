import { afterEach, describe, expect, test } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { setTimeFormatPreference } from "../../lib/time-format";
import { TimeInput } from "./TimeInput";

function Form({
  initial,
  validOnly,
}: {
  initial: string;
  validOnly?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <TimeInput
        aria-label="Start"
        value={value}
        onValueChange={setValue}
        validOnly={validOnly}
      />
      <output>{value}</output>
    </>
  );
}

afterEach(() => act(() => setTimeFormatPreference("auto")));

describe("TimeInput", () => {
  test("shows and stores 24-hour times", async () => {
    setTimeFormatPreference("24");
    render(<Form initial="17:30" />);
    const input = screen.getByRole("textbox", { name: "Start" });
    expect(input).toHaveValue("17:30");

    await userEvent.clear(input);
    await userEvent.type(input, "0815");
    expect(screen.getByRole("status")).toHaveTextContent("08:15");
    await userEvent.tab();
    expect(input).toHaveValue("08:15");
  });

  test("shows AM/PM but stores HH:MM", async () => {
    setTimeFormatPreference("12");
    render(<Form initial="17:30" />);
    const input = screen.getByRole("textbox", { name: "Start" });
    expect(input).toHaveValue("5:30 PM");

    await userEvent.clear(input);
    await userEvent.type(input, "9:05 am");
    expect(screen.getByRole("status")).toHaveTextContent("09:05");
    await userEvent.tab();
    expect(input).toHaveValue("9:05 AM");
  });

  test("passes on text that isn't a time, for validation", async () => {
    setTimeFormatPreference("24");
    render(<Form initial="" />);
    const input = screen.getByRole("textbox", { name: "Start" });
    await userEvent.type(input, "25:00");
    expect(screen.getByRole("status")).toHaveTextContent("25:00");
  });

  test("with validOnly, keeps the typed text but passes on no value", async () => {
    setTimeFormatPreference("24");
    render(<Form initial="08:00" validOnly />);
    const input = screen.getByRole("textbox", { name: "Start" });
    await userEvent.clear(input);
    await userEvent.type(input, "9:3");
    expect(input).toHaveValue("9:3");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  test("follows a change of the preference", () => {
    setTimeFormatPreference("24");
    render(<Form initial="13:00" />);
    const input = screen.getByRole("textbox", { name: "Start" });
    act(() => setTimeFormatPreference("12"));
    expect(input).toHaveValue("1:00 PM");
  });
});
