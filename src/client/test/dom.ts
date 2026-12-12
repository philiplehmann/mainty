/**
 * Preloaded by `bun test` (see bunfig.toml): gives every test file a browser
 * DOM from happy-dom, for the React component tests (`*.test.tsx`).
 *
 * happy-dom replaces some globals Bun already has, such as `fetch`, the
 * timers and `Request`/`Response`. Those keep Bun's own versions, so server
 * and shared tests run exactly as they do without a DOM.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const KEEP_BUN = [
  "fetch",
  "Request",
  "Response",
  "Headers",
  "FormData",
  "Blob",
  "File",
  "URL",
  "AbortController",
  "AbortSignal",
  "WebSocket",
  "TransformStream",
  "WritableStream",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "queueMicrotask",
  "atob",
  "btoa",
];

const bunGlobals = KEEP_BUN.map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
GlobalRegistrator.register({ url: "http://localhost:3000/" });
for (const [key, descriptor] of bunGlobals)
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
