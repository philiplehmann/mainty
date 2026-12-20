import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "../shared/availability";
import type { MaintenanceState } from "../shared/types";
import { diffStates } from "./audit-diff";

/** Ada, the only member of `makeState()`. */
function ada(state: MaintenanceState) {
  const member = state.team[0];
  if (!member) throw new Error("Fixture member is required.");
  return member;
}

function makeState(): MaintenanceState {
  return {
    schemaVersion: 1,
    revision: 1,
    team: [
      {
        id: "ada",
        name: "Ada",
        email: null,
        accountLinked: false,
        role: "member",
        active: true,
        schedule: weeklySchedule(),
        weeklyHours: 40,
        vacationDays: 25,
        holidayCalendarId: null,
      },
    ],
    groups: [],
    tasks: [
      {
        id: "check",
        title: "Daily check",
        description: "",
        groupId: null,
        policy: {
          mode: "fixed",
          memberIds: ["ada"],
          rotationCycle: "week",
          anchorDate: "2026-10-05",
        },
        weekdays: [0],
        intervalWeeks: 1,
        startDate: "2026-10-05",
        time: null,
      },
    ],
    teams: [],
    absences: [],
    occurrences: {},
    holidayCalendars: [],
  };
}

describe("diffStates", () => {
  test("records nothing when nothing changed", () => {
    expect(diffStates(makeState(), makeState())).toEqual([]);
  });

  test("records changed fields of updated records", () => {
    const next = makeState();
    ada(next).weeklyHours = 32;
    ada(next).active = false;
    expect(diffStates(makeState(), next)).toEqual([
      {
        action: "member.updated",
        entityType: "member",
        entityId: "ada",
        summary: "Changed team member “Ada”",
        changes: {
          active: { from: true, to: false },
          weeklyHours: { from: 40, to: 32 },
        },
      },
    ]);
  });

  test("records created and deleted records with their contents", () => {
    const next = makeState();
    next.tasks = [];
    next.absences.push({
      id: "leave",
      memberId: "ada",
      type: "vacation",
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      startTime: null,
      endTime: null,
      note: "Skiing",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const events = diffStates(makeState(), next);
    expect(events.map((event) => [event.action, event.summary])).toEqual([
      ["task.deleted", "Removed task “Daily check”"],
      ["absence.created", "Added holiday for Ada (2026-12-01 – 2026-12-03)"],
    ]);
    expect(events[1]?.changes).toMatchObject({ after: { note: "Skiing" } });
  });

  test("records schedule changes and task completion separately", () => {
    const next = makeState();
    ada(next).schedule = weeklySchedule([0, 1]);
    next.occurrences["check:2026-10-05"] = {
      completed: true,
      assigneeOverrideId: "ada",
    };
    expect(diffStates(makeState(), next).map((event) => event.summary)).toEqual(
      [
        "Changed the working schedule of Ada",
        "Marked “Daily check” on 2026-10-05 as done",
        "Assigned “Daily check” on 2026-10-05 to Ada",
      ],
    );
  });
});
