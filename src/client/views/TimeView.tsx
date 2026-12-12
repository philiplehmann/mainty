import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { addDaysISO } from "../../shared/dates";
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
  FormError,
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
  Textarea,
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
import { downloadCsv } from "../lib/csv";
import { useProjects } from "../lib/use-projects";
import { providerLabels } from "../org/format";
import { errorMessage, localNow, nameOf, type ViewProps } from "./shared";

type Member = MaintenanceState["team"][number];

/** The YYYY-MM month `delta` months before or after `month`. */
function shiftMonth(month: string, delta: number): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + delta, 1))
    .toISOString()
    .slice(0, 7);
}

function lastDayOfMonth(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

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
  const [booking, setBooking] = useState<Booking>({
    projectId: entry.projectId,
    taskId: entry.taskId,
  });
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const startTime = String(data.get("startTime"));
    const endTime = running ? null : String(data.get("endTime"));
    if (endTime !== null && endTime <= startTime) {
      setError("The end time must be after the start time.");
      return;
    }
    onSave(
      {
        ...entry,
        memberId: String(data.get("memberId") ?? entry.memberId),
        date: String(data.get("date")),
        startTime,
        endTime,
        comment: String(data.get("comment") ?? "").trim(),
        ...booking,
      },
      setError,
    );
  }
  return (
    <Modal
      title={entry.startTime ? "Edit time" : "Add time"}
      eyebrow="Time tracking"
      description={
        running
          ? "The timer is still running; stop it to set the end time."
          : "Record a block of working time. Split the day into several entries around breaks."
      }
      onClose={onCancel}
    >
      <form onSubmit={submit}>
        <FormGrid columns={2}>
          {canChooseMember && (
            <Field label="Person" wide>
              <Select name="memberId" defaultValue={entry.memberId}>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Date" wide>
            <Input name="date" type="date" required defaultValue={entry.date} />
          </Field>
          <Field label="Start">
            <Input
              name="startTime"
              type="time"
              required
              defaultValue={entry.startTime}
            />
          </Field>
          {!running && (
            <Field label="End">
              <Input
                name="endTime"
                type="time"
                required
                defaultValue={entry.endTime ?? ""}
              />
            </Field>
          )}
          {catalog && catalog.projects.length > 0 && (
            <BookingSelects
              catalog={catalog}
              value={booking}
              keep={entry}
              labelled
              onChange={setBooking}
            />
          )}
          <Field label="What was done (optional)" wide>
            <Textarea
              name="comment"
              maxLength={500}
              rows={3}
              defaultValue={entry.comment}
            />
          </Field>
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save time
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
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
    >
      <Table minWidth={420} headers={["Project", "Task", "Issue", "Hours"]}>
        {rows.map((row) => (
          <Row key={row.key}>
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
  const queryClient = useQueryClient();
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
  const [busy, setBusy] = useState(false);
  const [stopError, setStopError] = useState("");
  const [comment, setComment] = useState("");
  const [booking, setBooking] = useState<Booking>(noBooking);
  // Without the projects feature, time isn't booked to projects.
  const catalog = useProjects(org, viewer.features.includes("projects")).data;
  const hasProjects = Boolean(catalog?.projects.length);
  const [now, setNow] = useState(() => new Date());
  const year = month.slice(0, 4);
  const query = useQuery({
    queryKey: ["time", org, month, today, state.revision],
    queryFn: () =>
      fetchTime(org, {
        from: `${month}-01`,
        to: lastDayOfMonth(month),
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

  async function act(
    action: () => Promise<unknown>,
    message: string | null,
    onError?: (message: string) => void,
  ) {
    setBusy(true);
    try {
      const result = await action();
      const notice =
        result && typeof result === "object" && "notice" in result
          ? (result.notice as string | null)
          : null;
      if (notice || message) notify(notice ?? message ?? "");
      await queryClient.invalidateQueries({ queryKey: ["time", org] });
      await queryClient.invalidateQueries({ queryKey: ["projects", org] });
      return true;
    } catch (error) {
      if (onError) onError(errorMessage(error));
      else notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const todayWorked =
    (query.data?.todayWorked ?? 0) +
    (running ? runningMinutes(running, now) : 0);
  const todayTarget =
    query.data?.targets?.[viewer.teamMemberId]?.[today] ?? null;

  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonth(month);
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
        <Modal
          title="Review timer end"
          eyebrow="Time tracking"
          description="Choose when you finished. Overnight work is split at midnight. For longer periods, save this shift and add other days separately."
          onClose={() => setStopAt(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setStopError("");
              if (
                `${stopAt.date}T${stopAt.time}` >
                `${localNow().date}T${localNow().time}`
              ) {
                setStopError("The end time cannot be in the future.");
                return;
              }
              void act(
                () => stopTimer(org, stopAt),
                "Timer stopped.",
                setStopError,
              ).then((saved) => {
                if (saved) setStopAt(null);
              });
            }}
          >
            <FormGrid>
              <Field label="End date">
                <Input
                  type="date"
                  required
                  min={running.date}
                  max={[addDaysISO(running.date, 1), today].sort()[0]}
                  value={stopAt.date}
                  onChange={(event) =>
                    setStopAt({ ...stopAt, date: event.currentTarget.value })
                  }
                />
              </Field>
              <Field label="End time">
                <Input
                  type="time"
                  required
                  value={stopAt.time}
                  onChange={(event) =>
                    setStopAt({ ...stopAt, time: event.currentTarget.value })
                  }
                />
              </Field>
            </FormGrid>
            {stopAt.date === running.date &&
              stopAt.time === running.startTime && (
                <Notice>Stopping at the start time discards this entry.</Notice>
              )}
            {stopError && <FormError>{stopError}</FormError>}
            <FormActions>
              <Button onClick={() => setStopAt(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                Save end time
              </Button>
            </FormActions>
          </form>
        </Modal>
      )}
      <Stack>
        <Panel
          title="Timer"
          subtitle={`Today, ${formatDate(today, { weekday: "long", month: "long", day: "numeric" })}`}
        >
          <div className="flex flex-wrap items-center gap-4">
            <section aria-label="Today" className="min-w-[180px]">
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
                <span role="status" aria-label="Timer running">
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
              <form
                className="flex flex-1 flex-wrap items-center justify-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void act(
                    () =>
                      startTimer(org, {
                        ...localNow(),
                        comment: comment.trim(),
                        ...booking,
                      }),
                    "Timer started.",
                  ).then((started) => {
                    if (!started) return;
                    setComment("");
                    setBooking(noBooking);
                  });
                }}
              >
                <Input
                  value={comment}
                  onChange={(event) => setComment(event.currentTarget.value)}
                  maxLength={500}
                  aria-label="What are you working on? (optional)"
                  placeholder="What are you working on? (optional)"
                  className="min-w-[220px] flex-1 basis-56"
                />
                {catalog && hasProjects && (
                  <BookingSelects
                    catalog={catalog}
                    value={booking}
                    labelled={false}
                    onChange={setBooking}
                  />
                )}
                <Button
                  variant="primary"
                  icon="timer"
                  type="submit"
                  disabled={busy}
                >
                  Start timer
                </Button>
              </form>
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
                <Notice tone="warning">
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
                    <Row key={candidate.id}>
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
                                onClick={() => setEditing(entry)}
                              />
                              <IconButton
                                icon="trash"
                                label="Remove time"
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
              No time recorded for {nameOf(state, memberId)} in this month.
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
            const isNew = !entry.id;
            void act(
              () =>
                saveTimeEntry(
                  org,
                  { ...entry, id: entry.id || `time-${crypto.randomUUID()}` },
                  isNew,
                ),
              isNew ? "Time added." : "Time updated.",
              onError,
            ).then((saved) => saved && setEditing(null));
          }}
        />
      )}
    </>
  );
}
