import { config } from "../../config";

/** The public application origin, used for same-origin checks and feed URLs. */
export function appOrigin(): string {
  return new URL(config.appUrl).origin;
}
