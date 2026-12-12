import { Elysia } from "elysia";
import { access } from "../../plugins/access";
import { FinanceModel } from "./model";
import {
  deletePaymentDetails,
  getFinanceSettings,
  getPaymentDetails,
  saveCurrencySettings,
  saveFinanceSettings,
  savePaymentDetails,
} from "./service";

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
      details: await getPaymentDetails(
        viewer.organizationId,
        viewer,
        params.memberId,
      ),
    }),
    { org: { feature: "expenses" } },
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
    { org: { feature: "expenses" }, body: FinanceModel.paymentDetails },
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
    { org: { feature: "expenses" } },
  );
