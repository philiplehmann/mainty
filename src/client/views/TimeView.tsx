import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { lastDayOfMonthISO } from "../../shared/dates";
import type { TimeEntry } from "../../shared/types";
import {
  Button,
  formatDate,
  Input,
  Notice,
  PageHeader,
  PeriodSwitcher,
  Select,
  Stack,
  Toolbar,
  ToolbarField,
} from "../components/ui";
import { fetchTime, saveTimeEntry, stopTimer } from "../lib/api";
import { keys } from "../lib/queries";
import { useAction } from "../lib/use-action";
import { useProjects } from "../lib/use-projects";
import { localNow, type ViewProps } from "./shared";
import { EntriesPanel } from "./time/EntriesPanel";
import { EntryEditor } from "./time/EntryEditor";
import { exportTimeCsv } from "./time/export";
import {
  type Act,
  needsReview,
  runningMinutes,
  shiftMonth,
} from "./time/helpers";
import { OverviewPanel } from "./time/OverviewPanel";
import { ProjectSummary } from "./time/ProjectSummary";
import { TimerEndEditor } from "./time/TimerEndEditor";
import { TimerPanel } from "./time/TimerPanel";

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
  const act: Act = (run, message, onError) =>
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
              exportTimeCsv({
                month,
                memberId,
                memberName: member?.name,
                shown,
                catalog,
              })
            }
          >
            Export CSV
          </Button>
        }
        subtitle="Start and stop the timer as you work, or add and correct time by hand. Overtime is measured against the weekly hours in each person's contract."
      />
      {running && needsReview(running, now, today) && (
        <Notice>
          This timer has been running for a long time. Review when you finished
          before stopping it.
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
        <TimerPanel
          org={org}
          today={today}
          now={now}
          running={running}
          todayWorked={todayWorked}
          todayTarget={todayTarget}
          catalog={catalog}
          busy={busy}
          act={act}
          onEdit={setEditing}
          onReview={setStopAt}
        />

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

        <OverviewPanel
          isAdmin={viewer.isAdmin}
          member={member}
          members={members}
          balancesByMember={query.data?.balances}
          month={month}
        />

        {hasProjects && shown.some((entry) => entry.projectId) && (
          <ProjectSummary catalog={catalog} entries={shown} />
        )}

        <EntriesPanel
          org={org}
          state={state}
          viewerMemberId={viewer.teamMemberId}
          today={today}
          month={month}
          memberId={memberId}
          member={member}
          shown={shown}
          targets={query.data?.targets}
          loading={query.isLoading}
          running={running}
          catalog={catalog}
          act={act}
          onEdit={setEditing}
        />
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
