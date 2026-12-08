import { Navigate } from "@tanstack/react-router";
import { useState } from "react";
import {
	AbsenceEditor,
	AbsenceList,
	absenceStatusLabel,
} from "../components/absences";
import {
	Button,
	Checkbox,
	FilterTabs,
	PageHeader,
	Select,
	Stat,
	StatGrid,
	Toolbar,
	ToolbarField,
} from "../components/ui";
import { useOrg } from "../org/context";
import { type AbsenceStatus, absenceStatusValues } from "../types";

/**
 * Every absence in the organization for administrators, starting with the
 * requests that wait for a decision. Team members go to their own absences.
 */
export function AbsencesView() {
	const { org, state, viewer, today } = useOrg();
	const [status, setStatus] = useState<AbsenceStatus | "all">("pending");
	const [memberId, setMemberId] = useState("__all");
	const [includePast, setIncludePast] = useState(false);
	const [adding, setAdding] = useState(false);
	if (!viewer.isAdmin)
		return (
			<Navigate
				to="/o/$slug/members/$memberId/absences"
				params={{ slug: org, memberId: viewer.teamMemberId }}
				replace
			/>
		);
	const count = (value: AbsenceStatus) =>
		state.absences.filter((absence) => absence.status === value).length;
	const awayToday = new Set(
		state.absences
			.filter(
				(absence) =>
					absence.status !== "rejected" &&
					absence.startDate <= today &&
					absence.endDate >= today,
			)
			.map((absence) => absence.memberId),
	).size;
	const shown = state.absences.filter(
		(absence) =>
			(status === "all" || absence.status === status) &&
			(memberId === "__all" || absence.memberId === memberId) &&
			// Open requests stay visible until they are decided, even in the past.
			(includePast || absence.status === "pending" || absence.endDate >= today),
	);
	return (
		<>
			<PageHeader
				eyebrow="People · Time away"
				title="Absence requests"
				subtitle="Approve or reject requested time off and answer questions about it. Absences you record yourself are approved right away."
				actions={
					<Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
						Record absence
					</Button>
				}
			/>
			<StatGrid columns={4}>
				<Stat
					icon="away"
					value={count("pending")}
					label="waiting for a decision"
					tone="amber"
				/>
				<Stat
					icon="check"
					value={count("approved")}
					label="approved"
					tone="green"
				/>
				<Stat
					icon="close"
					value={count("rejected")}
					label="rejected"
					tone="red"
				/>
				<Stat
					icon="users"
					value={awayToday}
					label="people away today"
					tone="blue"
				/>
			</StatGrid>
			<Toolbar
				end={
					<>
						<ToolbarField label="Person">
							<Select
								size="sm"
								aria-label="Filter by person"
								value={memberId}
								onChange={(event) => setMemberId(event.currentTarget.value)}
							>
								<option value="__all">Everyone</option>
								{state.team.map((person) => (
									<option key={person.id} value={person.id}>
										{person.name}
									</option>
								))}
							</Select>
						</ToolbarField>
						<Checkbox
							label="Include past"
							checked={includePast}
							onChange={(event) => setIncludePast(event.currentTarget.checked)}
						/>
					</>
				}
			>
				<FilterTabs
					label="Filter by status"
					value={status}
					onChange={setStatus}
					options={[
						...absenceStatusValues.map((value) => ({
							value,
							label: absenceStatusLabel[value],
							count: count(value),
						})),
						{ value: "all" as const, label: "All" },
					]}
				/>
			</Toolbar>
			<AbsenceList
				absences={shown}
				showMember
				empty={
					status === "pending"
						? "No requests are waiting for a decision."
						: "No absences match these filters."
				}
			/>
			{adding && <AbsenceEditor onClose={() => setAdding(false)} />}
		</>
	);
}
