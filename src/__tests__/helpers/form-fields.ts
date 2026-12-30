import { vi } from "vitest";

/** Read once, when the file loads, so a second call does not extend the stand-in itself. */
const Real = FormData;

/**
 * Makes `new FormData(...)` take a form's fields given as pairs: node's own FormData reads no form. The test calls
 * `vi.unstubAllGlobals()` afterwards.
 */
export function stubFormFields(): void {
  vi.stubGlobal(
    "FormData",
    class extends Real {
      constructor(fields: [string, string][]) {
        super();
        for (const [name, value] of fields) this.set(name, value);
      }
    },
  );
}
