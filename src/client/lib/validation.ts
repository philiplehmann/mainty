import type { Static, TSchema } from "@sinclair/typebox";
import { type TypeCheck, TypeCompiler } from "@sinclair/typebox/compiler";
import { ValueErrorType } from "@sinclair/typebox/errors";
import { AbsenceModel } from "../../shared/api/absences";
import { ExpenseModel } from "../../shared/api/expenses";
import { FinanceModel } from "../../shared/api/finance";
import { IntegrationModel } from "../../shared/api/integrations";
import { OrganizationModel } from "../../shared/api/organizations";
import { ProjectModel } from "../../shared/api/projects";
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
  IntegrationModel,
  OrganizationModel,
  ProjectModel,
  StateModel,
  TeamModel,
  TimeModel,
};

export type Models = typeof models;

const checks = new WeakMap<TSchema, TypeCheck<TSchema>>();

/** The shared schema compiled once, as the server does ahead of time. */
function compiled<T extends TSchema>(schema: T): TypeCheck<T> {
  let check = checks.get(schema);
  if (!check) {
    check = TypeCompiler.Compile(schema);
    checks.set(schema, check);
  }
  return check as TypeCheck<T>;
}

/** Field names that don't read well when split into words. */
const knownLabels: Record<string, string> = {
  iban: "The IBAN",
  bic: "The BIC",
  baseUrl: "The address",
  datevConsultant: "The DATEV consultant number",
  datevClient: "The DATEV client number",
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
 * Why `input` doesn't match a shared request schema, as a sentence for the
 * form's error line; null when it does. `labels` names fields as the form
 * shows them, by property name; others are named from the property.
 */
export function inputError(
  schema: TSchema,
  input: unknown,
  labels: Record<string, string> = {},
): string | null {
  const check = compiled(schema);
  if (check.Check(input)) return null;
  const issue = check.Errors(input).First();
  // The innermost named property: "/rules/0/startTime" → "startTime".
  const field =
    issue?.path
      .split("/")
      .filter((part) => part && !/^\d+$/.test(part))
      .at(-1) ?? "";
  const label = labels[field] ?? fieldLabel(field);
  switch (issue?.type) {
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

/** `input` typed by the schema when it matches, else the error to show. */
export function checkInput<T extends TSchema>(
  schema: T,
  input: unknown,
  labels?: Record<string, string>,
): { value: Static<T> } | { error: string } {
  const error = inputError(schema, input, labels);
  return error === null ? { value: input as Static<T> } : { error };
}
