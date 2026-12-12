import { Elysia, t } from "elysia";
import { issueProviderValues } from "../../../../shared/types";
import { actorOf } from "../../../db/audit";
import {
  connect,
  disconnect,
  listIntegrations,
} from "../../../integrations/connections";
import { access } from "../../plugins/access";
import { oneOf } from "../../utils/schema";

const manage = {
  admin: "manage integrations",
  feature: "projects",
} as const;
const provider = t.Object({ provider: oneOf(issueProviderValues) });

/** An organization's GitHub and Jira connections. */
export const integrations = new Elysia({
  prefix: "/api/orgs/:org/integrations",
})
  .use(access)
  .get(
    "",
    async ({ viewer }) => ({
      integrations: await listIntegrations(viewer.organizationId),
    }),
    { org: manage },
  )
  .put(
    "/:provider",
    async ({ body, params, viewer }) => ({
      integration: await connect(
        viewer.organizationId,
        actorOf(viewer),
        params.provider,
        body,
      ),
    }),
    {
      org: manage,
      params: t.Object({ org: t.String(), ...provider.properties }),
      body: t.Object({
        token: t.String({ maxLength: 500 }),
        baseUrl: t.Optional(t.Union([t.String({ maxLength: 200 }), t.Null()])),
        email: t.Optional(t.Union([t.String({ maxLength: 254 }), t.Null()])),
        timeZone: t.String({ minLength: 1, maxLength: 64 }),
      }),
    },
  )
  .delete(
    "/:provider",
    async ({ params, viewer }) => {
      await disconnect(viewer.organizationId, actorOf(viewer), params.provider);
      return { deleted: true };
    },
    {
      org: manage,
      params: t.Object({ org: t.String(), ...provider.properties }),
    },
  );
