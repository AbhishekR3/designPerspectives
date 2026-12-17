import type { AppState } from "../../../src/shared/types.js";

/**
 * May the Import page offer Finalize, Reopen and Ignore? `import.final` alone (src/server/auth.ts `decide`): it needs no
 * `edit` and is not tied to the version shown, so a role without `edit` (whose `readOnly` is true) keeps it; a read-only
 * server refuses it.
 */
export const canFinalizeImport = (state: Pick<AppState, "permissions" | "readOnly" | "readOnlyServer">): boolean => state.permissions.includes("import.final") && !state.readOnlyServer;
