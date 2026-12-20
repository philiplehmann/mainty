import type { TSchema } from "@sinclair/typebox";
import { type ValueError, ValueErrorType } from "@sinclair/typebox/errors";
import { Value } from "@sinclair/typebox/value";
import { AbsenceModel } from "../../shared/api/absences";
import { ExpenseModel } from "../../shared/api/expenses";
import { FinanceModel } from "../../shared/api/finance";
import { HolidaysModel } from "../../shared/api/holidays";
import { IntegrationModel } from "../../shared/api/integrations";
import { OrganizationModel } from "../../shared/api/organizations";
import { ProjectModel } from "../../shared/api/projects";
import { SignUpModel } from "../../shared/api/session";
import { StateModel } from "../../shared/api/state";
import { TeamModel } from "../../shared/api/team";
import { TimeModel } from "../../shared/api/time";

/**
 * The shared request schemas. They load with this module, on the first
 * request that sends data, to keep TypeBox out of the initial bundle.
 */
export const models = {
  AbsenceModel,
  ExpenseModel,
  FinanceModel,
  HolidaysModel,
  IntegrationModel,
  OrganizationModel,
  ProjectModel,
  SignUpModel,
  StateModel,
  TeamModel,
  TimeModel,
};

export type Models = typeof models;

/** Field names that don't read well when split into words. */
const knownLabels: Record<string, string> = {
  iban: "The IBAN",
  bic: "The BIC",
  baseUrl: "The address",
  datevConsultant: "The DATEV consultant number",
  datevClient: "The DATEV client number",
  intervalWeeks: "The repeat interval",
  currencies: "The list of currencies",
  body: "The message",
  issues: "The list of issues",
};

/** "startDate" → "The start date"; a trailing "Id" is dropped. */
function fieldLabel(field: string): string {
  if (!field) return "A field";
  const known = knownLabels[field];
  if (known) return known;
  const words = field
    .replace(/Id$/, "")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return `The ${words}`;
}

/**
 * The error that names the field: a nullable object reports one error for
 * the whole union, so use the branch whose error is deepest instead.
 */
function innermost(issue: ValueError): ValueError {
  let best = issue;
  for (const branch of issue.errors) {
    const first = branch.First();
    if (first && first.path.length > best.path.length) best = innermost(first);
  }
  return best;
}

function describe(issue: ValueError): string {
  if (issue.type === ValueErrorType.ObjectMinProperties)
    return "There is nothing to save.";
  if (issue.type === ValueErrorType.ObjectAdditionalProperties)
    return "The request has a field the server doesn't take.";
  // The innermost named property: "/rules/0/startTime" → "startTime".
  const field =
    issue.path
      .split("/")
      .filter((part) => part && !/^\d+$/.test(part))
      .at(-1) ?? "";
  const label = fieldLabel(field);
  switch (issue.type) {
    case ValueErrorType.StringMaxLength:
    case ValueErrorType.ArrayMaxItems:
      return `${label} is too long.`;
    case ValueErrorType.StringMinLength:
    case ValueErrorType.ArrayMinItems:
    case ValueErrorType.ObjectRequiredProperty:
      return `${label} is required.`;
    case ValueErrorType.NumberMaximum:
    case ValueErrorType.IntegerMaximum:
      return `${label} is too large.`;
    case ValueErrorType.NumberMinimum:
    case ValueErrorType.IntegerMinimum:
      return `${label} is too small.`;
    default:
      return `${label} is invalid.`;
  }
}

/**
 * Why `input` doesn't match a shared request schema, as a sentence for the
 * form's error line; null when it does. The field is named after its property.
 */
export function inputError(schema: TSchema, input: unknown): string | null {
  // Interpreted, not compiled: the compiler builds functions from strings,
  // which the app's Content-Security-Policy (script-src 'self') forbids.
  if (Value.Check(schema, input)) return null;
  const issue = Value.Errors(schema, input).First();
  return issue ? describe(innermost(issue)) : "The request is invalid.";
}

/**
 * Every field of `input` that breaks the schema, with its first problem,
 * keyed by form field name. A body property is its own field unless `fields`
 * maps its path ("issueSource/project") to the form field that edits it;
 * errors about the whole body are keyed "".
 */
export function fieldErrors(
  schema: TSchema,
  input: unknown,
  fields: Record<string, string> = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (Value.Check(schema, input)) return errors;
  const mapped = Object.keys(fields).sort((a, b) => b.length - a.length);
  for (const error of Value.Errors(schema, input)) {
    const issue = innermost(error);
    const path = issue.path.slice(1);
    const prefix = mapped.find(
      (key) => path === key || path.startsWith(`${key}/`),
    );
    const name = (prefix ? fields[prefix] : path.split("/")[0]) ?? "";
    errors[name] ??= describe(issue);
  }
  return errors;
}
