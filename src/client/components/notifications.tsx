import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { absenceTypeLabel } from "../../shared/availability";
import type { AppNotification, NotificationFeed } from "../../shared/types";
import { fetchNotifications, markNotificationsSeen } from "../lib/api";
import { keys } from "../lib/queries";
import {
  lastAnnounced,
  type SystemNotificationSupport,
  setLastAnnounced,
  setSystemNotifications,
  showSystemNotification,
  systemNotificationSupport,
  systemNotificationsWanted,
} from "../lib/system-notifications";
import { dateRange, formatMoney } from "../org/format";
import {
  Badge,
  Checkbox,
  CountBadge,
  EmptyState,
  formatDate,
  Icon,
  Popover,
} from "./ui";

/** How often notifications are checked, also in background tabs. */
const POLL_MS = 30_000;

const decisionWords = {
  approved: "approved",
  rejected: "rejected",
  reimbursed: "reimbursed",
} as const;

/**
 * "Ada Lovelace requested holiday", or "Your holiday request was approved",
 * and the details, for lists and the OS.
 */
function describe(item: AppNotification): { title: string; body: string } {
  const by =
    item.event !== "requested" && item.reviewerName
      ? ` · by ${item.reviewerName}`
      : "";
  if (item.kind === "absence") {
    const { absence } = item;
    const when =
      absence.startDate === absence.endDate
        ? formatDate(absence.startDate, {
            weekday: "short",
            month: "short",
            day: "numeric",
            year: "numeric",
          })
        : dateRange(absence.startDate, absence.endDate);
    const hours =
      absence.startTime && absence.endTime
        ? `, ${absence.startTime}–${absence.endTime}`
        : "";
    const reason = absenceTypeLabel(absence.type).toLowerCase();
    if (item.event !== "requested")
      return {
        title: `Your ${reason} request was ${decisionWords[item.event]}`,
        body: `${when}${hours}${by}`,
      };
    return {
      title: `${item.memberName} requested ${reason}`,
      body: `${when}${hours}${absence.note ? ` · ${absence.note}` : ""}`,
    };
  }
  const { expense, change } = item;
  const amount = formatMoney(expense.amountCents, expense.currency);
  if (change) {
    const ask =
      change.kind === "remove"
        ? "remove an expense"
        : `lower an expense to ${formatMoney(change.amountCents ?? 0, expense.currency)}`;
    if (item.event === "requested")
      return {
        title: `${item.memberName} asks to ${ask}`,
        body: `${amount} · ${expense.comment} · ${change.reason}`,
      };
    return {
      title: `Your request to ${ask} was ${item.event === "approved" ? "accepted" : "declined"}`,
      body: `${amount} · ${expense.comment}${by}${
        change.decisionNote ? ` · ${change.decisionNote}` : ""
      }`,
    };
  }
  if (item.event !== "requested")
    return {
      title: `Your expense was ${decisionWords[item.event]}`,
      body: `${amount} · ${expense.comment}${by}${
        item.event === "rejected" && expense.reviewNote
          ? ` · ${expense.reviewNote}`
          : ""
      }`,
    };
  return {
    title: `${item.memberName} submitted an expense`,
    body: `${amount} · ${expense.comment}`,
  };
}

function timeAgo(at: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDate(at.slice(0, 10), { month: "short", day: "numeric" });
}

function isUnread(item: AppNotification, seenAt: string | null) {
  return !seenAt || item.at > seenAt;
}

/**
 * The bell in the header: for administrators, absence requests and expenses
 * waiting for a decision; for everyone, decisions on their own requests. Unread
 * ones are counted, and new ones can raise system notifications.
 */
export function NotificationBell({
  org,
  memberId,
  today,
  isAdmin,
  notify,
}: {
  org: string;
  /** Administrators also see the requests waiting for their decision. */
  isAdmin: boolean;
  /** The viewer's roster entry, to keep "already announced" per person. */
  memberId: string;
  today: string;
  notify: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const key = ["notifications", org];
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchNotifications(org),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  const [open, setOpen] = useState(false);
  /** What counted as read when the panel opened, so new items stay marked. */
  const [openedSeenAt, setOpenedSeenAt] = useState<string | null>(null);
  const [support, setSupport] = useState<SystemNotificationSupport>(
    systemNotificationSupport,
  );
  const [wanted, setWanted] = useState(systemNotificationsWanted);
  const feed = query.data;
  const items = feed?.items ?? [];
  const waiting = items.filter((item) => item.event === "requested").length;
  const unread = items.filter((item) => isUnread(item, feed?.seenAt ?? null));

  function openItem(item: AppNotification) {
    setOpen(false);
    if (item.kind === "expense")
      void navigate({
        to: "/o/$slug/expenses",
        params: { slug: org },
        // A change request can be on an approved or a reimbursed expense.
        search: {
          status: item.change
            ? undefined
            : item.event === "requested"
              ? "pending"
              : item.event,
        },
      });
    else if (item.event !== "requested")
      void navigate({
        to: "/o/$slug/members/$memberId/absences",
        params: { slug: org, memberId: item.memberId },
      });
    else
      void navigate({
        to: "/o/$slug/absences",
        params: { slug: org },
        search: {
          member: item.memberId,
          past: item.absence.endDate < today ? true : undefined,
        },
      });
  }
  const openItemRef = useRef(openItem);
  openItemRef.current = openItem;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  // Announce requests that arrived since the last check: refresh the lists
  // they belong to, and tell the person in the page and, if they want, the OS.
  const scope = `${org}:${memberId}`;
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!feed) return;
    const previous = known.current;
    known.current = new Set(feed.items.map((item) => item.key));
    const newest = feed.items[0]?.at ?? "";
    const announcedUpTo = lastAnnounced(scope);
    if (announcedUpTo === null) {
      // First visit in this browser: what's already waiting isn't news.
      setLastAnnounced(scope, newest);
      return;
    }
    const fresh = feed.items.filter(
      (item) => item.at > announcedUpTo && isUnread(item, feed.seenAt),
    );
    if (previous && feed.items.some((item) => !previous.has(item.key))) {
      void queryClient.invalidateQueries({ queryKey: keys.expenses(org) });
      void queryClient.invalidateQueries({
        queryKey: keys.state(org),
      });
    }
    if (!fresh.length) return;
    if (newest > announcedUpTo) setLastAnnounced(scope, newest);
    const [first] = fresh;
    if (!first) return;
    const text = describe(first);
    const title =
      fresh.length === 1
        ? text.title
        : fresh.every((item) => item.event === "requested")
          ? `${fresh.length} new requests to review`
          : `${fresh.length} new notifications`;
    const body = fresh.length === 1 ? text.body : text.title;
    const shown = showSystemNotification(title, {
      body,
      tag: `planner:${scope}:${first.key}`,
      onClick: () => openItemRef.current(first),
    });
    if (!shown && document.visibilityState === "visible")
      notifyRef.current(title);
  }, [feed, scope, org, queryClient]);

  async function toggle(next: boolean) {
    if (next) {
      setOpen(true);
      setOpenedSeenAt(feed?.seenAt ?? null);
      if (unread.length) {
        try {
          const { seenAt } = await markNotificationsSeen(org);
          queryClient.setQueryData<NotificationFeed>(key, (current) =>
            current ? { ...current, seenAt } : current,
          );
        } catch {
          // Stays unread; the next opening tries again.
        }
      }
    } else setOpen(false);
  }

  async function changeSystemNotifications(on: boolean) {
    const enabled = await setSystemNotifications(on);
    setWanted(enabled);
    setSupport(systemNotificationSupport());
  }

  const now = Date.now();
  const hint =
    support === "unsupported"
      ? "This browser can't show system notifications."
      : support === "denied"
        ? "Notifications are blocked for this site. Allow them in the browser's site settings first."
        : "Get an alert from your operating system for new notifications, as long as the planner is open in a tab.";

  return (
    <Popover
      testId="notifications"
      open={open}
      onOpenChange={(next) => void toggle(next)}
      label={
        unread.length
          ? `Notifications, ${unread.length} unread`
          : "Notifications"
      }
      trigger={
        <>
          <Icon name="bell" size={17} />
          {unread.length > 0 && (
            <span className="absolute -right-1.5 -top-1.5">
              <CountBadge count={unread.length} label="unread" />
            </span>
          )}
        </>
      }
    >
      <header className="flex items-center justify-between gap-3 border-b border-stone-100 px-4 py-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[.12em] text-emerald-700">
            Notifications
          </div>
          <div className="text-sm font-bold text-slate-800">
            {isAdmin
              ? `${waiting} waiting for approval`
              : "Decisions on your requests"}
          </div>
        </div>
      </header>
      <div className="grid gap-1.5 p-3">
        {query.isError && !feed ? (
          <EmptyState>Notifications could not be loaded.</EmptyState>
        ) : items.length === 0 ? (
          <EmptyState>
            {isAdmin
              ? "Nothing to approve. New absence requests and expenses show up here, and so do decisions on your own."
              : "Nothing new. You'll see here when your absence requests and expenses are approved or rejected."}
          </EmptyState>
        ) : (
          <ul aria-label="Notifications" className="m-0 grid gap-1.5 p-0">
            {items.map((item) => {
              const text = describe(item);
              const fresh = isUnread(item, openedSeenAt);
              // The key starts "<kind>:<record id>:<event>", so tests find an
              // item by the absence, expense or change request it is about.
              const [, record] = item.key.split(":");
              return (
                <li key={item.key} className="list-none">
                  <button
                    type="button"
                    data-testid={`notification-${record}-${item.event}`}
                    onClick={() => openItem(item)}
                    className="flex w-full items-start gap-3 rounded-lg border border-stone-100 bg-stone-50/60 px-3 py-2 text-left text-xs text-slate-700 transition hover:border-emerald-200 hover:bg-emerald-50/50"
                  >
                    <span className="mt-0.5 text-stone-500">
                      <Icon
                        name={item.kind === "absence" ? "away" : "receipt"}
                        size={15}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{text.title}</span>
                      <span className="block truncate text-[11px] text-stone-500">
                        {text.body}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-[10px] text-stone-400">
                      {timeAgo(item.at, now)}
                      {fresh && (
                        <Badge tone="amber" testId="notification-new">
                          New
                        </Badge>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer className="border-t border-stone-100 px-4 py-3">
        <Checkbox
          label="System notifications in this browser"
          data-testid="notifications-system"
          hint={hint}
          checked={wanted && support === "granted"}
          disabled={support === "unsupported" || support === "denied"}
          onChange={(event) =>
            void changeSystemNotifications(event.currentTarget.checked)
          }
        />
      </footer>
    </Popover>
  );
}
