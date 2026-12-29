/** How a page says that a permission is missing: by the permission's own sentence, not its name. Pure. */

import { isHubPermission, isProjectPermission, PERMISSION_INFO, type Permission } from "../../../src/shared/permissions.js";
import type { AppState } from "../../../src/shared/types.js";

/** A permission as People and permissions names it: “Apply a draft to main”. */
export const permissionWords = (name: Permission): string => `“${PERMISSION_INFO.find((p) => p.name === name)?.text.replace(/\.$/, "") ?? name}”`;

/** What a person would need. Only where people sign in; without that there are no roles to ask for. Starts with a space, to follow another sentence. */
export const needsText = (state: Pick<AppState, "me">, name: Permission): string => (state.me ? ` That needs the permission ${permissionWords(name)}.` : "");

/**
 * Why the version shown can only be read, for a page that shows its parts as text: `parts` as in "the rules can only be read". Not for
 * what lies beside the model (the checklist, the import), which has a permission of its own.
 */
export function onlyRead(state: Pick<AppState, "me" | "model" | "permissions" | "readOnlyServer">, parts: string): string {
  if (state.model.ref.startsWith("ref:")) return `This is an earlier version from git, so ${parts} can only be read.`;
  if (state.readOnlyServer) return `This server is read-only, so ${parts} can only be read.`;
  if (state.model.ref === "main") return `Your role cannot change the main model, so ${parts} can only be read.${needsText(state, "edit")}`;
  if (!state.permissions.includes("draft.edit")) return `Your role cannot change a draft, so ${parts} can only be read.${needsText(state, "draft.edit")}`;
  return `This draft is somebody else's, so ${parts} can only be read.`;
}

/** The server's refusals write the name of a permission as code. "You need `edit` here" as a page says it: "You need the permission edit here". Any other text in such marks stays as it is. */
export const plainPermissions = (text: string): string =>
  text.replace(/(\b(?:needs?|without|holds?|with|or) )?`([a-z.]+)`/gi, (all, before: string | undefined, name: string) =>
    isProjectPermission(name) || isHubPermission(name) ? `${before ? `${before}the permission ` : ""}${name}` : all,
  );
