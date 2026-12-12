/**
 * Text formats shared by the request schemas (src/shared/api), URL search
 * params and date helpers. Plain strings, so the client can check search
 * params without loading TypeBox.
 */

/** YYYY-MM-DD; whether the date exists is checked separately. */
export const ISO_DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";

/** YYYY-MM. */
export const ISO_MONTH_PATTERN = "^\\d{4}-(0[1-9]|1[0-2])$";

export const isoDatePattern = new RegExp(ISO_DATE_PATTERN);
export const isoMonthPattern = new RegExp(ISO_MONTH_PATTERN);
