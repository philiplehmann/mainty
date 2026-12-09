import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { describeSchedule, weeklySchedule } from "../../shared/availability";
import {
  Avatar,
  Badge,
  Button,
  CardGrid,
  CardLink,
  Checkbox,
  Icon,
  Input,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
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
  const showInactive = search.inactive ?? true;
  const setShowInactive = (value: boolean) =>
    void setSearch({
      search: { inactive: value ? undefined : false },
      replace: true,
    });
  const year = Number(today.slice(0, 4));
  const inactiveCount = state.team.filter((person) => !person.active).length;
  const people = [...state.team]
    .filter((person) => showInactive || person.active)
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
              onSubmit={(event) => {
                event.preventDefault();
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
                ).then((saved) => {
                  if (!saved) return;
                  form.reset();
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
            </form>
          </Panel>
        )}
        <CardGrid as="ul" columns={3} label="Members">
          {people.map((person) => {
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
                      {away && <Badge tone="blue">Away today</Badge>}
                      {pending > 0 && (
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
                    <span className="mt-1 block text-[11px] text-stone-500">
                      Holiday {year}: <HolidayUsed memberId={person.id} />
                      {person.vacationDays !== null
                        ? ` of ${formatAmount(person.vacationDays)} days`
                        : " days"}
                    </span>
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
