import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "../shared/availability";
import type { Feature } from "../shared/features";
import type { MaintenanceState, Weekday } from "../shared/types";
import { buildFeedEvents, visibleAbsenceMemberIds } from "./calendar-feed";

const everyDay: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const today = "2026-11-30";

function makeState(): MaintenanceState {
  const team = ["Ada", "Linus", "Grace", "Alan"].map((name) => ({
    id: name.toLowerCase(),
    name,
    email: null,
    accountLinked: false,
    active: true,
    schedule: weeklySchedule(everyDay),
    weeklyHours: null,
    vacationDays: null,
    holidayCalendarId: null,
  }));
  return {
    schemaVersion: 1,
    revision: 1,
    team,
    groups: [],
    tasks: [
      {
        id: "ada-task",
        title: "Ada's check",
        description: "Look at the logs",
        groupId: null,
        policy: {
          mode: "fixed",
          memberIds: ["ada"],
          rotationCycle: "week",
          anchorDate: "2026-11-02",
        },
        weekdays: [0],
        intervalWeeks: 1,
        startDate: "2026-11-02",
        time: "09:00",
      },
      {
        id: "linus-task",
        title: "Linus's check",
        description: "",
        groupId: null,
        policy: {
          mode: "fixed",
          memberIds: ["linus"],
          rotationCycle: "week",
          anchorDate: "2026-11-02",
        },
        weekdays: [1],
        intervalWeeks: 1,
        startDate: "2026-11-02",
        time: null,
      },
    ],
    teams: [
      {
        id: "shared",
        name: "Shared",
        shareAbsences: true,
        memberIds: ["ada", "linus"],
      },
      {
        id: "private",
        name: "Private",
        shareAbsences: false,
        memberIds: ["ada", "grace"],
      },
    ],
    absences: [
      {
        id: "a1",
        memberId: "ada",
        type: "vacation",
        startDate: "2026-12-07",
        endDate: "2026-12-07",
        startTime: null,
        endTime: null,
        note: "Ada's note",
        status: "approved",
        reviewedBy: null,
        reviewedAt: null,
      },
      {
        id: "l1",
        memberId: "linus",
        type: "sick",
        startDate: "2026-12-14",
        endDate: "2026-12-15",
        startTime: null,
        endTime: null,
        note: "Flu",
        status: "approved",
        reviewedBy: null,
        reviewedAt: null,
      },
      {
        id: "g1",
        memberId: "grace",
        type: "vacation",
        startDate: "2026-12-14",
        endDate: "2026-12-18",
        startTime: null,
        endTime: null,
        note: "",
        status: "approved",
        reviewedBy: null,
        reviewedAt: null,
      },
      {
        id: "t1",
        memberId: "alan",
        type: "vacation",
        startDate: "2026-12-14",
        endDate: "2026-12-18",
        startTime: null,
        endTime: null,
        note: "",
        status: "approved",
        reviewedBy: null,
        reviewedAt: null,
      },
      {
        id: "old",
        memberId: "ada",
        type: "other",
        startDate: "2025-01-01",
        endDate: "2025-01-02",
        startTime: null,
        endTime: null,
        note: "",
        status: "approved",
        reviewedBy: null,
        reviewedAt: null,
      },
    ],
    occurrences: {},
    holidayCalendars: [],
  };
}

function uids(state: MaintenanceState, memberId: string): string[] {
  return buildFeedEvents(state, memberId, today).map((event) => event.uid);
}

describe("visibleAbsenceMemberIds", () => {
  test("includes yourself and members of sharing teams only", () => {
    expect([...visibleAbsenceMemberIds(makeState(), "ada")].sort()).toEqual([
      "ada",
      "linus",
    ]);
    expect([...visibleAbsenceMemberIds(makeState(), "grace")]).toEqual([
      "grace",
    ]);
    expect([...visibleAbsenceMemberIds(makeState(), "alan")]).toEqual(["alan"]);
  });

  test("one sharing team is enough when people share several teams", () => {
    const state = makeState();
    state.teams.push({
      id: "both",
      name: "Both",
      shareAbsences: true,
      memberIds: ["grace", "ada"],
    });
    expect(visibleAbsenceMemberIds(state, "grace").has("ada")).toBe(true);
  });
});

describe("buildFeedEvents", () => {
  test("contains only the person's own assigned tasks", () => {
    const ids = uids(makeState(), "ada");
    expect(ids.some((id) => id.startsWith("occurrence-ada-task:"))).toBe(true);
    expect(ids.some((id) => id.startsWith("occurrence-linus-task:"))).toBe(
      false,
    );
  });

  test("covers 4 weeks back and 26 weeks ahead", () => {
    const dates = buildFeedEvents(makeState(), "ada", today)
      .flatMap((event) => ("date" in event ? [event.date] : []))
      .sort();
    expect(dates[0]).toBe("2026-11-02");
    expect(dates.at(-1)).toBe("2027-05-31");
  });

  test("shows own and shared-team absences but not private-team or unrelated ones", () => {
    const ids = uids(makeState(), "ada");
    expect(ids).toContain("absence-a1@maintenance-planner");
    expect(ids).toContain("absence-l1@maintenance-planner");
    expect(ids).not.toContain("absence-g1@maintenance-planner");
    expect(ids).not.toContain("absence-t1@maintenance-planner");
    expect(ids).not.toContain("absence-old@maintenance-planner");
  });

  test("leaves out what the member's features turn off", () => {
    const events = (features: Feature[]) =>
      buildFeedEvents(makeState(), "ada", today, features).map(
        (event) => event.uid,
      );
    const noPlan = events(["absences", "teams"]);
    expect(noPlan.some((id) => id.startsWith("occurrence-"))).toBe(false);
    expect(noPlan).toContain("absence-l1@maintenance-planner");
    const noTeams = events(["planning", "absences"]);
    expect(noTeams).toContain("absence-a1@maintenance-planner");
    expect(noTeams).not.toContain("absence-l1@maintenance-planner");
    expect(
      events(["planning", "teams"]).some((id) => id.startsWith("absence-")),
    ).toBe(false);
  });

  test("hides teammates' absences once sharing is turned off", () => {
    const state = makeState();
    const [team] = state.teams;
    if (!team) throw new Error("Fixture team is required.");
    team.shareAbsences = false;
    expect(uids(state, "ada")).not.toContain("absence-l1@maintenance-planner");
    expect(uids(state, "ada")).toContain("absence-a1@maintenance-planner");
  });

  test("keeps notes on your own absences only", () => {
    const events = buildFeedEvents(makeState(), "ada", today);
    const own = events.find((event) => event.uid.startsWith("absence-a1"));
    const other = events.find((event) => event.uid.startsWith("absence-l1"));
    expect(own?.description).toBe("Ada's note");
    expect(other?.description).toBeUndefined();
    expect(other?.summary).toBe("Linus – Sick");
  });

  test("renders a partial-day absence as a timed event", () => {
    const state = makeState();
    state.absences.push({
      id: "dentist",
      memberId: "ada",
      type: "other",
      startDate: "2026-12-02",
      endDate: "2026-12-02",
      startTime: "14:00",
      endTime: "15:30",
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const event = buildFeedEvents(state, "ada", today).find(
      (item) => item.uid === "absence-dentist@maintenance-planner",
    );
    expect(event).toMatchObject({
      date: "2026-12-02",
      time: "14:00",
      durationMinutes: 90,
      dailyCount: 1,
    });
  });

  test("repeats a partial-day absence on every date of its range", () => {
    const state = makeState();
    state.absences.push({
      id: "part-time",
      memberId: "ada",
      type: "other",
      startDate: "2027-01-04",
      endDate: "2027-01-15",
      startTime: "08:00",
      endTime: "12:00",
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const event = buildFeedEvents(state, "ada", today).find(
      (item) => item.uid === "absence-part-time@maintenance-planner",
    );
    expect(event).toMatchObject({
      date: "2027-01-04",
      time: "08:00",
      durationMinutes: 240,
      dailyCount: 12,
    });
  });
});
