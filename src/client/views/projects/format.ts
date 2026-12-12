import { providerLabels } from "../../../shared/issues";
import { formatMinutes } from "../../../shared/timesheet";
import type { IssueSource } from "../../../shared/types";

export function sourceLabel(source: IssueSource): string {
  return `${providerLabels[source.provider]} ${source.project}`;
}

export function hours(minutes: number | undefined): string {
  return `${formatMinutes(minutes ?? 0)} h`;
}
