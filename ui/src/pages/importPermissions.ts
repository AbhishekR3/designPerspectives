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

/** Why the person cannot build that draft, in words; null: they can. Whoever cannot answer the questions either is told so at the head of the page. */
export function buildRefusal(state: Pick<AppState, "can" | "permissions" | "me" | "readOnlyServer">): string | null {
  if (canBuildDraft(state)) return null;
  if (state.readOnlyServer) return "This server is read-only: no draft can be made.";
  const missing = (["import", "draft.create", "draft.edit"] as const).find((p) => !state.permissions.includes(p));
  return `Your role cannot make a draft here.${needsText(state, missing ?? "draft.create")}`;
}

/**
 * May the person accept or discard the summary of a digest? It takes `edit` on main whatever version is on screen (`STORE_ROUTES` in
 * src/server/auth.ts), and `can.editThis` speaks of the one on screen: a person who may only edit drafts has it in a draft. A read-only server
 * leaves `edit` out of the permissions.
 */
export const canDecideSummary = (state: Pick<AppState, "permissions">): boolean => state.permissions.includes("edit");

/**
 * What a person would need, in words: the permission's own sentence, not its name. Only where people sign in; without that there
 * are no roles to ask for. Starts with a space, to follow another sentence.
 */
export const needsText = (state: Pick<AppState, "me">, name: Permission): string => {
  const info = state.me && PERMISSION_INFO.find((p) => p.name === name);
  return info ? ` That needs the permission “${info.text.replace(/\.$/, "")}”.` : "";
};
