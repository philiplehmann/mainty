import { buildFeedEvents } from "../../../calendar-feed";
import { findMemberIdByToken } from "../../../db/calendar-tokens";
import { featuresOfMember } from "../../../db/features";
import { findMemberOrganization } from "../../../db/organizations";
import { loadState } from "../../../db/repository";
import { renderCalendar } from "../../../ical";
import { appOrigin } from "../../utils/origin";

export function calendarUrl(token: string): string {
  return `${appOrigin()}/api/calendar/${token}.ics`;
}

/** Today's date in the server's local time zone. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Rendered feeds by organization revision, member and day. Calendar clients poll
 * often; any plan change bumps the revision, so a hit is always current.
 */
const feedCache = new Map<string, string>();
const FEED_CACHE_SIZE = 500;

/** The iCalendar feed for a feed token, or null for unknown or inactive members. */
export async function renderFeed(token: string): Promise<string | null> {
  const memberId = token ? await findMemberIdByToken(token) : null;
  const scope = memberId ? await findMemberOrganization(memberId) : null;
  if (!memberId || !scope) return null;
  const today = localToday();
  // Feature changes don't bump the plan revision, so they are part of the key.
  const features = await featuresOfMember(memberId);
  const key = `${scope.organizationId}\u0000${scope.revision}\u0000${memberId}\u0000${today}\u0000${features.join()}`;
  const cached = feedCache.get(key);
  if (cached !== undefined) return cached;

  const state = await loadState(scope.organizationId);
  const member = state?.team.find((candidate) => candidate.id === memberId);
  if (!state || !member?.active) return null;
  const feed = renderCalendar({
    name: `Maintenance – ${member.name}`,
    events: buildFeedEvents(state, member.id, today, features),
  });
  // Only cache what was built from the revision the key names.
  if (state.revision === scope.revision) {
    if (feedCache.size >= FEED_CACHE_SIZE) {
      const oldest = feedCache.keys().next().value;
      if (oldest !== undefined) feedCache.delete(oldest);
    }
    feedCache.set(key, feed);
  }
  return feed;
}
