import { buildFeedEvents } from "../../../calendar-feed";
import { findMemberIdByToken } from "../../../db/calendar-tokens";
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

/** The iCalendar feed for a feed token, or null for unknown or inactive members. */
export async function renderFeed(token: string): Promise<string | null> {
	const memberId = token ? await findMemberIdByToken(token) : null;
	const orgId = memberId ? await findMemberOrganization(memberId) : null;
	const state = orgId ? await loadState(orgId) : null;
	const member = state?.team.find((candidate) => candidate.id === memberId);
	if (!state || !member?.active) return null;
	return renderCalendar({
		name: `Maintenance – ${member.name}`,
		events: buildFeedEvents(state, member.id, localToday()),
	});
}
