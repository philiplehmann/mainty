import { type Static, Type } from "@sinclair/typebox";
import { type Integration, issueProviderValues } from "../types";
import { nullable, oneOf } from "./primitives";

/** Request schemas of `/api/orgs/:org/integrations`. */
export const IntegrationModel = {
  params: Type.Object({
    org: Type.String(),
    provider: oneOf(issueProviderValues),
  }),
  connect: Type.Object({
    token: Type.String({ maxLength: 500 }),
    baseUrl: Type.Optional(nullable(Type.String({ maxLength: 200 }))),
    email: Type.Optional(nullable(Type.String({ maxLength: 254 }))),
    timeZone: Type.String({ minLength: 1, maxLength: 64 }),
  }),
} as const;

export type IntegrationConnect = Static<typeof IntegrationModel.connect>;

/** `GET /integrations` */
export interface IntegrationsResponse {
  integrations: Integration[];
}

/** `PUT /integrations/:provider` and `POST /integrations/:provider/webhook-secret` */
export interface IntegrationResponse {
  integration: Integration;
}
