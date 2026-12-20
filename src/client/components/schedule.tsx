import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import {
  absenceTypeLabel,
  describeRule,
  exceptionOn,
  formatWindow,
  validateWorkSchedule,
  weekdayShort,
  workingWindowsOn,
} from "../../shared/availability";
import {
  addDaysISO,
  addMonthsISO,
  getMondayISO,
  getWeekdayIndex,
} from "../../shared/dates";
import { isoDatePattern } from "../../shared/formats";
import { scheduleWithHolidays } from "../../shared/holidays";
import type {
  Absence,
  MaintenanceState,
  PublicHoliday,
  Weekday,
  WorkException,
  WorkRule,
  WorkSchedule,
} from "../../shared/types";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { absenceHours, idFor, longDate } from "../org/format";
import {
  Button,
  CalendarGrid,
  Checkbox,
  ChipCheckbox,
  EmptyState,
  Field,
  FieldGroup,
  FormActions,
  FormGrid,
  formatDate,
  Hint,
  Input,
  Modal,
  Notice,
  PeriodSwitcher,
  Radio,
  SectionHeading,
} from "./ui";

/** The days a month calendar shows: whole weeks, Monday to Sunday. */
function monthGrid(month: string): string[] {
  const nextMonth = addMonthsISO(month, 1);
  const days: string[] = [];
  for (
    let date = getMondayISO(month);
    date < nextMonth || getWeekdayIndex(date) !== 0;
    date = addDaysISO(date, 1)
  )
    days.push(date);
  return days;
}

/**
 * A date range: type the dates, or click the first and last day in the
 * calendar. Submits as `startDate` and `endDate`.
 */
export function DateRangePicker({
  startDate,
  endDate,
  today,
  onChange,
}: {
  startDate: string;
  endDate: string;
  today: string;
  onChange: (range: { startDate: string; endDate: string }) => void;
}) {
  const [month, setMonth] = useState(`${(startDate || today).slice(0, 7)}-01`);
  // Set after the first click, until the second click picks the end.
  const [anchor, setAnchor] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const days = monthGrid(month);
  const preview: [string, string] =
    anchor && hovered
      ? anchor <= hovered
        ? [anchor, hovered]
        : [hovered, anchor]
      : anchor
        ? [anchor, anchor]
        : [startDate, endDate];
  const [from, through] = preview;

  function pick(date: string) {
    if (!anchor) {
      setAnchor(date);
      onChange({ startDate: date, endDate: date });
      return;
    }
    onChange(
      date < anchor
        ? { startDate: date, endDate: anchor }
        : { startDate: anchor, endDate: date },
    );
    setAnchor(null);
    setHovered(null);
  }

  function showMonthOf(date: string) {
    if (isoDatePattern.test(date)) setMonth(`${date.slice(0, 7)}-01`);
  }

  return (
    <div className="grid gap-3">
      <FormGrid columns={2}>
        <Field label="From">
          <Input
            name="startDate"
            data-testid="date-range-start"
            type="date"
            required
            value={startDate}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setAnchor(null);
              onChange({
                startDate: value,
                endDate: endDate && endDate < value ? value : endDate,
              });
              showMonthOf(value);
            }}
          />
        </Field>
        <Field label="Through">
          <Input
            name="endDate"
            data-testid="date-range-end"
            type="date"
            required
            min={startDate || undefined}
            value={endDate}
            onChange={(event) => {
              setAnchor(null);
              onChange({ startDate, endDate: event.currentTarget.value });
            }}
          />
        </Field>
      </FormGrid>
      <div className="grid gap-2 rounded-lg border border-stone-200 p-2">
        <PeriodSwitcher
          label={formatDate(month, { month: "long", year: "numeric" })}
          hint={anchor ? "Select the last day" : "Select the first day"}
          testId="date-range-month"
          onPrevious={() => setMonth(addMonthsISO(month, -1))}
          onNext={() => setMonth(addMonthsISO(month, 1))}
        />
        <CalendarGrid dense onMouseLeave={() => setHovered(null)}>
          {days.map((date) => {
            const edge = date === from || date === through;
            const inside = date > from && date < through;
            const tone = edge
              ? "bg-emerald-700 font-bold text-white"
              : inside
                ? "bg-emerald-100 text-emerald-900"
                : "text-stone-700 hover:bg-stone-100";
            return (
              <button
                key={date}
                type="button"
                data-testid={`date-range-day-${date}`}
                aria-label={longDate(date)}
                aria-pressed={edge || inside}
                onClick={() => pick(date)}
                onMouseEnter={() => setHovered(date)}
                onFocus={() => setHovered(date)}
                className={`h-8 rounded-md text-xs ${tone} ${date.startsWith(month.slice(0, 7)) ? "" : "opacity-40"} ${date === today ? "ring-1 ring-emerald-600 ring-inset" : ""}`}
              >
                {Number(date.slice(8))}
              </button>
            );
          })}
        </CalendarGrid>
      </div>
    </div>
  );
}

export function TimeRangeFields({
  startTime,
  endTime,
  startLabel = "From",
  endLabel = "To",
  allDayLabel = "All day",
  testId = "hours",
  onChange,
}: {
  startTime: string | null;
  endTime: string | null;
  startLabel?: string;
  endLabel?: string;
  allDayLabel?: string;
  /** Prefix of the `data-testid`s: `<testId>-all-day`, `-start`, `-end`. */
  testId?: string;
  onChange: (range: {
    startTime: string | null;
    endTime: string | null;
  }) => void;
}) {
  const allDay = startTime === null && endTime === null;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Checkbox
        data-testid={`${testId}-all-day`}
        label={allDayLabel}
        // Only as tall as the time fields when they are shown beside it.
        className={allDay ? "font-semibold" : "h-10 items-center font-semibold"}
        checked={allDay}
        onChange={(event) =>
          onChange(
            event.currentTarget.checked
              ? { startTime: null, endTime: null }
              : { startTime: "08:00", endTime: "17:00" },
          )
        }
      />
      {!allDay && (
        <>
          <Field label={startLabel}>
            <Input
              data-testid={`${testId}-start`}
              type="time"
              required
              value={startTime ?? ""}
              onChange={(event) =>
                onChange({
                  startTime: event.currentTarget.value || null,
                  endTime,
                })
              }
            />
          </Field>
          <Field label={endLabel}>
            <Input
              data-testid={`${testId}-end`}
              type="time"
              required
              value={endTime ?? ""}
              onChange={(event) =>
                onChange({
                  startTime,
                  endTime: event.currentTarget.value || null,
                })
              }
            />
          </Field>
        </>
      )}
    </div>
  );
}

function RuleFields({
  rule,
  index,
  onChange,
  onRemove,
}: {
  rule: WorkRule;
  index: number;
  onChange: (patch: Partial<WorkRule>) => void;
  onRemove: () => void;
}) {
  return (
    <FieldGroup
      boxed
      legend={`Pattern ${index + 1} · ${describeRule(rule)}`}
      testId={`schedule-pattern-${index + 1}`}
    >
      <div className="flex flex-wrap gap-1.5">
        {weekdayShort.map((label, day) => (
          <ChipCheckbox
            key={label}
            label={label}
            testId={`schedule-weekday-${label}`}
            checked={rule.weekdays.includes(day as Weekday)}
            onChange={(event) =>
              onChange({
                weekdays: event.currentTarget.checked
                  ? ([...rule.weekdays, day].sort(
                      (left, right) => left - right,
                    ) as Weekday[])
                  : rule.weekdays.filter((candidate) => candidate !== day),
              })
            }
          />
        ))}
      </div>
      <TimeRangeFields
        startTime={rule.startTime}
        endTime={rule.endTime}
        testId="schedule-pattern-hours"
        onChange={onChange}
      />
      <FormGrid columns={3}>
        <Field label="Repeat every (weeks)">
          <Input
            data-testid="schedule-pattern-interval"
            type="number"
            min={1}
            max={52}
            required
            value={rule.intervalWeeks}
            onChange={(event) =>
              onChange({ intervalWeeks: Number(event.currentTarget.value) })
            }
          />
        </Field>
        <Field label="Valid from">
          <Input
            data-testid="schedule-pattern-start"
            type="date"
            required
            value={rule.startDate}
            onChange={(event) =>
              onChange({ startDate: event.currentTarget.value })
            }
          />
        </Field>
        <Field label="Valid until (optional)">
          <Input
            data-testid="schedule-pattern-end"
            type="date"
            value={rule.endDate ?? ""}
            onChange={(event) =>
              onChange({ endDate: event.currentTarget.value || null })
            }
          />
        </Field>
      </FormGrid>
      <div className="flex items-center justify-between gap-3">
        <Hint>
          {rule.intervalWeeks > 1
            ? `Works in the week of ${formatDate(getMondayISO(rule.startDate))} and every ${rule.intervalWeeks} weeks after it.`
            : "Repeats every week."}
        </Hint>
        <Button
          size="sm"
          variant="danger"
          data-testid="schedule-pattern-remove"
          onClick={onRemove}
        >
          Remove pattern
        </Button>
      </div>
    </FieldGroup>
  );
}

function ScheduleCalendar({
  schedule,
  absences,
  holidays,
  today,
  onChange,
}: {
  schedule: WorkSchedule;
  absences: Absence[];
  holidays: Map<string, PublicHoliday>;
  today: string;
  onChange: (date: string, exception: WorkException | null) => void;
}) {
  // Public holidays are days off unless the calendar says otherwise.
  const effective = scheduleWithHolidays(schedule, holidays.keys());
  const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
  const [selected, setSelected] = useState<string | null>(null);
  const days = monthGrid(month);
  const absenceFor = (date: string) =>
    absences.find(
      (absence) => absence.startDate <= date && absence.endDate >= date,
    );
  const selectedException = selected
    ? exceptionOn(schedule, selected)
    : undefined;
  const selectedAbsence = selected ? absenceFor(selected) : undefined;
  const selectedHoliday = selected ? holidays.get(selected) : undefined;
  const patternWindows =
    selected && !selectedHoliday
      ? workingWindowsOn({ ...schedule, exceptions: [] }, selected)
      : [];
  const selectedMode = selectedException
    ? selectedException.working
      ? "working"
      : "off"
    : "pattern";

  return (
    <section aria-label="Calendar" className="grid gap-3">
      <SectionHeading
        title="Calendar"
        subtitle="Select a day to add a working day, a day off or different hours."
        actions={
          <PeriodSwitcher
            label={formatDate(month, { month: "long", year: "numeric" })}
            onPrevious={() => setMonth(addMonthsISO(month, -1))}
            onNext={() => setMonth(addMonthsISO(month, 1))}
            testId="schedule-month"
          />
        }
      />
      <CalendarGrid>
        {days.map((date) => {
          const absence = absenceFor(date);
          const windows = workingWindowsOn(effective, date);
          const changed = Boolean(exceptionOn(schedule, date));
          const holiday = changed ? undefined : holidays.get(date);
          const status = absence
            ? [absenceTypeLabel(absence.type), absenceHours(absence)]
                .filter(Boolean)
                .join(" ")
            : holiday
              ? holiday.name
              : windows.length
                ? windows.map(formatWindow).join(", ")
                : "Off";
          const tone = absence
            ? "border-amber-200 bg-amber-50 text-amber-800"
            : holiday
              ? "border-violet-200 bg-violet-50 text-violet-800"
              : windows.length
                ? "border-emerald-100 bg-emerald-50/60 text-emerald-800"
                : "border-stone-100 bg-stone-50 text-stone-400";
          return (
            <button
              key={date}
              type="button"
              data-testid={`schedule-day-${date}`}
              aria-label={longDate(date)}
              aria-pressed={selected === date}
              onClick={() => setSelected(date)}
              className={`grid min-h-12 content-start gap-0.5 rounded-md border px-1.5 py-1 text-left ${tone} ${date.startsWith(month.slice(0, 7)) ? "" : "opacity-40"} ${selected === date ? "ring-2 ring-emerald-600" : ""} ${changed ? "border-dashed border-blue-400" : ""}`}
            >
              <span className="flex items-center justify-between text-[10px] font-bold">
                {Number(date.slice(8))}
                {changed && (
                  <span
                    title="Changed in calendar"
                    className="h-1.5 w-1.5 rounded-full bg-blue-500"
                  />
                )}
              </span>
              <span className="truncate text-[9px]">{status}</span>
            </button>
          );
        })}
      </CalendarGrid>
      {selected && (
        <FieldGroup boxed legend={longDate(selected)}>
          {selectedAbsence && (
            <Notice tone="warning">
              Absent · {absenceTypeLabel(selectedAbsence.type)}
              {absenceHours(selectedAbsence)
                ? ` ${absenceHours(selectedAbsence)}`
                : ""}
              . Absences always take precedence over the working schedule.
            </Notice>
          )}
          {selectedHoliday && !selectedException && (
            <Notice testId="schedule-day-holiday">
              Public holiday · {selectedHoliday.name}. Choose Working to work
              anyway.
            </Notice>
          )}
          <div className="flex flex-wrap gap-4">
            <Radio
              name="calendar-day-mode"
              data-testid="schedule-day-pattern"
              checked={selectedMode === "pattern"}
              onChange={() => onChange(selected, null)}
              label={`Follow pattern (${
                selectedHoliday
                  ? `off, ${selectedHoliday.name}`
                  : patternWindows.length
                    ? patternWindows.map(formatWindow).join(", ")
                    : "off"
              })`}
            />
            <Radio
              label="Working"
              name="calendar-day-mode"
              data-testid="schedule-day-working"
              checked={selectedMode === "working"}
              onChange={() =>
                onChange(selected, {
                  date: selected,
                  working: true,
                  startTime: null,
                  endTime: null,
                })
              }
            />
            <Radio
              label="Day off"
              name="calendar-day-mode"
              data-testid="schedule-day-off"
              checked={selectedMode === "off"}
              onChange={() =>
                onChange(selected, {
                  date: selected,
                  working: false,
                  startTime: null,
                  endTime: null,
                })
              }
            />
          </div>
          {selectedException?.working && (
            <TimeRangeFields
              startTime={selectedException.startTime}
              endTime={selectedException.endTime}
              testId="schedule-day-hours"
              onChange={(range) =>
                onChange(selected, { ...selectedException, ...range })
              }
            />
          )}
        </FieldGroup>
      )}
    </section>
  );
}

export function ScheduleEditor({
  person,
  absences,
  holidays = new Map(),
  today,
  saving,
  onCancel,
  onSave,
}: {
  person: MaintenanceState["team"][number];
  absences: Absence[];
  /** The person's public holidays by date; days off unless the calendar says otherwise. */
  holidays?: Map<string, PublicHoliday>;
  today: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (schedule: WorkSchedule, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: person.schedule,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TeamModel.schedule,
        (values: WorkSchedule) => values,
        {
          fields: { rules: "", exceptions: "" },
          check: (values) => {
            const message = validateWorkSchedule(values, person.name);
            return message ? { "": message } : {};
          },
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(value, setError);
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  const dirty = JSON.stringify(draft) !== JSON.stringify(person.schedule);

  return (
    <Modal
      title={`Working schedule · ${person.name}`}
      eyebrow="Availability"
      description="Repeating patterns set the usual working days and hours. Calendar changes replace them on single dates."
      onClose={onCancel}
      dirty={dirty}
      wide
      testId="schedule-dialog"
    >
      <form noValidate onSubmit={submitForm(form)} className="grid gap-5">
        <form.Field name="rules">
          {(field) => (
            <section aria-label="Repeating patterns" className="grid gap-3">
              <SectionHeading
                title="Repeating patterns"
                subtitle="For alternating weeks, add two patterns that repeat every 2 weeks and start one week apart."
                actions={
                  <Button
                    icon="plus"
                    data-testid="schedule-add-pattern"
                    onClick={() =>
                      field.pushValue({
                        id: idFor("rule"),
                        weekdays: [0, 1, 2, 3, 4],
                        startTime: null,
                        endTime: null,
                        intervalWeeks: 1,
                        startDate: getMondayISO(today),
                        endDate: null,
                      })
                    }
                  >
                    Add pattern
                  </Button>
                }
              />
              {field.state.value.length ? (
                field.state.value.map((rule, index) => (
                  <RuleFields
                    key={rule.id}
                    rule={rule}
                    index={index}
                    onChange={(patch) =>
                      field.replaceValue(index, { ...rule, ...patch })
                    }
                    onRemove={() => field.removeValue(index)}
                  />
                ))
              ) : (
                <EmptyState>
                  No repeating pattern. Only working days added in the calendar
                  count.
                </EmptyState>
              )}
            </section>
          )}
        </form.Field>
        <form.Field name="exceptions">
          {(field) => (
            <ScheduleCalendar
              schedule={draft}
              absences={absences}
              holidays={holidays}
              today={today}
              onChange={(date, exception) =>
                field.handleChange((current) =>
                  [
                    ...current.filter((entry) => entry.date !== date),
                    ...(exception ? [exception] : []),
                  ].sort((left, right) => left.date.localeCompare(right.date)),
                )
              }
            />
          )}
        </form.Field>
        <form.AppForm>
          <form.FormErrors error={error} />
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <form.SubmitButton disabled={saving} testId="schedule-save">
              Save schedule
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </form>
    </Modal>
  );
}
