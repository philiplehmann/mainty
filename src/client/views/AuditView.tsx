import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import type { AuditChanges, AuditEvent } from "../../shared/types";
import {
	Button,
	Card,
	CardHeader,
	Cell,
	EmptyState,
	PageHeader,
	Panel,
	Row,
	Select,
	Table,
	Toolbar,
	ToolbarField,
} from "../components/ui";
import { fetchAudit } from "../lib/api";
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
		<Table headers={["Field", "Before", "After"]}>
			{Object.entries(
				changes as Record<string, { from: unknown; to: unknown }>,
			).map(([field, change]) => (
				<Row key={field}>
					<Cell strong>{field}</Cell>
					<Cell tone="negative">
						<pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap">
							{formatValue(change.from)}
						</pre>
					</Cell>
					<Cell tone="positive">
						<pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap">
							{formatValue(change.to)}
						</pre>
					</Cell>
				</Row>
			))}
		</Table>
	);
}

function EventRow({ event }: { event: AuditEvent }) {
	return (
		<Card as="li" padding="sm">
			<CardHeader
				title={<span className="text-xs">{event.summary}</span>}
				actions={
					<time dateTime={event.at} className="text-[10px] text-stone-400">
						{formatTimestamp(event.at)}
					</time>
				}
			>
				<span className="text-[11px]">
					by {event.actorName}
					{event.actorUserId ? "" : " (system)"} · {event.action}
				</span>
			</CardHeader>
			{event.changes && (
				<details className="mt-2">
					<summary className="cursor-pointer text-[11px] font-semibold text-emerald-800">
						Details
					</summary>
					<div className="mt-2">
						<ChangeDetails changes={event.changes} />
					</div>
				</details>
			)}
		</Card>
	);
}

const route = getRouteApi("/o/$slug/audit");

export function AuditView({ org }: ViewProps) {
	const search = route.useSearch();
	const navigate = route.useNavigate();
	const entityType = search.entity ?? "";
	const setEntityType = (value: string) =>
		void navigate({ search: { entity: value || undefined }, replace: true });
	const query = useInfiniteQuery({
		queryKey: ["audit", org, entityType],
		queryFn: ({ pageParam }) =>
			fetchAudit(org, {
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
			<PageHeader
				eyebrow="Administration · History"
				title="Audit log"
				subtitle="Every change to the plan, the team, time tracking and expenses, with who made it and when. Entries can't be edited or removed."
				actions={
					<Button icon="repeat" onClick={() => void query.refetch()}>
						Refresh
					</Button>
				}
			/>
			<Toolbar>
				<ToolbarField label="Show">
					<Select
						size="sm"
						value={entityType}
						onChange={(event) => setEntityType(event.currentTarget.value)}
					>
						{entityTypes.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</Select>
				</ToolbarField>
			</Toolbar>
			<Panel title="Changes" subtitle="Newest first.">
				{query.isLoading ? (
					<EmptyState>Loading the audit log…</EmptyState>
				) : query.isError ? (
					<EmptyState>{query.error.message}</EmptyState>
				) : events.length ? (
					<>
						<ol aria-label="Audit log" className="m-0 grid gap-2 p-0">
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
