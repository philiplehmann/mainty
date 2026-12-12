import type { z } from "zod/mini";

/**
 * The first problem with a form's input, as a sentence for its error line.
 * `labels` names the fields as the form shows them; Zod's own messages are
 * written for developers.
 */
export function formError(
  error: z.core.$ZodError,
  labels: Record<string, string>,
): string {
  const issue = error.issues[0];
  const field = String(issue?.path[0] ?? "");
  const label = labels[field] ?? "A field";
  if (issue?.code === "too_big") return `${label} is too long.`;
  if (issue?.code === "too_small") return `${label} is required.`;
  return `${label} is invalid.`;
}
