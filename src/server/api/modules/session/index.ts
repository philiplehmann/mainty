import { Elysia } from "elysia";
import { getAuthSession, getOidcDomain, isOidcConfigured } from "../../../auth";
import {
  linkRosterEntries,
  listOrganizationsForUser,
} from "../../../db/organizations";
import { applyStoredGroups } from "../../../db/role-mapping";

export const session = new Elysia({ prefix: "/api" })
  .get("/config", () => ({
    oidcConfigured: isOidcConfigured(),
    oidcDomain: getOidcDomain(),
  }))
  .get("/session", async ({ request }) => {
    const current = await getAuthSession(request.headers);
    if (!current) return { user: null, organizations: [] };
    const { user } = current;
    // Pick up roster entries an admin added since the user last signed in.
    await linkRosterEntries(user.id, user.email);
    await applyStoredGroups(user);
    return { user, organizations: await listOrganizationsForUser(user.id) };
  })
  .get("/test/identity", async ({ request, status }) => {
    if (process.env.PLAYWRIGHT_TEST !== "1")
      return status(404, { error: "Not found." });
    const current = await getAuthSession(request.headers);
    if (!current) return status(401, { error: "No signed-in session." });
    return {
      user: current.user,
      organizations: await listOrganizationsForUser(current.user.id),
    };
  });
