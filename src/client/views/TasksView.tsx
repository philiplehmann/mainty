import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import { weekdayShort } from "../../shared/availability";
import { getMondayISO } from "../../shared/dates";
import type {
  AssignmentPolicy,
  MaintenanceState,
  Weekday,
} from "../../shared/types";
import { PeoplePicker } from "../components/people-picker";
import {
  Badge,
  Button,
  ButtonGroup,
  Card,
  CardGrid,
  CardHeader,
  ChipCheckbox,
  EmptyState,
  Field,
  FieldGroup,
  FormActions,
  FormError,
  FormGrid,
  Hint,
  IconButton,
  ListSection,
  Modal,
  PageHeader,
  Panel,
  Select,
  Stack,
} from "../components/ui";
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../lib/app-form";
import { useOrg } from "../org/context";
import { activeMembers, idFor, memberName, weekdayNames } from "../org/format";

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
              <Button
                icon="plus"
                onClick={() => setDialog({ kind: "group" })}
                data-testid="group-new"
              >
                New group
              </Button>
              <Button
                variant="primary"
                icon="plus"
                onClick={() => setDialog({ kind: "task" })}
                data-testid="task-new"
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
          <ListSection title="Standalone tasks" testId="standalone-tasks">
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

interface PolicyFormValues {
  mode: AssignmentPolicy["mode"];
  rotationMemberIds: string[];
  primaryMemberId: string;
  backupMemberIds: string[];
  rotationCycle: AssignmentPolicy["rotationCycle"];
}

function policyFormValues(
  state: MaintenanceState,
  policy: AssignmentPolicy,
): PolicyFormValues {
  const fixed = policy.mode === "fixed";
  return {
    mode: policy.mode,
    rotationMemberIds: fixed ? [] : policy.memberIds,
    primaryMemberId: fixed
      ? (policy.memberIds[0] ?? "")
      : (state.team.find((person) => person.active)?.id ?? ""),
    backupMemberIds: fixed ? policy.memberIds.slice(1) : [],
    rotationCycle: policy.rotationCycle,
  };
}

function policyFromForm(
  values: PolicyFormValues,
  anchorDate: string,
): AssignmentPolicy {
  return {
    mode: values.mode,
    memberIds:
      values.mode === "fixed"
        ? [values.primaryMemberId, ...values.backupMemberIds].filter(
            (id, index, ids) => id && ids.indexOf(id) === index,
          )
        : values.rotationMemberIds,
    rotationCycle: values.rotationCycle,
    anchorDate,
  };
}

function policyError(values: PolicyFormValues) {
  return policyFromForm(values, "").memberIds.length
    ? undefined
    : "Choose at least one eligible person for this assignment.";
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

function PolicyFields({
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

const allWeekdays: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

interface TaskFormValues {
  title: string;
  description: string;
  groupId: string;
  weekdays: Weekday[];
  intervalWeeks: string;
  startDate: string;
  time: string;
  policy: PolicyFormValues;
}

function taskFromForm(
  id: string,
  anchorDate: string,
  values: TaskFormValues,
): Task {
  const groupId = values.groupId || null;
  return {
    id,
    title: values.title.trim(),
    description: values.description.trim(),
    groupId,
    policy: groupId ? null : policyFromForm(values.policy, anchorDate),
    weekdays: [...values.weekdays].sort((a, b) => a - b),
    intervalWeeks: Number(values.intervalWeeks),
    startDate: values.startDate,
    time: values.time || null,
  };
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
  const policy = task?.policy ?? newDefaultPolicy(state, selectedWeek);
  const [id] = useState(() => task?.id ?? idFor("task"));
  const [formError, setFormError] = useState("");
  const form = useAppForm({
    defaultValues: {
      title: task?.title ?? "",
      description: task?.description ?? "",
      // New tasks start standalone; joining a group is a deliberate choice.
      groupId: task?.groupId ?? "",
      weekdays: task?.weekdays ?? [0, 1, 2, 3, 4],
      intervalWeeks: String(task?.intervalWeeks ?? 1),
      startDate: task?.startDate ?? selectedWeek,
      time: task?.time ?? "",
      policy: policyFormValues(state, policy),
    } as TaskFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.tasks.items,
        (values: TaskFormValues) => taskFromForm(id, policy.anchorDate, values),
        {
          fields: { weekdays: "" },
          check: (values) => ({
            startDate: values.startDate
              ? undefined
              : "The start date is required.",
            policy: values.groupId ? undefined : policyError(values.policy),
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setFormError("");
      onSave(taskFromForm(id, policy.anchorDate, value), setFormError);
    },
  });
  const groupId = useStore(form.store, (formState) => formState.values.groupId);
  const submitted = useStore(
    form.store,
    (formState) => formState.submissionAttempts > 0,
  );

  return (
    <Modal
      title={task ? "Edit task" : "Create a task"}
      testId="task-editor"
      eyebrow="Task configuration"
      description="Choose when it happens and where its assignment comes from."
      onClose={onCancel}
    >
      <form id="task-form" noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={3}>
          <form.AppField name="title">
            {(field) => (
              <field.TextField
                label="Task name"
                wide
                testId="task-editor-name"
              />
            )}
          </form.AppField>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField
                label="Notes, links or instructions"
                wide
                rows={3}
              />
            )}
          </form.AppField>
          <form.AppField name="groupId">
            {(field) => (
              <field.SelectField
                wide
                label="Assignment group"
                testId="task-editor-group"
                hint="Tasks in a group share its assignment policy."
              >
                <option value="">Standalone · use this task's policy</option>
                {state.groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </field.SelectField>
            )}
          </form.AppField>
          <form.Field name="weekdays">
            {(field) => (
              <FieldGroup
                wide
                legend="Scheduled weekdays"
                hint="Leave all days unchecked to keep the task unscheduled for now."
              >
                <div className="flex flex-wrap gap-1.5">
                  {allWeekdays.map((day) => (
                    <ChipCheckbox
                      key={day}
                      label={weekdayNames[day].slice(0, 3)}
                      testId={`task-editor-day-${weekdayNames[day].slice(0, 3).toLowerCase()}`}
                      name="weekdays"
                      value={day}
                      checked={field.state.value.includes(day)}
                      onChange={(event) =>
                        field.handleChange(
                          event.currentTarget.checked
                            ? [...field.state.value, day]
                            : field.state.value.filter(
                                (other) => other !== day,
                              ),
                        )
                      }
                    />
                  ))}
                </div>
              </FieldGroup>
            )}
          </form.Field>
          <form.AppField name="intervalWeeks">
            {(field) => (
              <field.TextField label="Repeat every (weeks)" type="number" />
            )}
          </form.AppField>
          <form.AppField name="startDate">
            {(field) => <field.TextField label="Schedule starts" type="date" />}
          </form.AppField>
          <form.AppField name="time">
            {(field) => (
              <field.TextField label="Due time (optional)" type="time" />
            )}
          </form.AppField>
          <Hint>
            With a due time, only people whose working hours include it are
            assigned.
          </Hint>
          {!groupId && (
            <form.Field name="policy">
              {(field) => (
                <PolicyFields
                  state={state}
                  value={field.state.value}
                  error={shownError(field.state.meta, submitted)}
                  onChange={(value) => field.handleChange(value)}
                />
              )}
            </form.Field>
          )}
          <form.AppForm>
            <form.FormErrors error={formError} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="task-editor-save">
                Save task
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

interface GroupFormValues {
  name: string;
  policy: PolicyFormValues;
}

function groupFromForm(
  id: string,
  anchorDate: string,
  values: GroupFormValues,
): Group {
  return {
    id,
    name: values.name.trim(),
    policy: policyFromForm(values.policy, anchorDate),
  };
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
  const [id] = useState(() => group?.id ?? idFor("group"));
  const [formError, setFormError] = useState("");
  const form = useAppForm({
    defaultValues: {
      name: group?.name ?? "",
      policy: policyFormValues(state, policy),
    } as GroupFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.groups.items,
        (values: GroupFormValues) =>
          groupFromForm(id, policy.anchorDate, values),
        { check: (values) => ({ policy: policyError(values.policy) }) },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setFormError("");
      onSave(groupFromForm(id, policy.anchorDate, value), setFormError);
    },
  });
  const submitted = useStore(
    form.store,
    (formState) => formState.submissionAttempts > 0,
  );
  return (
    <Modal
      title={group ? "Edit group" : "Create a task group"}
      testId="group-dialog"
      eyebrow="Shared responsibility"
      description="Every task in this group uses the same owner rule."
      onClose={onCancel}
    >
      <form id="group-form" noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Group name" testId="group-name" />
            )}
          </form.AppField>
          <form.Field name="policy">
            {(field) => (
              <PolicyFields
                state={state}
                value={field.state.value}
                error={shownError(field.state.meta, submitted)}
                onChange={(value) => field.handleChange(value)}
              />
            )}
          </form.Field>
          <form.AppForm>
            <form.FormErrors error={formError} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="group-save">
                Save group
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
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
      // Keyed by name: tests know the names of the groups they create.
      testId={`group-card-${group.name}`}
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
            <IconButton
              icon="edit"
              label="Edit group"
              onClick={edit}
              testId="group-edit"
            />
            <IconButton
              icon="trash"
              label="Delete group"
              onClick={deleteGroup}
              testId="group-delete"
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
    <Card
      as="article"
      padding="sm"
      aria-label={task.title}
      // Keyed by title: tests know the titles of the tasks they create.
      testId={`task-card-${task.title}`}
    >
      <CardHeader
        title={<span className="text-xs">{task.title}</span>}
        badges={
          task.weekdays.length === 0 && <Badge tone="amber">Unscheduled</Badge>
        }
        actions={
          canEdit && (
            <>
              <IconButton
                icon="edit"
                label="Edit task"
                onClick={edit}
                testId="task-edit"
              />
              <IconButton
                icon="trash"
                label="Delete task"
                onClick={remove}
                testId="task-delete"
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
