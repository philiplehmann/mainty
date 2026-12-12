import type { Static, TSchema } from "@sinclair/typebox";
import { type TypeCheck, TypeCompiler } from "@sinclair/typebox/compiler";
import { ValueErrorType } from "@sinclair/typebox/errors";

const checks = new WeakMap<TSchema, TypeCheck<TSchema>>();

/** The shared schema compiled once, like the server does ahead of time. */
function compiled<T extends TSchema>(schema: T): TypeCheck<T> {
  let check = checks.get(schema);
  if (!check) {
    check = TypeCompiler.Compile(schema);
    checks.set(schema, check);
  }
  return check as TypeCheck<T>;
}

export type Checked<T> = { value: T } | { error: string };

/**
 * Checks input against a shared request schema before it is sent, so the form
 * shows what the server would reject. On failure, the error names the first
 * bad field by its label in the form.
 */
export function checkInput<T extends TSchema>(
  schema: T,
  input: unknown,
  labels: Record<string, string>,
): Checked<Static<T>> {
  const check = compiled(schema);
  if (check.Check(input)) return { value: input };
  const issue = check.Errors(input).First();
  const field = issue?.path.split("/")[1] ?? "";
  const label = labels[field] ?? "A field";
  switch (issue?.type) {
    case ValueErrorType.StringMaxLength:
    case ValueErrorType.ArrayMaxItems:
      return { error: `${label} is too long.` };
    case ValueErrorType.StringMinLength:
    case ValueErrorType.ArrayMinItems:
    case ValueErrorType.ObjectRequiredProperty:
      return { error: `${label} is required.` };
    default:
      return { error: `${label} is invalid.` };
  }
}
