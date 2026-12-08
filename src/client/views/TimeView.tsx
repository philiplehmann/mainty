import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { addDaysISO } from "../../shared/dates";
import {
  entryMinutes,
  formatMinutes,
  summarizeTime,
  targetMinutes,
} from "../../shared/timesheet";
import type { MaintenanceState, TimeEntry } from "../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Cell,
  EmptyState,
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
  Row,
  Select,
  Stack,
  Stat,
  StatGrid,
  Table,
  Textarea,
} from "../components/ui";
import {
  deleteTimeEntry,
  fetchTime,
  saveTimeEntry,
  startTimer,
  stopTimer,
} from "../lib/api";
import { downloadCsv } from "../lib/csv";
import { errorMessage, localNow, nameOf, type ViewProps } from "./shared";

type Member = MaintenanceState["team"][number];

function lastDayOfMonth(month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

/** Minutes since a running entry started, across midnight if needed. */
function runningMinutes(entry: TimeEntry, now: Date): number {
  const started = new Date(`${entry.date}T${entry.startTime}:00`);
  return Math.max(0, Math.floor((now.getTime() - started.getTime()) / 60_000));
}

interface Balances {
  monthWorked: number;
  monthTarget: number | null;
  monthBalance: number | null;
  yearBalance: number | null;
  trackingSince: string | null;
}

/**
 * Balances count from the first tracked day of the year through yesterday, so
 * days before someone started tracking and today's unfinished work don't count.
 */
function balancesFor(
  member: Member,
  state: MaintenanceState,
  entries: TimeEntry[],
  month: string,
  today: string,
): Balances {
  const own = entries.filter((entry) => entry.memberId === member.id);
  const year = month.slice(0, 4);
  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonth(month);
  const monthWorked = own
    .filter((entry) => entry.date >= monthStart && entry.date <= monthEnd)
    .reduce((total, entry) => total + entryMinutes(entry), 0);
  const trackingSince = own.length
    ? own.map((entry) => entry.date).sort()[0]
    : null;
  const yesterday = addDaysISO(today, -1);
  if (!trackingSince)
    return {
      monthWorked,
      monthTarget: null,
      monthBalance: null,
      yearBalance: null,
      trackingSince,
    };
  const clip = (from: string, to: string) => {
    const start = from > trackingSince ? from : trackingSince;
    const end = to < yesterday ? to : yesterday;
    return summarizeTime(member, state.absences, entries, start, end);
  };
  const monthSummary = clip(monthStart, monthEnd);
  const yearSummary = clip(`${year}-01-01`, `${year}-12-31`);
  return {
    monthWorked,
    monthTarget: monthSummary.targetMinutes,
    monthBalance: monthSummary.balanceMinutes,
    yearBalance: yearSummary.balanceMinutes,
    trackingSince,
  };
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

function EntryEditor({
  entry,
  members,
  canChooseMember,
  saving,
  onCancel,
  onSave,
}: {
  entry: TimeEntry;
  members: Member[];
  canChooseMember: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (entry: TimeEntry) => void;
}) {
  const running = entry.endTime === null && entry.startTime !== "";
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({
      ...entry,
      memberId: String(data.get("memberId") ?? entry.memberId),
      date: String(data.get("date")),
      startTime: String(data.get("startTime")),
      endTime: running ? null : String(data.get("endTime")),
      comment: String(data.get("comment") ?? "").trim(),
    });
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
          <Field label="What was done (optional)" wide>
            <Textarea
              name="comment"
              maxLength={500}
              rows={3}
              defaultValue={entry.comment}
            />
          </Field>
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
  const setSearch = (patch: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const setMonth = (value: string) =>
    setSearch({ month: value === today.slice(0, 7) ? undefined : value });
  const setMemberId = (value: string) =>
    setSearch({ member: value === viewer.teamMemberId ? undefined : value });
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  const [stopAt, setStopAt] = useState<{ date: string; time: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [now, setNow] = useState(() => new Date());
  const year = month.slice(0, 4);
  const query = useQuery({
    queryKey: ["time", org, year],
    queryFn: () =>
      fetchTime(org, { from: `${year}-01-01`, to: `${year}-12-31` }),
    refetchInterval: 60_000,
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
  const self = state.team.find(
    (candidate) => candidate.id === viewer.teamMemberId,
  );

  async function act(action: () => Promise<unknown>, message: string | null) {
    setBusy(true);
    try {
      const result = await action();
      const notice =
        result && typeof result === "object" && "notice" in result
          ? (result.notice as string | null)
          : null;
      if (notice || message) notify(notice ?? message ?? "");
      await queryClient.invalidateQueries({ queryKey: ["time", org] });
      return true;
    } catch (error) {
      notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const todayEntries = entries.filter(
    (entry) => entry.memberId === viewer.teamMemberId && entry.date === today,
  );
  const todayWorked =
    todayEntries.reduce((total, entry) => total + entryMinutes(entry), 0) +
    (running ? runningMinutes(running, now) : 0);
  const todayTarget = self ? targetMinutes(self, state.absences, today) : null;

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
  const balances = member
    ? balancesFor(member, state, entries, month, today)
    : null;

  return (
    <>
      <PageHeader
        eyebrow="Records · Time"
        title="Time tracking"
        actions={
          <Button
            disabled={!query.isSuccess || shown.length === 0}
            onClick={() =>
              downloadCsv(`time-${month}-${memberId}.csv`, [
                ["Member", "Date", "Start", "End", "Minutes", "Comment"],
                ...shown.map((entry) => [
                  member?.name ?? memberId,
                  entry.date,
                  entry.startTime,
                  entry.endTime ?? "Running",
                  entryMinutes(entry),
                  entry.comment,
                ]),
                [
                  member?.name ?? memberId,
                  "Total completed minutes",
                  "",
                  "",
                  shown.reduce((sum, entry) => sum + entryMinutes(entry), 0),
                  "Running entries excluded from totals",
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
              if (
                `${stopAt.date}T${stopAt.time}` >
                `${localNow().date}T${localNow().time}`
              ) {
                notify("The end time cannot be in the future.", true);
                return;
              }
              void act(() => stopTimer(org, stopAt), "Timer stopped.").then(
                (saved) => {
                  if (saved) setStopAt(null);
                },
              );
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
                      }),
                    "Timer started.",
                  ).then((started) => started && setComment(""));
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

        <Panel
          title="Overview"
          subtitle="Balances run from the first tracked day of the year through yesterday. Absences count as worked for the share of the day they cover."
        >
          <div className="mb-4 grid max-w-md grid-cols-2 gap-3">
            <Field label="Month">
              <Input
                type="month"
                value={month}
                onChange={(event) =>
                  event.currentTarget.value &&
                  setMonth(event.currentTarget.value)
                }
              />
            </Field>
            {viewer.isAdmin && (
              <Field label="Person">
                <Select
                  value={memberId}
                  onChange={(event) => setMemberId(event.currentTarget.value)}
                >
                  {members.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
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
          {viewer.isAdmin && (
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
                {members.map((candidate) => {
                  const row = balancesFor(
                    candidate,
                    state,
                    entries,
                    month,
                    today,
                  );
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
                  ? targetMinutes(member, state.absences, date)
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
          canChooseMember={viewer.isAdmin && !editing.id}
          saving={busy}
          onCancel={() => setEditing(null)}
          onSave={(entry) => {
            const isNew = !entry.id;
            void act(
              () =>
                saveTimeEntry(
                  org,
                  { ...entry, id: entry.id || `time-${crypto.randomUUID()}` },
                  isNew,
                ),
              isNew ? "Time added." : "Time updated.",
            ).then((saved) => saved && setEditing(null));
          }}
        />
      )}
    </>
  );
}
