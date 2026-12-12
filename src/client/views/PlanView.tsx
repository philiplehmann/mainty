import { getRouteApi } from "@tanstack/react-router";
import { absenceTypeLabel } from "../../shared/availability";
import { addDaysISO, getMondayISO } from "../../shared/dates";
import type { MaintenanceState, PlannedOccurrence } from "../../shared/types";
import {
  Badge,
  Button,
  formatDate,
  Icon,
  Legend,
  Notice,
  PageHeader,
  PeriodSwitcher,
  SectionHeading,
  Select,
  Stat,
  StatGrid,
  Toolbar,
  ToolbarField,
} from "../components/ui";
import { EVERYONE } from "../lib/search";
import { usePlan } from "../lib/use-plan";
import { useOrg } from "../org/context";
import {
  activeMembers,
  dateRange,
  memberName,
  weekdayNames,
} from "../org/format";

const route = getRouteApi("/o/$slug/");

/** The week's tasks, who does them and what changes when someone is away. */
export function PlanView() {
  const { state, viewer, today, horizon, save } = useOrg();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const thisWeek = getMondayISO(today);
  const selectedWeek = search.week ? getMondayISO(search.week) : thisWeek;
  const planMemberFilter = search.member ?? viewer.teamMemberId;
  // Each week visited is a history entry, so Back returns to the previous
  // week; the person filter replaces the current entry instead.
  const setSelectedWeek = (week: string) =>
    void navigate({
      search: (prev) => ({
        ...prev,
        week: week === thisWeek ? undefined : week,
      }),
    });
  const setPlanMemberFilter = (member: string) =>
    void navigate({
      search: (prev) => ({
        ...prev,
        member: member === viewer.teamMemberId ? undefined : member,
      }),
      replace: true,
    });
  const members = activeMembers(state);
  const planQuery = usePlan(selectedWeek, 1);
  const currentPlan = planQuery.data?.plan ?? [];
  if (planQuery.isPending) return <Notice>Loading schedule…</Notice>;
  if (planQuery.isError)
    return (
      <Notice>
        Could not load the schedule.{" "}
        <Button onClick={() => void planQuery.refetch()}>Retry</Button>
      </Notice>
    );
  const visiblePlan =
    planMemberFilter === EVERYONE
      ? currentPlan
      : currentPlan.filter(
          (item) =>
            item.assignedMemberId === planMemberFilter ||
            (!item.assignedMemberId &&
              item.plannedMemberId === planMemberFilter),
        );

  function toggleComplete(occurrenceId: string) {
    const draft = structuredClone(state);
    const record = draft.occurrences[occurrenceId] ?? {};
    record.completed = !record.completed;
    if (!record.completed && !record.assigneeOverrideId)
      delete draft.occurrences[occurrenceId];
    else draft.occurrences[occurrenceId] = record;
    void save(
      draft,
      record.completed ? "Task marked complete." : "Task marked incomplete.",
    );
  }

  function changeAssignee(occurrenceId: string, value: string) {
    if (!viewer.isAdmin) return;
    const draft = structuredClone(state);
    const record = draft.occurrences[occurrenceId] ?? {};
    if (value === "__auto") delete record.assigneeOverrideId;
    else record.assigneeOverrideId = value;
    if (!record.completed && !record.assigneeOverrideId)
      delete draft.occurrences[occurrenceId];
    else draft.occurrences[occurrenceId] = record;
    void save(
      draft,
      value === "__auto"
        ? "Automatic assignment restored."
        : "Assignment updated for this occurrence only.",
    );
  }

  const assignedMembers = new Set(
    visiblePlan.map((item) => item.assignedMemberId).filter(Boolean),
  );
  const coverageCount = visiblePlan.filter(
    (item) =>
      item.assignmentSource === "absence" ||
      item.assignmentSource === "non-working",
  ).length;
  const uncoveredCount = visiblePlan.filter(
    (item) => item.assignmentSource === "uncovered",
  ).length;
  const weekOptions = Array.from({ length: 12 }, (_, index) =>
    addDaysISO(horizon.start, index * 7),
  );
  if (!weekOptions.includes(selectedWeek)) weekOptions.push(selectedWeek);
  weekOptions.sort();
  const weekLabel =
    selectedWeek === thisWeek
      ? "This week"
      : dateRange(selectedWeek, addDaysISO(selectedWeek, 6));
  const weekdays = Array.from({ length: 5 }, (_, index) =>
    addDaysISO(selectedWeek, index),
  );
  const weekend = [addDaysISO(selectedWeek, 5), addDaysISO(selectedWeek, 6)];
  // Show the weekend when it has tasks or when today falls on it.
  const showWeekend =
    weekend.includes(today) ||
    weekend.some((date) => visiblePlan.some((item) => item.date === date));
  const dayProps = {
    today,
    plan: visiblePlan,
    state,
    canManageAssignments: viewer.isAdmin,
    onComplete: toggleComplete,
    onAssign: changeAssignee,
  };
  return (
    <>
      <PageHeader
        eyebrow="Planning · Schedule"
        title="Maintenance plan"
        subtitle="See who's in charge of each task and what changes when someone is away."
        actions={
          <Badge>
            <Icon name="repeat" size={13} />
            <span className="ml-1">
              12-week plan · through{" "}
              {formatDate(horizon.end, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </span>
          </Badge>
        }
      />
      <Toolbar
        end={
          <>
            <ToolbarField label="Show plan for">
              <Select
                size="sm"
                aria-label="Show plan for"
                data-testid="plan-member"
                value={planMemberFilter}
                onChange={(event) =>
                  setPlanMemberFilter(event.currentTarget.value)
                }
              >
                <option value={EVERYONE}>Everyone</option>
                {members.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.id === viewer.teamMemberId ? "Me" : person.name}
                  </option>
                ))}
              </Select>
            </ToolbarField>
            <ToolbarField label="Jump to">
              <Select
                size="sm"
                aria-label="Choose a week"
                data-testid="plan-week"
                value={selectedWeek}
                onChange={(event) => setSelectedWeek(event.currentTarget.value)}
              >
                {weekOptions.map((week) => (
                  <option key={week} value={week}>
                    Week of{" "}
                    {formatDate(week, { month: "short", day: "numeric" })}
                  </option>
                ))}
              </Select>
            </ToolbarField>
          </>
        }
      >
        <PeriodSwitcher
          unit="week"
          label={weekLabel}
          // The label already is the date range for any other week.
          hint={
            selectedWeek === thisWeek
              ? dateRange(selectedWeek, addDaysISO(selectedWeek, 6))
              : undefined
          }
          onPrevious={() => setSelectedWeek(addDaysISO(selectedWeek, -7))}
          onNext={() => setSelectedWeek(addDaysISO(selectedWeek, 7))}
        />
        <Button
          size="sm"
          disabled={selectedWeek === thisWeek}
          onClick={() => setSelectedWeek(thisWeek)}
          data-testid="plan-today"
        >
          Today
        </Button>
      </Toolbar>
      <StatGrid>
        <Stat
          icon="tasks"
          value={visiblePlan.length}
          label="scheduled tasks this week"
          tone="green"
        />
        <Stat
          icon="users"
          value={assignedMembers.size}
          label={
            assignedMembers.size === 1
              ? "person on the plan"
              : "people on the plan"
          }
          tone="blue"
        />
        <Stat
          icon="repeat"
          value={coverageCount + uncoveredCount}
          label={`cover changes${uncoveredCount ? ` · ${uncoveredCount} uncovered` : ""}`}
          tone="amber"
        />
      </StatGrid>
      <SectionHeading
        title={weekLabel}
        subtitle="Mark work complete or adjust an individual assignment without changing the rotation."
        actions={
          <Legend
            items={[
              { label: "Planned", color: "green" },
              { label: "Absence cover", color: "amber" },
              { label: "Needs cover", color: "red" },
            ]}
          />
        }
      />
      <div className="week-columns grid grid-cols-5 gap-2.5">
        {weekdays.map((date, index) => (
          <DayCard key={date} date={date} weekday={index} {...dayProps} />
        ))}
      </div>
      {showWeekend && (
        <section className="mt-5" aria-label="Weekend">
          <SectionHeading title="Weekend" />
          <div className="grid grid-cols-2 gap-2.5">
            {weekend.map((date, index) => (
              <DayCard
                key={date}
                date={date}
                weekday={index + 5}
                {...dayProps}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function DayCard({
  date,
  weekday,
  today,
  plan,
  state,
  canManageAssignments,
  onComplete,
  onAssign,
}: {
  date: string;
  weekday: number;
  today: string;
  plan: PlannedOccurrence[];
  state: MaintenanceState;
  canManageAssignments: boolean;
  onComplete: (id: string) => void;
  onAssign: (id: string, memberId: string) => void;
}) {
  const entries = plan.filter((item) => item.date === date);
  return (
    <section
      data-testid={`plan-day-${date}`}
      aria-label={formatDate(date, {
        weekday: "long",
        month: "long",
        day: "numeric",
      })}
      className={`min-h-40 overflow-hidden rounded-xl border bg-white ${date === today ? "border-emerald-300 ring-1 ring-emerald-100" : "border-stone-200"}`}
    >
      <header className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-3 py-2.5">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[.08em] text-stone-600">
            {weekdayNames[weekday]}
          </div>
          <div className="mt-0.5 text-[11px] text-stone-400">
            {formatDate(date, { month: "short", day: "numeric" })}
          </div>
        </div>
        {date === today && <Badge tone="green">Today</Badge>}
      </header>
      <div className="grid content-start gap-1.5 p-2">
        {entries.length ? (
          entries.map((entry) => (
            <OccurrenceCard
              key={entry.id}
              item={entry}
              state={state}
              canManageAssignments={canManageAssignments}
              onComplete={onComplete}
              onAssign={onAssign}
            />
          ))
        ) : (
          <div className="px-2 py-4 text-center text-[10px] text-stone-400">
            No tasks scheduled
          </div>
        )}
      </div>
    </section>
  );
}

function OccurrenceCard({
  item,
  state,
  canManageAssignments,
  onComplete,
  onAssign,
}: {
  item: PlannedOccurrence;
  state: MaintenanceState;
  canManageAssignments: boolean;
  onComplete: (id: string) => void;
  onAssign: (id: string, value: string) => void;
}) {
  const record = state.occurrences[item.id];
  const away = memberName(state, item.unavailableMemberId);
  const badge =
    item.assignmentSource === "absence"
      ? `Covering for ${away} · ${absenceTypeLabel(item.absenceType ?? "other")}`
      : item.assignmentSource === "non-working"
        ? item.assignedMemberId === item.unavailableMemberId
          ? `Outside working hours · ${memberName(state, item.assignedMemberId)}`
          : `Covering · ${away} is not scheduled to work`
        : item.assignmentSource === "manual"
          ? "Manual assignment"
          : item.assignmentSource === "uncovered"
            ? item.absenceType
              ? `No available cover · ${away} is away (${absenceTypeLabel(item.absenceType)})`
              : "No available cover"
            : "";
  const badgeColor =
    item.assignmentSource === "absence" ||
    item.assignmentSource === "non-working"
      ? "text-amber-700"
      : item.assignmentSource === "uncovered"
        ? "text-red-700"
        : "text-blue-700";
  return (
    <article
      // Keyed by the task's title, which tests choose; scope it by its day.
      data-testid={`occurrence-${item.taskTitle}`}
      className={`grid grid-cols-[16px_minmax(0,1fr)] gap-2 rounded-lg border p-2 ${item.completed ? "border-emerald-100 bg-emerald-50/40" : "border-stone-100 bg-white"}`}
    >
      <button
        type="button"
        onClick={() => onComplete(item.id)}
        aria-label={item.completed ? "Mark incomplete" : "Mark complete"}
        data-testid={
          item.completed
            ? "occurrence-mark-incomplete"
            : "occurrence-mark-complete"
        }
        className={`mt-0.5 grid h-4 w-4 place-items-center rounded border ${item.completed ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-300 bg-white text-transparent hover:border-emerald-500"}`}
      >
        <Icon name="check" size={12} />
      </button>
      <div className="min-w-0">
        <span
          className={`block text-[10px] font-bold leading-4 ${item.completed ? "text-stone-400 line-through" : "text-slate-700"}`}
        >
          {item.taskTitle}
        </span>
        {item.groupName && (
          <div className="mt-0.5 truncate text-[9px] text-stone-400">
            {item.groupName}
          </div>
        )}
        {item.taskDescription && (
          <p className="mb-0 mt-1 text-[9px] leading-4 text-stone-500">
            {item.taskDescription}
          </p>
        )}
        <AssigneeLine
          name={
            item.assignedMemberId
              ? memberName(state, item.assignedMemberId)
              : null
          }
        />
        {canManageAssignments && (
          <Select
            size="xs"
            value={record?.assigneeOverrideId ?? "__auto"}
            onChange={(event) => onAssign(item.id, event.currentTarget.value)}
            aria-label={`Assignment for ${item.taskTitle}`}
            data-testid="occurrence-assignment"
            className="mt-1.5"
          >
            <option value="__auto">Automatic (rotation)</option>
            {activeMembers(state).map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        )}
        {badge && (
          <div className={`mt-1 text-[9px] font-semibold ${badgeColor}`}>
            {badge}
          </div>
        )}
      </div>
    </article>
  );
}

/** Who does an occurrence, in full; the most important line of the card. */
function AssigneeLine({ name }: { name: string | null }) {
  return (
    <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
      {name ? (
        <>
          <span className="shrink-0 text-stone-400">
            <Icon name="users" size={12} />
          </span>
          <span className="min-w-0 text-[11px] font-semibold leading-4 text-slate-700">
            <span className="sr-only">Assigned to </span>
            {name}
          </span>
        </>
      ) : (
        <span className="text-[11px] font-semibold text-red-700">
          Nobody assigned
        </span>
      )}
    </div>
  );
}
