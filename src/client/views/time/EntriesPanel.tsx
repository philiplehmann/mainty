import { entryMinutes, formatMinutes } from "../../../shared/timesheet";
import type {
  MaintenanceState,
  ProjectCatalog,
  TimeEntry,
} from "../../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  formatDate,
  IconButton,
  ListSection,
  Panel,
  Stack,
} from "../../components/ui";
import { deleteTimeEntry, startTimer } from "../../lib/api";
import { plainName } from "../../org/format";
import { localNow } from "../shared";
import { BookingLine } from "./booking";
import type { Act, Member } from "./helpers";

/** The shown person's entries of the month, grouped by day. */
export function EntriesPanel({
  org,
  state,
  viewerMemberId,
  today,
  month,
  memberId,
  member,
  shown,
  targets,
  loading,
  running,
  catalog,
  act,
  onEdit,
}: {
  org: string;
  state: MaintenanceState;
  /** The viewer's own team member, who can continue their entries. */
  viewerMemberId: string;
  today: string;
  /** The month (YYYY-MM). */
  month: string;
  memberId: string;
  member: Member | undefined;
  /** The person's entries of the month, newest day first. */
  shown: TimeEntry[];
  targets: Record<string, Record<string, number | null>> | undefined;
  loading: boolean;
  running: TimeEntry | null;
  catalog: ProjectCatalog | undefined;
  act: Act;
  onEdit: (entry: TimeEntry) => void;
}) {
  const monthStart = `${month}-01`;
  const days = [...new Set(shown.map((entry) => entry.date))];
  return (
    <Panel
      title={`Entries · ${member?.name ?? ""}`}
      subtitle={formatDate(monthStart, { month: "long", year: "numeric" })}
      actions={
        <Button
          variant="primary"
          icon="plus"
          data-testid="time-add"
          onClick={() =>
            onEdit({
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
      {loading ? (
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
              ? (targets?.[member.id]?.[date] ?? null)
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
                            entry.memberId === viewerMemberId && (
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
                            onClick={() => onEdit(entry)}
                          />
                          <IconButton
                            icon="trash"
                            label="Remove time"
                            testId="time-entry-remove"
                            danger
                            onClick={() => {
                              if (!window.confirm("Remove this time entry?"))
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
  );
}
