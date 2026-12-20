import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { weekdayShort } from "../../shared/availability";
import { addMonthsISO, daysBetweenISO, monthBounds } from "../../shared/dates";
import { formatMinutes } from "../../shared/timesheet";
import {
  MAX_REPORT_DAYS,
  type MemberWorkReport,
  type WorkDay,
  type WorkHoursReport,
  type WorkReportFormat,
  type WorkRuleSet,
  workIssueLabels,
  workRuleSets,
  workRules,
} from "../../shared/work-hours";
import {
  Badge,
  BarList,
  Button,
  Cell,
  type ChartDatum,
  ChartKey,
  ColumnChart,
  Columns,
  EmptyState,
  Input,
  LineChart,
  Notice,
  PageHeader,
  Panel,
  Row,
  Select,
  Stack,
  Stat,
  StatGrid,
  Table,
  Toolbar,
  ToolbarField,
} from "../components/ui";
import { downloadWorkHours, fetchWorkHours } from "../lib/api";
import { downloadBlob } from "../lib/csv";
import { keys } from "../lib/queries";
import { EVERYONE } from "../lib/search";
import { errorMessage, localNow, type ViewProps } from "./shared";

const route = getRouteApi("/o/$slug/work-hours");

/** How each download is offered. */
const workReportOptions: Record<
  WorkReportFormat,
  { label: string; hint: string }
> = {
  pdf: {
    label: "PDF working time record",
    hint: "Day by day with start, end, breaks, overtime, rule checks and signature lines, for filing.",
  },
  xlsx: {
    label: "Excel (.xlsx)",
    hint: "Summary, daily, weekly and entry sheets with formulas.",
  },
  csv: {
    label: "CSV (RFC 4180)",
    hint: "One row per time entry with ISO 8601 dates and durations.",
  },
  ics: {
    label: "iCalendar (.ics)",
    hint: "Each time entry as a calendar event (RFC 5545).",
  },
  "hr-xml": {
    label: "HR-XML TimeCard",
    hint: "HR Open Standards 3 time cards for payroll and HR systems; a ZIP with one per person.",
  },
  json: {
    label: "JSON",
    hint: "The whole report, for scripts and integrations.",
  },
};
const downloadFormats: WorkReportFormat[] = [
  "pdf",
  "xlsx",
  "csv",
  "ics",
  "hr-xml",
  "json",
];

const hours = (minutes: number | null) =>
  minutes === null ? "–" : `${formatMinutes(minutes)} h`;

function signed(minutes: number | null): string {
  if (minutes === null) return "–";
  return `${minutes > 0 ? "+" : ""}${formatMinutes(minutes)} h`;
}

function tone(minutes: number | null): "positive" | "negative" | undefined {
  if (!minutes) return undefined;
  return minutes > 0 ? "positive" : "negative";
}

/** Charts plot hours, so the axis gets round numbers. */
const tick = (value: number) => `${value} h`;
const asHours = (minutes: number) => minutes / 60;
const fromHours = (value: number) => hours(Math.round(value * 60));

/** The same day of several people added up. */
function teamDays(members: MemberWorkReport[]): WorkDay[] {
  const [first] = members;
  if (!first) return [];
  return first.days.map((day, index) => {
    const same = members.map((member) => member.days[index]);
    /** The sum; null when nobody has a value (no contract, or a future day). */
    const sum = (pick: (d: WorkDay) => number | null) =>
      same.reduce<number | null>((total, d) => {
        const value = d ? pick(d) : null;
        return value === null ? total : (total ?? 0) + value;
      }, null);
    return {
      ...day,
      workedMinutes: sum((d) => d.workedMinutes) ?? 0,
      targetMinutes: sum((d) => d.targetMinutes),
      balanceMinutes: sum((d) => d.balanceMinutes),
      issues: same.flatMap((d) => d?.issues ?? []),
    };
  });
}

function dayLabel(date: string) {
  return String(Number(date.slice(8)));
}

function dayDetails(day: WorkDay, who?: string): string[] {
  return [
    `${weekdayShort[day.weekday]} ${day.date}${who ? ` · ${who}` : ""}`,
    `Worked ${hours(day.workedMinutes)}`,
    ...(day.targetMinutes ? [`Target ${hours(day.targetMinutes)}`] : []),
    ...(day.start ? [`${day.start}–${day.end}`] : []),
    ...day.absences.map((absence) => absence.label),
    ...day.issues.map((issue) => workIssueLabels[issue.kind]),
  ];
}

function DownloadButton({
  org,
  query,
  disabled,
  notify,
}: {
  org: string;
  query: {
    from: string;
    to: string;
    memberId?: string;
    rules: WorkRuleSet;
    today: string;
  };
  disabled: boolean;
  notify: ViewProps["notify"];
}) {
  const [format, setFormat] = useState<WorkReportFormat>("pdf");
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        size="sm"
        aria-label="Download format"
        data-testid="work-hours-format"
        title={workReportOptions[format].hint}
        value={format}
        onChange={(event) =>
          setFormat(event.currentTarget.value as WorkReportFormat)
        }
      >
        {downloadFormats.map((value) => (
          <option key={value} value={value}>
            {workReportOptions[value].label}
          </option>
        ))}
      </Select>
      <Button
        variant="primary"
        size="sm"
        disabled={disabled || busy}
        data-testid="work-hours-download"
        onClick={() => {
          setBusy(true);
          downloadWorkHours(org, { ...query, format })
            .then(({ blob, name }) => downloadBlob(name, blob))
            .catch((failure: unknown) => notify(errorMessage(failure), true))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Preparing…" : "Download"}
      </Button>
    </div>
  );
}

function IssuesPanel({ report }: { report: WorkHoursReport }) {
  const rules = workRules[report.rules];
  const issues = report.members.flatMap((member) =>
    member.issues.map((issue) => ({ ...issue, member: member.name })),
  );
  if (report.rules === "none") return null;
  return (
    <Panel
      title="Rule checks"
      subtitle={`Checked against ${rules.source}. ${rules.retention}`}
      testId="work-hours-issues"
    >
      {issues.length === 0 ? (
        <EmptyState>
          No statutory limits were exceeded in this period.
        </EmptyState>
      ) : (
        <Table
          minWidth={560}
          headers={[
            "Date",
            ...(report.members.length > 1 ? ["Person"] : []),
            "Check",
            "Details",
            "Rule",
          ]}
        >
          {issues.map((issue, index) => (
            <Row
              // Several notes can share a date and kind.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
              key={index}
              testId={`work-hours-issue-${issue.kind}`}
            >
              <Cell strong>{issue.date}</Cell>
              {report.members.length > 1 && <Cell>{issue.member}</Cell>}
              <Cell>
                <Badge tone={issue.kind === "weekly" ? "amber" : "red"}>
                  {workIssueLabels[issue.kind]}
                </Badge>
              </Cell>
              <Cell tone="muted">{issue.message}</Cell>
              <Cell tone="muted">{issue.reference}</Cell>
            </Row>
          ))}
        </Table>
      )}
    </Panel>
  );
}

/** The day-by-day record: the table view of the charts. */
function DailyTable({ member }: { member: MemberWorkReport }) {
  return (
    <Panel
      title="Daily record"
      subtitle="Start, end, breaks of 15 minutes or more, and time worked against the contract, as working-time records must show them."
      testId="work-hours-daily"
    >
      <Table
        minWidth={760}
        headers={[
          "Date",
          "Start",
          "End",
          "Breaks",
          "Worked",
          "Target",
          "Balance",
          "Absence",
          "Notes",
        ]}
      >
        {member.days
          .filter(
            (day) =>
              day.workedMinutes || day.targetMinutes || day.absences.length,
          )
          .map((day) => (
            <Row key={day.date} testId={`work-hours-day-${day.date}`}>
              <Cell strong>
                {weekdayShort[day.weekday]} {day.date}
              </Cell>
              <Cell>{day.start ?? "–"}</Cell>
              <Cell>{day.end ?? "–"}</Cell>
              <Cell tone="muted">
                {day.breaks
                  .map((gap) => `${gap.start}–${gap.end}`)
                  .join(", ") || "–"}
              </Cell>
              <Cell>{hours(day.workedMinutes)}</Cell>
              <Cell tone="muted">{hours(day.targetMinutes)}</Cell>
              <Cell tone={tone(day.balanceMinutes) ?? "muted"}>
                {signed(day.balanceMinutes)}
              </Cell>
              <Cell tone="muted">
                {day.absences
                  .map(
                    (absence) =>
                      `${absence.label}${absence.hours ? ` ${absence.hours}` : ""}${absence.pending ? " (pending)" : ""}`,
                  )
                  .join(", ") || "–"}
              </Cell>
              <Cell>
                {day.issues.map((issue) => (
                  <Badge key={issue.kind} tone="red">
                    {workIssueLabels[issue.kind]}
                  </Badge>
                ))}
              </Cell>
            </Row>
          ))}
      </Table>
    </Panel>
  );
}

function PeopleTable({ report }: { report: WorkHoursReport }) {
  return (
    <Panel
      title="People"
      subtitle="Each person's totals for the period."
      testId="work-hours-people"
    >
      <Table
        minWidth={620}
        headers={[
          "Person",
          "Contract",
          "Worked",
          "Target",
          "Balance",
          "Days worked",
          "Absence days",
          "Notes",
        ]}
      >
        {report.members.map((member) => (
          <Row
            key={member.memberId}
            testId={`work-hours-person-${member.memberId}`}
          >
            <Cell strong>{member.name}</Cell>
            <Cell tone="muted">
              {member.weeklyHours === null
                ? "–"
                : `${member.weeklyHours} h/week`}
            </Cell>
            <Cell>{hours(member.totals.workedMinutes)}</Cell>
            <Cell tone="muted">{hours(member.totals.targetMinutes)}</Cell>
            <Cell tone={tone(member.totals.balanceMinutes) ?? "muted"}>
              {signed(member.totals.balanceMinutes)}
            </Cell>
            <Cell>{member.totals.workedDays}</Cell>
            <Cell>{member.totals.absenceDays}</Cell>
            <Cell>{member.issues.length || "–"}</Cell>
          </Row>
        ))}
      </Table>
    </Panel>
  );
}

function Charts({ report }: { report: WorkHoursReport }) {
  const everyone = report.members.length > 1;
  const [only] = report.members;
  const days = everyone ? teamDays(report.members) : (only?.days ?? []);
  const hasTarget = report.members.some(
    (member) => member.weeklyHours !== null,
  );
  const daily: ChartDatum[] = days.map((day) => ({
    key: day.date,
    label: dayLabel(day.date),
    value: asHours(day.workedMinutes),
    reference: day.targetMinutes === null ? null : asHours(day.targetMinutes),
    details: dayDetails(day, everyone ? "everyone" : undefined),
  }));
  let running = 0;
  // Up to today: later days have no target yet.
  const balance: ChartDatum[] = days.flatMap((day) => {
    if (day.balanceMinutes === null) return [];
    running += day.balanceMinutes;
    const point: ChartDatum = {
      key: day.date,
      label: dayLabel(day.date),
      value: asHours(running),
      details: [
        `${weekdayShort[day.weekday]} ${day.date}`,
        `Balance ${signed(running)}`,
        `This day ${signed(day.balanceMinutes)}`,
      ],
    };
    return [point];
  });
  const projectTotals = new Map<string, { name: string; minutes: number }>();
  for (const member of report.members)
    for (const project of member.projects) {
      const key = project.projectId ?? "";
      const total = projectTotals.get(key) ?? {
        name: project.project ?? "No project",
        minutes: 0,
      };
      total.minutes += project.minutes;
      projectTotals.set(key, total);
    }
  const projects = [...projectTotals]
    .sort((left, right) => right[1].minutes - left[1].minutes)
    .map(([key, total]) => ({
      key: key || "none",
      name: total.name,
      value: asHours(total.minutes),
      details: [total.name, hours(total.minutes)],
    }));
  // Up to 8 bars; the rest are added up.
  const shownProjects =
    projects.length > 8
      ? [
          ...projects.slice(0, 7),
          {
            key: "other",
            name: "Other projects",
            value: projects.slice(7).reduce((sum, p) => sum + p.value, 0),
            details: ["Other projects"],
          },
        ]
      : projects;
  const span = daysBetweenISO(report.from, report.to) + 1;
  return (
    <>
      <Panel
        title={everyone ? "Team hours per day" : "Hours per day"}
        subtitle={
          everyone
            ? "Everyone's time worked each day, against the sum of their targets."
            : "Time worked each day against the day's target from the contract."
        }
        testId="work-hours-daily-chart"
      >
        <ColumnChart
          label="Hours worked per day"
          data={daily}
          formatValue={fromHours}
          formatTick={tick}
          height={span > 62 ? 180 : 220}
          legend={
            hasTarget ? (
              <>
                <ChartKey kind="series">Worked</ChartKey>
                <ChartKey kind="reference">Target</ChartKey>
              </>
            ) : undefined
          }
          testId="work-hours-daily-chart-bars"
        />
      </Panel>
      <Columns
        main={
          hasTarget ? (
            <Panel
              title="Overtime balance"
              subtitle="Worked minus target, added up day by day over the period."
              testId="work-hours-balance-chart"
            >
              <LineChart
                label="Overtime balance over the period"
                data={balance}
                formatTick={tick}
              />
            </Panel>
          ) : (
            <Notice tone="warning">
              Without weekly contract hours there is no target, so no overtime
              balance. Set them on the member page.
            </Notice>
          )
        }
        aside={
          <Panel
            title="By project"
            subtitle="Time worked per project in the period."
            testId="work-hours-projects"
          >
            {shownProjects.length ? (
              <BarList
                label="Hours per project"
                data={shownProjects}
                formatValue={fromHours}
              />
            ) : (
              <EmptyState>No time recorded in this period.</EmptyState>
            )}
          </Panel>
        }
      />
      {everyone && (
        <Panel
          title="By person"
          subtitle="Each person's time worked, with their target as a dashed mark."
          testId="work-hours-people-chart"
        >
          <BarList
            label="Hours per person"
            data={report.members.map((member) => ({
              key: member.memberId,
              name: member.name,
              value: asHours(member.totals.workedMinutes),
              reference:
                member.totals.targetMinutes === null
                  ? null
                  : asHours(member.totals.targetMinutes),
              details: [
                member.name,
                `Worked ${hours(member.totals.workedMinutes)}`,
                `Target ${hours(member.totals.targetMinutes)}`,
              ],
            }))}
            formatValue={fromHours}
            legend={
              hasTarget ? (
                <>
                  <ChartKey kind="series">Worked</ChartKey>
                  <ChartKey kind="reference">Target</ChartKey>
                </>
              ) : undefined
            }
          />
        </Panel>
      )}
    </>
  );
}

export function WorkHoursView({ org, viewer, state, notify }: ViewProps) {
  const today = localNow().date;
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const month = monthBounds(today);
  const from = search.from ?? month.from;
  const to = search.to ?? month.to;
  const rules = search.rules ?? "ch-arg";
  const memberChoice = viewer.isAdmin
    ? (search.member ?? viewer.teamMemberId)
    : viewer.teamMemberId;
  const memberId = memberChoice === EVERYONE ? undefined : memberChoice;
  const setSearch = (patch: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const setPeriod = (next: { from: string; to: string }) =>
    setSearch({
      from:
        next.from === month.from && next.to === month.to
          ? undefined
          : next.from,
      to:
        next.from === month.from && next.to === month.to ? undefined : next.to,
    });

  const invalid =
    from > to
      ? "The start date must not be after the end date."
      : daysBetweenISO(from, to) >= MAX_REPORT_DAYS
        ? "Reports cover at most a year."
        : "";
  const query = { from, to, memberId, rules, today };
  const report = useQuery({
    queryKey: [...keys.time(org), "report", query, state.revision],
    queryFn: () => fetchWorkHours(org, query),
    enabled: !invalid,
    staleTime: 30_000,
  });
  const data = report.data;
  const totals = data?.members.reduce(
    (sum, member) => ({
      worked: sum.worked + member.totals.workedMinutes,
      target:
        member.totals.targetMinutes === null
          ? sum.target
          : (sum.target ?? 0) + member.totals.targetMinutes,
      balance:
        member.totals.balanceMinutes === null
          ? sum.balance
          : (sum.balance ?? 0) + member.totals.balanceMinutes,
      issues: sum.issues + member.issues.length,
    }),
    {
      worked: 0,
      target: null as number | null,
      balance: null as number | null,
      issues: 0,
    },
  );
  const balance = totals?.balance ?? null;
  const lastMonth = monthBounds(addMonthsISO(today.slice(0, 7), -1));
  const presets = [
    { label: "This month", ...month },
    { label: "Last month", ...lastMonth },
    {
      label: "This year",
      from: `${today.slice(0, 4)}-01-01`,
      to: `${today.slice(0, 4)}-12-31`,
    },
  ];
  const [only] = data?.members ?? [];
  const single = data?.members.length === 1 ? only : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Records · Time"
        title="Work hours"
        subtitle="Charts and working-time records for a period: time worked per day and week, overtime and breaks, checked against the working-time law you choose."
        actions={
          <DownloadButton
            org={org}
            query={query}
            disabled={Boolean(invalid) || !report.isSuccess}
            notify={notify}
          />
        }
      />
      <Stack>
        <Toolbar
          inStack
          end={
            <>
              <ToolbarField label="From">
                <Input
                  size="sm"
                  type="date"
                  aria-label="From"
                  data-testid="work-hours-from"
                  value={from}
                  onChange={(event) =>
                    event.currentTarget.value &&
                    setPeriod({ from: event.currentTarget.value, to })
                  }
                />
              </ToolbarField>
              <ToolbarField label="To">
                <Input
                  size="sm"
                  type="date"
                  aria-label="To"
                  data-testid="work-hours-to"
                  value={to}
                  onChange={(event) =>
                    event.currentTarget.value &&
                    setPeriod({ from, to: event.currentTarget.value })
                  }
                />
              </ToolbarField>
              {viewer.isAdmin && (
                <ToolbarField label="Person">
                  <Select
                    size="sm"
                    aria-label="Person"
                    data-testid="work-hours-person"
                    value={memberChoice}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setSearch({
                        member:
                          value === viewer.teamMemberId ? undefined : value,
                      });
                    }}
                  >
                    <option value={EVERYONE}>Everyone</option>
                    {state.team.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                        {member.active ? "" : " (inactive)"}
                      </option>
                    ))}
                  </Select>
                </ToolbarField>
              )}
              <ToolbarField label="Rules">
                <Select
                  size="sm"
                  aria-label="Rules"
                  data-testid="work-hours-rules"
                  value={rules}
                  onChange={(event) => {
                    const value = event.currentTarget.value as WorkRuleSet;
                    setSearch({
                      rules: value === "ch-arg" ? undefined : value,
                    });
                  }}
                >
                  {workRuleSets.map((value) => (
                    <option key={value} value={value}>
                      {workRules[value].label}
                    </option>
                  ))}
                </Select>
              </ToolbarField>
            </>
          }
        >
          {presets.map((preset) => (
            <Button
              key={preset.label}
              size="sm"
              variant={
                preset.from === from && preset.to === to
                  ? "primary"
                  : "secondary"
              }
              onClick={() => setPeriod(preset)}
            >
              {preset.label}
            </Button>
          ))}
        </Toolbar>

        {invalid && <Notice tone="warning">{invalid}</Notice>}
        {report.isError && (
          <Notice tone="warning">{errorMessage(report.error)}</Notice>
        )}

        {data && totals && (
          <>
            <StatGrid columns={4}>
              <Stat
                icon="timer"
                tone="green"
                label="Worked"
                value={hours(totals.worked)}
                testId="work-hours-worked"
              />
              <Stat
                icon="calendar"
                tone="blue"
                label="Target to date"
                value={hours(totals.target)}
                testId="work-hours-target"
              />
              <Stat
                icon="clock"
                tone="amber"
                label="Balance"
                value={signed(balance)}
                valueTone={tone(balance)}
                testId="work-hours-balance"
              />
              <Stat
                icon="check"
                tone={totals.issues ? "red" : "neutral"}
                label={
                  rules === "none"
                    ? "Rule checks off"
                    : `Notes · ${workRules[rules].label}`
                }
                value={rules === "none" ? "–" : totals.issues}
                testId="work-hours-notes"
              />
            </StatGrid>
            {data.members.length === 0 ? (
              <EmptyState>Nobody to report on in this period.</EmptyState>
            ) : (
              <>
                <Charts report={data} />
                <IssuesPanel report={data} />
                {single ? (
                  <DailyTable member={single} />
                ) : (
                  <PeopleTable report={data} />
                )}
              </>
            )}
          </>
        )}
      </Stack>
    </>
  );
}
