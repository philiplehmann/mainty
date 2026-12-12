import type { ComponentProps } from "react";
import { Select } from "./ui";

const names = new Intl.DisplayNames(["en"], { type: "currency" });

/** "EUR · Euro" */
export function currencyLabel(code: string): string {
  return `${code} · ${names.of(code) ?? code}`;
}

/** A select over the given ISO currency codes, in the given order. */
export function CurrencySelect({
  codes,
  ...props
}: Omit<ComponentProps<typeof Select>, "children"> & {
  codes: readonly string[];
}) {
  return (
    <Select {...props}>
      {codes.map((code) => (
        <option key={code} value={code} data-testid={`currency-option-${code}`}>
          {currencyLabel(code)}
        </option>
      ))}
    </Select>
  );
}
