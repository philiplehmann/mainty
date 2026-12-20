import { useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type {
  HolidayCalendarInput,
  HolidaySuggestion,
} from "../../shared/api/holidays";
import { isValidISODate } from "../../shared/dates";
import {
  HOLIDAY_LIMITS,
  holidayProviderLabel,
  holidayProviders,
  holidaysInYear,
} from "../../shared/holidays";
import type {
  HolidayCalendar,
  HolidayProvider,
  MaintenanceState,
  PublicHoliday,
} from "../../shared/types";
import { PeoplePicker } from "../components/people-picker";
import {
  Badge,
  Button,
  Card,
  CardGrid,
  CardHeader,
  Checkbox,
  EmptyState,
  ExternalLink,
  FieldGroup,
  FormActions,
  FormError,
  FormGrid,
  formatDate,
  Hint,
  IconButton,
  Modal,
  Notice,
  PageHeader,
  PeriodSwitcher,
  type Tone,
} from "../components/ui";
import {
  createHolidayCalendar,
  deleteHolidayCalendar,
  fetchHolidayCountries,
  fetchHolidayRegions,
  fetchHolidaySources,
  fetchHolidaySuggestions,
  saveHolidayYear,
  updateHolidayCalendar,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { useOrg } from "../org/context";
import { memberName } from "../org/format";

type Dialog =
  | { kind: "calendar"; id?: string }
  | { kind: "year"; id: string; year: number };

/** Public holidays by region; each member takes the days off of one region. */
export function HolidaysView() {
  const { org, state, today, run } = useOrg();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const year = Number(today.slice(0, 4));

  function deleteCalendar(calendar: HolidayCalendar) {
    const users = state.team.filter(
      (member) => member.holidayCalendarId === calendar.id,
    ).length;
    if (
      !window.confirm(
        users
          ? `Delete “${calendar.name}”? ${users} ${users === 1 ? "person loses" : "people lose"} these public holidays.`
          : `Delete “${calendar.name}”?`,
      )
    )
      return;
    void run(
      async () => ({
        conflict: false,
        state: (await deleteHolidayCalendar(org, calendar.id)).state,
      }),
      "Public holiday calendar deleted.",
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="People · Days off"
        title="Public holidays"
        subtitle="Each region has its own public holidays, imported from a public source or entered by hand. Members take the days off of their region."
        actions={
          <Button
            variant="primary"
            icon="plus"
            onClick={() => setDialog({ kind: "calendar" })}
            data-testid="holidays-new"
          >
            New region
          </Button>
        }
      />
      {state.holidayCalendars.length ? (
        <CardGrid>
          {state.holidayCalendars.map((calendar) => (
            <CalendarCard
              key={calendar.id}
              state={state}
              calendar={calendar}
              year={year}
              onEditDays={() =>
                setDialog({ kind: "year", id: calendar.id, year })
              }
              onEdit={() => setDialog({ kind: "calendar", id: calendar.id })}
              onDelete={() => deleteCalendar(calendar)}
            />
          ))}
        </CardGrid>
      ) : (
        <EmptyState testId="holidays-empty">
          No regions yet. Add one, for example “Aarau” or “Katowice”, import its
          public holidays and choose who works there.
        </EmptyState>
      )}
      {dialog?.kind === "calendar" && (
        <CalendarEditor
          key={`calendar-${dialog.id ?? "new"}`}
          calendar={state.holidayCalendars.find(
            (calendar) => calendar.id === dialog.id,
          )}
          onClose={() => setDialog(null)}
          onCreated={(id) => setDialog({ kind: "year", id, year })}
        />
      )}
      {dialog?.kind === "year" &&
        (() => {
          const calendar = state.holidayCalendars.find(
            (candidate) => candidate.id === dialog.id,
          );
          return calendar ? (
            <YearEditor
              key={`year-${calendar.id}-${dialog.year}`}
              calendar={calendar}
              year={dialog.year}
              onYear={(next) => setDialog({ ...dialog, year: next })}
              onClose={() => setDialog(null)}
            />
          ) : null;
        })()}
    </>
  );
}

function describeSource(calendar: HolidayCalendar): string {
  if (!calendar.source) return "Entered by hand";
  const { provider, country, region } = calendar.source;
  return [country, region, holidayProviderLabel(provider)]
    .filter(Boolean)
    .join(" · ");
}

function CalendarCard({
  state,
  calendar,
  year,
  onEditDays,
  onEdit,
  onDelete,
}: {
  state: MaintenanceState;
  calendar: HolidayCalendar;
  year: number;
  onEditDays: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { org } = useOrg();
  const members = state.team.filter(
    (member) => member.holidayCalendarId === calendar.id,
  );
  const days = holidaysInYear(calendar, year);
  return (
    <Card
      as="article"
      aria-label={calendar.name}
      testId={`holidays-card-${calendar.name}`}
    >
      <CardHeader
        title={<h2 className="m-0 text-sm font-bold">{calendar.name}</h2>}
        badges={
          <Badge tone={calendar.source ? "blue" : "neutral"}>
            {describeSource(calendar)}
          </Badge>
        }
        actions={
          <>
            <IconButton
              icon="calendar"
              label={`Choose the public holidays of ${calendar.name}`}
              onClick={onEditDays}
              testId="holidays-days"
            />
            <IconButton
              icon="edit"
              label={`Edit ${calendar.name}`}
              onClick={onEdit}
              testId="holidays-edit"
            />
            <IconButton
              icon="trash"
              danger
              label={`Delete ${calendar.name}`}
              onClick={onDelete}
              testId="holidays-delete"
            />
          </>
        }
      >
        <p className="m-0 text-xs text-stone-600" data-testid="holidays-count">
          {days.length
            ? `${days.length} public holiday${days.length === 1 ? "" : "s"} in ${year}`
            : `No public holidays chosen for ${year} yet`}
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {members.length ? (
            members.map((member) => (
              <Link
                key={member.id}
                to="/o/$slug/members/$memberId"
                params={{ slug: org, memberId: member.id }}
                className="rounded-full hover:ring-1 hover:ring-emerald-300"
                data-testid={`holidays-member-${member.id}`}
              >
                <Badge>{memberName(state, member.id)}</Badge>
              </Link>
            ))
          ) : (
            <span className="text-xs text-stone-500">Nobody uses it yet</span>
          )}
        </div>
      </CardHeader>
    </Card>
  );
}

interface CalendarFormValues {
  name: string;
  /** "" keeps the calendar by hand. */
  provider: HolidayProvider | "";
  country: string;
  region: string;
  memberIds: string[];
}

function calendarFromForm(values: CalendarFormValues): HolidayCalendarInput {
  return {
    name: values.name.trim(),
    memberIds: values.memberIds,
    source:
      values.provider && values.country
        ? {
            provider: values.provider,
            country: values.country,
            region: values.region || null,
          }
        : null,
  };
}

/** Creates or edits a region: its name, where its holidays come from and who uses it. */
function CalendarEditor({
  calendar,
  onClose,
  onCreated,
}: {
  calendar?: HolidayCalendar;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { org, state, saving, run } = useOrg();
  const [error, setError] = useState("");
  const sources = useQuery({
    queryKey: ["holiday-sources", org],
    queryFn: () => fetchHolidaySources(org),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const memberIds = state.team
    .filter((member) => calendar && member.holidayCalendarId === calendar.id)
    .map((member) => member.id);
  const form = useAppForm({
    defaultValues: {
      name: calendar?.name ?? "",
      provider: calendar
        ? (calendar.source?.provider ?? "")
        : ("date-holidays" as const),
      country: calendar?.source?.country ?? "",
      region: calendar?.source?.region ?? "",
      memberIds,
    } as CalendarFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.HolidaysModel.calendar,
        calendarFromForm,
        {
          fields: { source: "country", memberIds: "" },
          check: (values) =>
            values.provider && !values.country
              ? { country: "Choose a country." }
              : {},
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      setError("");
      const input = calendarFromForm(value);
      let createdId: string | null = null;
      const saved = await run(
        async () => {
          if (calendar)
            return {
              conflict: false,
              state: (await updateHolidayCalendar(org, calendar.id, input))
                .state,
            };
          const created = await createHolidayCalendar(org, input);
          createdId = created.calendarId;
          return { conflict: false, state: created.state };
        },
        calendar
          ? "Public holiday calendar updated."
          : "Public holiday calendar added.",
        { onError: setError },
      );
      if (!saved) return;
      if (createdId && input.source) onCreated(createdId);
      else onClose();
    },
  });
  const provider = useStore(form.store, (current) => current.values.provider);
  const country = useStore(form.store, (current) => current.values.country);
  const available = (value: HolidayProvider) =>
    sources.data?.sources.find((source) => source.provider === value)
      ?.available ?? true;
  const countries = useQuery({
    queryKey: ["holiday-countries", org, provider],
    queryFn: () => fetchHolidayCountries(org, provider as HolidayProvider),
    enabled: Boolean(provider),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const regions = useQuery({
    queryKey: ["holiday-regions", org, provider, country],
    queryFn: () =>
      fetchHolidayRegions(org, provider as HolidayProvider, country),
    enabled: Boolean(provider && country),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const providerInfo = holidayProviders.find(
    (option) => option.value === provider,
  );
  // Members on another region move here; show where they come from.
  const elsewhere = (id: string) => {
    const other = state.team.find(
      (member) => member.id === id,
    )?.holidayCalendarId;
    return other && other !== calendar?.id
      ? state.holidayCalendars.find((candidate) => candidate.id === other)?.name
      : undefined;
  };

  return (
    <Modal
      title={calendar ? `Edit ${calendar.name}` : "Add a region"}
      testId="holidays-dialog"
      eyebrow="Public holidays"
      description="Name the region, choose where its public holidays come from and who works there. You pick the days in the next step."
      onClose={onClose}
      wide
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid columns={2}>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Name"
                placeholder="e.g. Aarau"
                testId="holidays-name"
                wide
              />
            )}
          </form.AppField>
          <form.AppField
            name="provider"
            listeners={{
              onChange: () => {
                form.setFieldValue("country", "");
                form.setFieldValue("region", "");
              },
            }}
          >
            {(field) => (
              <field.SelectField
                label="Source"
                testId="holidays-provider"
                wide
                hint={
                  providerInfo ? (
                    <>
                      {providerInfo.description} Data:{" "}
                      <ExternalLink href={providerInfo.url}>
                        {providerInfo.label}
                      </ExternalLink>{" "}
                      ({providerInfo.license}).
                    </>
                  ) : (
                    "Enter every public holiday yourself."
                  )
                }
              >
                {holidayProviders.map((option) => (
                  <option
                    key={option.value}
                    value={option.value}
                    disabled={!available(option.value)}
                  >
                    {option.label}
                    {available(option.value) ? "" : " (turned off)"}
                  </option>
                ))}
                <option value="">None, enter the days by hand</option>
              </field.SelectField>
            )}
          </form.AppField>
          {provider && (
            <>
              <form.AppField
                name="country"
                listeners={{
                  onChange: () => form.setFieldValue("region", ""),
                }}
              >
                {(field) => (
                  <field.SelectField
                    label="Country"
                    testId="holidays-country"
                    disabled={!countries.data}
                    hint={
                      countries.isError ? countries.error.message : undefined
                    }
                  >
                    <option value="">
                      {countries.isLoading ? "Loading…" : "Choose a country"}
                    </option>
                    {countries.data?.countries.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.name}
                      </option>
                    ))}
                  </field.SelectField>
                )}
              </form.AppField>
              <form.AppField name="region">
                {(field) => (
                  <field.SelectField
                    label="Region"
                    testId="holidays-region"
                    disabled={!country || !regions.data}
                    hint={
                      regions.isError
                        ? regions.error.message
                        : "Cantons, states and, for some countries, districts and towns have holidays of their own."
                    }
                  >
                    <option value="">
                      {regions.isLoading ? "Loading…" : "The whole country"}
                    </option>
                    {regions.data?.regions.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.name}
                      </option>
                    ))}
                  </field.SelectField>
                )}
              </form.AppField>
            </>
          )}
          <FieldGroup legend="Who works here">
            <form.Field name="memberIds">
              {(field) => (
                <>
                  <PeoplePicker
                    people={state.team}
                    selected={field.state.value}
                    onChange={(ids) => field.handleChange(ids)}
                    kept={memberIds}
                  />
                  {field.state.value.some(elsewhere) && (
                    <Hint>
                      Moves{" "}
                      {field.state.value
                        .filter(elsewhere)
                        .map(
                          (id) =>
                            `${memberName(state, id)} (from ${elsewhere(id)})`,
                        )
                        .join(", ")}
                      : everyone has the public holidays of one region.
                    </Hint>
                  )}
                </>
              )}
            </form.Field>
          </FieldGroup>
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onClose}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="holidays-save">
                {calendar ? "Save region" : "Add region"}
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

const typeLabels: Record<string, { label: string; tone: Tone }> = {
  public: { label: "Public", tone: "green" },
  bank: { label: "Bank", tone: "blue" },
  optional: { label: "Optional", tone: "amber" },
  school: { label: "School", tone: "violet" },
  observance: { label: "Observance", tone: "neutral" },
};

interface HolidayRow extends PublicHoliday {
  /** What the source calls it; null for days that only exist in the calendar. */
  type: string | null;
  chosen: boolean;
}

/** Several source entries on one day become one row with both names. */
function mergeSuggestions(suggestions: HolidaySuggestion[]) {
  const byDate = new Map<string, HolidaySuggestion>();
  const rank = (type: string) =>
    ["public", "bank", "optional", "school", "observance"].indexOf(type);
  for (const suggestion of suggestions) {
    const previous = byDate.get(suggestion.date);
    if (!previous) byDate.set(suggestion.date, { ...suggestion });
    else if (!previous.name.split(" / ").includes(suggestion.name)) {
      previous.name = `${previous.name} / ${suggestion.name}`.slice(
        0,
        HOLIDAY_LIMITS.name,
      );
      if (rank(suggestion.type) < rank(previous.type))
        previous.type = suggestion.type;
    }
  }
  return [...byDate.values()];
}

/**
 * The saved holidays of a year next to what the source suggests: tick the
 * days that are off, untick the rest, and add days of your own. Before
 * anything is saved for the year, the source's public holidays are ticked.
 */
function initialRows(
  saved: PublicHoliday[],
  suggestions: HolidaySuggestion[] | undefined,
): HolidayRow[] {
  const rows = new Map<string, HolidayRow>();
  const fresh = saved.length === 0;
  for (const suggestion of mergeSuggestions(suggestions ?? []))
    rows.set(suggestion.date, {
      date: suggestion.date,
      name: suggestion.name,
      custom: false,
      type: suggestion.type,
      chosen: fresh && suggestion.type === "public",
    });
  for (const holiday of saved)
    rows.set(holiday.date, {
      ...holiday,
      type: rows.get(holiday.date)?.type ?? null,
      chosen: true,
    });
  return [...rows.values()].sort((left, right) =>
    left.date.localeCompare(right.date),
  );
}

function YearEditor({
  calendar,
  year,
  onYear,
  onClose,
}: {
  calendar: HolidayCalendar;
  year: number;
  onYear: (year: number) => void;
  onClose: () => void;
}) {
  const { org, saving, run } = useOrg();
  const { source } = calendar;
  const suggestions = useQuery({
    queryKey: ["holiday-suggestions", org, source, year],
    queryFn: () =>
      source
        ? fetchHolidaySuggestions(org, {
            provider: source.provider,
            country: source.country,
            ...(source.region ? { region: source.region } : {}),
            year,
          })
        : Promise.resolve({ holidays: [] }),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  const saved = holidaysInYear(calendar, year);
  const ready = !source || !suggestions.isLoading;
  const [rows, setRows] = useState<HolidayRow[] | null>(null);
  const shown =
    rows ?? (ready ? initialRows(saved, suggestions.data?.holidays) : []);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);

  function switchYear(next: number) {
    if (dirty && !window.confirm(`Discard your unsaved changes to ${year}?`))
      return;
    onYear(next);
  }

  function update(next: HolidayRow[]) {
    setRows(next);
    setDirty(true);
  }

  async function saveYear() {
    setError("");
    const holidays = shown
      .filter((row) => row.chosen)
      .map(({ date, name, custom }) => ({ date, name, custom }));
    const done = await run(
      async () => ({
        conflict: false,
        state: (await saveHolidayYear(org, calendar.id, year, { holidays }))
          .state,
      }),
      `Public holidays ${year} saved.`,
      { onError: setError },
    );
    if (done) onClose();
  }

  const chosen = shown.filter((row) => row.chosen).length;
  return (
    <Modal
      title={`${calendar.name}: public holidays`}
      testId="holidays-year-dialog"
      eyebrow={describeSource(calendar)}
      description="Tick the days that are off for everyone in this region. Untick holidays that don't apply here, and add days of your own, like a local holiday or a company day off."
      onClose={onClose}
      dirty={dirty}
      wide
    >
      <div className="grid gap-3">
        <PeriodSwitcher
          label={String(year)}
          hint={`${chosen} chosen`}
          unit="year"
          onPrevious={() => switchYear(year - 1)}
          onNext={() => switchYear(year + 1)}
          testId="holidays-year"
        />
        {source && suggestions.isError && (
          <Notice tone="warning">
            {suggestions.error.message} You can still add days by hand.
          </Notice>
        )}
        {source && ready && !saved.length && shown.length > 0 && (
          <Hint testId="holidays-preselected">
            No holidays saved for {year}: the source's public holidays are
            ticked. Check them and save.
          </Hint>
        )}
        {!ready ? (
          <Hint>Loading the holidays of {year}…</Hint>
        ) : shown.length ? (
          <ul className="m-0 grid max-h-96 gap-1 overflow-y-auto rounded-lg border border-stone-200 bg-white p-2">
            {shown.map((row, index) => (
              <li
                key={row.date}
                className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-stone-50"
                data-testid={`holidays-row-${row.date}`}
              >
                <Checkbox
                  className="min-w-0 flex-1"
                  checked={row.chosen}
                  data-testid={`holidays-pick-${row.date}`}
                  onChange={(event) => {
                    const next = [...shown];
                    next[index] = {
                      ...row,
                      chosen: event.currentTarget.checked,
                    };
                    update(next);
                  }}
                  label={
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="w-28 shrink-0 tabular-nums text-stone-500">
                        {formatDate(row.date, {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                      <span className="font-semibold">{row.name}</span>
                    </span>
                  }
                />
                {row.custom ? (
                  <Badge tone="violet">Own day</Badge>
                ) : (
                  row.type && (
                    <Badge tone={typeLabels[row.type]?.tone ?? "neutral"}>
                      {typeLabels[row.type]?.label ?? row.type}
                    </Badge>
                  )
                )}
                {row.custom && (
                  <IconButton
                    icon="trash"
                    danger
                    label={`Remove ${row.name}`}
                    onClick={() =>
                      update(shown.filter((other) => other.date !== row.date))
                    }
                    testId={`holidays-remove-${row.date}`}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Hint>
            {source
              ? `The source lists no holidays for ${year}.`
              : `No public holidays in ${year} yet. Add them below.`}
          </Hint>
        )}
        <OwnDayForm
          year={year}
          taken={new Set(shown.map((row) => row.date))}
          onAdd={(holiday) =>
            update(
              [
                ...shown,
                { ...holiday, custom: true, type: null, chosen: true },
              ].sort((left, right) => left.date.localeCompare(right.date)),
            )
          }
        />
        {error && <FormError testId="holidays-year-error">{error}</FormError>}
        <FormActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={saving || !ready}
            onClick={() => void saveYear()}
            data-testid="holidays-year-save"
          >
            Save {year}
          </Button>
        </FormActions>
      </div>
    </Modal>
  );
}

interface OwnDayValues {
  date: string;
  name: string;
}

/** Adds a day the source doesn't list, e.g. a local holiday. */
function OwnDayForm({
  year,
  taken,
  onAdd,
}: {
  year: number;
  taken: Set<string>;
  onAdd: (holiday: { date: string; name: string }) => void;
}) {
  const form = useAppForm({
    defaultValues: { date: "", name: "" } as OwnDayValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.HolidaysModel.year.properties.holidays.items,
        (values: OwnDayValues) => ({
          date: values.date,
          name: values.name.trim(),
          custom: true,
        }),
        {
          check: ({ date }) =>
            !isValidISODate(date) || !date.startsWith(`${year}-`)
              ? { date: `Choose a day in ${year}.` }
              : taken.has(date)
                ? { date: "That day is already in the list." }
                : {},
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value, formApi }) => {
      onAdd({ date: value.date, name: value.name.trim() });
      formApi.reset();
    },
  });
  return (
    <form
      noValidate
      onSubmit={submitForm(form)}
      aria-label="Add a day of your own"
      data-testid="holidays-own"
    >
      <FormGrid columns={3}>
        <form.AppField name="date">
          {(field) => (
            <field.TextField
              label="Own day"
              type="date"
              min={`${year}-01-01`}
              max={`${year}-12-31`}
              testId="holidays-own-date"
            />
          )}
        </form.AppField>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Name"
              placeholder="e.g. Maienzug"
              testId="holidays-own-name"
            />
          )}
        </form.AppField>
        <div className="flex items-end">
          <form.AppForm>
            <form.SubmitButton variant="secondary" testId="holidays-own-add">
              Add day
            </form.SubmitButton>
          </form.AppForm>
        </div>
      </FormGrid>
    </form>
  );
}
