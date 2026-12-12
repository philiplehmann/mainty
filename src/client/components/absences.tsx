import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { isEffective } from "../../shared/absence-review";
import { type AbsenceInput, AbsenceModel } from "../../shared/api/absences";
import {
  absenceTypeLabel,
  absenceTypes,
  vacationDaysUsed,
} from "../../shared/availability";
import { canManageMember } from "../../shared/permissions";
import {
  type Absence,
  type AbsenceMessage,
  type AbsenceStatus,
  type AbsenceType,
  absenceStatusValues,
  type MaintenanceState,
  type Viewer,
} from "../../shared/types";
import {
  fetchAbsenceMessages,
  orgPath,
  postAbsenceMessage,
  reviewAbsence,
  sendChange,
} from "../lib/api";
import { useUnsavedChangesGuard } from "../lib/unsaved";
import { useMemberSummary } from "../lib/use-member-summary";
import { usePlan } from "../lib/use-plan";
import { checkInput } from "../lib/validation";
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
  FormError,
  FormGrid,
  formatDate,
  Hint,
  IconButton,
  Input,
  ListSection,
  MessageBubble,
  MessageList,
  Modal,
  Notice,
  Select,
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
  const draft = {
    team: state.team,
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
    const before = vacationDaysUsed(state, person.id, year);
    const after = vacationDaysUsed(draft, person.id, year);
    if (after > person.vacationDays && after > before)
      return window.confirm(
        `This brings ${person.name} to ${formatAmount(after)} of ${formatAmount(person.vacationDays)} holiday days in ${year}. Save anyway?`,
      );
  }
  return true;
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
    >
      <form
        className="absence-form"
        onSubmit={(event) => {
          event.preventDefault();
          const input = readAbsenceForm(
            new FormData(event.currentTarget),
            absence?.id ?? idFor("absence"),
            viewer,
          );
          setError("");
          if (typeof input === "string") {
            setError(input);
            return;
          }
          if (!confirmVacationLimit(state, input)) return;
          void run(
            () =>
              absence
                ? sendChange(
                    orgPath(org, `/absences/${encodeURIComponent(absence.id)}`),
                    "PUT",
                    input,
                  )
                : sendChange(orgPath(org, "/absences"), "POST", input),
            absence
              ? "Absence updated."
              : ownRequest
                ? "Absence requested; an administrator will review it."
                : "Absence recorded.",
            { onError: setError },
          ).then((saved) => saved && onClose());
        }}
      >
        <FormGrid columns={2}>
          <AbsenceFields
            members={members}
            viewer={viewer}
            today={today}
            absence={absence}
            fixedMember={
              fixedId
                ? { id: fixedId, name: plainName(state, fixedId) }
                : undefined
            }
          />
          {absence && ownRequest && absence.status !== "pending" && (
            <Notice tone="warning">
              Changing the dates, hours or reason sends this absence back for
              approval.
            </Notice>
          )}
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {absence
                ? "Save absence"
                : ownRequest
                  ? "Send request"
                  : "Add absence"}
            </Button>
          </FormActions>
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
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const owner = memberName(state, absence.memberId);
  useUnsavedChangesGuard(() => text.trim() !== "");

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: ["absence-messages", org],
    });
  }

  async function send() {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    setError("");
    try {
      await postAbsenceMessage(org, absence.id, body);
      setText("");
      await refresh();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "The message wasn't sent.",
      );
    } finally {
      setSending(false);
    }
  }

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
      setText("");
      if (message) await refresh();
    }
  }

  return (
    <div className="mt-3 grid gap-2 border-t border-stone-100 pt-3">
      {messages.length ? (
        <MessageList label={`Messages about ${owner}'s absence`}>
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <FormGrid>
          <Textarea
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
            maxLength={1000}
            rows={2}
            aria-label="Message"
            placeholder={
              viewer.isAdmin
                ? `Message to ${owner} (sent with a decision, too)`
                : "Message to the administrators"
            }
            className="text-xs"
          />
          {error && <FormError>{error}</FormError>}
          <FormActions divider={false}>
            <Button
              type="submit"
              icon="message"
              disabled={sending || !text.trim()}
            >
              Send message
            </Button>
            {viewer.isAdmin && absence.status !== "pending" && (
              <Button disabled={saving} onClick={() => void decide("pending")}>
                Reopen
              </Button>
            )}
            {viewer.isAdmin && absence.status !== "rejected" && (
              <Button
                variant="danger"
                disabled={saving}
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
                onClick={() => onEdit(absence)}
              />
              <IconButton
                icon="trash"
                label="Remove absence"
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
        <EmptyState>{empty}</EmptyState>
      ) : (
        <Stack gap="lg">
          {upcoming.length > 0 && (
            <ListSection title="Current & upcoming">
              {upcoming.map(card)}
            </ListSection>
          )}
          {past.length > 0 && (
            <ListSection title="Past">{past.map(card)}</ListSection>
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

function readAbsenceForm(
  data: FormData,
  id: string,
  viewer: Viewer,
): AbsenceInput | string {
  const startDate = String(data.get("startDate") ?? "");
  const startTime = String(data.get("startTime") ?? "") || null;
  const endTime = String(data.get("endTime") ?? "") || null;
  // Hours, when set, apply to every date in the range.
  const endDate = String(data.get("endDate") ?? "");
  if (startTime && endTime && endTime <= startTime)
    return "The absence must end after it starts.";
  if (endDate < startDate)
    return "The absence end date must be on or after its start date.";
  const memberId = viewer.isAdmin
    ? String(data.get("memberId") ?? "")
    : viewer.teamMemberId;
  if (!memberId)
    return "Link a team member account before recording an absence.";
  const checked = checkInput(
    AbsenceModel.absence,
    {
      id,
      memberId,
      type: data.get("type"),
      startDate,
      endDate,
      startTime,
      endTime,
      note: String(data.get("note") ?? "").trim(),
    },
    absenceFieldLabels,
  );
  return "value" in checked ? checked.value : checked.error;
}

const absenceFieldLabels: Record<string, string> = {
  memberId: "The person",
  type: "The reason",
  startDate: "The start date",
  endDate: "The end date",
  startTime: "The start time",
  endTime: "The end time",
  note: "The note",
};

function AbsenceFields({
  members,
  viewer,
  today,
  absence,
  fixedMember,
}: {
  members: MaintenanceState["team"];
  viewer: Viewer;
  today: string;
  absence?: Absence;
  /** Records the absence for this person, without a choice. */
  fixedMember?: { id: string; name: string };
}) {
  const [hours, setHours] = useState({
    startTime: absence?.startTime ?? null,
    endTime: absence?.endTime ?? null,
  });
  const partial = hours.startTime !== null || hours.endTime !== null;
  const [dates, setDates] = useState({
    startDate: absence?.startDate ?? today,
    endDate: absence?.endDate ?? today,
  });
  const options =
    absence && !members.some((person) => person.id === absence.memberId)
      ? [
          ...members,
          {
            id: absence.memberId,
            name: "Inactive member",
          } as (typeof members)[number],
        ]
      : members;
  return (
    <>
      <Field label="Person">
        {fixedMember ? (
          <StaticValue>
            {fixedMember.name}
            <input type="hidden" name="memberId" value={fixedMember.id} />
          </StaticValue>
        ) : viewer.isAdmin ? (
          <Select name="memberId" required defaultValue={absence?.memberId}>
            {options.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        ) : (
          <StaticValue>
            {viewer.name}
            <input type="hidden" name="memberId" value={viewer.teamMemberId} />
          </StaticValue>
        )}
      </Field>
      <Field label="Reason">
        <Select name="type" required defaultValue={absence?.type ?? "vacation"}>
          {absenceTypes.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      <div className="col-span-2">
        <DateRangePicker
          startDate={dates.startDate}
          endDate={dates.endDate}
          today={today}
          onChange={setDates}
        />
      </div>
      <div className="col-span-2">
        <TimeRangeFields
          startTime={hours.startTime}
          endTime={hours.endTime}
          startLabel="Away from"
          endLabel="Back at"
          allDayLabel="All day"
          onChange={setHours}
        />
        {partial && dates.endDate > dates.startDate && (
          <Hint className="mt-1.5">
            These hours apply to each day in the range.
          </Hint>
        )}
        <input type="hidden" name="startTime" value={hours.startTime ?? ""} />
        <input type="hidden" name="endTime" value={hours.endTime ?? ""} />
      </div>
      <Field label="Note (optional)" wide>
        <Input
          name="note"
          maxLength={180}
          defaultValue={absence?.note ?? ""}
          placeholder="Destination, doctor's note received…"
        />
      </Field>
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
