import { type FormEvent, useState } from "react";
import { weekdayShort } from "../../shared/availability";
import { getMondayISO } from "../../shared/dates";
import type {
  AssignmentPolicy,
  MaintenanceState,
  Weekday,
} from "../../shared/types";
import {
  Badge,
  Button,
  ButtonGroup,
  Card,
  CardGrid,
  CardHeader,
  Checkbox,
  ChipCheckbox,
  EmptyState,
  Field,
  FieldGroup,
  FormActions,
  FormError,
  FormGrid,
  Hint,
  IconButton,
  Input,
  ListFilter,
  ListSection,
  Modal,
  matchesFilter,
  PageHeader,
  Panel,
  Select,
  Stack,
  Textarea,
} from "../components/ui";
import { useOrg } from "../org/context";
import { activeMembers, idFor, memberName, weekdayNames } from "../org/format";

type PolicyFormData = FormData;
type Task = MaintenanceState["tasks"][number];
type Group = MaintenanceState["groups"][number];

/** Recurring tasks, the groups that share an assignment rule, and their rotations. */
export function TasksView() {
  const { state, viewer, today, saving, save } = useOrg();
  const [dialog, setDialog] = useState<{
    kind: "task" | "group";
    id?: string;
  } | null>(null);
  const anchorWeek = getMondayISO(today);
  const close = () => setDialog(null);

  function upsert<T extends { id: string }>(list: T[], item: T): boolean {
    const index = list.findIndex((candidate) => candidate.id === item.id);
    if (index >= 0) list[index] = item;
    else list.push(item);
    return index >= 0;
  }

  function saveTask(task: Task, onError: (message: string) => void) {
    const draft = structuredClone(state);
    const existed = upsert(draft.tasks, task);
    void save(draft, existed ? "Task updated." : "Task created.", {
      onError,
    }).then((saved) => saved && close());
  }

  function saveGroup(group: Group, onError: (message: string) => void) {
    const draft = structuredClone(state);
    const existed = upsert(draft.groups, group);
    void save(draft, existed ? "Group updated." : "Group created.", {
      onError,
    }).then((saved) => saved && close());
  }

  function deleteTask(task: Task) {
    if (!viewer.isAdmin) return;
    if (
      !window.confirm(
        `Delete “${task.title}” and its saved completion history?`,
      )
    )
      return;
    const draft = structuredClone(state);
    draft.tasks = draft.tasks.filter((candidate) => candidate.id !== task.id);
    for (const occurrenceId of Object.keys(draft.occurrences))
      if (occurrenceId.startsWith(`${task.id}:`))
        delete draft.occurrences[occurrenceId];
    void save(draft, "Task deleted.");
  }

  function deleteGroup(group: Group) {
    if (!viewer.isAdmin) return;
    if (
      !window.confirm(
        `Delete “${group.name}”? Its tasks will keep this group's assignment policy as standalone tasks.`,
      )
    )
      return;
    const draft = structuredClone(state);
    for (const task of draft.tasks)
      if (task.groupId === group.id) {
        task.groupId = null;
        task.policy = structuredClone(group.policy);
      }
    draft.groups = draft.groups.filter(
      (candidate) => candidate.id !== group.id,
    );
    void save(
      draft,
      "Group deleted; its tasks kept the existing assignment policy.",
    );
  }

  const editTask = (id?: string) => {
    if (viewer.isAdmin) setDialog({ kind: "task", id });
  };
  const standalone = state.tasks.filter((task) => !task.groupId);
  return (
    <>
      <PageHeader
        eyebrow="Planning · Recurring work"
        title="Tasks & groups"
        subtitle="Set a schedule and decide whether each task has its own owner or shares a group's rotation."
        actions={
          viewer.isAdmin && (
            <>
              <Button icon="plus" onClick={() => setDialog({ kind: "group" })}>
                New group
              </Button>
              <Button
                variant="primary"
                icon="plus"
                onClick={() => setDialog({ kind: "task" })}
              >
                New task
              </Button>
            </>
          )
        }
      />
      <Stack gap="lg">
        {state.groups.length ? (
          <CardGrid>
            {state.groups.map((group) => (
              <GroupPanel
                key={group.id}
                state={state}
                group={group}
                tasks={state.tasks.filter((task) => task.groupId === group.id)}
                canEdit={viewer.isAdmin}
                edit={() => setDialog({ kind: "group", id: group.id })}
                deleteGroup={() => deleteGroup(group)}
                editTask={editTask}
                deleteTask={deleteTask}
              />
            ))}
          </CardGrid>
        ) : (
          <EmptyState>
            Create a group to share responsibility, or add a standalone task
            with its own assignment rule.
          </EmptyState>
        )}
        {standalone.length > 0 && (
          <ListSection title="Standalone tasks">
            <CardGrid>
              {standalone.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  policy={task.policy && policyDescription(state, task.policy)}
                  canEdit={viewer.isAdmin}
                  edit={() => editTask(task.id)}
                  remove={() => deleteTask(task)}
                />
              ))}
            </CardGrid>
          </ListSection>
        )}
        <Hint>
          Absence cover is temporary and never advances the next scheduled
          rotation. Members' working schedules and absences are managed on their
          member pages.
        </Hint>
      </Stack>
      {dialog?.kind === "task" && (
        <TaskEditor
          key={`task-${dialog.id ?? "new"}`}
          state={state}
          task={state.tasks.find((task) => task.id === dialog.id)}
          selectedWeek={anchorWeek}
          saving={saving}
          onCancel={close}
          onSave={saveTask}
        />
      )}
      {dialog?.kind === "group" && (
        <GroupEditor
          key={`group-${dialog.id ?? "new"}`}
          state={state}
          group={state.groups.find((group) => group.id === dialog.id)}
          selectedWeek={anchorWeek}
          saving={saving}
          onCancel={close}
          onSave={saveGroup}
        />
      )}
    </>
  );
}

function policyDescription(
  state: MaintenanceState,
  policy: AssignmentPolicy,
): string {
  const names = policy.memberIds.map((id) => memberName(state, id));
  if (policy.mode === "fixed") {
    return `Fixed: ${names[0] ?? "No owner"}${names.length > 1 ? ` · ${names.length - 1} backup${names.length > 2 ? "s" : ""}` : ""}`;
  }
  // Long rosters are summarized; the editor lists everyone.
  const shown =
    names.length > 4
      ? `${names.length} people: ${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
      : names.join(", ");
  return `Rotates ${policy.rotationCycle === "week" ? "weekly" : "per task"} · ${shown || "No one selected"}`;
}

function taskSchedule(task: MaintenanceState["tasks"][number]): string {
  if (task.weekdays.length === 0)
    return "Not scheduled · configure when it is due";
  const days = [...task.weekdays]
    .sort((a, b) => a - b)
    .map((day) => weekdayShort[day] ?? "?")
    .join(", ");
  const cadence =
    task.intervalWeeks === 1
      ? "Every week"
      : `Every ${task.intervalWeeks} weeks`;
  return `${cadence} · ${days}${task.time ? ` at ${task.time}` : ""}`;
}

function newDefaultPolicy(
  state: MaintenanceState,
  anchorDate: string,
): AssignmentPolicy {
  return {
    mode: "rotation",
    memberIds: activeMembers(state).map((person) => person.id),
    rotationCycle: "week",
    anchorDate,
  };
}

function createPolicy(
  formData: PolicyFormData,
  existing: AssignmentPolicy | null | undefined,
  anchorDate: string,
): AssignmentPolicy {
  const mode = String(
    formData.get("policyMode") ?? "rotation",
  ) as AssignmentPolicy["mode"];
  const memberIds =
    mode === "fixed"
      ? [
          String(formData.get("primaryMemberId") ?? ""),
          ...formData.getAll("backupMemberIds").map(String),
        ].filter((id, index, ids) => id && ids.indexOf(id) === index)
      : formData.getAll("rotationMemberIds").map(String);
  if (memberIds.length === 0)
    throw new Error("Choose at least one eligible person for this assignment.");
  return {
    mode,
    memberIds,
    rotationCycle: String(
      formData.get("rotationCycle") ?? "week",
    ) as AssignmentPolicy["rotationCycle"],
    anchorDate: existing?.anchorDate ?? anchorDate,
  };
}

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

/** Checkboxes to choose people; inactive ones can only be unchecked. */
function PeoplePicker({
  people,
  selected,
  onChange,
}: {
  people: MaintenanceState["team"];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [filter, setFilter] = useState("");
  if (!people.length) return <Hint>Add a team member first.</Hint>;
  const long = people.length > 10;
  const shown = people.filter((person) => matchesFilter(person.name, filter));
  const addable = shown.filter(
    (person) => person.active && !selected.includes(person.id),
  );
  return (
    <div className="grid gap-2">
      {long && (
        <ListFilter
          label="Find a person"
          value={filter}
          onChange={setFilter}
          shown={shown.length}
          total={people.length}
          actions={
            <>
              <Button
                size="sm"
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
      <div
        className={`grid grid-cols-2 gap-2 ${long ? "max-h-64 overflow-y-auto rounded-lg border border-stone-200 p-2" : ""}`}
      >
        {shown.map((person) => {
          const checked = selected.includes(person.id);
          return (
            <Checkbox
              key={person.id}
              label={`${person.name}${person.active ? "" : " (inactive)"}`}
              checked={checked}
              disabled={!person.active && !checked}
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
      </div>
    </div>
  );
}

function PolicyFields({
  state,
  policy,
}: {
  state: MaintenanceState;
  policy: AssignmentPolicy;
}) {
  const [mode, setMode] = useState<AssignmentPolicy["mode"]>(policy.mode);
  const [rotationOrder, setRotationOrder] = useState(
    policy.mode === "rotation" ? policy.memberIds : [],
  );
  const [primaryMemberId, setPrimaryMemberId] = useState(
    policy.mode === "fixed"
      ? (policy.memberIds[0] ?? "")
      : (state.team.find((person) => person.active)?.id ?? ""),
  );
  const [backupOrder, setBackupOrder] = useState(
    policy.mode === "fixed" ? policy.memberIds.slice(1) : [],
  );
  const [rotationCycle, setRotationCycle] = useState(policy.rotationCycle);
  const people = state.team;
  const availableBackups = backupOrder.filter((id) => id !== primaryMemberId);
  const cycle = (
    <Select
      name="rotationCycle"
      value={rotationCycle}
      onChange={(event) =>
        setRotationCycle(
          event.currentTarget.value as AssignmentPolicy["rotationCycle"],
        )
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
          value={mode}
          onChange={(event) =>
            setMode(event.currentTarget.value as AssignmentPolicy["mode"])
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
              selected={rotationOrder}
              onChange={setRotationOrder}
            />
          </FieldGroup>
          <FieldGroup
            legend="Rotation order"
            hint="Move people with the arrows."
          >
            <SortableRoster
              ids={rotationOrder}
              team={people}
              onChange={setRotationOrder}
            />
          </FieldGroup>
          <Field label="Rotate assignments">{cycle}</Field>
        </>
      ) : (
        <>
          <Field label="Primary owner">
            <Select
              name="primaryMemberId"
              value={primaryMemberId}
              onChange={(event) =>
                setPrimaryMemberId(event.currentTarget.value)
              }
              required={people.length > 0}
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
              selected={backupOrder}
              onChange={setBackupOrder}
            />
            <SortableRoster
              ids={availableBackups}
              team={people}
              onChange={(next) =>
                setBackupOrder(next.filter((id) => id !== primaryMemberId))
              }
            />
          </FieldGroup>
          <Field label="Rotation cycle">{cycle}</Field>
        </>
      )}
      {mode === "rotation" &&
        rotationOrder.map((id) => (
          <input
            key={`rotation-${id}`}
            type="hidden"
            name="rotationMemberIds"
            value={id}
          />
        ))}
      {mode === "fixed" &&
        availableBackups.map((id) => (
          <input
            key={`backup-${id}`}
            type="hidden"
            name="backupMemberIds"
            value={id}
          />
        ))}
    </FieldGroup>
  );
}

function TaskEditor({
  state,
  task,
  selectedWeek,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  task?: Task;
  selectedWeek: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (task: Task, onError: (message: string) => void) => void;
}) {
  // New tasks start standalone; joining a group is a deliberate choice.
  const [groupId, setGroupId] = useState(task?.groupId ?? "");
  const policy = task?.policy ?? newDefaultPolicy(state, selectedWeek);
  const selectedDays = task?.weekdays ?? [0, 1, 2, 3, 4];
  const [formError, setFormError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    try {
      const formData = new FormData(event.currentTarget);
      const currentGroup = String(formData.get("groupId") ?? "") || null;
      onSave(
        {
          id: task?.id ?? idFor("task"),
          title: String(formData.get("title") ?? "").trim(),
          description: String(formData.get("description") ?? "").trim(),
          groupId: currentGroup,
          policy: currentGroup
            ? null
            : createPolicy(formData, task?.policy, selectedWeek),
          weekdays: formData
            .getAll("weekdays")
            .map(Number)
            .sort((a, b) => a - b) as Weekday[],
          intervalWeeks: Number(formData.get("intervalWeeks")),
          startDate: String(formData.get("startDate") ?? ""),
          time: String(formData.get("time") ?? "") || null,
        },
        setFormError,
      );
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : "Check the assignment settings.",
      );
    }
  }

  return (
    <Modal
      title={task ? "Edit task" : "Create a task"}
      eyebrow="Task configuration"
      description="Choose when it happens and where its assignment comes from."
      onClose={onCancel}
    >
      <form id="task-form" onSubmit={submit}>
        <FormGrid columns={3}>
          <Field label="Task name" wide>
            <Input
              name="title"
              required
              maxLength={160}
              defaultValue={task?.title ?? ""}
            />
          </Field>
          <Field label="Notes, links or instructions" wide>
            <Textarea
              name="description"
              maxLength={1000}
              rows={3}
              defaultValue={task?.description ?? ""}
            />
          </Field>
          <Field
            wide
            label="Assignment group"
            hint="Tasks in a group share its assignment policy."
          >
            <Select
              name="groupId"
              value={groupId}
              onChange={(event) => setGroupId(event.currentTarget.value)}
            >
              <option value="">Standalone · use this task's policy</option>
              {state.groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </Select>
          </Field>
          <FieldGroup
            wide
            legend="Scheduled weekdays"
            hint="Leave all days unchecked to keep the task unscheduled for now."
          >
            <div className="flex flex-wrap gap-1.5">
              {weekdayNames.map((day, index) => (
                <ChipCheckbox
                  key={day}
                  label={day.slice(0, 3)}
                  name="weekdays"
                  value={index}
                  defaultChecked={selectedDays.includes(index as Weekday)}
                />
              ))}
            </div>
          </FieldGroup>
          <Field label="Repeat every (weeks)">
            <Input
              name="intervalWeeks"
              type="number"
              min={1}
              max={52}
              required
              defaultValue={task?.intervalWeeks ?? 1}
            />
          </Field>
          <Field label="Schedule starts">
            <Input
              name="startDate"
              type="date"
              required
              defaultValue={task?.startDate ?? selectedWeek}
            />
          </Field>
          <Field label="Due time (optional)">
            <Input name="time" type="time" defaultValue={task?.time ?? ""} />
          </Field>
          <Hint>
            With a due time, only people whose working hours include it are
            assigned.
          </Hint>
          {!groupId && (
            <PolicyFields
              key={`task-policy-${task?.id ?? "new"}`}
              state={state}
              policy={policy}
            />
          )}
          {formError && <FormError>{formError}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save task
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

function GroupEditor({
  state,
  group,
  selectedWeek,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  group?: Group;
  selectedWeek: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (group: Group, onError: (message: string) => void) => void;
}) {
  const policy = group?.policy ?? newDefaultPolicy(state, selectedWeek);
  const [formError, setFormError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    try {
      const formData = new FormData(event.currentTarget);
      onSave(
        {
          id: group?.id ?? idFor("group"),
          name: String(formData.get("name") ?? "").trim(),
          policy: createPolicy(formData, group?.policy, selectedWeek),
        },
        setFormError,
      );
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : "Check the assignment settings.",
      );
    }
  }
  return (
    <Modal
      title={group ? "Edit group" : "Create a task group"}
      eyebrow="Shared responsibility"
      description="Every task in this group uses the same owner rule."
      onClose={onCancel}
    >
      <form id="group-form" onSubmit={submit}>
        <FormGrid>
          <Field label="Group name">
            <Input
              name="name"
              required
              maxLength={100}
              defaultValue={group?.name ?? ""}
            />
          </Field>
          <PolicyFields
            key={`group-policy-${group?.id ?? "new"}`}
            state={state}
            policy={policy}
          />
          {formError && <FormError>{formError}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save group
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

function policyBadge(policy: AssignmentPolicy): string {
  return policy.mode === "fixed"
    ? "Fixed owner"
    : policy.rotationCycle === "week"
      ? "Weekly rotation"
      : "Per-task rotation";
}

/** A group with its rule and its tasks. */
function GroupPanel({
  state,
  group,
  tasks,
  canEdit,
  edit,
  deleteGroup,
  editTask,
  deleteTask,
}: {
  state: MaintenanceState;
  group: Group;
  tasks: Task[];
  canEdit: boolean;
  edit: () => void;
  deleteGroup: () => void;
  editTask: (id: string) => void;
  deleteTask: (task: Task) => void;
}) {
  return (
    <Panel
      title={group.name}
      label={`Group ${group.name}`}
      subtitle={
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone="green">
            {tasks.length} task{tasks.length === 1 ? "" : "s"}
          </Badge>
          <Badge>{policyBadge(group.policy)}</Badge>
          <span>{policyDescription(state, group.policy)}</span>
        </span>
      }
      actions={
        canEdit && (
          <>
            <IconButton icon="edit" label="Edit group" onClick={edit} />
            <IconButton
              icon="trash"
              label="Delete group"
              onClick={deleteGroup}
              danger
            />
          </>
        )
      }
    >
      {tasks.length ? (
        <div className="grid gap-2">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              canEdit={canEdit}
              edit={() => editTask(task.id)}
              remove={() => deleteTask(task)}
            />
          ))}
        </div>
      ) : (
        <EmptyState>No tasks in this group yet.</EmptyState>
      )}
    </Panel>
  );
}

/** One task: its schedule, notes and, for standalone tasks, its rule. */
function TaskCard({
  task,
  policy,
  canEdit,
  edit,
  remove,
}: {
  task: Task;
  /** The task's own assignment rule; none for grouped tasks. */
  policy?: string | null;
  canEdit: boolean;
  edit: () => void;
  remove: () => void;
}) {
  return (
    <Card as="article" padding="sm" aria-label={task.title}>
      <CardHeader
        title={<span className="text-xs">{task.title}</span>}
        badges={
          task.weekdays.length === 0 && <Badge tone="amber">Unscheduled</Badge>
        }
        actions={
          canEdit && (
            <>
              <IconButton icon="edit" label="Edit task" onClick={edit} />
              <IconButton
                icon="trash"
                label="Delete task"
                onClick={remove}
                danger
              />
            </>
          )
        }
      >
        <span className="text-[11px]">{taskSchedule(task)}</span>
        {policy && <span className="text-[11px]">{policy}</span>}
        {task.description && (
          <span className="text-[11px] leading-5">{task.description}</span>
        )}
      </CardHeader>
    </Card>
  );
}
