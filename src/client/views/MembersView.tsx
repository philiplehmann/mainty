import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { describeSchedule, weeklySchedule } from "../../shared/availability";
import {
  Avatar,
  Badge,
  Button,
  CardGrid,
  CardLink,
  Checkbox,
  EmptyState,
  FormError,
  Icon,
  Input,
  ListFilter,
  matchesFilter,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
import { avatarUrl } from "../lib/api";
import { useDirtyForm } from "../lib/unsaved";
import { useMemberSummary } from "../lib/use-member-summary";
import { useOrg } from "../org/context";
import { formatAmount, idFor, roleLabels } from "../org/format";

const route = getRouteApi("/o/$slug/members/");

/** The roster: everyone in the organization, with a link to their page. */
export function MembersView() {
  const { org, state, viewer, today, save, saving } = useOrg();
  const navigate = useNavigate();
  const search = route.useSearch();
  const setSearch = route.useNavigate();
  const addForm = useDirtyForm();
  const [addError, setAddError] = useState("");
  const showInactive = search.inactive ?? true;
  const setShowInactive = (value: boolean) =>
    void setSearch({
      search: (prev) => ({ ...prev, inactive: value ? undefined : false }),
      replace: true,
    });
  const query = search.q ?? "";
  const setQuery = (value: string) =>
    void setSearch({
      search: (prev) => ({ ...prev, q: value || undefined }),
      replace: true,
    });
  const year = Number(today.slice(0, 4));
  const inactiveCount = state.team.filter((person) => !person.active).length;
  const listed = state.team.filter((person) => showInactive || person.active);
  const people = listed
    .filter(
      (person) =>
        matchesFilter(person.name, query) ||
        matchesFilter(person.email ?? "", query),
    )
    .sort((left, right) => Number(right.active) - Number(left.active));
  return (
    <>
      <PageHeader
        eyebrow="People"
        title="Members"
        subtitle="Everyone on the roster. Open a member to change their details, role, working schedule and absences."
        actions={
          inactiveCount > 0 && (
            <Checkbox
              label={`Show inactive (${inactiveCount})`}
              checked={showInactive}
              onChange={(event) => setShowInactive(event.currentTarget.checked)}
            />
          )
        }
      />
      <Stack>
        {viewer.isAdmin && (
          <Panel
            title="Add a member"
            subtitle="New members start with a Monday–Friday, all-day schedule. With an email, they get access when they sign in."
          >
            <form
              className="flex flex-wrap gap-2"
              {...addForm.formProps}
              onSubmit={(event) => {
                event.preventDefault();
                setAddError("");
                const form = event.currentTarget;
                const data = new FormData(form);
                const name = data.get("name")?.toString().trim() ?? "";
                if (!name) return;
                const id = idFor("member");
                const draft = structuredClone(state);
                draft.team.push({
                  id,
                  name,
                  email: String(data.get("email") ?? "").trim() || null,
                  accountLinked: false,
                  role: "member",
                  active: true,
                  schedule: weeklySchedule(),
                  weeklyHours: null,
                  vacationDays: null,
                });
                void save(
                  draft,
                  `${name} added to the team with a Mon–Fri schedule.`,
                  { onError: setAddError },
                ).then((saved) => {
                  if (!saved) return;
                  form.reset();
                  addForm.reset();
                  void navigate({
                    to: "/o/$slug/members/$memberId",
                    params: { slug: org, memberId: id },
                  });
                });
              }}
            >
              <Input
                name="name"
                required
                maxLength={80}
                placeholder="Name"
                aria-label="New member name"
                className="min-w-48 flex-1 basis-48"
              />
              <Input
                name="email"
                type="email"
                placeholder="Email for account link"
                aria-label="New member email"
                className="min-w-48 flex-1 basis-48"
              />
              <Button
                variant="primary"
                type="submit"
                icon="plus"
                disabled={saving}
              >
                Add member
              </Button>
              {addError && (
                <div className="basis-full">
                  <FormError>{addError}</FormError>
                </div>
              )}
            </form>
          </Panel>
        )}
        {state.team.length > 10 && (
          <div className="max-w-xl">
            <ListFilter
              label="Find a member by name or email"
              value={query}
              onChange={setQuery}
              shown={people.length}
              total={listed.length}
            />
          </div>
        )}
        {query && people.length === 0 && (
          <EmptyState>Nobody matches “{query}”.</EmptyState>
        )}
        <CardGrid as="ul" columns={3} label="Members">
          {people.map((person) => {
            const absences = viewer.features.includes("absences");
            const role = person.role ?? "member";
            const pending = state.absences.filter(
              (absence) =>
                absence.memberId === person.id && absence.status === "pending",
            ).length;
            const away = state.absences.some(
              (absence) =>
                absence.memberId === person.id &&
                absence.status !== "rejected" &&
                absence.startDate <= today &&
                absence.endDate >= today,
            );
            return (
              <li key={person.id}>
                <CardLink
                  to="/o/$slug/members/$memberId"
                  params={{ slug: org, memberId: person.id }}
                  aria-label={`Open ${person.name}`}
                  className={person.active ? undefined : "opacity-60"}
                >
                  <Avatar
                    name={person.name}
                    src={avatarUrl(org, person)}
                    email={person.email}
                    tone={person.active ? "green" : "muted"}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <strong className="text-sm text-slate-800">
                        {person.name}
                      </strong>
                      {person.id === viewer.teamMemberId && (
                        <Badge tone="green">You</Badge>
                      )}
                      <Badge tone={role === "member" ? "neutral" : "green"}>
                        {roleLabels[role]}
                      </Badge>
                      {!person.active && <Badge>Inactive</Badge>}
                      {absences && away && (
                        <Badge tone="blue">Away today</Badge>
                      )}
                      {absences && pending > 0 && (
                        <Badge tone="amber">{pending} pending</Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-stone-500">
                      {person.email ?? "No email"} ·{" "}
                      {person.accountLinked ? "linked" : "not signed in"}
                    </span>
                    <span className="mt-2 flex items-center gap-1.5 truncate text-[11px] text-stone-500">
                      <Icon name="clock" size={13} />
                      <span className="truncate">
                        {describeSchedule(person.schedule)}
                      </span>
                    </span>
                    {absences && (
                      <span className="mt-1 block text-[11px] text-stone-500">
                        Holiday {year}: <HolidayUsed memberId={person.id} />
                        {person.vacationDays !== null
                          ? ` of ${formatAmount(person.vacationDays)} days`
                          : " days"}
                      </span>
                    )}
                  </span>
                </CardLink>
              </li>
            );
          })}
        </CardGrid>
      </Stack>
    </>
  );
}

function HolidayUsed({ memberId }: { memberId: string }) {
  const query = useMemberSummary(memberId);
  return query.isError
    ? "Unavailable"
    : query.data
      ? formatAmount(query.data.usedVacationDays)
      : "…";
}
