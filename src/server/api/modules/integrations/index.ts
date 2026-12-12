import { Elysia } from "elysia";
import { IntegrationModel } from "../../../../shared/api/integrations";
import { actorOf } from "../../../db/audit";
import {
  connect,
  disconnect,
  listIntegrations,
} from "../../../integrations/connections";
import { access } from "../../plugins/access";

const manage = {
  admin: "manage integrations",
  feature: "projects",
} as const;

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
      params: IntegrationModel.params,
      body: IntegrationModel.connect,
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
      params: IntegrationModel.params,
    },
  );
