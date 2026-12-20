import { Elysia } from "elysia";
import {
  type HolidayCalendarCreatedResponse,
  type HolidayCountriesResponse,
  type HolidayRegionsResponse,
  type HolidaySourcesResponse,
  type HolidaySuggestionsResponse,
  HolidaysModel,
} from "../../../../shared/api/holidays";
import type { StateResponse } from "../../../../shared/api/state";
import { holidayProviderValues } from "../../../../shared/types";
import {
  isProviderAvailable,
  listCountries,
  listRegions,
  suggestHolidays,
} from "../../../holiday-sources";
import { access } from "../../plugins/access";
import {
  createCalendar,
  deleteCalendar,
  saveYear,
  updateCalendar,
} from "./service";

/**
 * Public holiday calendars, one per region. Everyone reads them with the plan
 * (`MaintenanceState.holidayCalendars`); administrators manage them here.
 */
export const holidays = new Elysia({ prefix: "/api/orgs/:org/holidays" })
  .use(access)
  .get(
    "/sources",
    (): HolidaySourcesResponse => ({
      sources: holidayProviderValues.map((provider) => ({
        provider,
        available: isProviderAvailable(provider),
      })),
    }),
    { org: { admin: "import public holidays" } },
  )
  .get(
    "/countries",
    async ({ query }): Promise<HolidayCountriesResponse> => ({
      countries: await listCountries(query.provider),
    }),
    {
      org: { admin: "import public holidays" },
      query: HolidaysModel.countriesQuery,
    },
  )
  .get(
    "/regions",
    async ({ query }): Promise<HolidayRegionsResponse> => ({
      regions: await listRegions(query.provider, query.country),
    }),
    {
      org: { admin: "import public holidays" },
      query: HolidaysModel.regionsQuery,
    },
  )
  .get(
    "/suggestions",
    async ({ query }): Promise<HolidaySuggestionsResponse> => ({
      holidays: await suggestHolidays(
        {
          provider: query.provider,
          country: query.country,
          region: query.region ?? null,
        },
        query.year,
      ),
    }),
    {
      org: { admin: "import public holidays" },
      query: HolidaysModel.suggestionsQuery,
    },
  )
  .post(
    "",
    async ({ body, viewer }): Promise<HolidayCalendarCreatedResponse> =>
      createCalendar(viewer.organizationId, viewer, body),
    {
      org: { admin: "add public holiday calendars" },
      body: HolidaysModel.calendar,
    },
  )
  .put(
    "/:calendarId",
    async ({ body, params, viewer }): Promise<StateResponse> => ({
      state: await updateCalendar(
        viewer.organizationId,
        viewer,
        params.calendarId,
        body,
      ),
    }),
    {
      org: { admin: "change public holiday calendars" },
      body: HolidaysModel.calendar,
    },
  )
  .delete(
    "/:calendarId",
    async ({ params, viewer }): Promise<StateResponse> => ({
      state: await deleteCalendar(
        viewer.organizationId,
        viewer,
        params.calendarId,
      ),
    }),
    { org: { admin: "remove public holiday calendars" } },
  )
  .put(
    "/:calendarId/years/:year",
    async ({ body, params, viewer }): Promise<StateResponse> => ({
      state: await saveYear(
        viewer.organizationId,
        viewer,
        params.calendarId,
        params.year,
        body,
      ),
    }),
    {
      org: { admin: "change public holidays" },
      body: HolidaysModel.year,
    },
  );
