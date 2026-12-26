/**
 * Who does not see what of the version a request shows (Wave 19, SEC-08): what the one symbol beside a thing says. It is for a person who sees
 * everything. One whose role has a "Cannot see" list is told nothing of it: that others have a list, and what it is about, would say what
 * there is. Who asks for it checks that, and that sign-in is on.
 */

import type { Drafts } from "../core/drafts.js";
import type { ModelSource, Project } from "../core/project.js";
import type { Relationship } from "../core/workspace.js";
import { rolesFor } from "../core/roles.js";
import { ruleFor, type HiddenSet, type HideRule } from "../core/visibility.js";
import { sightOf } from "../core/visibleModel.js";
import type { Audience, RoleDef } from "../shared/types.js";

/** The roles that open the project; any other sees nothing of it, whatever its list says. */
const opening = (project: Project): RoleDef[] => rolesFor(project.root).filter((r) => r.permissions.includes("open"));

/** The rule of each role that opens the project and has a "Cannot see" list. */
export const listsHere = (project: Project): HideRule[] => opening(project).flatMap((r) => ruleFor(r) ?? []);

/**
 * What a role misses in a version, as a person with that role is shown it: in a draft also what the copy of main that it was made from hides.
 * Null: they are shown nothing of it, because main or that copy cannot be read. For a person who sees everything that is no reason to fail:
 * they can open a draft while somebody mends main by hand.
 */
function missedBy(rule: HideRule, project: Project, drafts: Drafts | undefined, { src, ref }: { src: ModelSource; ref: string }): HiddenSet | null {
  try {
    project.reloadIfChanged(); // what main hides counts in every version
    const base = drafts && ref.startsWith("draft:") ? drafts.base(ref.slice("draft:".length)) : null;
    return sightOf(project, rule).see(src, base).hidden;
  } catch {
    return null;
  }
}

/** For each element and line that some role does not see: which roles. Undefined when no role has a list. A line is in it only where its ends do not say so. */
export function audienceOf(
  project: Project,
  drafts: Drafts | undefined,
  version: { src: ModelSource; ref: string },
  has: { elements: ReadonlyMap<string, unknown>; relationships: ReadonlyMap<string, Relationship> },
): Audience | undefined {
  const lists = listsHere(project);
  if (!lists.length) return undefined;
  const missed = lists.map((rule) => ({ role: rule.role, hidden: missedBy(rule, project, drafts, version) }));
  const by = (id: string, misses: (h: HiddenSet) => boolean): [string, string[]][] => {
    const roles = missed.filter((m) => !m.hidden || m.hidden.everything || misses(m.hidden)).map((m) => m.role);
    return roles.length ? [[id, roles]] : [];
  };
  const elements = [...has.elements.keys()].flatMap((id) => by(id, (h) => h.elements.has(id)));
  // What main hides stays hidden in a draft that gave the line other ends.
  const moved = [...has.relationships.values()].filter((r) => missed.some(({ hidden: h }) => h?.relationships.has(r.id) && !h.elements.has(r.sourceId) && !h.elements.has(r.destinationId)));
  const lines = moved.flatMap((r) => by(r.id, (h) => h.relationships.has(r.id)));
  return { roles: opening(project).map(({ id, name }) => ({ id, name })), hidden: Object.fromEntries([...elements, ...lines]) };
}
