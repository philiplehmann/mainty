import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  absenceOn,
  describeSchedule,
  weeklySchedule,
} from "../../shared/availability";
import { isEmail } from "../../shared/email";
import type { MaintenanceState } from "../../shared/types";
import {
  Avatar,
  Badge,
  CardGrid,
  CardLink,
  Checkbox,
  EmptyState,
  Icon,
  Input,
  ListFilter,
  matchesFilter,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
import { avatarUrl } from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { useDirtyForm } from "../lib/unsaved";
import { useMemberSummary } from "../lib/use-member-summary";
import { useOrg } from "../org/context";
import { formatAmount, idFor, roleLabels } from "../org/format";

const route = getRouteApi("/o/$slug/members/");

type Member = MaintenanceState["team"][number];

interface NewMemberValues {
  name: string;
  email: string;
}

/** A new member with the default Monday–Friday schedule. */
function newMember(id: string, values: NewMemberValues): Member {
  return {
    id,
    name: values.name.trim(),
    email: values.email.trim() || null,
    accountLinked: false,
    role: "member",
    active: true,
    schedule: weeklySchedule(),
    weeklyHours: null,
    vacationDays: null,
    holidayCalendarId: null,
  };
}

/** The roster: everyone in the organization, with a link to their page. */
export function MembersView() {
  const { org, state, viewer, today, save, saving } = useOrg();
  const navigate = useNavigate();
  const search = route.useSearch();
  const setSearch = route.useNavigate();
  const addForm = useDirtyForm();
  const [addError, setAddError] = useState("");
  const [newId, setNewId] = useState(() => idFor("member"));
  const form = useAppForm({
    defaultValues: { name: "", email: "" } as NewMemberValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.team.items,
        (values: NewMemberValues) => newMember(newId, values),
        {
          fields: { name: "", email: "" },
          check: ({ email }) =>
            email.trim() && !isEmail(email.trim())
              ? { "": "The email is invalid." }
              : {},
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value, formApi }) => {
      setAddError("");
      const person = newMember(newId, value);
      const draft = structuredClone(state);
      draft.team.push(person);
      const saved = await save(
        draft,
        `${person.name} added to the team with a Mon–Fri schedule.`,
        { onError: setAddError },
      );
      if (!saved) return;
      formApi.reset();
      addForm.reset();
      setNewId(idFor("member"));
      void navigate({
        to: "/o/$slug/members/$memberId",
        params: { slug: org, memberId: person.id },
      });
    },
  });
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
              data-testid="members-show-inactive"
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
              noValidate
              onSubmit={submitForm(form)}
            >
              <form.Field name="name">
                {(field) => (
                  <Input
                    name={field.name}
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.currentTarget.value)
                    }
                    onBlur={field.handleBlur}
                    placeholder="Name"
                    aria-label="New member name"
                    data-testid="member-new-name"
                    className="min-w-48 flex-1 basis-48"
                  />
                )}
              </form.Field>
              <form.Field name="email">
                {(field) => (
                  <Input
                    name={field.name}
                    type="email"
                    value={field.state.value}
                    onChange={(event) =>
                      field.handleChange(event.currentTarget.value)
                    }
                    onBlur={field.handleBlur}
                    placeholder="Email for account link"
                    aria-label="New member email"
                    data-testid="member-new-email"
                    className="min-w-48 flex-1 basis-48"
                  />
                )}
              </form.Field>
              <form.AppForm>
                <form.SubmitButton
                  icon="plus"
                  disabled={saving}
                  testId="member-add"
                >
                  Add member
                </form.SubmitButton>
                <div className="basis-full empty:hidden">
                  <form.FormErrors error={addError} />
                </div>
              </form.AppForm>
            </form>
          </Panel>
        )}
        {state.team.length > 10 && (
          <div className="max-w-xl">
            <ListFilter
              label="Find a member by name or email"
              testId="member-search"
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
        <CardGrid as="ul" columns={3} label="Members" testId="member-list">
          {people.map((person) => {
            const absences = viewer.features.includes("absences");
            const role = person.role ?? "member";
            const pending = state.absences.filter(
              (absence) =>
                absence.memberId === person.id && absence.status === "pending",
            ).length;
            const away = Boolean(absenceOn(state.absences, person.id, today));
            return (
              <li key={person.id} data-testid={`member-card-${person.id}`}>
                <CardLink
                  to="/o/$slug/members/$memberId"
                  params={{ slug: org, memberId: person.id }}
                  aria-label={`Open ${person.name}`}
                  className={person.active ? undefined : "opacity-60"}
                >
                  <Avatar
                    name={person.name}
                    src={avatarUrl(org, person)}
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
