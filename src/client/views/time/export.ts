import { entryMinutes } from "../../../shared/timesheet";
import type { ProjectCatalog, TimeEntry } from "../../../shared/types";
import { downloadCsv } from "../../lib/csv";
import { bookingOf } from "./booking";

/** Downloads a person's entries of a month, with a total row. */
export function exportTimeCsv({
  month,
  memberId,
  memberName,
  shown,
  catalog,
}: {
  month: string;
  memberId: string;
  memberName: string | undefined;
  shown: TimeEntry[];
  catalog: ProjectCatalog | undefined;
}) {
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
        memberName ?? memberId,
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
      memberName ?? memberId,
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
  ]);
}
