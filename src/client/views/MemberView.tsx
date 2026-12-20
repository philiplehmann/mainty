import { Link, Outlet, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { isEffective } from "../../shared/absence-review";
import {
  absenceOn,
  describeRule,
  describeSchedule,
} from "../../shared/availability";
import { isEmail } from "../../shared/email";
import type { Feature } from "../../shared/features";
import { publicHolidaysOf } from "../../shared/holidays";
import { canManageMember } from "../../shared/permissions";
import type { MaintenanceState } from "../../shared/types";
import { AbsenceEditor, AbsenceList } from "../components/absences";
import { CalendarLinkPanel } from "../components/CalendarLinkPanel";
import { MemberFeaturesPanel } from "../components/features";
import { PaymentDetailsPanel } from "../components/finance";
import { ImagePicker } from "../components/image-picker";
import { ScheduleEditor } from "../components/schedule";
import { TimeFormatPanel } from "../components/TimeFormatPanel";
import {
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Columns,
  CountBadge,
  DetailList,
  EmptyState,
  FormActions,
  FormGrid,
  formatDate,
  Hint,
  Item,
  ItemList,
  Notice,
  PageHeader,
  Panel,
  SectionHeading,
  Select,
  Stat,
  StatGrid,
  TabLink,
  Tabs,
  TextLink,
} from "../components/ui";
import {
  avatarUrl,
  orgPath,
  sendChange,
  setAvatar,
  setMemberRole,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { useDirtyForm } from "../lib/unsaved";
import { useMemberSummary } from "../lib/use-member-summary";
import { usePlan } from "../lib/use-plan";
import { useOrg } from "../org/context";
import { dateRange, formatAmount, roleLabels } from "../org/format";

type Member = MaintenanceState["team"][number];

const shortDate = { month: "short", day: "numeric", year: "numeric" } as const;

function useMember(): Member | undefined {
  const { memberId } = useParams({ from: "/o/$slug/members/$memberId" });
  return useOrg().state.team.find((person) => person.id === memberId);
}

/** One person: header and tabs for their settings and their absences. */
export function MemberLayout() {
  const { org, state, viewer } = useOrg();
  const person = useMember();
  if (!person)
    return (
      <EmptyState testId="member-not-found">
        This person isn’t on the roster of {viewer.organizationName}.{" "}
        <TextLink
          to="/o/$slug/members"
          params={{ slug: org }}
          data-testid="member-not-found-back"
        >
          Back to members
        </TextLink>
      </EmptyState>
    );
  const role = person.role ?? "member";
  const pending = state.absences.filter(
    (absence) => absence.memberId === person.id && absence.status === "pending",
  ).length;
  return (
    <>
      <Breadcrumbs>
        <Link
          to="/o/$slug/members"
          params={{ slug: org }}
          className="font-semibold hover:text-emerald-800"
        >
          Members
        </Link>
        <span className="text-slate-700">{person.name}</span>
      </Breadcrumbs>
      <PageHeader
        title={person.name}
        leading={
          <Avatar
            name={person.name}
            src={avatarUrl(org, person)}
            size="lg"
            tone={person.active ? "green" : "muted"}
          />
        }
        meta={
          <>
            <Badge tone={role === "member" ? "neutral" : "green"}>
              {roleLabels[role]}
            </Badge>
            {!person.active && (
              <Badge tone="red" testId="member-inactive">
                Inactive
              </Badge>
            )}
            {person.id === viewer.teamMemberId && (
              <Badge tone="green">This is you</Badge>
            )}
            <span>{person.email ?? "No email"}</span>
            <span>·</span>
            <span data-testid="member-account-status">
              {person.accountLinked ? "Account linked" : "Not signed in yet"}
            </span>
          </>
        }
      />
      {viewer.features.includes("absences") && (
        <Tabs label="Member sections">
          <TabLink
            to="/o/$slug/members/$memberId"
            params={{ slug: org, memberId: person.id }}
            activeOptions={{ exact: true }}
            data-testid="member-tab-profile"
          >
            Profile & settings
          </TabLink>
          <TabLink
            to="/o/$slug/members/$memberId/absences"
            params={{ slug: org, memberId: person.id }}
            data-testid="member-tab-absences"
          >
            Absences
            <CountBadge count={pending} label="waiting for approval" />
          </TabLink>
        </Tabs>
      )}
      <Outlet />
    </>
  );
}

function HolidaySummary({ person }: { person: Member }) {
  const { org, state, today } = useOrg();
  const year = Number(today.slice(0, 4));
  const summary = useMemberSummary(person.id);
  const used = summary.data?.usedVacationDays ?? 0;
  const limit = person.vacationDays;
  const over = limit !== null && used > limit;
  const pending = state.absences.filter(
    (absence) => absence.memberId === person.id && absence.status === "pending",
  ).length;
  return (
    <Panel
      title={`Holiday ${year}`}
      subtitle="Working days of approved and pending holiday this calendar year."
    >
      <div className="flex items-baseline gap-2">
        <span
          className={`font-mono text-3xl font-bold ${over ? "text-red-700" : "text-slate-800"}`}
        >
          {summary.isError
            ? "Unavailable"
            : summary.isPending
              ? "…"
              : formatAmount(used)}
        </span>
        <span data-testid="holiday-used-of" className="text-sm text-stone-500">
          {limit !== null
            ? `of ${formatAmount(limit)} days used`
            : `day${used === 1 ? "" : "s"} taken · no entitlement set`}
        </span>
      </div>
      {limit !== null && (
        <>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-stone-100">
            <div
              className={`h-full rounded-full ${over ? "bg-red-500" : "bg-emerald-600"}`}
              style={{
                width: `${Math.min(100, limit ? (used / limit) * 100 : 100)}%`,
              }}
            />
          </div>
          <p
            data-testid="holiday-left"
            className={`mb-0 mt-2 text-xs ${over ? "font-semibold text-red-700" : "text-stone-500"}`}
          >
            {over
              ? `${formatAmount(used - limit)} days over the entitlement`
              : `${formatAmount(limit - used)} days left`}
          </p>
        </>
      )}
      <div className="mt-3">
        <TextLink
          to="/o/$slug/members/$memberId/absences"
          params={{ slug: org, memberId: person.id }}
        >
          {pending
            ? `${pending} request${pending === 1 ? "" : "s"} waiting for approval →`
            : "See all absences →"}
        </TextLink>
      </div>
    </Panel>
  );
}

interface DetailsFormValues {
  name: string;
  email: string;
  weeklyHours: string;
  vacationDays: string;
  holidayCalendarId: string;
  active: boolean;
}

/** A number field where empty means "not set". */
function optionalNumber(value: string): number | null {
  return value.trim() ? Number(value) : null;
}

function memberFromForm(person: Member, values: DetailsFormValues): Member {
  return {
    ...person,
    name: values.name.trim(),
    email: values.email.trim() || null,
    // The owner is always active.
    active: person.role === "owner" || values.active,
    weeklyHours: optionalNumber(values.weeklyHours),
    vacationDays: optionalNumber(values.vacationDays),
    holidayCalendarId: values.holidayCalendarId || null,
  };
}

function DetailsPanel({ person }: { person: Member }) {
  const { viewer } = useOrg();
  return (
    <Panel
      title="Details"
      subtitle={
        viewer.isAdmin
          ? "The email links this entry to a sign-in. Inactive people are left out of rotations and cover."
          : "Administrators manage names, emails and contracts."
      }
    >
      <DetailsForm
        key={`${person.name}|${person.email}|${person.active}|${person.weeklyHours}|${person.vacationDays}|${person.holidayCalendarId}`}
        person={person}
      />
    </Panel>
  );
}

function DetailsForm({ person }: { person: Member }) {
  const { org, state, viewer, saving, save } = useOrg();
  const readOnly = !viewer.isAdmin;
  const isOwner = person.role === "owner";
  const emailLocked = person.accountLinked && !isOwner;
  const { dirty, reset, formProps } = useDirtyForm();
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: {
      name: person.name,
      email: person.email ?? "",
      weeklyHours: person.weeklyHours?.toString() ?? "",
      vacationDays: person.vacationDays?.toString() ?? "",
      holidayCalendarId: person.holidayCalendarId ?? "",
      active: person.active,
    } as DetailsFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.team.items,
        (values: DetailsFormValues) => memberFromForm(person, values),
        {
          check: ({ email }) =>
            email.trim() && !isEmail(email.trim())
              ? { email: "The email is invalid." }
              : {},
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      if (readOnly) return;
      setError("");
      const updated = memberFromForm(person, value);
      const draft = structuredClone(state);
      draft.team = draft.team.map((candidate) =>
        candidate.id === person.id ? updated : candidate,
      );
      const saved = await save(draft, "Team member updated.", {
        onError: setError,
      });
      if (saved) reset();
    },
  });
  return (
    <form
      aria-label={`Details for ${person.name}`}
      data-testid="member-details"
      {...formProps}
      noValidate
      onSubmit={submitForm(form)}
    >
      <FormGrid columns={2}>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Name"
              disabled={readOnly}
              testId="member-details-name"
            />
          )}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Email"
              testId="member-details-email"
              hint={
                emailLocked
                  ? "Locked to the linked account. Unlink to change it."
                  : undefined
              }
              type="email"
              placeholder="Email for account link"
              disabled={readOnly || emailLocked}
            />
          )}
        </form.AppField>
        <form.AppField name="weeklyHours">
          {(field) => (
            <field.TextField
              label="Contract hours per week"
              testId="member-details-weekly-hours"
              type="number"
              step={0.25}
              disabled={readOnly}
            />
          )}
        </form.AppField>
        <form.AppField name="vacationDays">
          {(field) => (
            <field.TextField
              label="Holiday days per year"
              testId="member-details-vacation-days"
              type="number"
              step={0.5}
              disabled={readOnly}
            />
          )}
        </form.AppField>
        <form.AppField name="holidayCalendarId">
          {(field) => (
            <field.SelectField
              label="Public holidays"
              testId="member-details-holidays"
              hint={
                viewer.isAdmin && !state.holidayCalendars.length ? (
                  <>
                    Add a region under{" "}
                    <Link
                      to="/o/$slug/holidays"
                      params={{ slug: org }}
                      className="underline"
                    >
                      Public holidays
                    </Link>{" "}
                    first.
                  </>
                ) : (
                  "Days off on the public holidays of this region."
                )
              }
              disabled={readOnly}
              wide
            >
              <option value="">None</option>
              {state.holidayCalendars.map((calendar) => (
                <option key={calendar.id} value={calendar.id}>
                  {calendar.name}
                </option>
              ))}
            </field.SelectField>
          )}
        </form.AppField>
        <form.AppField name="active">
          {(field) => (
            <field.CheckboxField
              label="Active"
              data-testid="member-details-active"
              hint={isOwner ? "The owner is always active." : undefined}
              disabled={readOnly || isOwner}
              className="col-span-2"
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.FormErrors error={error} />
          {!readOnly && (
            <FormActions>
              {dirty && (
                <Hint className="mr-auto self-center">Unsaved changes</Hint>
              )}
              <form.SubmitButton disabled={saving} testId="member-details-save">
                Save details
              </form.SubmitButton>
            </FormActions>
          )}
        </form.AppForm>
      </FormGrid>
    </form>
  );
}

function SchedulePanel({ person }: { person: Member }) {
  const { org, state, viewer, today, saving, run } = useOrg();
  const [editing, setEditing] = useState(false);
  const summary = useMemberSummary(person.id);
  const scheduled = summary.data?.scheduledWeeklyHours ?? null;
  const hoursDiffer =
    person.weeklyHours !== null &&
    scheduled !== null &&
    Math.abs(scheduled - person.weeklyHours) >= 0.01;
  const upcomingChanges = person.schedule.exceptions.filter(
    (exception) => exception.date >= today,
  ).length;
  return (
    <Panel
      title="Working schedule"
      subtitle="Decides on which days and at which times this person can take a task."
      actions={
        canManageMember(viewer, person.id) && (
          <Button
            size="sm"
            icon="edit"
            data-testid="schedule-edit"
            onClick={() => setEditing(true)}
          >
            Edit working schedule
          </Button>
        )
      }
    >
      <div className="grid gap-3">
        {person.schedule.rules.length ? (
          <ItemList label="Working patterns">
            {person.schedule.rules.map((rule) => (
              <Item
                key={rule.id}
                icon="clock"
                meta={`from ${formatDate(rule.startDate, shortDate)}${rule.endDate ? ` to ${formatDate(rule.endDate, shortDate)}` : ""}`}
              >
                <span data-testid="schedule-rule">{describeRule(rule)}</span>
              </Item>
            ))}
          </ItemList>
        ) : (
          <EmptyState>{describeSchedule(person.schedule)}</EmptyState>
        )}
        <Hint testId="schedule-changes">
          {upcomingChanges
            ? `${upcomingChanges} upcoming calendar change${upcomingChanges === 1 ? "" : "s"}.`
            : "No upcoming calendar changes."}
          {scheduled !== null &&
            !hoursDiffer &&
            ` Schedule: ${formatAmount(scheduled)} h/week.`}
        </Hint>
        {hoursDiffer && scheduled !== null && (
          <Notice tone="warning">
            The patterns add up to {formatAmount(scheduled)} h/week; the
            contract says {formatAmount(person.weeklyHours ?? 0)} h.
          </Notice>
        )}
      </div>
      {editing && (
        <ScheduleEditor
          person={person}
          absences={state.absences.filter(
            (absence) => absence.memberId === person.id && isEffective(absence),
          )}
          holidays={publicHolidaysOf(state, person.id)}
          today={today}
          saving={saving}
          onCancel={() => setEditing(false)}
          onSave={(schedule, onError) =>
            void run(
              () =>
                sendChange(
                  orgPath(
                    org,
                    `/team/${encodeURIComponent(person.id)}/schedule`,
                  ),
                  "PUT",
                  schedule,
                  (m) => m.TeamModel.schedule,
                ),
              `Working schedule saved for ${person.name}.`,
              { onError },
            ).then((saved) => saved && setEditing(false))
          }
        />
      )}
    </Panel>
  );
}

function AccessPanel({ person }: { person: Member }) {
  const { org, viewer, saving, run, runMembershipChange } = useOrg();
  const role = person.role ?? "member";
  const canManage = viewer.isAdmin && role !== "owner";
  const canChange = canManage && !viewer.rolesFromGroups;
  return (
    <Panel
      title="Role & sign-in"
      testId="member-access"
      subtitle={
        viewer.rolesFromGroups
          ? "Administrators configure the plan and review absences and expenses. Roles follow identity provider groups and update at each sign-in."
          : "Administrators configure the plan and review absences and expenses. Ownership is handed over in the organization settings."
      }
    >
      <DetailList
        items={[
          {
            label: "Role",
            value: canChange ? (
              <Select
                size="sm"
                aria-label={`${person.name} role`}
                data-testid="member-role"
                value={role}
                disabled={saving}
                onChange={(event) => {
                  const next = event.currentTarget.value as "admin" | "member";
                  if (
                    !window.confirm(
                      next === "admin"
                        ? `Make ${person.name} an administrator? They can then change the plan, the roster and everyone's records.`
                        : `Make ${person.name} a team member? They lose administrator rights.`,
                    )
                  ) {
                    // Keep showing the current role.
                    event.currentTarget.value = role;
                    return;
                  }
                  void runMembershipChange(
                    () => setMemberRole(org, person.id, next),
                    `${person.name} is now ${next === "admin" ? "an administrator" : "a team member"}.`,
                  );
                }}
                className="w-auto"
              >
                <option value="member">{roleLabels.member}</option>
                <option value="admin">{roleLabels.admin}</option>
              </Select>
            ) : (
              roleLabels[role]
            ),
          },
          {
            label: "Account",
            value: (
              <>
                {person.accountLinked
                  ? "Linked to a sign-in"
                  : person.email
                    ? "Links at first sign-in"
                    : "Add an email to allow sign-in"}
                {person.accountLinked && canManage && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Unlink the account for ${person.name}?`,
                        )
                      )
                        return;
                      void run(
                        () =>
                          sendChange(
                            orgPath(
                              org,
                              `/team/${encodeURIComponent(person.id)}/unlink`,
                            ),
                            "POST",
                          ),
                        "Account unlinked.",
                      );
                    }}
                  >
                    Unlink
                  </Button>
                )}
              </>
            ),
          },
        ]}
      />
    </Panel>
  );
}

function TeamsPanel({ person }: { person: Member }) {
  const { org, state } = useOrg();
  const teams = state.teams.filter((team) =>
    team.memberIds.includes(person.id),
  );
  return (
    <Panel
      title="Teams"
      testId="member-teams"
      subtitle="Members of a sharing team see each other's absences in their calendars."
    >
      {teams.length ? (
        <div className="flex flex-wrap gap-1.5">
          {teams.map((team) => (
            <Badge key={team.id}>{team.name}</Badge>
          ))}
        </div>
      ) : (
        <Hint>Not in any team.</Hint>
      )}
      <div className="mt-3">
        <TextLink
          to="/o/$slug/teams"
          params={{ slug: org }}
          data-testid="member-teams-manage"
        >
          Manage teams →
        </TextLink>
      </div>
    </Panel>
  );
}

function UpcomingTasksPanel({ person }: { person: Member }) {
  const { org, today, horizon } = useOrg();
  const planQuery = usePlan(horizon.start, 12);
  const upcoming = (planQuery.data?.plan ?? [])
    .filter((item) => item.assignedMemberId === person.id && item.date >= today)
    .slice(0, 8);
  return (
    <Panel
      title="Upcoming tasks"
      subtitle="The next assignments in the 12-week plan, including absence cover."
    >
      {planQuery.isPending ? (
        <Hint>Loading upcoming tasks…</Hint>
      ) : planQuery.isError ? (
        <Notice>
          Could not load upcoming tasks.{" "}
          <Button onClick={() => void planQuery.refetch()}>Retry</Button>
        </Notice>
      ) : upcoming.length ? (
        <ItemList label="Upcoming tasks">
          {upcoming.map((item) => (
            <Item
              key={item.id}
              icon="tasks"
              meta={formatDate(item.date, {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            >
              {item.taskTitle}
              {item.assignmentSource === "absence" && (
                <span className="ml-2">
                  <Badge tone="amber">cover</Badge>
                </span>
              )}
            </Item>
          ))}
        </ItemList>
      ) : (
        <EmptyState>Nothing assigned in the next 12 weeks.</EmptyState>
      )}
      <div className="mt-3">
        <TextLink to="/o/$slug" params={{ slug: org }}>
          Open the plan →
        </TextLink>
      </div>
    </Panel>
  );
}

/** Everything that can be set for one person. */
export function MemberProfileView() {
  const { viewer } = useOrg();
  const person = useMember();
  if (!person) return null;
  const has = (feature: Feature) => viewer.features.includes(feature);
  return (
    <Columns
      main={
        <>
          <DetailsPanel person={person} />
          <SchedulePanel person={person} />
          {has("planning") && <UpcomingTasksPanel person={person} />}
        </>
      }
      aside={
        <>
          {canManageMember(viewer, person.id) && <PhotoPanel person={person} />}
          {has("absences") && <HolidaySummary person={person} />}
          <AccessPanel person={person} />
          {viewer.isAdmin && (
            <MemberFeaturesPanel memberId={person.id} name={person.name} />
          )}
          {has("teams") && <TeamsPanel person={person} />}
          {has("expenses") && canManageMember(viewer, person.id) && (
            <PaymentDetailsPanel memberId={person.id} name={person.name} />
          )}
          {person.id === viewer.teamMemberId &&
            (has("planning") || has("absences")) && <CalendarLinkPanel />}
          {person.id === viewer.teamMemberId && <TimeFormatPanel />}
        </>
      }
    />
  );
}

/** Uploads or removes a photo; without one, the Gravatar for the email shows. */
function PhotoPanel({ person }: { person: Member }) {
  const { org, viewer, saving, run } = useOrg();
  const own = person.id === viewer.teamMemberId;
  const change =
    (file: File | null, message: string) =>
    (onError: (message: string) => void) =>
      run(
        async () => ({
          conflict: false,
          state: (await setAvatar(org, person.id, file)).state,
        }),
        message,
        { onError },
      );
  return (
    <Panel
      title="Photo"
      testId="photo-panel"
      subtitle={
        person.email
          ? `Without a photo, the Gravatar for ${person.email} is shown if there is one, otherwise initials.`
          : "Without a photo, initials are shown."
      }
    >
      <ImagePicker
        label={own ? "Upload your photo" : `Upload a photo of ${person.name}`}
        testId="photo"
        hasImage={person.avatarFileId != null}
        disabled={saving}
        hint="PNG, JPEG, WebP or GIF, up to 2 MB. It's cropped to a square."
        preview={
          <Avatar
            name={person.name}
            src={avatarUrl(org, person)}
            size="xl"
            tone={person.active ? "green" : "muted"}
            testId="photo-preview"
          />
        }
        onUpload={(file, onError) => change(file, "Photo updated.")(onError)}
        onRemove={change(null, "Photo removed.")}
      />
    </Panel>
  );
}

/** One person's absences with their approval status and messages. */
export function MemberAbsencesView() {
  const { state, viewer, today } = useOrg();
  const person = useMember();
  const [adding, setAdding] = useState(false);
  if (!person) return null;
  const absences = state.absences.filter(
    (absence) => absence.memberId === person.id,
  );
  const count = (status: string) =>
    absences.filter((absence) => absence.status === status).length;
  const current = absenceOn(absences, person.id, today);
  const own = person.id === viewer.teamMemberId;
  return (
    <>
      <SectionHeading
        title={own ? "My absences" : `Absences of ${person.name}`}
        testId="member-absences-title"
        subtitle={
          current
            ? `Away now: ${dateRange(current.startDate, current.endDate)}.`
            : own && !viewer.isAdmin
              ? "Request time off here. Administrators approve or reject it, and you can exchange messages about each request."
              : "Approved and pending absences reassign tasks on those dates. Rejected ones are kept for the record."
        }
        actions={
          canManageMember(viewer, person.id) && (
            <Button
              variant="primary"
              icon="plus"
              data-testid="absence-new"
              onClick={() => setAdding(true)}
            >
              {viewer.isAdmin ? "Record absence" : "Request time off"}
            </Button>
          )
        }
      />
      <StatGrid>
        <Stat
          icon="away"
          value={count("pending")}
          label="waiting for approval"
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
      </StatGrid>
      <AbsenceList
        absences={absences}
        empty={
          own
            ? "You haven't recorded any absences yet."
            : `${person.name} has no recorded absences.`
        }
      />
      {adding && (
        <AbsenceEditor memberId={person.id} onClose={() => setAdding(false)} />
      )}
    </>
  );
}
