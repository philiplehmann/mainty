import type { TimerStart, TimerStop } from "../../../shared/api/time";
import { formatMinutes } from "../../../shared/timesheet";
import type { ProjectCatalog, TimeEntry } from "../../../shared/types";
import { Badge, Button, formatDate, Input, Panel } from "../../components/ui";
import { startTimer, stopTimer } from "../../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { localNow } from "../shared";
import {
  type Booking,
  BookingLine,
  BookingSelects,
  noBooking,
} from "./booking";
import { type Act, needsReview, runningMinutes } from "./helpers";

interface TimerStartValues {
  comment: string;
  booking: Booking;
}

function timerStartFromForm(values: TimerStartValues): TimerStart {
  return { ...localNow(), comment: values.comment.trim(), ...values.booking };
}

/** The comment and booking a new timer starts with. */
function TimerStartForm({
  catalog,
  busy,
  onStart,
}: {
  catalog: ProjectCatalog | undefined;
  busy: boolean;
  onStart: (input: TimerStart) => Promise<boolean>;
}) {
  const form = useAppForm({
    defaultValues: { comment: "", booking: noBooking } as TimerStartValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.TimeModel.start,
        timerStartFromForm,
        // The bar has no room under the field; show it on the form's line.
        { fields: { comment: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      if (await onStart(timerStartFromForm(value))) form.reset();
    },
  });
  return (
    <form
      className="flex flex-1 flex-wrap items-center justify-end gap-2"
      noValidate
      onSubmit={submitForm(form)}
    >
      <form.Field name="comment">
        {(field) => (
          <Input
            name="comment"
            value={field.state.value}
            onChange={(event) => field.handleChange(event.currentTarget.value)}
            onBlur={field.handleBlur}
            aria-label="What are you working on? (optional)"
            placeholder="What are you working on? (optional)"
            data-testid="timer-comment"
            className="min-w-[220px] flex-1 basis-56"
          />
        )}
      </form.Field>
      {catalog?.projects.length ? (
        <form.Field name="booking">
          {(field) => (
            <BookingSelects
              catalog={catalog}
              value={field.state.value}
              labelled={false}
              onChange={(value) => field.handleChange(value)}
            />
          )}
        </form.Field>
      ) : null}
      <form.AppForm>
        <form.SubmitButton icon="timer" disabled={busy} testId="timer-start">
          Start timer
        </form.SubmitButton>
        <form.FormErrors />
      </form.AppForm>
    </form>
  );
}

/** Today's worked time and the running timer, or the form to start one. */
export function TimerPanel({
  org,
  today,
  now,
  running,
  todayWorked,
  todayTarget,
  catalog,
  busy,
  act,
  onEdit,
  onReview,
}: {
  org: string;
  today: string;
  now: Date;
  running: TimeEntry | null;
  todayWorked: number;
  todayTarget: number | null;
  catalog: ProjectCatalog | undefined;
  busy: boolean;
  act: Act;
  onEdit: (entry: TimeEntry) => void;
  /** Opens the review of a long-running timer's end. */
  onReview: (stop: TimerStop) => void;
}) {
  return (
    <Panel
      title="Timer"
      subtitle={`Today, ${formatDate(today, { weekday: "long", month: "long", day: "numeric" })}`}
    >
      <div className="flex flex-wrap items-center gap-4">
        <section
          aria-label="Today"
          data-testid="time-today"
          className="min-w-[180px]"
        >
          <div className="font-mono text-3xl font-bold tracking-tight text-slate-800">
            {formatMinutes(todayWorked)} h
          </div>
          <div className="mt-1 text-xs text-stone-500">
            {todayTarget === null
              ? "No contract hours set"
              : `of ${formatMinutes(todayTarget)} h expected today`}
          </div>
        </section>
        {running ? (
          <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
            <span
              role="status"
              aria-label="Timer running"
              data-testid="timer-running"
            >
              <Badge tone="green">
                <span className="mr-1.5 h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
                Running since {running.startTime}
                {running.date !== today && ` on ${formatDate(running.date)}`} ·{" "}
                {formatMinutes(runningMinutes(running, now))} h
              </Badge>
            </span>
            {running.projectId && (
              <BookingLine catalog={catalog} entry={running} />
            )}
            <Button onClick={() => onEdit(running)}>Edit</Button>
            <Button
              variant="primary"
              disabled={busy}
              data-testid="timer-stop"
              onClick={() =>
                needsReview(running, now, today)
                  ? onReview({
                      date: running.date,
                      time: running.startTime,
                    })
                  : void act(() => stopTimer(org, localNow()), "Timer stopped.")
              }
            >
              Stop timer
            </Button>
          </div>
        ) : (
          <TimerStartForm
            catalog={catalog}
            busy={busy}
            onStart={(input) =>
              act(() => startTimer(org, input), "Timer started.")
            }
          />
        )}
      </div>
    </Panel>
  );
}
