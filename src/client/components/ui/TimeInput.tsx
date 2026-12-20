import { type ComponentProps, useState } from "react";
import {
  formatTimeOfDay,
  parseTimeOfDay,
  useHourCycle,
} from "../../lib/time-format";
import { Input } from "./form";

/**
 * A time of day in the person's chosen format (24-hour or AM/PM, see
 * `lib/time-format`). The value is always "HH:MM" ("" when empty). Text that
 * isn't a time yet is passed on as typed, so validation can flag it, or as ""
 * with `validOnly`, for values that are used before the form is checked.
 */
export function TimeInput({
  value,
  onValueChange,
  onBlur,
  validOnly = false,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (value: string) => void;
  validOnly?: boolean;
}) {
  const cycle = useHourCycle();
  // What the person is typing and the value it gave. Shown while the value
  // stays that; dropped when they leave the field or the value changes from
  // outside, so the value then shows in the chosen format.
  const [draft, setDraft] = useState<{ text: string; value: string } | null>(
    null,
  );
  const shown =
    draft !== null && draft.value === value
      ? draft.text
      : formatTimeOfDay(value, cycle);
  return (
    <Input
      type="text"
      inputMode={cycle === "24" ? "numeric" : "text"}
      autoComplete="off"
      placeholder={cycle === "24" ? "HH:MM" : "h:mm AM"}
      {...props}
      value={shown}
      onChange={(event) => {
        const text = event.currentTarget.value;
        const next = parseTimeOfDay(text, cycle) ?? (validOnly ? "" : text);
        setDraft({ text, value: next });
        onValueChange(next);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
