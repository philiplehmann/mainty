/**
 * Opt-in operating-system notifications through the browser's Notification
 * API. The choice is stored per browser, as the permission is.
 */

const PREFERENCE_KEY = "planner:system-notifications";

export type SystemNotificationSupport =
  | "unsupported"
  | "denied"
  | "default"
  | "granted";

export function systemNotificationSupport(): SystemNotificationSupport {
  if (typeof window === "undefined" || !("Notification" in window))
    return "unsupported";
  return Notification.permission;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts the page.
  }
}

/** Whether the person turned system notifications on in this browser. */
export function systemNotificationsWanted(): boolean {
  return read(PREFERENCE_KEY) === "on";
}

/**
 * Turns system notifications on or off. Turning them on asks the browser for
 * permission; resolves to whether they are on afterwards.
 */
export async function setSystemNotifications(on: boolean): Promise<boolean> {
  if (!on) {
    write(PREFERENCE_KEY, null);
    return false;
  }
  if (systemNotificationSupport() === "unsupported") return false;
  const permission =
    Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
  const granted = permission === "granted";
  write(PREFERENCE_KEY, granted ? "on" : null);
  return granted;
}

/**
 * The newest request time already announced by this browser, so a request is
 * announced once even with several tabs open. Null before the first check.
 */
export function lastAnnounced(scope: string): string | null {
  return read(`planner:notified:${scope}`);
}

export function setLastAnnounced(scope: string, at: string): void {
  write(`planner:notified:${scope}`, at);
}

/** Shows a system notification when wanted and allowed; returns whether it did. */
export function showSystemNotification(
  title: string,
  options: { body: string; tag: string; onClick: () => void },
): boolean {
  if (!systemNotificationsWanted() || systemNotificationSupport() !== "granted")
    return false;
  try {
    const notification = new Notification(title, {
      body: options.body,
      tag: options.tag,
      icon: "/favicon.svg",
    });
    notification.onclick = () => {
      window.focus();
      options.onClick();
      notification.close();
    };
    return true;
  } catch {
    // Some browsers (Android Chrome) only allow notifications from a service worker.
    return false;
  }
}
