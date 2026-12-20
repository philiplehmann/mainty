import { type Static, Type } from "@sinclair/typebox";
import { HOLIDAY_LIMITS } from "../holidays";
import { STATE_LIMITS } from "../limits";
import { holidayProviderValues, type MaintenanceState } from "../types";
import { id, isoDate, nullable, oneOf } from "./primitives";

const provider = oneOf(holidayProviderValues);
const country = Type.String({ pattern: "^[A-Z]{2}$" });
const region = Type.String({ pattern: "^[A-Za-z0-9-]{1,40}$" });

/** Request schemas of `/api/orgs/:org/holidays`. */
export const HolidaysModel = {
  calendar: Type.Object({
    name: Type.String({ minLength: 1, maxLength: HOLIDAY_LIMITS.calendarName }),
    source: nullable(
      Type.Object({ provider, country, region: nullable(region) }),
    ),
    /**
     * Everyone who takes this region's holidays; members of other regions
     * move here. Left out, assignments stay as they are.
     */
    memberIds: Type.Optional(
      Type.Array(id, { maxItems: STATE_LIMITS.team, uniqueItems: true }),
    ),
  }),
  year: Type.Object({
    holidays: Type.Array(
      Type.Object({
        date: isoDate,
        name: Type.String({ minLength: 1, maxLength: HOLIDAY_LIMITS.name }),
        custom: Type.Boolean(),
      }),
      { maxItems: HOLIDAY_LIMITS.perYear },
    ),
  }),
  countriesQuery: Type.Object({ provider }),
  regionsQuery: Type.Object({ provider, country }),
  suggestionsQuery: Type.Object({
    provider,
    country,
    region: Type.Optional(region),
    year: Type.Number({
      minimum: HOLIDAY_LIMITS.firstYear,
      maximum: HOLIDAY_LIMITS.lastYear,
      multipleOf: 1,
    }),
  }),
} as const;

export type HolidayCalendarInput = Static<typeof HolidaysModel.calendar>;
export type HolidayYearInput = Static<typeof HolidaysModel.year>;
export type HolidaySuggestionsQuery = Static<
  typeof HolidaysModel.suggestionsQuery
>;

/** A country a holiday source knows. */
export interface HolidayCountry {
  code: string;
  name: string;
}

/** A state, canton, district or municipality with its own holidays. */
export interface HolidayRegion {
  code: string;
  /** With its parents, e.g. "Aargau › Aarau › Aarau". */
  name: string;
}

/** A holiday as the source lists it, for choosing which ones to keep. */
export interface HolidaySuggestion {
  date: string;
  name: string;
  /**
   * Whether it is a day off by law ("public") or only for some ("bank",
   * "optional", "school") or not at all ("observance").
   */
  type: string;
}

/** `GET /holidays/sources` */
export interface HolidaySourcesResponse {
  sources: { provider: Static<typeof provider>; available: boolean }[];
}

/** `GET /holidays/countries` */
export interface HolidayCountriesResponse {
  countries: HolidayCountry[];
}

/** `GET /holidays/regions` */
export interface HolidayRegionsResponse {
  regions: HolidayRegion[];
}

/** `GET /holidays/suggestions` */
export interface HolidaySuggestionsResponse {
  holidays: HolidaySuggestion[];
}

/** `POST /holidays` */
export interface HolidayCalendarCreatedResponse {
  calendarId: string;
  state: MaintenanceState;
}
