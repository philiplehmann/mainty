import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { listNotifications, markNotificationsSeen } from "./service";

export const notifications = new Elysia({
  prefix: "/api/orgs/:org/notifications",
})
  .use(access)
  .get("", ({ viewer }) => listNotifications(viewer.organizationId, viewer), {
    org: true,
  })
  .post("/seen", ({ viewer }) => markNotificationsSeen(viewer), { org: true });
