import type { MaintenanceState } from "../../../shared/types";
import { PeoplePicker } from "../../components/people-picker";
import {
  ButtonGroup,
  Field,
  FieldGroup,
  FormError,
  Hint,
  IconButton,
  Select,
} from "../../components/ui";
import type { PolicyFormValues } from "./policy-form";

/** The chosen people in order, with arrows to move them. */
function SortableRoster({
  ids,
  team,
  onChange,
}: {
  ids: string[];
  team: MaintenanceState["team"];
  onChange: (ids: string[]) => void;
}) {
  if (ids.length === 0) return <Hint>No people selected.</Hint>;
  return (
    <ol className="m-0 grid gap-1 p-0">
      {ids.map((id, index) => {
        const person = team.find((candidate) => candidate.id === id);
        if (!person) return null;
        const move = (direction: number) => {
          const nextIndex = index + direction;
          if (nextIndex < 0 || nextIndex >= ids.length) return;
          const next = [...ids];
          const currentId = next[index];
          const adjacentId = next[nextIndex];
          if (currentId === undefined || adjacentId === undefined) return;
          [next[index], next[nextIndex]] = [adjacentId, currentId];
          onChange(next);
        };
        return (
          <li
            key={id}
            // Keyed by the person's ID.
            data-testid={`roster-member-${id}`}
            className="flex list-none items-center justify-between rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-600"
          >
            <span className="min-w-0 truncate">
              {index + 1}. {person.name}
              {person.active ? "" : " · inactive"}
            </span>
            <ButtonGroup>
              {ids.length > 5 && (
                // With many people, jump straight to a position.
                <Select
                  size="xs"
                  aria-label={`Position of ${person.name}`}
                  data-testid="roster-position"
                  value={index}
                  onChange={(event) => {
                    const target = Number(event.currentTarget.value);
                    const next = ids.filter((other) => other !== id);
                    next.splice(target, 0, id);
                    onChange(next);
                  }}
                  // Narrow: the list of numbers is short.
                  style={{ width: "4.25rem" }}
                >
                  {ids.map((other, position) => (
                    <option key={other} value={position}>
                      {position + 1}
                    </option>
                  ))}
                </Select>
              )}
              <IconButton
                icon="up"
                label={`Move ${person.name} up`}
                disabled={index === 0}
                onClick={() => move(-1)}
              />
              <IconButton
                icon="down"
                label={`Move ${person.name} down`}
                disabled={index === ids.length - 1}
                onClick={() => move(1)}
              />
            </ButtonGroup>
          </li>
        );
      })}
    </ol>
  );
}

export function PolicyFields({
  state,
  value,
  error,
  onChange,
}: {
  state: MaintenanceState;
  value: PolicyFormValues;
  error?: string;
  onChange: (value: PolicyFormValues) => void;
}) {
  const { mode, rotationMemberIds, primaryMemberId, rotationCycle } = value;
  const update = (patch: Partial<PolicyFormValues>) =>
    onChange({ ...value, ...patch });
  const people = state.team;
  const availableBackups = value.backupMemberIds.filter(
    (id) => id !== primaryMemberId,
  );
  const cycle = (
    <Select
      name="rotationCycle"
      value={rotationCycle}
      onChange={(event) =>
        update({
          rotationCycle:
            event.currentTarget.value === "occurrence" ? "occurrence" : "week",
        })
      }
    >
      <option value="week">Weekly — one owner per week</option>
      <option value="occurrence">Per task occurrence</option>
    </Select>
  );

  return (
    <FieldGroup boxed legend="Assignment policy" wide>
      <Field label="Assignment type">
        <Select
          name="policyMode"
          data-testid="policy-mode"
          value={mode}
          onChange={(event) =>
            update({
              mode:
                event.currentTarget.value === "fixed" ? "fixed" : "rotation",
            })
          }
        >
          <option value="rotation">Rotate between people</option>
          <option value="fixed">Fixed owner with backups</option>
        </Select>
      </Field>
      {mode === "rotation" ? (
        <>
          <FieldGroup legend="Rotation roster">
            <PeoplePicker
              people={people}
              selected={rotationMemberIds}
              onChange={(ids) => update({ rotationMemberIds: ids })}
            />
          </FieldGroup>
          <FieldGroup
            legend="Rotation order"
            hint="Move people with the arrows."
          >
            <SortableRoster
              ids={rotationMemberIds}
              team={people}
              onChange={(ids) => update({ rotationMemberIds: ids })}
            />
          </FieldGroup>
          <Field label="Rotate assignments">{cycle}</Field>
        </>
      ) : (
        <>
          <Field label="Primary owner">
            <Select
              name="primaryMemberId"
              data-testid="policy-primary-owner"
              value={primaryMemberId}
              onChange={(event) =>
                update({ primaryMemberId: event.currentTarget.value })
              }
            >
              {people.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                  {person.active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </Field>
          <FieldGroup
            legend="Backup owners"
            hint="Used only when the primary owner is away, in this order."
          >
            <PeoplePicker
              people={people.filter((person) => person.id !== primaryMemberId)}
              selected={value.backupMemberIds}
              onChange={(ids) => update({ backupMemberIds: ids })}
            />
            <SortableRoster
              ids={availableBackups}
              team={people}
              onChange={(next) =>
                update({
                  backupMemberIds: next.filter((id) => id !== primaryMemberId),
                })
              }
            />
          </FieldGroup>
          <Field label="Rotation cycle">{cycle}</Field>
        </>
      )}
      {error && <FormError>{error}</FormError>}
    </FieldGroup>
  );
}
