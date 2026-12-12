import { useState } from "react";
import type { MaintenanceState } from "../../shared/types";
import {
  Button,
  Checkbox,
  CheckboxList,
  Hint,
  ListFilter,
  matchesFilter,
} from "./ui";

/** Lists longer than this get a filter and "Select all" / "Clear". */
const FILTER_FROM = 10;

/**
 * Checkboxes to choose people. Inactive people can't be added, except those in
 * `kept` (e.g. who was chosen when the dialog opened), so a mistaken untick can
 * be undone. People hidden by the filter keep their choice.
 */
export function PeoplePicker({
  people,
  selected,
  onChange,
  kept = [],
}: {
  people: MaintenanceState["team"];
  selected: string[];
  onChange: (ids: string[]) => void;
  kept?: readonly string[];
}) {
  const choosable = (person: MaintenanceState["team"][number]) =>
    person.active || kept.includes(person.id);
  const [filter, setFilter] = useState("");
  if (!people.length) return <Hint>Add team members first.</Hint>;
  const long = people.length > FILTER_FROM;
  const shown = people.filter((person) => matchesFilter(person.name, filter));
  const addable = shown.filter(
    (person) => choosable(person) && !selected.includes(person.id),
  );
  return (
    <div className="grid gap-2">
      {long && (
        <ListFilter
          label="Find a person"
          testId="people-filter"
          value={filter}
          onChange={setFilter}
          shown={shown.length}
          total={people.length}
          actions={
            <>
              <Button
                size="sm"
                data-testid="people-select"
                disabled={!addable.length}
                onClick={() =>
                  onChange([...selected, ...addable.map((person) => person.id)])
                }
              >
                {filter ? "Select shown" : "Select all"}
              </Button>
              <Button
                size="sm"
                disabled={!selected.length}
                onClick={() =>
                  onChange(
                    filter
                      ? selected.filter(
                          (id) => !shown.some((person) => person.id === id),
                        )
                      : [],
                  )
                }
              >
                {filter ? "Clear shown" : "Clear"}
              </Button>
            </>
          }
        />
      )}
      <CheckboxList>
        {shown.map((person) => {
          const checked = selected.includes(person.id);
          return (
            <Checkbox
              key={person.id}
              data-testid={`people-option-${person.id}`}
              label={`${person.name}${person.active ? "" : " (inactive)"}`}
              checked={checked}
              disabled={!choosable(person) && !checked}
              onChange={(event) => {
                const on = event.currentTarget.checked;
                onChange(
                  on
                    ? [...selected, person.id]
                    : selected.filter((id) => id !== person.id),
                );
              }}
            />
          );
        })}
        {shown.length === 0 && <Hint>Nobody matches “{filter}”.</Hint>}
      </CheckboxList>
    </div>
  );
}
