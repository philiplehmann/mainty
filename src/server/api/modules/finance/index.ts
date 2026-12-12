import { Elysia } from "elysia";
import { FinanceModel } from "../../../../shared/api/finance";
import { access } from "../../plugins/access";
import {
  deletePaymentDetails,
  getFinanceSettings,
  getPaymentDetails,
  saveCurrencySettings,
  saveFinanceSettings,
  savePaymentDetails,
} from "./service";

/** Bank details are private to the member and the administrators. */
const ownDetails = {
  feature: "expenses",
  member: {
    in: "params",
    denied: "Team members may only see and change their own bank details.",
  },
} as const;

export const finance = new Elysia({ prefix: "/api/orgs/:org" })
  .use(access)
  .get(
    "/finance",
    async ({ viewer }) => ({
      settings: await getFinanceSettings(viewer.organizationId),
    }),
    {
      org: {
        admin: "see the bank and bookkeeping settings",
        feature: "expenses",
      },
    },
  )
  .put(
    "/finance",
    async ({ body, viewer }) => ({
      settings: await saveFinanceSettings(viewer.organizationId, viewer, body),
    }),
    {
      org: {
        admin: "change the bank and bookkeeping settings",
        feature: "expenses",
      },
      body: FinanceModel.settings,
    },
  )
  .put(
    "/finance/currencies",
    async ({ body, viewer }) =>
      saveCurrencySettings(viewer.organizationId, viewer, body),
    {
      org: { admin: "change the expense currencies", feature: "expenses" },
      body: FinanceModel.currencies,
    },
  )
  .get(
    "/members/:memberId/payment-details",
    async ({ params, viewer }) => ({
      details: await getPaymentDetails(viewer.organizationId, params.memberId),
    }),
    { org: ownDetails },
  )
  .put(
    "/members/:memberId/payment-details",
    async ({ body, params, viewer }) => ({
      details: await savePaymentDetails(
        viewer.organizationId,
        viewer,
        params.memberId,
        body,
      ),
    }),
    { org: ownDetails, body: FinanceModel.paymentDetails },
  )
  .delete(
    "/members/:memberId/payment-details",
    async ({ params, viewer }) => {
      await deletePaymentDetails(
        viewer.organizationId,
        viewer,
        params.memberId,
      );
      return { deleted: true };
    },
    { org: ownDetails },
  );
