import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
	Button,
	EmptyState,
	Field,
	PageHeading,
	Panel,
} from "../components/ui";
import { fetchAudit } from "../lib/api";
import type { AuditChanges, AuditEvent } from "../types";
import type { ViewProps } from "./shared";

const entityTypes: { value: string; label: string }[] = [
	{ value: "", label: "Everything" },
	{ value: "organization", label: "Organization" },
	{ value: "member", label: "Team members & roles" },
	{ value: "schedule", label: "Working schedules" },
	{ value: "absence", label: "Absences" },
	{ value: "task", label: "Tasks" },
	{ value: "group", label: "Groups" },
	{ value: "team", label: "Teams" },
	{ value: "occurrence", label: "Task completion & assignment" },
	{ value: "time_entry", label: "Time tracking" },
	{ value: "expense", label: "Expenses" },
];

function formatTimestamp(iso: string): string {
	return new Intl.DateTimeFormat("en-US", {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).format(new Date(iso));
}

function formatValue(value: unknown): string {
	if (value === null || value === undefined || value === "") return "—";
	if (typeof value === "string") return value;
	return JSON.stringify(value, null, 2);
}

function ChangeDetails({ changes }: { changes: AuditChanges }) {
	if ("before" in changes || "after" in changes) {
		const record = (changes.after ?? changes.before) as unknown;
		return (
			<pre className="max-h-64 overflow-auto rounded-md bg-stone-50 p-2 text-[10px] leading-4 text-stone-600">
				{formatValue(record)}
			</pre>
		);
	}
	return (
		<table className="w-full text-left text-[11px]">
			<thead className="text-[10px] uppercase tracking-wide text-stone-400">
				<tr>
					<th className="py-1 pr-3 font-semibold">Field</th>
					<th className="py-1 pr-3 font-semibold">Before</th>
					<th className="py-1 font-semibold">After</th>
				</tr>
			</thead>
			<tbody>
				{Object.entries(
					changes as Record<string, { from: unknown; to: unknown }>,
				).map(([field, change]) => (
					<tr key={field} className="border-t border-stone-100 align-top">
						<td className="py-1 pr-3 font-semibold text-stone-600">{field}</td>
						<td className="py-1 pr-3 text-red-700">
							<pre className="max-h-40 overflow-auto whitespace-pre-wrap">
								{formatValue(change.from)}
							</pre>
						</td>
						<td className="py-1 text-emerald-800">
							<pre className="max-h-40 overflow-auto whitespace-pre-wrap">
								{formatValue(change.to)}
							</pre>
						</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

function EventRow({ event }: { event: AuditEvent }) {
	return (
		<li className="rounded-lg border border-stone-100 bg-white p-3">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<p className="text-xs font-semibold text-slate-700">{event.summary}</p>
				<time dateTime={event.at} className="text-[10px] text-stone-400">
					{formatTimestamp(event.at)}
				</time>
			</div>
			<div className="mt-1 text-[11px] text-stone-500">
				by {event.actorName}
				{event.actorUserId ? "" : " (system)"} · {event.action}
			</div>
			{event.changes && (
				<details className="mt-2">
					<summary className="cursor-pointer text-[11px] font-semibold text-emerald-700">
						Details
					</summary>
					<div className="mt-2">
						<ChangeDetails changes={event.changes} />
					</div>
				</details>
			)}
		</li>
	);
}

export function AuditView({ orgId }: ViewProps) {
	const [entityType, setEntityType] = useState("");
	const query = useInfiniteQuery({
		queryKey: ["audit", orgId, entityType],
		queryFn: ({ pageParam }) =>
			fetchAudit(orgId, {
				before: pageParam,
				entityType: entityType || undefined,
			}),
		initialPageParam: undefined as number | undefined,
		getNextPageParam: (last) =>
			last.hasMore ? last.events.at(-1)?.id : undefined,
	});
	const events = query.data?.pages.flatMap((page) => page.events) ?? [];
	return (
		<>
			<PageHeading
				eyebrow="Organization · History"
				title="Audit log"
				subtitle="Every change to the plan, the team, time tracking and expenses, with who made it and when. Entries can't be edited or removed."
			/>
			<Panel title="Changes" subtitle="Newest first.">
				<div className="mb-4 flex flex-wrap items-end gap-3">
					<Field label="Show">
						<select
							value={entityType}
							onChange={(event) => setEntityType(event.currentTarget.value)}
							className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
						>
							{entityTypes.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</Field>
					<Button onClick={() => void query.refetch()}>Refresh</Button>
				</div>
				{query.isLoading ? (
					<EmptyState>Loading the audit log…</EmptyState>
				) : query.isError ? (
					<EmptyState>{query.error.message}</EmptyState>
				) : events.length ? (
					<>
						<ol aria-label="Audit log" className="grid gap-2">
							{events.map((event) => (
								<EventRow key={event.id} event={event} />
							))}
						</ol>
						{query.hasNextPage && (
							<div className="mt-3 flex justify-center">
								<Button
									disabled={query.isFetchingNextPage}
									onClick={() => void query.fetchNextPage()}
								>
									Load older changes
								</Button>
							</div>
						)}
					</>
				) : (
					<EmptyState>No changes recorded yet.</EmptyState>
				)}
			</Panel>
		</>
	);
}
