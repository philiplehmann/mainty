import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CurrencySelect, currencyLabel } from "./CurrencySelect";

describe("currencyLabel", () => {
  test("names the currency after its code", () => {
    expect(currencyLabel("EUR")).toBe("EUR · Euro");
    expect(currencyLabel("CHF")).toBe("CHF · Swiss Franc");
  });
});

describe("CurrencySelect", () => {
  test("offers the given currencies in order and reports the choice", async () => {
    const onChange = mock((_value: string) => {});
    render(
      <label>
        Currency
        <CurrencySelect
          codes={["CHF", "EUR", "USD"]}
          defaultValue="CHF"
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </label>,
    );

    const select = screen.getByRole("combobox", { name: "Currency" });
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["CHF · Swiss Franc", "EUR · Euro", "USD · US Dollar"]);
    expect(select).toHaveValue("CHF");

    await userEvent.selectOptions(select, "EUR · Euro");

    expect(select).toHaveValue("EUR");
    expect(onChange).toHaveBeenCalledWith("EUR");
  });
});
