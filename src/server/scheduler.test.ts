import { describe, expect, test } from "bun:test";
import { weeklySchedule } from "../shared/availability";
import type {
  AbsenceType,
  MaintenanceState,
  Weekday,
  WorkSchedule,
} from "../shared/types";
import { buildPlan, taskOccursOn } from "./scheduler";

const everyDay: Weekday[] = [0, 1, 2, 3, 4, 5, 6];

/** Every day, within the given working hours. */
function hours(startTime: string, endTime: string): WorkSchedule {
  const schedule = weeklySchedule(everyDay);
  schedule.rules = schedule.rules.map((rule) => ({
    ...rule,
    startTime,
    endTime,
  }));
  return schedule;
}

function makeState(): MaintenanceState {
  const team = ["Ada", "Linus", "Grace"].map((name) => ({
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
    groups: [
      {
        id: "ops",
        name: "Ops",
        policy: {
          mode: "rotation",
          memberIds: ["ada", "linus", "grace"],
          rotationCycle: "week",
          anchorDate: "2026-10-05",
        },
      },
    ],
    tasks: [
      {
        id: "daily",
        title: "Daily check",
        description: "",
        groupId: "ops",
        policy: null,
        weekdays: [0, 1, 2],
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

describe("buildPlan", () => {
  test("covers only the affected occurrence without shifting the weekly rotation", () => {
    const state = makeState();
    state.absences.push({
      id: "leave",
      memberId: "ada",
      type: "vacation",
      startDate: "2026-10-06",
      endDate: "2026-10-06",
      startTime: null,
      endTime: null,
      note: "Annual leave",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });

    const plan = buildPlan(state, "2026-10-05", 2);
    const monday = plan.find((item) => item.date === "2026-10-05");
    const tuesday = plan.find((item) => item.date === "2026-10-06");
    const wednesday = plan.find((item) => item.date === "2026-10-07");
    const followingMonday = plan.find((item) => item.date === "2026-10-12");

    expect(monday?.assignedMemberId).toBe("ada");
    expect(tuesday?.plannedMemberId).toBe("ada");
    expect(tuesday?.assignedMemberId).toBe("linus");
    expect(tuesday?.assignmentSource).toBe("absence");
    expect(tuesday?.unavailableMemberId).toBe("ada");
    expect(tuesday?.absenceType).toBe("vacation");
    expect(wednesday?.assignedMemberId).toBe("ada");
    expect(followingMonday?.assignedMemberId).toBe("linus");
  });

  test("keeps occurrence rotation stable and respects every-N-week schedules", () => {
    const state = makeState();
    const group = state.groups[0];
    if (!group) throw new Error("Fixture group is required.");
    group.policy.rotationCycle = "occurrence";
    const task = state.tasks[0];
    if (!task) throw new Error("Fixture task is required.");
    task.intervalWeeks = 2;
    const plan = buildPlan(state, "2026-10-05", 3);

    expect(
      plan
        .filter((item) => item.date >= "2026-10-05" && item.date < "2026-10-12")
        .map((item) => item.assignedMemberId),
    ).toEqual(["ada", "linus", "grace"]);
    expect(plan.some((item) => item.date === "2026-10-12")).toBe(false);
    expect(
      plan
        .filter((item) => item.date >= "2026-10-19" && item.date < "2026-10-26")
        .map((item) => item.assignedMemberId),
    ).toEqual(["ada", "linus", "grace"]);
  });

  test("stores completion and per-occurrence owner overrides independently", () => {
    const state = makeState();
    state.occurrences["daily:2026-10-05"] = {
      completed: true,
      assigneeOverrideId: "grace",
    };

    const monday = buildPlan(state, "2026-10-05", 1).find(
      (item) => item.date === "2026-10-05",
    );
    expect(monday?.completed).toBe(true);
    expect(monday?.plannedMemberId).toBe("ada");
    expect(monday?.assignedMemberId).toBe("grace");
    expect(monday?.assignmentSource).toBe("manual");
  });

  test("marks work uncovered when every eligible member is absent", () => {
    const state = makeState();
    state.absences = state.team.map((member) => ({
      id: `leave-${member.id}`,
      memberId: member.id,
      type: "other",
      startDate: "2026-10-05",
      endDate: "2026-10-05",
      startTime: null,
      endTime: null,
      note: "Away",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    }));

    const monday = buildPlan(state, "2026-10-05", 1).find(
      (item) => item.date === "2026-10-05",
    );
    expect(monday?.assignedMemberId).toBeNull();
    expect(monday?.assignmentSource).toBe("uncovered");
  });

  test("covers a planned member who does not work that weekday without advancing rotation", () => {
    const state = makeState();
    const ada = state.team.find((member) => member.id === "ada");
    if (!ada) throw new Error("Fixture member Ada is required.");
    ada.schedule = weeklySchedule([1, 2]);
    const plan = buildPlan(state, "2026-10-05", 2);
    const monday = plan.find((item) => item.date === "2026-10-05");
    const tuesday = plan.find((item) => item.date === "2026-10-06");
    const nextMonday = plan.find((item) => item.date === "2026-10-12");
    expect(monday?.plannedMemberId).toBe("ada");
    expect(monday?.assignedMemberId).toBe("linus");
    expect(monday?.assignmentSource).toBe("non-working");
    expect(tuesday?.assignedMemberId).toBe("ada");
    expect(nextMonday?.plannedMemberId).toBe("linus");
  });

  test("keeps an explicit manual assignment visible on a non-working day", () => {
    const state = makeState();
    const grace = state.team.find((member) => member.id === "grace");
    if (!grace) throw new Error("Fixture member Grace is required.");
    grace.schedule = weeklySchedule([1, 2]);
    state.occurrences["daily:2026-10-05"] = { assigneeOverrideId: "grace" };
    const monday = buildPlan(state, "2026-10-05", 1).find(
      (item) => item.date === "2026-10-05",
    );
    expect(monday?.assignedMemberId).toBe("grace");
    expect(monday?.assignmentSource).toBe("non-working");
  });
});

function member(state: MaintenanceState, id: string) {
  const found = state.team.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Fixture member ${id} is required.`);
  return found;
}

function dailyTask(state: MaintenanceState) {
  const task = state.tasks[0];
  if (!task) throw new Error("Fixture task is required.");
  return task;
}

function firstMember(state: MaintenanceState) {
  const member = state.team[0];
  if (!member) throw new Error("Fixture member is required.");
  return member;
}

/** Ada owns every occurrence; Linus and then Grace are her backups. */
function makeFixedState(): MaintenanceState {
  const state = makeState();
  const group = state.groups[0];
  if (!group) throw new Error("Fixture group is required.");
  group.policy.mode = "fixed";
  dailyTask(state).weekdays = everyDay;
  return state;
}

function on(state: MaintenanceState, date: string, weeks = 1) {
  const occurrence = buildPlan(state, date, weeks).find(
    (item) => item.date === date,
  );
  if (!occurrence) throw new Error(`Expected an occurrence on ${date}.`);
  return occurrence;
}

describe("buildPlan absences", () => {
  const types: AbsenceType[] = [
    "vacation",
    "sick",
    "accident",
    "military",
    "training",
    "parental",
    "compensation",
    "other",
  ];
  test.each(types)("a %s absence hands the occurrence to cover", (type) => {
    const state = makeFixedState();
    state.absences.push({
      id: "away",
      memberId: "ada",
      type,
      startDate: "2026-10-06",
      endDate: "2026-10-06",
      startTime: null,
      endTime: null,
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const tuesday = on(state, "2026-10-06");
    expect(tuesday.assignedMemberId).toBe("linus");
    expect(tuesday.assignmentSource).toBe("absence");
    expect(tuesday.absenceType).toBe(type);
  });

  test("a multi-day absence covers its first and last day but nothing outside", () => {
    const state = makeFixedState();
    state.absences.push({
      id: "military",
      memberId: "ada",
      type: "military",
      startDate: "2026-10-06",
      endDate: "2026-10-08",
      startTime: null,
      endTime: null,
      note: "Refresher course",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const plan = buildPlan(state, "2026-10-05", 1);
    const assigned = Object.fromEntries(
      plan.map((item) => [item.date, item.assignedMemberId]),
    );
    expect(assigned).toEqual({
      "2026-10-05": "ada",
      "2026-10-06": "linus",
      "2026-10-07": "linus",
      "2026-10-08": "linus",
      "2026-10-09": "ada",
      "2026-10-10": "ada",
      "2026-10-11": "ada",
    });
  });

  test("the next backup covers when the first backup is also unavailable", () => {
    const state = makeFixedState();
    state.absences.push({
      id: "sick",
      memberId: "ada",
      type: "sick",
      startDate: "2026-10-05",
      endDate: "2026-10-05",
      startTime: null,
      endTime: null,
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    member(state, "linus").schedule = weeklySchedule([1, 2, 3, 4]);
    const monday = on(state, "2026-10-05");
    expect(monday.assignedMemberId).toBe("grace");
    expect(monday.assignmentSource).toBe("absence");
    expect(monday.unavailableMemberId).toBe("ada");
  });

  test("an absence overrides a manual assignment and cover starts after that person", () => {
    const state = makeFixedState();
    state.occurrences["daily:2026-10-05"] = { assigneeOverrideId: "linus" };
    state.absences.push({
      id: "training",
      memberId: "linus",
      type: "training",
      startDate: "2026-10-05",
      endDate: "2026-10-05",
      startTime: null,
      endTime: null,
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    const monday = on(state, "2026-10-05");
    expect(monday.assignedMemberId).toBe("grace");
    expect(monday.assignmentSource).toBe("absence");
    expect(monday.unavailableMemberId).toBe("linus");
    expect(monday.absenceType).toBe("training");
  });

  test("a manual assignment to an inactive person falls back to the plan", () => {
    const state = makeFixedState();
    member(state, "grace").active = false;
    state.occurrences["daily:2026-10-05"] = { assigneeOverrideId: "grace" };
    const monday = on(state, "2026-10-05");
    expect(monday.assignedMemberId).toBe("ada");
    expect(monday.assignmentSource).toBe("planned");
  });
});

describe("buildPlan working schedules", () => {
  test("an every-two-weeks pattern makes the owner unavailable in off weeks", () => {
    const state = makeFixedState();
    const ada = member(state, "ada");
    ada.schedule = weeklySchedule(everyDay, "2026-10-05");
    const [rule] = ada.schedule.rules;
    if (rule) rule.intervalWeeks = 2;
    const plan = buildPlan(state, "2026-10-05", 3);
    const mondays = ["2026-10-05", "2026-10-12", "2026-10-19"].map((date) =>
      plan.find((item) => item.date === date),
    );
    expect(mondays.map((item) => item?.assignedMemberId)).toEqual([
      "ada",
      "linus",
      "ada",
    ]);
    expect(mondays[1]?.assignmentSource).toBe("non-working");
    expect(mondays[1]?.unavailableMemberId).toBe("ada");
  });

  test("alternating-week patterns combine into one schedule", () => {
    const state = makeFixedState();
    member(state, "ada").schedule = {
      rules: [
        {
          id: "week-a",
          weekdays: [0, 1],
          startTime: null,
          endTime: null,
          intervalWeeks: 2,
          startDate: "2026-10-05",
          endDate: null,
        },
        {
          id: "week-b",
          weekdays: [3, 4],
          startTime: null,
          endTime: null,
          intervalWeeks: 2,
          startDate: "2026-10-12",
          endDate: null,
        },
      ],
      exceptions: [],
    };
    const plan = buildPlan(state, "2026-10-05", 2);
    const adaDays = plan
      .filter((item) => item.assignedMemberId === "ada")
      .map((item) => item.date);
    expect(adaDays).toEqual([
      "2026-10-05",
      "2026-10-06",
      "2026-10-15",
      "2026-10-16",
    ]);
  });

  test("a pattern only applies between its start and end dates", () => {
    const state = makeFixedState();
    member(state, "ada").schedule = {
      rules: [
        {
          id: "contract",
          weekdays: everyDay,
          startTime: null,
          endTime: null,
          intervalWeeks: 1,
          startDate: "2026-10-07",
          endDate: "2026-10-13",
        },
      ],
      exceptions: [],
    };
    const plan = buildPlan(state, "2026-10-05", 2);
    const assignedTo = (date: string) =>
      plan.find((item) => item.date === date)?.assignedMemberId;
    expect(assignedTo("2026-10-06")).toBe("linus");
    expect(assignedTo("2026-10-07")).toBe("ada");
    expect(assignedTo("2026-10-13")).toBe("ada");
    expect(assignedTo("2026-10-14")).toBe("linus");
  });

  test("a calendar day off replaces the pattern for that date only", () => {
    const state = makeFixedState();
    member(state, "ada").schedule.exceptions.push({
      date: "2026-10-06",
      working: false,
      startTime: null,
      endTime: null,
    });
    expect(on(state, "2026-10-05").assignedMemberId).toBe("ada");
    const tuesday = on(state, "2026-10-06");
    expect(tuesday.assignedMemberId).toBe("linus");
    expect(tuesday.assignmentSource).toBe("non-working");
    expect(tuesday.absenceType).toBeNull();
  });

  test("a calendar working day applies even when the pattern has that day off", () => {
    const state = makeFixedState();
    const ada = member(state, "ada");
    ada.schedule = weeklySchedule([0, 1, 2, 3, 4]);
    ada.schedule.exceptions.push({
      date: "2026-10-10",
      working: true,
      startTime: null,
      endTime: null,
    });
    expect(on(state, "2026-10-10").assignedMemberId).toBe("ada");
    expect(on(state, "2026-10-11").assignedMemberId).toBe("linus");
  });

  test("a schedule made only of calendar entries works without patterns", () => {
    const state = makeFixedState();
    member(state, "ada").schedule = {
      rules: [],
      exceptions: [
        {
          date: "2026-10-07",
          working: true,
          startTime: "08:00",
          endTime: "12:00",
        },
      ],
    };
    const plan = buildPlan(state, "2026-10-05", 1);
    expect(
      plan
        .filter((item) => item.assignedMemberId === "ada")
        .map((item) => item.date),
    ).toEqual(["2026-10-07"]);
  });

  test("a timed task needs someone working at that time; the end time is exclusive", () => {
    const state = makeFixedState();
    member(state, "ada").schedule = hours("08:00", "12:00");
    const task = dailyTask(state);
    const assignedAt = (time: string | null) => {
      task.time = time;
      return on(state, "2026-10-05");
    };
    expect(assignedAt(null).assignedMemberId).toBe("ada");
    expect(assignedAt("08:00").assignedMemberId).toBe("ada");
    expect(assignedAt("11:59").assignedMemberId).toBe("ada");
    expect(assignedAt("07:59").assignedMemberId).toBe("linus");
    const atNoon = assignedAt("12:00");
    expect(atNoon.assignedMemberId).toBe("linus");
    expect(atNoon.assignmentSource).toBe("non-working");
  });

  test("different hours on different days come from separate patterns", () => {
    const state = makeFixedState();
    member(state, "ada").schedule = {
      rules: [
        {
          id: "long-days",
          weekdays: [0, 1, 2, 3],
          startTime: "08:00",
          endTime: "17:00",
          intervalWeeks: 1,
          startDate: "2026-10-05",
          endDate: null,
        },
        {
          id: "short-friday",
          weekdays: [4],
          startTime: "08:00",
          endTime: "12:00",
          intervalWeeks: 1,
          startDate: "2026-10-05",
          endDate: null,
        },
      ],
      exceptions: [],
    };
    dailyTask(state).time = "14:00";
    expect(on(state, "2026-10-08").assignedMemberId).toBe("ada");
    expect(on(state, "2026-10-09").assignedMemberId).toBe("linus");
  });

  test("calendar hours replace the pattern hours for that date", () => {
    const state = makeFixedState();
    member(state, "ada").schedule.exceptions.push({
      date: "2026-10-05",
      working: true,
      startTime: "13:00",
      endTime: "18:00",
    });
    const task = dailyTask(state);
    task.time = "09:00";
    expect(on(state, "2026-10-05").assignedMemberId).toBe("linus");
    task.time = "15:00";
    expect(on(state, "2026-10-05").assignedMemberId).toBe("ada");
  });

  test("an occurrence is uncovered when nobody works at the task time", () => {
    const state = makeFixedState();
    for (const person of state.team) person.schedule = hours("08:00", "17:00");
    dailyTask(state).time = "20:00";
    const monday = on(state, "2026-10-05");
    expect(monday.assignedMemberId).toBeNull();
    expect(monday.assignmentSource).toBe("uncovered");
    expect(monday.unavailableMemberId).toBe("ada");
  });

  test("working-hour cover does not advance the weekly rotation", () => {
    const state = makeState();
    dailyTask(state).time = "18:00";
    member(state, "ada").schedule = hours("08:00", "17:00");
    const plan = buildPlan(state, "2026-10-05", 2);
    expect(
      plan.find((item) => item.date === "2026-10-05")?.plannedMemberId,
    ).toBe("ada");
    expect(
      plan.find((item) => item.date === "2026-10-05")?.assignedMemberId,
    ).toBe("linus");
    expect(
      plan.find((item) => item.date === "2026-10-12")?.plannedMemberId,
    ).toBe("linus");
  });
});

describe("buildPlan partial-day absences", () => {
  function withMorningOff(time: string | null, endTime = "12:00") {
    const state = makeFixedState();
    firstMember(state).schedule = hours("08:00", "17:00");
    dailyTask(state).time = time;
    state.absences.push({
      id: "morning",
      memberId: "ada",
      type: "vacation",
      startDate: "2026-10-06",
      endDate: "2026-10-06",
      startTime: "08:00",
      endTime,
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    });
    return state;
  }

  test("hands a task timed inside the hours off to cover", () => {
    const tuesday = on(withMorningOff("09:00"), "2026-10-06");
    expect(tuesday.assignedMemberId).toBe("linus");
    expect(tuesday.assignmentSource).toBe("absence");
    expect(tuesday.absenceType).toBe("vacation");
  });

  test("keeps a task timed after the hours off", () => {
    const tuesday = on(withMorningOff("14:00"), "2026-10-06");
    expect(tuesday.assignedMemberId).toBe("ada");
    expect(tuesday.assignmentSource).toBe("planned");
  });

  test("keeps an untimed task while working time is left that day", () => {
    expect(on(withMorningOff(null), "2026-10-06").assignedMemberId).toBe("ada");
  });

  test("hands an untimed task to cover when the hours off span the working day", () => {
    const tuesday = on(withMorningOff(null, "17:00"), "2026-10-06");
    expect(tuesday.assignedMemberId).toBe("linus");
    expect(tuesday.assignmentSource).toBe("absence");
  });
});

describe("taskOccursOn", () => {
  const task = {
    id: "fortnightly",
    title: "Fortnightly check",
    description: "",
    groupId: null,
    policy: null,
    weekdays: [0, 2] as Weekday[],
    intervalWeeks: 2,
    startDate: "2026-10-05",
    time: null,
  };

  test("matches only scheduled weekdays in active weeks from the start date", () => {
    expect(taskOccursOn(task, "2026-10-05")).toBe(true); // Monday, week 0
    expect(taskOccursOn(task, "2026-10-07")).toBe(true); // Wednesday, week 0
    expect(taskOccursOn(task, "2026-10-06")).toBe(false); // Tuesday
    expect(taskOccursOn(task, "2026-10-12")).toBe(false); // Monday, off week
    expect(taskOccursOn(task, "2026-10-19")).toBe(true); // Monday, week 2
    expect(taskOccursOn(task, "2026-09-28")).toBe(false); // before the start
  });
});

describe("buildPlan with many absences", () => {
  test("absences outside the planned weeks do not change the plan", () => {
    const state = makeState();
    const plain = buildPlan(state, "2026-10-05", 2);
    state.absences = Array.from({ length: 500 }, (_, index) => ({
      id: `old-${index}`,
      memberId: "ada",
      type: "vacation" as AbsenceType,
      startDate: "2020-01-01",
      endDate: "2020-01-02",
      startTime: null,
      endTime: null,
      note: "",
      status: "approved",
      reviewedBy: null,
      reviewedAt: null,
    }));
    expect(buildPlan(state, "2026-10-05", 2)).toEqual(plain);
  });
});
