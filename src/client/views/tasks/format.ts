import { weekdayShort } from "../../../shared/availability";
import type { AssignmentPolicy, MaintenanceState } from "../../../shared/types";
import { memberName } from "../../org/format";

export type Task = MaintenanceState["tasks"][number];
export type Group = MaintenanceState["groups"][number];

export function policyDescription(
  state: MaintenanceState,
  policy: AssignmentPolicy,
): string {
  const names = policy.memberIds.map((id) => memberName(state, id));
  if (policy.mode === "fixed") {
    return `Fixed: ${names[0] ?? "No owner"}${names.length > 1 ? ` · ${names.length - 1} backup${names.length > 2 ? "s" : ""}` : ""}`;
  }
  // Long rosters are summarized; the editor lists everyone.
  const shown =
    names.length > 4
      ? `${names.length} people: ${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
      : names.join(", ");
  return `Rotates ${policy.rotationCycle === "week" ? "weekly" : "per task"} · ${shown || "No one selected"}`;
}

export function taskSchedule(task: MaintenanceState["tasks"][number]): string {
  if (task.weekdays.length === 0)
    return "Not scheduled · configure when it is due";
  const days = [...task.weekdays]
    .sort((a, b) => a - b)
    .map((day) => weekdayShort[day] ?? "?")
    .join(", ");
  const cadence =
    task.intervalWeeks === 1
      ? "Every week"
      : `Every ${task.intervalWeeks} weeks`;
  return `${cadence} · ${days}${task.time ? ` at ${task.time}` : ""}`;
}

export function policyBadge(policy: AssignmentPolicy): string {
  return policy.mode === "fixed"
    ? "Fixed owner"
    : policy.rotationCycle === "week"
      ? "Weekly rotation"
      : "Per-task rotation";
}
