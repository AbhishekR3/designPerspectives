/**
 * `--as ROLE` (Wave 19, SEC-04): for whom a command makes something that others read (`dp export html`, `dp export csv`, `dp context`,
 * `dp bmo run`). Whoever runs a command has the project's files, so nothing is hidden from them; the role says what is left out of what they
 * hand on.
 *
 * What a role cannot see is in its accepted definition, as on the server. As soon as some role has a "Cannot see" list, a command has to be
 * told the role: without one it could hand on everything. It is refused as well while `architecture/roles.json` and the accepted copy differ,
 * since then it is not settled what a role cannot see (a clone has no accepted copy at all).
 */

import { NotFound, Project, type ModelSource } from "../core/project.js";
import { pendingRoles, readRolesFile, usedRoles } from "../core/roles.js";
import { ruleFor, type HideRule } from "../core/visibility.js";
import { sightOf, type Sight, type VisibleModel } from "../core/visibleModel.js";
import type { RoleDef } from "../shared/permissions.js";

/** An export that is refused: a bad option, an out folder it may not use, a missing or an unknown role (exit 1). */
export class ExportRefused extends Error {}

/** The role a command works for. */
export interface AsRole {
  id: string;
  name: string;
  /** What it cannot see; null: its list is empty, so it sees everything. */
  rule: HideRule | null;
  /** Whether any role of the project has a "Cannot see" list. */
  hiding: boolean;
}

const hides = (roles: readonly RoleDef[] | null | undefined): boolean => (roles ?? []).some((r) => r.cannotSee.length > 0);

const named = (r: RoleDef): string => `${r.id} (${r.name}${r.cannotSee.length ? `, cannot see ${r.cannotSee.join(", ")}` : ""})`;

/**
 * The role named with `--as` (its ID, or its name whatever its case); null when none was named and no role has a "Cannot see" list. Refused
 * (ExportRefused): an unknown role, roles that cannot be read, and what the file header says. `commit`: the roles of the commit that is shown,
 * which only count as a reason to ask for a role: what it cannot see is what the accepted definitions say today.
 */
export function asRole(root: string, as: string | null | undefined, commit: { roles: RoleDef[] | null | undefined; sha: string } | null = null): AsRole | null {
  const used = usedRoles(root);
  if (used.problem) throw new ExportRefused(`The roles of this project cannot be used, so its hiding rules cannot be checked: ${used.problem}`);
  let onDisk: RoleDef[] | null;
  try {
    onDisk = readRolesFile(root);
  } catch (e) {
    throw new ExportRefused(`${(e as Error).message} Its hiding rules cannot be checked.`);
  }
  const hiding = hides(used.roles) || hides(onDisk);
  if (hiding && pendingRoles(root))
    throw new ExportRefused(
      "This project has hiding rules (roles that cannot see some tags), and architecture/roles.json is not what was accepted on this computer, so it is not settled what each role cannot see. `dp roles list` shows the difference and `dp roles accept` accepts it.",
    );
  if (!as) {
    const whose = hiding || !commit ? "This project" : `The project in commit ${commit.sha.slice(0, 7)}`;
    if (hiding || hides(commit?.roles))
      throw new ExportRefused(`${whose} has hiding rules (roles that cannot see some tags), so say which role this is for: --as ROLE, one of ${used.roles.map(named).join("; ")}.`);
    if (commit && commit.roles === undefined)
      throw new ExportRefused(`architecture/roles.json in commit ${commit.sha.slice(0, 7)} is not valid, so its hiding rules cannot be checked. Say which role this is for with --as ROLE.`);
    return null;
  }
  const word = as.trim().toLowerCase();
  const role = used.roles.find((r) => r.id === word) ?? used.roles.find((r) => r.name.toLowerCase() === word);
  if (!role) throw new ExportRefused(`There is no role "${as}" in this project.${used.roles.length ? ` Roles: ${used.roles.map((r) => `${r.id} (${r.name})`).join(", ")}.` : ""}`);
  return { id: role.id, name: role.name, rule: ruleFor(role), hiding };
}

/**
 * What the role sees of the project at `root`: main as it is now decides, whatever version is shown, so an earlier commit gives no more than
 * the model on disk does. Refused when that model cannot be read: nothing says then what is hidden. `main`: the model, for a caller that has read it.
 */
export function sightFrom(root: string, rule: HideRule, main?: ModelSource): Sight {
  try {
    return sightOf(main ?? new Project(root), rule);
  } catch (e) {
    const why = e instanceof NotFound ? "there is no model on disk" : `the model on disk cannot be read (${(e as Error).message})`;
    throw new ExportRefused(`What the role ${rule.name} cannot see is worked out from the model as it is now, and ${why}.`);
  }
}

/** A version as the role sees it (`with`: see `Sight.see`). */
export const versionFor = (sight: Sight, version: ModelSource, ...withThese: (ModelSource | null | undefined)[]): VisibleModel => checkApart(sight.see(version, ...withThese));

/** `view`; refused when the version cannot be taken apart, which would show nothing at all. */
export function checkApart(view: VisibleModel): VisibleModel {
  if (view.hidden.everything) throw new ExportRefused("Two objects of the model share an ID, so it cannot be told what a role does not see. `dp check` names them.");
  return view;
}
