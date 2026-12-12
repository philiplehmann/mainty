import { Elysia } from "elysia";
import type { CalendarLinkResponse } from "../../../../shared/api/calendar";
import {
  getOrCreateFeedToken,
  rotateFeedToken,
} from "../../../db/calendar-tokens";
import { access } from "../../plugins/access";
import { calendarUrl, renderFeed } from "./service";

export const calendar = new Elysia()
  .use(access)
  // Public feed: the unguessable token is the credential.
  .get("/api/calendar/:file", async ({ params, status }) => {
    const token = params.file.endsWith(".ics")
      ? params.file.slice(0, -4)
      : params.file;
    const feed = await renderFeed(token);
    if (feed === null) return status(404, { error: "Calendar not found." });
    return new Response(feed, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="maintenance.ics"',
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  })
  .get(
    "/api/orgs/:org/calendar-link",
    async ({ viewer }): Promise<CalendarLinkResponse> => ({
      url: calendarUrl(await getOrCreateFeedToken(viewer.teamMemberId)),
    }),
    { org: true },
  )
  .post(
    "/api/orgs/:org/calendar-link/rotate",
    async ({ viewer }): Promise<CalendarLinkResponse> => ({
      url: calendarUrl(await rotateFeedToken(viewer.teamMemberId)),
    }),
    { org: true },
  );
