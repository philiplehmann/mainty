import { formatMinutes, type TimeBalances } from "../../../shared/timesheet";
import {
  Cell,
  EmptyState,
  formatDate,
  Notice,
  Panel,
  Row,
  Stat,
  StatGrid,
  Table,
} from "../../components/ui";
import type { Member } from "./helpers";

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

/** The shown person's balances and, for administrators, the team's. */
export function OverviewPanel({
  isAdmin,
  member,
  members,
  balancesByMember,
  month,
}: {
  isAdmin: boolean;
  /** The person whose time is shown. */
  member: Member | undefined;
  /** The people listed in the team table, if they have balances. */
  members: Member[];
  balancesByMember: Record<string, TimeBalances> | undefined;
  /** The month (YYYY-MM). */
  month: string;
}) {
  const monthStart = `${month}-01`;
  const year = month.slice(0, 4);
  const balances = member ? balancesByMember?.[member.id] : null;
  const teamRows = members.flatMap((candidate) => {
    const row = balancesByMember?.[candidate.id];
    return row ? [{ candidate, row }] : [];
  });
  return (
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
              {member.name} has no weekly hours yet. Set the contract hours on
              their member page to calculate overtime.
            </Notice>
          )}
        </>
      )}
      {isAdmin && teamRows.length === 0 && (
        <div className="mt-5">
          <EmptyState>
            Nobody has tracked time or contract hours in{" "}
            {formatDate(monthStart, { month: "long", year: "numeric" })} yet.
          </EmptyState>
        </div>
      )}
      {isAdmin && teamRows.length > 0 && (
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
                <Row key={candidate.id} testId={`time-team-${candidate.id}`}>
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
  );
}
