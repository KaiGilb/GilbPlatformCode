// Made-up worker entry for the plugin tests: a classic script with no import and no export.
const scope = self as unknown as { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void };
scope.onmessage = (e) => {
  scope.postMessage({ echo: e.data, worker: "markdown" });
};
