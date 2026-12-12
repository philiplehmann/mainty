/**
 * Preloaded by `bun test` after `dom.ts` (see bunfig.toml): Testing
 * Library's matchers such as `toBeInTheDocument`, and a clean page after each
 * test. It must load after the DOM exists, because Testing Library reads
 * `document` when it is imported.
 */
import { afterEach, expect } from "bun:test";
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";
import * as matchers from "@testing-library/jest-dom/matchers";
import { cleanup } from "@testing-library/react";

expect.extend(matchers);
afterEach(cleanup);

// Bun's own `toBeEmpty` (for strings, arrays and objects) stays; use
// `toBeEmptyDOMElement` for elements.
type DomMatchers<T> = Omit<
  TestingLibraryMatchers<ReturnType<typeof expect.stringContaining>, T>,
  "toBeEmpty"
>;

declare module "bun:test" {
  interface Matchers<T> extends DomMatchers<T> {}
}
