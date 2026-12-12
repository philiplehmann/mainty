/** Readers for submitted form fields. Text is trimmed. */

export function formText(data: FormData, name: string): string {
  return String(data.get(name) ?? "").trim();
}

/** A text field where empty means "not set". */
export function optionalText(data: FormData, name: string): string | null {
  return formText(data, name) || null;
}

/** A number field where empty means "not set". */
export function optionalNumber(data: FormData, name: string): number | null {
  const value = optionalText(data, name);
  return value === null ? null : Number(value);
}
