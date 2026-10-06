import { describe, expect, test } from "bun:test";
import { buildPlan } from "./scheduler";
import type { MaintenanceState, Weekday } from "./types";

function makeState(): MaintenanceState {
	const team = ["Ada", "Linus", "Grace"].map((name) => ({
		id: name.toLowerCase(),
		name,
		email: null,
		accountLinked: false,
		active: true,
		workingDays: [0, 1, 2, 3, 4, 5, 6] as Weekday[],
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
			},
		],
		absences: [],
		occurrences: {},
	};
}

describe("buildPlan", () => {
	test("covers only the affected occurrence without shifting the weekly rotation", () => {
		const state = makeState();
		state.absences.push({
			id: "leave",
			memberId: "ada",
			startDate: "2026-10-06",
			endDate: "2026-10-06",
			reason: "Annual leave",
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
			startDate: "2026-10-05",
			endDate: "2026-10-05",
			reason: "Away",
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
		ada.workingDays = [1, 2];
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
		grace.workingDays = [1, 2];
		state.occurrences["daily:2026-10-05"] = { assigneeOverrideId: "grace" };
		const monday = buildPlan(state, "2026-10-05", 1).find(
			(item) => item.date === "2026-10-05",
		);
		expect(monday?.assignedMemberId).toBe("grace");
		expect(monday?.assignmentSource).toBe("non-working");
	});
});
