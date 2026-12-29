// Who sees a thing, in words (SEC-08): one of three states, worked out from what the server says and from nothing else. The one place of
// these sentences, so that the element panel, a comment, BMO's preview and the Roles tab say the same. Pure, tested without a page.

import { NEEDS_WHOLE } from "../../../src/shared/hidingWords.js";
import type { AppState, RoleDef, SeenBy } from "../../../src/shared/types.js";

/** What the symbol says: the state, and the sentence of its tooltip, which a screen reader hears too. */
export interface Seen {
  state: SeenBy;
  words: string;
}

/** The three states as a name, beside the symbol. */
export const SEEN_LABEL: Record<SeenBy, string> = { anyone: "Anyone", some: "Only some", you: "Only you" };

export const SEEN_BY_ANYONE: Seen = { state: "anyone", words: "Everyone who can open this project can see this" };
export const SEEN_BY_YOU: Seen = { state: "you", words: "Only you can see this" };

/** "Only some", with the names of the roles that see the thing. Never the name of a person. */
export function seenBySome(roles: readonly string[]): Seen {
  return { state: "some", words: roles.length ? `Only some roles can see this: ${roles.join(", ")}` : "No role that opens this project can see this" };
}

/** The sentence for a state alone, where the server says the state and not which roles (a block of BMO's prompt). */
export const seenAs = (by: SeenBy): Seen => (by === "anyone" ? SEEN_BY_ANYONE : by === "you" ? SEEN_BY_YOU : { state: "some", words: "Only some roles can see all of this" });

type WithAudience = { audience?: AppState["audience"] };

/** Who sees an element, when that is not everyone: some role of the project has it, or what it is inside, on its "Cannot see" list. */
export const elementSeen = (state: WithAudience, id: string): Seen | null => endsSeen(state, [id]);

/** Who sees a line: a role that misses one of its ends does not see it, nor one that a draft moved away from what main hides. */
export const lineSeen = (state: WithAudience, line: { id: string; sourceId: string; destinationId: string }): Seen | null => endsSeen(state, [line.id, line.sourceId, line.destinationId]);

function endsSeen({ audience }: WithAudience, ids: readonly string[]): Seen | null {
  if (!audience) return null;
  const missing = new Set(ids.flatMap((id) => (Object.hasOwn(audience.hidden, id) ? audience.hidden[id]! : [])));
  return missing.size ? seenBySome(audience.roles.filter((r) => !missing.has(r.id)).map((r) => r.name)) : null;
}

/** For the question before a delete, when some role does not see one of the elements or a part inside them: the tag that hides goes with it. "" when nothing is hidden. */
export function shownByDelete({ audience, elements }: WithAudience & { elements: readonly { id: string; parentId: string | null }[] }, ids: readonly string[]): string {
  const parents = new Map(audience ? elements.map((e) => [e.id, e.parentId]) : []);
  const goes = (id: string | null | undefined): boolean => !!id && (ids.includes(id) || goes(parents.get(id)));
  return audience && Object.keys(audience.hidden).some(goes) ? " A role that cannot see all of this will then see what was about it, such as a decision." : "";
}

/**
 * Who sees what a role's "Cannot see" list hides, for the Roles tab, where the lists are not saved yet. It names the roles that open the
 * project and have no list: they see it whatever it is. Another role with a list may or may not: that depends on the model, not on the words
 * of the two lists. Null for an empty list.
 */
export function listSeen(roles: readonly Pick<RoleDef, "name" | "permissions" | "cannotSee">[], role: Pick<RoleDef, "cannotSee">): Seen | null {
  if (!role.cannotSee.length) return null;
  const all = roles.filter((r) => r.permissions.includes("open") && !r.cannotSee.length).map((r) => r.name);
  return { state: "some", words: all.length ? `Only some roles can see this. The roles with no list see it: ${all.join(", ")}` : "Every role that opens this project has a list" };
}

/** Why a person cannot change `what` ("the BMO settings") with `BmoStatus.canAdmin` false. `partial`, from the same answer: the permission would not help them, as the server says too. */
export const settingsNeed = (what: string, partial: boolean): string => (partial ? NEEDS_WHOLE : `You cannot change ${what}: someone who may change BMO's settings can.`);

/**
 * What the Shared catalog page says where it lists nothing: the projects that use an element, the shared elements, the data (null: the page's
 * own words, on how to add some). A person who sees a part only (`SharedUsage.partial`) is never told that there is none.
 */
export const catalogNone = (partial: boolean): { projects: string; elements: string; data: string | null } =>
  partial
    ? { projects: "No project that you can see", elements: "No shared element that you can see.", data: "No data that you can see." }
    : { projects: "No project yet", elements: "The catalog is empty. Open it and add the systems, databases and people several projects share.", data: null };
