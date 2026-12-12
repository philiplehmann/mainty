import { useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { TimerStart, TimerStop } from "../../shared/api/time";
import {
  addDaysISO,
  addMonthsISO,
  lastDayOfMonthISO,
} from "../../shared/dates";
import { providerLabels } from "../../shared/issues";
import { entryMinutes, formatMinutes } from "../../shared/timesheet";
import type {
  MaintenanceState,
  ProjectCatalog,
  TimeEntry,
} from "../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Cell,
  EmptyState,
  ExternalLink,
  Field,
  FormActions,
  FormGrid,
  formatDate,
  IconButton,
  Input,
  ListSection,
  Modal,
  Notice,
  PageHeader,
  Panel,
  PeriodSwitcher,
  Row,
  Select,
  Stack,
  Stat,
  StatGrid,
  Table,
  Toolbar,
  ToolbarField,
} from "../components/ui";
import {
  deleteTimeEntry,
  fetchTime,
  saveTimeEntry,
  startTimer,
  stopTimer,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { downloadCsv } from "../lib/csv";
import { keys } from "../lib/queries";
import { useAction } from "../lib/use-action";
import { useProjects } from "../lib/use-projects";
import { plainName } from "../org/format";
import { localNow, type ViewProps } from "./shared";

type Member = MaintenanceState["team"][number];

/** The YYYY-MM month `delta` months before or after `month`. */
const shiftMonth = (month: string, delta: number) =>
  addMonthsISO(month, delta).slice(0, 7);

/** Minutes since a running entry started, across midnight if needed. */
function runningMinutes(entry: TimeEntry, now: Date): number {
  const started = new Date(`${entry.date}T${entry.startTime}:00`);
  return Math.max(0, Math.floor((now.getTime() - started.getTime()) / 60_000));
}

function signed(minutes: number | null): string {
  if (minutes === null) return "–";
  return `${minutes > 0 ? "+" : ""}${formatMinutes(minutes)} h`;
}

function balanceTone(
  minutes: number | null,
): "positive" | "negative" | undefined {
  if (!minutes) return undefined;
  return minutes > 0 ? "positive" : "negative";
}

type Booking = Pick<TimeEntry, "projectId" | "taskId">;

const noBooking: Booking = { projectId: null, taskId: null };

/** The project and task of an entry, with its issue link. */
function bookingOf(catalog: ProjectCatalog | undefined, entry: Booking) {
  const project = catalog?.projects.find((item) => item.id === entry.projectId);
  const task = catalog?.tasks.find((item) => item.id === entry.taskId);
  return { project, task };
}

/**
 * Project and task pickers. Archived projects and done tasks are offered only
 * when `keep` (the entry being edited) already uses them.
 */
function BookingSelects({
  catalog,
  value,
  keep = noBooking,
  labelled,
  onChange,
}: {
  catalog: ProjectCatalog;
  value: Booking;
  keep?: Booking;
  /** Show field labels (in forms) instead of placeholders (in the timer bar). */
  labelled: boolean;
  onChange: (value: Booking) => void;
}) {
  const projects = catalog.projects.filter(
    (project) => !project.archived || project.id === keep.projectId,
  );
  const tasks = catalog.tasks.filter(
    (task) =>
      task.projectId === value.projectId &&
      (!task.done || task.id === keep.taskId),
  );
  const projectSelect = (
    <Select
      size={labelled ? "md" : "sm"}
      aria-label={labelled ? undefined : "Project"}
      data-testid={labelled ? "time-entry-project" : "timer-project"}
      value={value.projectId ?? ""}
      onChange={(event) =>
        onChange({ projectId: event.currentTarget.value || null, taskId: null })
      }
    >
      <option value="">{labelled ? "No project" : "Project…"}</option>
      {projects.map((project) => (
        <option key={project.id} value={project.id}>
          {project.name}
          {project.client ? ` · ${project.client}` : ""}
        </option>
      ))}
    </Select>
  );
  const taskSelect = (
    <Select
      size={labelled ? "md" : "sm"}
      aria-label={labelled ? undefined : "Task"}
      data-testid={labelled ? "time-entry-task" : "timer-task"}
      disabled={!value.projectId || !tasks.length}
      value={value.taskId ?? ""}
      onChange={(event) =>
        onChange({ ...value, taskId: event.currentTarget.value || null })
      }
    >
      <option value="">{labelled ? "No task" : "Task…"}</option>
      {tasks.map((task) => (
        <option key={task.id} value={task.id}>
          {task.issue ? `${task.issue.key} · ` : ""}
          {task.name}
        </option>
      ))}
    </Select>
  );
  if (!labelled)
    return (
      <>
        <span className="min-w-[140px] flex-1 basis-36">{projectSelect}</span>
        <span className="min-w-[140px] flex-1 basis-36">{taskSelect}</span>
      </>
    );
  return (
    <>
      <Field label="Project">{projectSelect}</Field>
      <Field label="Task">{taskSelect}</Field>
    </>
  );
}

interface EntryFormValues {
  memberId: string;
  date: string;
  startTime: string;
  endTime: string;
  comment: string;
  booking: Booking;
}

function entryFromForm(
  entry: TimeEntry,
  running: boolean,
  values: EntryFormValues,
): TimeEntry {
  return {
    ...entry,
    memberId: values.memberId,
    date: values.date,
    startTime: values.startTime,
    endTime: running ? null : values.endTime,
    comment: values.comment.trim(),
    ...values.booking,
  };
}

function entryErrors(running: boolean, values: EntryFormValues) {
  const { date, startTime, endTime } = values;
  return {
    date: date ? undefined : "The date is required.",
    startTime: startTime ? undefined : "The start time is required.",
    endTime: running
      ? undefined
      : !endTime
        ? "The end time is required."
        : startTime && endTime <= startTime
          ? "The end time must be after the start time."
          : undefined,
  };
}

function EntryEditor({
  entry,
  members,
  catalog,
  canChooseMember,
  saving,
  onCancel,
  onSave,
}: {
  entry: TimeEntry;
  members: Member[];
  catalog: ProjectCatalog | undefined;
  canChooseMember: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (entry: TimeEntry, onError: (message: string) => void) => void;
}) {
  const running = entry.endTime === null && entry.startTime !== "";
  // A new entry gets its ID here, so the schema check sees a complete entry.
  const [id] = useState(() => entry.id || `time-${crypto.randomUUID()}`);
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: {
      memberId: entry.memberId,
      date: entry.date,
      startTime: entry.startTime,
      endTime: entry.endTime ?? "",
      comment: entry.comment,
      booking: { projectId: entry.projectId, taskId: entry.taskId },
    } as EntryFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.entry,
        (values: EntryFormValues) =>
          entryFromForm({ ...entry, id }, running, values),
        {
          fields: { projectId: "booking", taskId: "booking" },
          check: (values) => entryErrors(running, values),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(entryFromForm({ ...entry, id }, running, value), setError);
    },
  });
  return (
    <Modal
      title={entry.startTime ? "Edit time" : "Add time"}
      testId={entry.startTime ? "time-edit-dialog" : "time-add-dialog"}
      eyebrow="Time tracking"
      description={
        running
          ? "The timer is still running; stop it to set the end time."
          : "Record a block of working time. Split the day into several entries around breaks."
      }
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={2}>
          {canChooseMember && (
            <form.AppField name="memberId">
              {(field) => (
                <field.SelectField
                  label="Person"
                  wide
                  testId="time-entry-person"
                >
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </field.SelectField>
              )}
            </form.AppField>
          )}
          <form.AppField name="date">
            {(field) => (
              <field.TextField
                label="Date"
                type="date"
                wide
                testId="time-entry-date"
              />
            )}
          </form.AppField>
          <form.AppField name="startTime">
            {(field) => (
              <field.TextField
                label="Start"
                type="time"
                testId="time-entry-start"
              />
            )}
          </form.AppField>
          {!running && (
            <form.AppField name="endTime">
              {(field) => (
                <field.TextField
                  label="End"
                  type="time"
                  testId="time-entry-end"
                />
              )}
            </form.AppField>
          )}
          {catalog && catalog.projects.length > 0 && (
            <form.Field name="booking">
              {(field) => (
                <BookingSelects
                  catalog={catalog}
                  value={field.state.value}
                  keep={entry}
                  labelled
                  onChange={(value) => field.handleChange(value)}
                />
              )}
            </form.Field>
          )}
          <form.AppField name="comment">
            {(field) => (
              <field.TextareaField
                label="What was done (optional)"
                wide
                rows={3}
                testId="time-entry-comment"
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} testId="time-entry-error" />
            <FormActions>
              <Button data-testid="time-entry-cancel" onClick={onCancel}>
                Cancel
              </Button>
              <form.SubmitButton disabled={saving} testId="time-entry-save">
                Save time
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

function stopErrors(running: TimeEntry, { date, time }: TimerStop) {
  const now = localNow();
  return {
    date: !date
      ? "The end date is required."
      : date < running.date
        ? "The end date cannot be before the timer started."
        : date > addDaysISO(running.date, 1)
          ? "The end date can be at most one day after the start."
          : undefined,
    time: !time
      ? "The end time is required."
      : `${date}T${time}` > `${now.date}T${now.time}`
        ? "The end time cannot be in the future."
        : undefined,
  };
}

/** Sets when a long-running timer ended. */
function TimerEndEditor({
  running,
  initial,
  saving,
  onCancel,
  onSave,
}: {
  running: TimeEntry;
  initial: TimerStop;
  saving: boolean;
  onCancel: () => void;
  onSave: (stop: TimerStop, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: initial,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.stop,
        (values: TimerStop) => values,
        { check: (values) => stopErrors(running, values) },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(value, setError);
    },
  });
  const discards = useStore(
    form.store,
    ({ values }) =>
      values.date === running.date && values.time === running.startTime,
  );
  return (
    <Modal
      title="Review timer end"
      testId="timer-review-dialog"
      eyebrow="Time tracking"
      description="Choose when you finished. Overnight work is split at midnight. For longer periods, save this shift and add other days separately."
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="date">
            {(field) => (
              <field.TextField
                label="End date"
                type="date"
                testId="timer-review-date"
              />
            )}
          </form.AppField>
          <form.AppField name="time">
            {(field) => (
              <field.TextField
                label="End time"
                type="time"
                testId="timer-review-time"
              />
            )}
          </form.AppField>
        </FormGrid>
        {discards && (
          <Notice>Stopping at the start time discards this entry.</Notice>
        )}
        <form.AppForm>
          <form.FormErrors error={error} />
          <FormActions>
            <Button data-testid="timer-review-cancel" onClick={onCancel}>
              Cancel
            </Button>
            <form.SubmitButton disabled={saving} testId="timer-review-save">
              Save end time
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </form>
    </Modal>
  );
}

interface TimerStartValues {
  comment: string;
  booking: Booking;
}

function timerStartFromForm(values: TimerStartValues): TimerStart {
  return { ...localNow(), comment: values.comment.trim(), ...values.booking };
}

/** The comment and booking a new timer starts with. */
function TimerStartForm({
  catalog,
  busy,
  onStart,
}: {
  catalog: ProjectCatalog | undefined;
  busy: boolean;
  onStart: (input: TimerStart) => Promise<boolean>;
}) {
  const form = useAppForm({
    defaultValues: { comment: "", booking: noBooking } as TimerStartValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.start,
        timerStartFromForm,
        // The bar has no room under the field; show it on the form's line.
        { fields: { comment: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      if (await onStart(timerStartFromForm(value))) form.reset();
    },
  });
  return (
    <form
      className="flex flex-1 flex-wrap items-center justify-end gap-2"
      noValidate
      onSubmit={submitForm(form)}
    >
      <form.Field name="comment">
        {(field) => (
          <Input
            name="comment"
            value={field.state.value}
            onChange={(event) => field.handleChange(event.currentTarget.value)}
            onBlur={field.handleBlur}
            aria-label="What are you working on? (optional)"
            placeholder="What are you working on? (optional)"
            data-testid="timer-comment"
            className="min-w-[220px] flex-1 basis-56"
          />
        )}
      </form.Field>
      {catalog?.projects.length ? (
        <form.Field name="booking">
          {(field) => (
            <BookingSelects
              catalog={catalog}
              value={field.state.value}
              labelled={false}
              onChange={(value) => field.handleChange(value)}
            />
          )}
        </form.Field>
      ) : null}
      <form.AppForm>
        <form.SubmitButton icon="timer" disabled={busy} testId="timer-start">
          Start timer
        </form.SubmitButton>
        <form.FormErrors />
      </form.AppForm>
    </form>
  );
}

/** "Project · Task" with a link to the task's issue. */
function BookingLine({
  catalog,
  entry,
}: {
  catalog: ProjectCatalog | undefined;
  entry: Booking;
}) {
  const { project, task } = bookingOf(catalog, entry);
  if (!project) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <Badge tone="blue">{project.name}</Badge>
      {task && <span className="text-slate-700">{task.name}</span>}
      {task?.issue && (
        <ExternalLink
          href={task.issue.url}
          label={`Open ${task.issue.key} in ${providerLabels[task.issue.provider]}`}
          testId="booking-issue"
        >
          {task.issue.key}
        </ExternalLink>
      )}
    </span>
  );
}

/** Finished time of the month by project and task. */
function ProjectSummary({
  catalog,
  entries,
}: {
  catalog: ProjectCatalog | undefined;
  entries: TimeEntry[];
}) {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.endTime) continue;
    const key = `${entry.projectId ?? ""}|${entry.taskId ?? ""}`;
    totals.set(key, (totals.get(key) ?? 0) + entryMinutes(entry));
  }
  const rows = [...totals]
    .map(([key, minutes]) => {
      const [projectId, taskId] = key.split("|");
      const { project, task } = bookingOf(catalog, {
        projectId: projectId || null,
        taskId: taskId || null,
      });
      return { key, project, task, minutes };
    })
    .sort(
      (left, right) =>
        (left.project?.name ?? "\uffff").localeCompare(
          right.project?.name ?? "\uffff",
        ) || right.minutes - left.minutes,
    );
  return (
    <Panel
      title="By project"
      subtitle="Finished time this month, per project and task."
      testId="time-by-project"
    >
      <Table minWidth={420} headers={["Project", "Task", "Issue", "Hours"]}>
        {rows.map((row) => (
          <Row
            key={row.key}
            // Keyed by names, e.g. "Pump station/Replace seals"; "" if none.
            testId={`time-by-project-${row.project?.name ?? ""}/${row.task?.name ?? ""}`}
          >
            <Cell strong>{row.project?.name ?? "No project"}</Cell>
            <Cell tone="muted">{row.task?.name ?? "–"}</Cell>
            <Cell>
              {row.task?.issue ? (
                <ExternalLink href={row.task.issue.url}>
                  {row.task.issue.key}
                </ExternalLink>
              ) : (
                "–"
              )}
            </Cell>
            <Cell>{formatMinutes(row.minutes)} h</Cell>
          </Row>
        ))}
      </Table>
    </Panel>
  );
}

const route = getRouteApi("/o/$slug/time");

export function TimeView({ org, viewer, state, notify }: ViewProps) {
  // The timer records the browser's local date, so "today" must match it.
  const today = localNow().date;
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const month = search.month ?? today.slice(0, 7);
  // Only administrators can look at someone else's time.
  const memberId = viewer.isAdmin
    ? (search.member ?? viewer.teamMemberId)
    : viewer.teamMemberId;
  // Moving to another month adds a history entry, so Back returns to the
  // previous month; choosing a person replaces the current entry.
  const setSearch = (patch: Partial<typeof search>, replace: boolean) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace });
  const setMonth = (value: string) =>
    setSearch(
      { month: value === today.slice(0, 7) ? undefined : value },
      false,
    );
  const setMemberId = (value: string) =>
    setSearch(
      { member: value === viewer.teamMemberId ? undefined : value },
      true,
    );
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  const [stopAt, setStopAt] = useState<{ date: string; time: string } | null>(
    null,
  );
  // Without the projects feature, time isn't booked to projects.
  const catalog = useProjects(org, viewer.features.includes("projects")).data;
  const hasProjects = Boolean(catalog?.projects.length);
  const [now, setNow] = useState(() => new Date());
  const year = month.slice(0, 4);
  const query = useQuery({
    queryKey: [...keys.time(org), month, today, state.revision],
    queryFn: () =>
      fetchTime(org, {
        from: `${month}-01`,
        to: lastDayOfMonthISO(month),
        month,
        today,
      }),
    staleTime: 30_000,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const entries = query.data?.entries ?? [];
  const running = query.data?.running ?? null;
  const members = state.team.filter(
    (member) =>
      member.active || entries.some((entry) => entry.memberId === member.id),
  );
  const member = state.team.find((candidate) => candidate.id === memberId);

  const action = useAction(notify, [keys.time(org), keys.projects(org)]);
  const busy = action.busy;
  /** A notice from the server (e.g. about a stopped timer) replaces `message`. */
  const act = (
    run: () => Promise<unknown>,
    message: string | null,
    onError?: (message: string) => void,
  ) =>
    action.act(
      run,
      (result) =>
        (result && typeof result === "object" && "notice" in result
          ? (result.notice as string | null)
          : null) ?? message,
      onError,
    );

  const todayWorked =
    (query.data?.todayWorked ?? 0) +
    (running ? runningMinutes(running, now) : 0);
  const todayTarget =
    query.data?.targets?.[viewer.teamMemberId]?.[today] ?? null;

  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonthISO(month);
  const shown = entries
    .filter(
      (entry) =>
        entry.memberId === memberId &&
        entry.date >= monthStart &&
        entry.date <= monthEnd,
    )
    .sort(
      (left, right) =>
        right.date.localeCompare(left.date) ||
        left.startTime.localeCompare(right.startTime),
    );
  const days = [...new Set(shown.map((entry) => entry.date))];
  const balances = member ? query.data?.balances?.[member.id] : null;
  const teamRows = members.flatMap((candidate) => {
    const row = query.data?.balances?.[candidate.id];
    return row ? [{ candidate, row }] : [];
  });

  return (
    <>
      <PageHeader
        eyebrow="Records · Time"
        title="Time tracking"
        actions={
          <Button
            disabled={!query.isSuccess || shown.length === 0}
            title={
              shown.length === 0
                ? "No time recorded for this person in this month"
                : undefined
            }
            onClick={() =>
              downloadCsv(`time-${month}-${memberId}.csv`, [
                [
                  "Member",
                  "Date",
                  "Start",
                  "End",
                  "Minutes",
                  "Comment",
                  "Project",
                  "Client",
                  "Task",
                  "Issue",
                ],
                ...shown.map((entry) => {
                  const { project, task } = bookingOf(catalog, entry);
                  return [
                    member?.name ?? memberId,
                    entry.date,
                    entry.startTime,
                    entry.endTime ?? "Running",
                    entryMinutes(entry),
                    entry.comment,
                    project?.name ?? "",
                    project?.client ?? "",
                    task?.name ?? "",
                    task?.issue?.url ?? "",
                  ];
                }),
                [
                  member?.name ?? memberId,
                  "Total completed minutes",
                  "",
                  "",
                  shown.reduce((sum, entry) => sum + entryMinutes(entry), 0),
                  "Running entries excluded from totals",
                  "",
                  "",
                  "",
                  "",
                ],
              ])
            }
          >
            Export CSV
          </Button>
        }
        subtitle="Start and stop the timer as you work, or add and correct time by hand. Overtime is measured against the weekly hours in each person's contract."
      />
      {running &&
        (running.date !== today || runningMinutes(running, now) >= 12 * 60) && (
          <Notice>
            This timer has been running for a long time. Review when you
            finished before stopping it.
          </Notice>
        )}
      {stopAt && running && (
        <TimerEndEditor
          running={running}
          initial={stopAt}
          saving={busy}
          onCancel={() => setStopAt(null)}
          onSave={(stop, onError) =>
            void act(
              () => stopTimer(org, stop),
              "Timer stopped.",
              onError,
            ).then((saved) => saved && setStopAt(null))
          }
        />
      )}
      <Stack>
        <Panel
          title="Timer"
          subtitle={`Today, ${formatDate(today, { weekday: "long", month: "long", day: "numeric" })}`}
        >
          <div className="flex flex-wrap items-center gap-4">
            <section
              aria-label="Today"
              data-testid="time-today"
              className="min-w-[180px]"
            >
              <div className="font-mono text-3xl font-bold tracking-tight text-slate-800">
                {formatMinutes(todayWorked)} h
              </div>
              <div className="mt-1 text-xs text-stone-500">
                {todayTarget === null
                  ? "No contract hours set"
                  : `of ${formatMinutes(todayTarget)} h expected today`}
              </div>
            </section>
            {running ? (
              <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
                <span
                  role="status"
                  aria-label="Timer running"
                  data-testid="timer-running"
                >
                  <Badge tone="green">
                    <span className="mr-1.5 h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
                    Running since {running.startTime}
                    {running.date !== today &&
                      ` on ${formatDate(running.date)}`}{" "}
                    · {formatMinutes(runningMinutes(running, now))} h
                  </Badge>
                </span>
                {running.projectId && (
                  <BookingLine catalog={catalog} entry={running} />
                )}
                <Button onClick={() => setEditing(running)}>Edit</Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  data-testid="timer-stop"
                  onClick={() =>
                    running.date !== today ||
                    runningMinutes(running, now) >= 12 * 60
                      ? setStopAt({
                          date: running.date,
                          time: running.startTime,
                        })
                      : void act(
                          () => stopTimer(org, localNow()),
                          "Timer stopped.",
                        )
                  }
                >
                  Stop timer
                </Button>
              </div>
            ) : (
              <TimerStartForm
                catalog={catalog}
                busy={busy}
                onStart={(input) =>
                  act(() => startTimer(org, input), "Timer started.")
                }
              />
            )}
          </div>
        </Panel>

        {/* Month and person apply to the overview and the entries below. */}
        <Toolbar
          inStack
          end={
            <>
              <ToolbarField label="Month">
                <Input
                  size="sm"
                  type="month"
                  aria-label="Month"
                  value={month}
                  onChange={(event) =>
                    event.currentTarget.value &&
                    setMonth(event.currentTarget.value)
                  }
                />
              </ToolbarField>
              {viewer.isAdmin && (
                <ToolbarField label="Person">
                  <Select
                    size="sm"
                    aria-label="Person"
                    data-testid="time-person"
                    value={memberId}
                    onChange={(event) => setMemberId(event.currentTarget.value)}
                  >
                    {members.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                  </Select>
                </ToolbarField>
              )}
            </>
          }
        >
          <PeriodSwitcher
            label={formatDate(monthStart, { month: "long", year: "numeric" })}
            onPrevious={() => setMonth(shiftMonth(month, -1))}
            onNext={() => setMonth(shiftMonth(month, 1))}
          />
          <Button
            size="sm"
            disabled={month === today.slice(0, 7)}
            onClick={() => setMonth(today.slice(0, 7))}
          >
            This month
          </Button>
        </Toolbar>

        <Panel
          title="Overview"
          subtitle="Balances run from the first tracked day of the year through yesterday. Absences count as worked for the share of the day they cover."
        >
          {balances && member && (
            <>
              <StatGrid columns={4}>
                <Stat
                  icon="timer"
                  tone="green"
                  label="Worked this month"
                  value={`${formatMinutes(balances.monthWorked)} h`}
                />
                <Stat
                  icon="calendar"
                  tone="blue"
                  label="Expected to date"
                  value={
                    balances.monthTarget === null
                      ? "–"
                      : `${formatMinutes(balances.monthTarget)} h`
                  }
                />
                <Stat
                  icon="clock"
                  tone="amber"
                  label="Month balance"
                  value={signed(balances.monthBalance)}
                  valueTone={balanceTone(balances.monthBalance)}
                />
                <Stat
                  icon="repeat"
                  label={`Overtime ${year}`}
                  value={signed(balances.yearBalance)}
                  valueTone={balanceTone(balances.yearBalance)}
                />
              </StatGrid>
              {member.weeklyHours === null && (
                <Notice tone="warning" testId="time-no-weekly-hours">
                  {member.name} has no weekly hours yet. Set the contract hours
                  on their member page to calculate overtime.
                </Notice>
              )}
            </>
          )}
          {viewer.isAdmin && teamRows.length === 0 && (
            <div className="mt-5">
              <EmptyState>
                Nobody has tracked time or contract hours in{" "}
                {formatDate(monthStart, { month: "long", year: "numeric" })}{" "}
                yet.
              </EmptyState>
            </div>
          )}
          {viewer.isAdmin && teamRows.length > 0 && (
            <div className="mt-5">
              <Table
                minWidth={560}
                testId="time-team"
                caption={`Team · ${formatDate(monthStart, { month: "long", year: "numeric" })}`}
                headers={[
                  "Person",
                  "Contract",
                  "Worked",
                  "Expected",
                  "Month",
                  `Overtime ${year}`,
                ]}
              >
                {teamRows.map(({ candidate, row }) => {
                  return (
                    <Row
                      key={candidate.id}
                      testId={`time-team-${candidate.id}`}
                    >
                      <Cell strong>{candidate.name}</Cell>
                      <Cell tone="muted">
                        {candidate.weeklyHours === null
                          ? "–"
                          : `${candidate.weeklyHours} h/week`}
                      </Cell>
                      <Cell>{formatMinutes(row.monthWorked)} h</Cell>
                      <Cell>
                        {row.monthTarget === null
                          ? "–"
                          : `${formatMinutes(row.monthTarget)} h`}
                      </Cell>
                      <Cell strong tone={balanceTone(row.monthBalance)}>
                        {signed(row.monthBalance)}
                      </Cell>
                      <Cell strong tone={balanceTone(row.yearBalance)}>
                        {signed(row.yearBalance)}
                      </Cell>
                    </Row>
                  );
                })}
              </Table>
            </div>
          )}
        </Panel>

        {hasProjects && shown.some((entry) => entry.projectId) && (
          <ProjectSummary catalog={catalog} entries={shown} />
        )}

        <Panel
          title={`Entries · ${member?.name ?? ""}`}
          subtitle={formatDate(monthStart, { month: "long", year: "numeric" })}
          actions={
            <Button
              variant="primary"
              icon="plus"
              data-testid="time-add"
              onClick={() =>
                setEditing({
                  id: "",
                  memberId,
                  date: month === today.slice(0, 7) ? today : monthStart,
                  startTime: "",
                  endTime: "",
                  comment: "",
                  projectId: null,
                  taskId: null,
                })
              }
            >
              Add time
            </Button>
          }
        >
          {query.isLoading ? (
            <EmptyState>Loading time entries…</EmptyState>
          ) : days.length ? (
            <Stack>
              {days.map((date) => {
                const dayEntries = shown.filter((entry) => entry.date === date);
                const worked = dayEntries.reduce(
                  (total, entry) => total + entryMinutes(entry),
                  0,
                );
                const target = member
                  ? (query.data?.targets?.[member.id]?.[date] ?? null)
                  : null;
                return (
                  <ListSection
                    key={date}
                    title={`${formatDate(date, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })} · ${formatMinutes(worked)} h${target !== null ? ` of ${formatMinutes(target)} h` : ""}`}
                    label={formatDate(date, {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                    })}
                  >
                    {dayEntries.map((entry) => (
                      <Card
                        as="article"
                        padding="sm"
                        key={entry.id}
                        aria-label={`${entry.date} ${entry.startTime}–${entry.endTime ?? "running"}`}
                        // Keyed by date and start: a person's entries don't overlap.
                        testId={`time-entry-${entry.date}-${entry.startTime}`}
                      >
                        <CardHeader
                          title={
                            <span className="text-xs">
                              {entry.startTime}–{entry.endTime ?? "running"}
                            </span>
                          }
                          badges={
                            <span className="text-xs font-normal text-stone-500">
                              {entry.endTime
                                ? `${formatMinutes(entryMinutes(entry))} h`
                                : "Timer running"}
                            </span>
                          }
                          actions={
                            <>
                              {!running &&
                                entry.endTime !== null &&
                                entry.memberId === viewer.teamMemberId && (
                                  <IconButton
                                    icon="timer"
                                    label="Continue timer"
                                    onClick={() =>
                                      void act(
                                        () =>
                                          startTimer(org, {
                                            ...localNow(),
                                            comment: entry.comment,
                                            projectId: entry.projectId,
                                            taskId: entry.taskId,
                                          }),
                                        "Timer started.",
                                      )
                                    }
                                  />
                                )}
                              <IconButton
                                icon="edit"
                                label="Edit time"
                                testId="time-entry-edit"
                                onClick={() => setEditing(entry)}
                              />
                              <IconButton
                                icon="trash"
                                label="Remove time"
                                testId="time-entry-remove"
                                danger
                                onClick={() => {
                                  if (
                                    !window.confirm("Remove this time entry?")
                                  )
                                    return;
                                  void act(
                                    () => deleteTimeEntry(org, entry.id),
                                    "Time entry removed.",
                                  );
                                }}
                              />
                            </>
                          }
                        >
                          {entry.projectId && (
                            <BookingLine catalog={catalog} entry={entry} />
                          )}
                          {entry.worklog &&
                            (entry.worklog.logged ? (
                              <span>
                                <Badge tone="green">
                                  Logged in Jira · {entry.worklog.issueKey}
                                </Badge>
                              </span>
                            ) : (
                              <span className="text-[11px] text-red-700">
                                <Badge tone="red">Not logged in Jira</Badge>{" "}
                                {entry.worklog.error ??
                                  "Waiting for the next sync."}
                              </span>
                            ))}
                          {entry.comment && (
                            <span className="whitespace-pre-line text-[11px]">
                              {entry.comment}
                            </span>
                          )}
                        </CardHeader>
                      </Card>
                    ))}
                  </ListSection>
                );
              })}
            </Stack>
          ) : (
            <EmptyState>
              No time recorded for {plainName(state, memberId)} in this month.
            </EmptyState>
          )}
        </Panel>
      </Stack>
      {editing && (
        <EntryEditor
          key={editing.id || "new"}
          entry={editing}
          members={members}
          catalog={catalog}
          canChooseMember={viewer.isAdmin && !editing.id}
          saving={busy}
          onCancel={() => setEditing(null)}
          onSave={(entry, onError) => {
            const isNew = !editing.id;
            void act(
              () => saveTimeEntry(org, entry, isNew),
              isNew ? "Time added." : "Time updated.",
              onError,
            ).then((saved) => saved && setEditing(null));
          }}
        />
      )}
    </>
  );
}
