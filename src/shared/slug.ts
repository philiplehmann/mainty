/** Lowercase words joined by single hyphens, e.g. `facilities-zurich`. */
export const SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";
export const SLUG_MAX_LENGTH = 60;

const slugExpression = new RegExp(SLUG_PATTERN);

export function isValidSlug(value: string): boolean {
  return value.length <= SLUG_MAX_LENGTH && slugExpression.test(value);
}

/** A URL slug derived from a name; falls back to `org` when nothing usable remains. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, "");
  return slug || "org";
}
