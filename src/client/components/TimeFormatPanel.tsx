import {
  formatTimeOfDay,
  setTimeFormatPreference,
  systemHourCycle,
  type TimeFormatPreference,
  useTimeFormatPreference,
} from "../lib/time-format";
import { Field, Panel, Select } from "./ui";

/** The viewer's choice of 24-hour or AM/PM times, kept in this browser. */
export function TimeFormatPanel() {
  const preference = useTimeFormatPreference();
  const example = formatTimeOfDay("17:30", systemHourCycle());
  return (
    <Panel
      title="Time format"
      testId="time-format-panel"
      subtitle="How time fields show and take times in this browser. Automatic follows the browser's language, which doesn't always match your computer's 24-hour setting."
    >
      <Field label="Show times as">
        <Select
          data-testid="time-format-select"
          value={preference}
          onChange={(event) =>
            setTimeFormatPreference(
              event.currentTarget.value as TimeFormatPreference,
            )
          }
        >
          <option value="auto">Automatic ({example})</option>
          <option value="24">24-hour (17:30)</option>
          <option value="12">12-hour (5:30 PM)</option>
        </Select>
      </Field>
    </Panel>
  );
}
