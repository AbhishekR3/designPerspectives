/**
 * Who does not see what of the version a request shows (Wave 19, SEC-08): what the one symbol beside a thing says. It is for a person who sees
 * everything. One whose role has a "Cannot see" list is told nothing of it: that others have a list, and what it is about, would say what
 * there is. Who asks for it checks that, and that sign-in is on.
 */

import type { Drafts } from "../core/drafts.js";
import { NotFound, type ModelSource, type Project } from "../core/project.js";
import { rolesFor } from "../core/roles.js";
import { ruleFor, type HiddenSet } from "../core/visibility.js";
import { sightOf } from "../core/visibleModel.js";
import type { Audience, RoleDef } from "../shared/types.js";

/** The roles that open the project; any other sees nothing of it, whatever its list says. */
const opening = (project: Project): RoleDef[] => rolesFor(project.root).filter((r) => r.permissions.includes("open"));

/**
 * What each role with a list misses in a version, as a person with that role is shown it: in a draft also what the copy of main that it was
 * made from hides. Nothing is worked out for a project where no role has a list.
 */
export function rolesMissing(project: Project, drafts: Drafts | undefined, { src, ref }: { src: ModelSource; ref: string }): { role: string; hidden: HiddenSet }[] {
  const lists = opening(project).flatMap((r) => ruleFor(r) ?? []);
  if (!lists.length) return [];
  project.reloadIfChanged(); // what main hides counts in every version
  let base: ModelSource | null = null;
  let shown = true;
  try {
    base = drafts && ref.startsWith("draft:") ? drafts.base(ref.slice("draft:".length)) : null;
  } catch (e) {
    if (!(e instanceof NotFound)) throw e;
    shown = false; // `selectVersion` does not show such a draft to a person with a list
  }
  return lists.map((rule) => {
    const { hidden } = sightOf(project, rule).see(src, base);
    return { role: rule.role, hidden: shown ? hidden : { ...hidden, everything: true } };
  });
}

/** For each of the elements that some role does not see: which roles. Undefined when no role has a list. */
export function audienceOf(project: Project, drafts: Drafts | undefined, version: { src: ModelSource; ref: string }, elements: Iterable<string>): Audience | undefined {
  const missing = rolesMissing(project, drafts, version);
  if (!missing.length) return undefined;
  const hidden = [...elements].flatMap((id): [string, string[]][] => {
    const roles = missing.filter((m) => m.hidden.everything || m.hidden.elements.has(id)).map((m) => m.role);
    return roles.length ? [[id, roles]] : [];
  });
  return { roles: opening(project).map(({ id, name }) => ({ id, name })), hidden: Object.fromEntries(hidden) };
}
