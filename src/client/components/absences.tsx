import { useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { isEffective } from "../../shared/absence-review";
import type { AbsenceInput } from "../../shared/api/absences";
import {
  absenceTypeLabel,
  absenceTypes,
  vacationDaysUsed,
  validateWindow,
} from "../../shared/availability";
import { withPublicHolidays } from "../../shared/holidays";
import { canManageMember } from "../../shared/permissions";
import {
  type Absence,
  type AbsenceMessage,
  type AbsenceStatus,
  type AbsenceType,
  absenceStatusValues,
  type MaintenanceState,
} from "../../shared/types";
import {
  fetchAbsenceMessages,
  orgPath,
  postAbsenceMessage,
  reviewAbsence,
  sendChange,
} from "../lib/api";
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../lib/app-form";
import { useUnsavedChangesGuard } from "../lib/unsaved";
import { useMemberSummary } from "../lib/use-member-summary";
import { usePlan } from "../lib/use-plan";
import { useOrg } from "../org/context";
import {
  absenceHours,
  activeMembers,
  dateRange,
  formatAmount,
  idFor,
  memberName,
  plainName,
} from "../org/format";
import { DateRangePicker, TimeRangeFields } from "./schedule";
import {
  Badge,
  Button,
  Card,
  CardFooter,
  CardHeader,
  EmptyState,
  Field,
  FormActions,
  FormGrid,
  formatDate,
  Hint,
  IconButton,
  ListSection,
  MessageBubble,
  MessageList,
  Modal,
  Notice,
  Stack,
  StaticValue,
  Textarea,
  type Tone,
} from "./ui";

/** Status filters on the absence requests page; "all" shows every status. */
export const absenceStatusFilters = [...absenceStatusValues, "all"] as const;

export const absenceStatusLabel: Record<AbsenceStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

const absenceStatusTone: Record<AbsenceStatus, Tone> = {
  pending: "amber",
  approved: "green",
  rejected: "red",
};

function AbsenceStatusBadge({ status }: { status: AbsenceStatus }) {
  return (
    <Badge tone={absenceStatusTone[status]}>{absenceStatusLabel[status]}</Badge>
  );
}

/** Absences, most recent first within upcoming and past. */
function sortAbsences(absences: Absence[]): Absence[] {
  return [...absences].sort(
    (left, right) =>
      left.startDate.localeCompare(right.startDate) ||
      left.endDate.localeCompare(right.endDate),
  );
}

/** Messages on the absences the viewer may discuss, by absence. */
function useAbsenceMessages(): Map<string, AbsenceMessage[]> {
  const { org } = useOrg();
  const query = useQuery({
    queryKey: ["absence-messages", org],
    queryFn: () => fetchAbsenceMessages(org),
    refetchInterval: 30_000,
  });
  const byAbsence = new Map<string, AbsenceMessage[]>();
  for (const message of query.data?.messages ?? []) {
    const list = byAbsence.get(message.absenceId);
    if (list) list.push(message);
    else byAbsence.set(message.absenceId, [message]);
  }
  return byAbsence;
}

/** Asks before saving a holiday that takes someone over their yearly limit. */
function confirmVacationLimit(
  state: MaintenanceState,
  absence: AbsenceInput,
): boolean {
  if (absence.type !== "vacation") return true;
  const person = state.team.find(
    (candidate) => candidate.id === absence.memberId,
  );
  if (!person || person.vacationDays === null) return true;
  // Public holidays inside the absence don't count as holiday days.
  const { team } = withPublicHolidays(state);
  const current = { team, absences: state.absences };
  const draft = {
    team,
    absences: [
      ...state.absences.filter((candidate) => candidate.id !== absence.id),
      {
        ...absence,
        status: "pending" as const,
        reviewedBy: null,
        reviewedAt: null,
      },
    ],
  };
  const firstYear = Number(absence.startDate.slice(0, 4));
  const lastYear = Number(absence.endDate.slice(0, 4));
  for (let year = firstYear; year <= lastYear; year += 1) {
    const before = vacationDaysUsed(current, person.id, year);
    const after = vacationDaysUsed(draft, person.id, year);
    if (after > person.vacationDays && after > before)
      return window.confirm(
        `This brings ${person.name} to ${formatAmount(after)} of ${formatAmount(person.vacationDays)} holiday days in ${year}. Save anyway?`,
      );
  }
  return true;
}

interface AbsenceFormValues {
  memberId: string;
  type: AbsenceType;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  note: string;
}

function absenceFromForm(id: string, values: AbsenceFormValues): AbsenceInput {
  return { id, ...values, note: values.note.trim() };
}

function absenceFormErrors(values: AbsenceFormValues) {
  const errors: Record<string, string> = {};
  // Hours, when set, apply to every date in the range.
  const hours = validateWindow(values, "The absence");
  if (hours) errors.endTime = hours;
  if (values.endDate < values.startDate)
    errors.endDate = "The absence end date must be on or after its start date.";
  if (!values.memberId)
    errors[""] = "Link a team member account before recording an absence.";
  return errors;
}

/** The first error of `fields`, once one was changed or the form submitted. */
function FieldsError({
  fields,
  submitted,
}: {
  fields: {
    state: {
      meta: { isTouched: boolean; isBlurred: boolean; errors: unknown[] };
    };
  }[];
  submitted: boolean;
}) {
  const error = fields
    .map((field) => shownError(field.state.meta, submitted))
    .find(Boolean);
  return error ? (
    <span
      role="alert"
      className="mt-1.5 block text-[11px] font-semibold leading-5 text-red-700"
    >
      {error}
    </span>
  ) : null;
}

/**
 * Records a new absence or edits one. Without `absence` and `memberId`,
 * administrators choose the person.
 */
export function AbsenceEditor({
  absence,
  memberId,
  onClose,
}: {
  absence?: Absence;
  memberId?: string;
  onClose: () => void;
}) {
  const { org, state, viewer, today, saving, run } = useOrg();
  const [error, setError] = useState("");
  const fixedId = absence?.memberId ?? memberId;
  const ownRequest = !viewer.isAdmin;
  const members = activeMembers(state);
  const options =
    absence && !members.some((person) => person.id === absence.memberId)
      ? [...members, { id: absence.memberId, name: "Inactive member" }]
      : members;
  const [id] = useState(() => absence?.id ?? idFor("absence"));
  const form = useAppForm({
    defaultValues: {
      memberId: viewer.isAdmin
        ? (fixedId ?? options[0]?.id ?? "")
        : viewer.teamMemberId,
      type: absence?.type ?? "vacation",
      startDate: absence?.startDate ?? today,
      endDate: absence?.endDate ?? today,
      startTime: absence?.startTime ?? null,
      endTime: absence?.endTime ?? null,
      note: absence?.note ?? "",
    } as AbsenceFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.AbsenceModel.absence,
        (values: AbsenceFormValues) => absenceFromForm(id, values),
        { check: absenceFormErrors },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      setError("");
      const input = absenceFromForm(id, value);
      if (!confirmVacationLimit(state, input)) return;
      const saved = await run(
        () =>
          absence
            ? sendChange(
                orgPath(org, `/absences/${encodeURIComponent(absence.id)}`),
                "PUT",
                input,
                (m) => m.AbsenceModel.absence,
              )
            : sendChange(
                orgPath(org, "/absences"),
                "POST",
                input,
                (m) => m.AbsenceModel.absence,
              ),
        absence
          ? "Absence updated."
          : ownRequest
            ? "Absence requested; an administrator will review it."
            : "Absence recorded.",
        { onError: setError },
      );
      if (saved) onClose();
    },
  });
  const submitted = useStore(
    form.store,
    (formState) => formState.submissionAttempts > 0,
  );
  const spansDays = useStore(
    form.store,
    (formState) => formState.values.endDate > formState.values.startDate,
  );
  if (!members.length && !absence)
    return (
      <Modal
        title="Record an absence"
        eyebrow="Time away"
        description="Add an active team member before recording an absence."
        onClose={onClose}
      >
        <EmptyState>No active team members yet.</EmptyState>
      </Modal>
    );
  return (
    <Modal
      title={
        absence
          ? "Edit absence"
          : ownRequest
            ? "Request time off"
            : "Record an absence"
      }
      eyebrow="Time away"
      description={
        ownRequest
          ? "Your request goes to the administrators for approval. Task cover is planned while it is pending."
          : "Absences recorded by an administrator are approved right away. Only task occurrences inside the dates are reassigned."
      }
      onClose={onClose}
      testId={absence ? "absence-edit-dialog" : "absence-dialog"}
    >
      <form
        className="absence-form"
        data-testid="absence-form"
        noValidate
        onSubmit={submitForm(form)}
      >
        <FormGrid columns={2}>
          {fixedId || !viewer.isAdmin ? (
            <Field label="Person">
              <StaticValue>
                {fixedId ? plainName(state, fixedId) : viewer.name}
                <input
                  type="hidden"
                  data-testid="absence-form-member"
                  name="memberId"
                  value={fixedId ?? viewer.teamMemberId}
                />
              </StaticValue>
            </Field>
          ) : (
            <form.AppField name="memberId">
              {(field) => (
                <field.SelectField label="Person">
                  {options.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </field.SelectField>
              )}
            </form.AppField>
          )}
          <form.AppField name="type">
            {(field) => (
              <field.SelectField label="Reason" testId="absence-form-type">
                {absenceTypes.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </field.SelectField>
            )}
          </form.AppField>
          <form.Field name="startDate">
            {(start) => (
              <form.Field name="endDate">
                {(end) => (
                  <div className="col-span-2">
                    <DateRangePicker
                      startDate={start.state.value}
                      endDate={end.state.value}
                      today={today}
                      onChange={(range) => {
                        start.handleChange(range.startDate);
                        end.handleChange(range.endDate);
                      }}
                    />
                    <FieldsError fields={[start, end]} submitted={submitted} />
                  </div>
                )}
              </form.Field>
            )}
          </form.Field>
          <form.Field name="startTime">
            {(start) => (
              <form.Field name="endTime">
                {(end) => (
                  <div className="col-span-2">
                    <TimeRangeFields
                      startTime={start.state.value}
                      endTime={end.state.value}
                      startLabel="Away from"
                      endLabel="Back at"
                      allDayLabel="All day"
                      testId="absence-form-hours"
                      onChange={(range) => {
                        start.handleChange(range.startTime);
                        end.handleChange(range.endTime);
                      }}
                    />
                    <FieldsError fields={[start, end]} submitted={submitted} />
                    {(start.state.value !== null || end.state.value !== null) &&
                      spansDays && (
                        <Hint className="mt-1.5">
                          These hours apply to each day in the range.
                        </Hint>
                      )}
                  </div>
                )}
              </form.Field>
            )}
          </form.Field>
          <form.AppField name="note">
            {(field) => (
              <field.TextField
                label="Note (optional)"
                testId="absence-form-note"
                wide
                placeholder="Destination, doctor's note received…"
              />
            )}
          </form.AppField>
          {absence && ownRequest && absence.status !== "pending" && (
            <Notice tone="warning">
              Changing the dates, hours or reason sends this absence back for
              approval.
            </Notice>
          )}
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onClose}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="absence-form-save">
                {absence
                  ? "Save absence"
                  : ownRequest
                    ? "Send request"
                    : "Add absence"}
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

function MessageThread({
  absence,
  messages,
}: {
  absence: Absence;
  messages: AbsenceMessage[];
}) {
  const { org, viewer, state, saving, run } = useOrg();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const owner = memberName(state, absence.memberId);

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: ["absence-messages", org],
    });
  }

  const form = useAppForm({
    defaultValues: { body: "" },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.AbsenceModel.message,
        ({ body }: { body: string }) => ({ body: body.trim() }),
        { fields: { body: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value, formApi }) => {
      setError("");
      try {
        await postAbsenceMessage(org, absence.id, value.body.trim());
        formApi.reset();
        await refresh();
      } catch (failure) {
        setError(
          failure instanceof Error
            ? failure.message
            : "The message wasn't sent.",
        );
      }
    },
  });
  const text = useStore(form.store, (formState) => formState.values.body);
  const sending = useStore(form.store, (formState) => formState.isSubmitting);
  useUnsavedChangesGuard(() => form.state.values.body.trim() !== "");

  async function decide(status: AbsenceStatus) {
    const message = text.trim();
    setError("");
    const saved = await run(
      () => reviewAbsence(org, absence.id, { status, message }),
      status === "approved"
        ? `Absence approved for ${owner}.`
        : status === "rejected"
          ? `Absence rejected for ${owner}.`
          : "Absence is waiting for approval again.",
      { onError: setError },
    );
    if (saved) {
      form.reset();
      if (message) await refresh();
    }
  }

  return (
    <div className="mt-3 grid gap-2 border-t border-stone-100 pt-3">
      {messages.length ? (
        <MessageList
          label={`Messages about ${owner}'s absence`}
          testId="absence-messages"
        >
          {messages.map((message) => (
            <MessageBubble
              key={message.id}
              author={message.authorName}
              at={message.createdAt}
              mine={message.authorMemberId === viewer.teamMemberId}
            >
              {message.body}
            </MessageBubble>
          ))}
        </MessageList>
      ) : (
        <Hint>
          No messages yet.{" "}
          {viewer.isAdmin
            ? `Write to ${owner} about this absence.`
            : "Ask the administrators a question about this absence."}
        </Hint>
      )}
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.Field name="body">
            {(field) => (
              <Textarea
                name={field.name}
                value={field.state.value}
                onChange={(event) =>
                  field.handleChange(event.currentTarget.value)
                }
                onBlur={field.handleBlur}
                rows={2}
                aria-label="Message"
                data-testid="absence-message-input"
                placeholder={
                  viewer.isAdmin
                    ? `Message to ${owner} (sent with a decision, too)`
                    : "Message to the administrators"
                }
                className="text-xs"
              />
            )}
          </form.Field>
          <form.AppForm>
            <form.FormErrors error={error} />
          </form.AppForm>
          <FormActions divider={false}>
            <Button
              type="submit"
              icon="message"
              disabled={sending || !text.trim()}
              data-testid="absence-message-send"
            >
              Send message
            </Button>
            {viewer.isAdmin && absence.status !== "pending" && (
              <Button
                disabled={saving}
                data-testid="absence-thread-reopen"
                onClick={() => void decide("pending")}
              >
                Reopen
              </Button>
            )}
            {viewer.isAdmin && absence.status !== "rejected" && (
              <Button
                variant="danger"
                disabled={saving}
                data-testid="absence-thread-reject"
                onClick={() => void decide("rejected")}
              >
                Reject
              </Button>
            )}
            {viewer.isAdmin && absence.status !== "approved" && (
              <Button
                variant="primary"
                icon="check"
                disabled={saving}
                data-testid="absence-thread-approve"
                onClick={() => void decide("approved")}
              >
                Approve
              </Button>
            )}
          </FormActions>
        </FormGrid>
      </form>
    </div>
  );
}

/**
 * One absence with its approval status, effect on the plan, and (for its owner
 * and administrators) the conversation and the review actions.
 */
function AbsenceCard({
  absence,
  messages,
  showMember = false,
  onEdit,
}: {
  absence: Absence;
  /** Undefined when the viewer may not read the conversation. */
  messages: AbsenceMessage[] | undefined;
  showMember?: boolean;
  onEdit: (absence: Absence) => void;
}) {
  const { org, state, viewer, today, horizon, saving, run } = useOrg();
  const canManage = canManageMember(viewer, absence.memberId);
  const canDiscuss = canManage && messages !== undefined;
  const [open, setOpen] = useState(false);
  const planQuery = usePlan(
    horizon.start,
    12,
    isEffective(absence) &&
      absence.endDate >= horizon.start &&
      absence.startDate <= horizon.end,
  );
  const impacts = !isEffective(absence)
    ? 0
    : (planQuery.data?.plan ?? []).filter(
        (item) =>
          item.unavailableMemberId === absence.memberId &&
          item.absenceType !== null &&
          item.date >= absence.startDate &&
          item.date <= absence.endDate,
      ).length;
  const past = absence.endDate < today;
  const summary = useMemberSummary(absence.memberId);
  const days = summary.data?.absenceDays[absence.id] ?? null;
  const name = memberName(state, absence.memberId);
  const hours = absenceHours(absence);
  const remove = () => {
    if (!window.confirm("Remove this absence and its messages?")) return;
    void run(
      () =>
        sendChange(
          orgPath(org, `/absences/${encodeURIComponent(absence.id)}`),
          "DELETE",
        ),
      "Absence removed; only affected dates were recalculated.",
    );
  };
  return (
    <Card
      as="article"
      testId={`absence-card-${absence.id}`}
      aria-label={`${name} · ${absenceTypeLabel(absence.type)} · ${dateRange(absence.startDate, absence.endDate)}${hours ? ` · ${hours}` : ""}`}
      tone={absence.status === "pending" ? "attention" : "default"}
      className={past && !open ? "opacity-70" : undefined}
    >
      <CardHeader
        title={
          showMember && (
            <Link
              to="/o/$slug/members/$memberId/absences"
              params={{ slug: org, memberId: absence.memberId }}
              className="hover:text-emerald-800 hover:underline"
              data-testid="absence-member"
            >
              {name}
            </Link>
          )
        }
        badges={
          <>
            <Badge tone={absenceTypeTone[absence.type]}>
              {absenceTypeLabel(absence.type)}
            </Badge>
            <AbsenceStatusBadge status={absence.status} />
            {past && <Badge>Past</Badge>}
          </>
        }
        actions={
          canManage && (
            <>
              <IconButton
                icon="edit"
                label="Edit absence"
                testId="absence-edit"
                onClick={() => onEdit(absence)}
              />
              <IconButton
                icon="trash"
                label="Remove absence"
                testId="absence-remove"
                danger
                onClick={remove}
              />
            </>
          )
        }
      >
        <span className="text-slate-700">
          {dateRange(absence.startDate, absence.endDate)}
          {hours && ` · ${hours}`}
          {days !== null && (
            <span className="text-stone-500">
              {" "}
              · {formatAmount(days)} working day{days === 1 ? "" : "s"}
            </span>
          )}
        </span>
        {absence.note && <span>{absence.note}</span>}
        <span className="text-[11px]">
          {absence.status === "pending"
            ? "Waiting for an administrator's decision."
            : `${absenceStatusLabel[absence.status]} by ${memberName(state, absence.reviewedBy)}${absence.reviewedAt ? ` on ${formatDate(absence.reviewedAt.slice(0, 10), { month: "short", day: "numeric", year: "numeric" })}` : ""}.`}
        </span>
        {impacts > 0 && (
          <span className="text-[11px] font-semibold text-amber-800">
            {impacts} scheduled task{impacts === 1 ? "" : "s"} covered in the
            12-week plan
          </span>
        )}
      </CardHeader>
      {(canDiscuss || viewer.isAdmin) && (
        <CardFooter>
          {viewer.isAdmin && absence.status === "pending" && !open && (
            <>
              <Button
                variant="primary"
                icon="check"
                size="sm"
                disabled={saving}
                onClick={() =>
                  void run(
                    () =>
                      reviewAbsence(org, absence.id, { status: "approved" }),
                    `Absence approved for ${name}.`,
                  )
                }
              >
                Approve
              </Button>
              <Button size="sm" onClick={() => setOpen(true)}>
                Reject with message…
              </Button>
            </>
          )}
          {canDiscuss && (
            <Button
              variant="ghost"
              size="sm"
              icon="message"
              aria-expanded={open}
              data-testid="absence-messages-toggle"
              onClick={() => setOpen((value) => !value)}
              className="ml-auto"
            >
              {open
                ? "Hide messages"
                : messages.length
                  ? `Messages (${messages.length})`
                  : viewer.isAdmin
                    ? "Messages & decision"
                    : "Messages"}
            </Button>
          )}
        </CardFooter>
      )}
      {open && canDiscuss && (
        <MessageThread absence={absence} messages={messages} />
      )}
    </Card>
  );
}

/** Upcoming and past absences as cards, with one editor dialog. */
export function AbsenceList({
  absences,
  showMember = false,
  empty,
}: {
  absences: Absence[];
  showMember?: boolean;
  empty: string;
}) {
  const { viewer, today } = useOrg();
  const messages = useAbsenceMessages();
  const [editing, setEditing] = useState<Absence | null>(null);
  const sorted = sortAbsences(absences);
  const upcoming = sorted.filter((absence) => absence.endDate >= today);
  const past = sorted.filter((absence) => absence.endDate < today).reverse();
  const card = (absence: Absence) => (
    <AbsenceCard
      key={absence.id}
      absence={absence}
      showMember={showMember}
      messages={
        canManageMember(viewer, absence.memberId)
          ? (messages.get(absence.id) ?? [])
          : undefined
      }
      onEdit={setEditing}
    />
  );
  return (
    <>
      {sorted.length === 0 ? (
        <EmptyState testId="absences-empty">{empty}</EmptyState>
      ) : (
        <Stack gap="lg">
          {upcoming.length > 0 && (
            <ListSection title="Current & upcoming" testId="absences-upcoming">
              {upcoming.map(card)}
            </ListSection>
          )}
          {past.length > 0 && (
            <ListSection title="Past" testId="absences-past">
              {past.map(card)}
            </ListSection>
          )}
        </Stack>
      )}
      {editing && (
        <AbsenceEditor
          key={editing.id}
          absence={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

const absenceTypeTone: Record<AbsenceType, Tone> = {
  vacation: "green",
  sick: "red",
  accident: "red",
  military: "blue",
  training: "violet",
  parental: "amber",
  compensation: "neutral",
  other: "neutral",
};
