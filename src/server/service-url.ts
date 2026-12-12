/**
 * The base URL of an outside service the server calls, from `envName` or the
 * default, without trailing slashes. Null when set to "off" or empty.
 */
export function optionalServiceUrl(
  envName: string,
  defaultUrl: string,
): string | null {
  const url = (process.env[envName] ?? defaultUrl).trim();
  return url && url !== "off" ? url.replace(/\/+$/, "") : null;
}
