import { PERMISSION_INFO, type Permission } from "../../../src/shared/permissions.js";
import type { AppState } from "../../../src/shared/types.js";

/**
 * May the Import page offer Finalize, Reopen and Ignore? `import.final` alone (src/server/auth.ts `decide`): it needs no
 * `edit` and is not tied to the version shown, so a role without `edit` (whose `readOnly` is true) keeps it; a read-only
 * server refuses it.
 */
export const canFinalizeImport = (state: Pick<AppState, "permissions" | "readOnly" | "readOnlyServer">): boolean => state.permissions.includes("import.final") && !state.readOnlyServer;

/** May the person make a draft of the guided import's answers? It takes what `POST /api/import/interview/build` asks for. */
export const canBuildDraft = (state: Pick<AppState, "can" | "permissions">): boolean =>
  state.can.import && state.can.createDraft && (state.permissions.includes("draft.edit") || state.permissions.includes("draft.edit.any"));

/**
 * What a person would need, in words: the permission's own sentence, not its name. Only where people sign in; without that there
 * are no roles to ask for. Starts with a space, to follow another sentence.
 */
export const needsText = (state: Pick<AppState, "me">, name: Permission): string => {
  const info = state.me && PERMISSION_INFO.find((p) => p.name === name);
  return info ? ` That needs the permission “${info.text.replace(/\.$/, "")}”.` : "";
};
