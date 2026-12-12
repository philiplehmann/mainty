import { entryMinutes, formatMinutes } from "../../../shared/timesheet";
import type { ProjectCatalog, TimeEntry } from "../../../shared/types";
import { Cell, ExternalLink, Panel, Row, Table } from "../../components/ui";
import { bookingOf } from "./booking";

/** Finished time of the month by project and task. */
export function ProjectSummary({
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
