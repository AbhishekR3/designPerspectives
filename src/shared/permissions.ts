/**
 * Permission names, their plain-word descriptions and the three preset roles (SEC-04, Wave 26).
 *
 * Shared by the server (`src/core/roles.ts`, `src/server/auth.ts`), the CLI (`dp roles list`) and the UI (the People and
 * permissions page), so it holds data only: no Node or DOM imports.
 *
 * - A project permission is held through a role: each project defines its roles, and a person holds one role per project.
 * - A hub permission is held by a person directly (the `hub` list of their users-file entry); in a single project it
 *   applies to that server (a hub of one).
 * - A reserved permission is a name a later wave adds with its feature. It is never granted and never listed on a page
 *   until then; a role file that names one is refused.
 */

export const PROJECT_PERMISSIONS = [
  "open",
  "comment",
  "comment.moderate",
  "attach",
  "edit",
  "decision.propose",
  "draft.create",
  "draft.edit",
  "draft.edit.any",
  "draft.discard",
  "draft.discard.any",
  "draft.apply",
  "commit",
  "push",
  "code",
  "import",
  "import.final",
  "bmo.run",
  "testing",
  "checklist",
  "reference",
  "people.manage",
] as const;
export type ProjectPermission = (typeof PROJECT_PERMISSIONS)[number];

export const HUB_PERMISSIONS = ["hub.admin", "credentials", "bmo.settings"] as const;
export type HubPermission = (typeof HUB_PERMISSIONS)[number];

/** Names later waves add. Never granted yet; none now. (`attach` was reserved until Wave 16 added it, `commit` until Wave 17a, `push` until Wave 17c.) */
export const RESERVED_PERMISSIONS = [] as const satisfies readonly string[];
export type ReservedPermission = (typeof RESERVED_PERMISSIONS)[number];

export type Permission = ProjectPermission | HubPermission;

export const isProjectPermission = (p: unknown): p is ProjectPermission => typeof p === "string" && (PROJECT_PERMISSIONS as readonly string[]).includes(p);
export const isHubPermission = (p: unknown): p is HubPermission => typeof p === "string" && (HUB_PERMISSIONS as readonly string[]).includes(p);

/** One permission as the page and `dp roles list` show it: its group (in plain words) and one sentence. */
export interface PermissionInfo {
  name: Permission;
  group: string;
  text: string;
}

/** Every granted permission, in the order the page lists them (project permissions by group, then the hub's). */
export const PERMISSION_INFO: readonly PermissionInfo[] = [
  { name: "open", group: "See", text: "Open the project and read everything in it." },
  { name: "comment", group: "Comment", text: "Add comments, ideas, questions and replies; change or delete one's own." },
  { name: "comment.moderate", group: "Comment", text: "Change or delete other people's comments." },
  {
    name: "attach",
    group: "Comment",
    text: "Upload images and files to the project and attach them to comments; with the right to change the thing as well, to objects, diagrams, notes and decisions.",
  },
  { name: "edit", group: "Change the model", text: "Change the main model." },
  { name: "decision.propose", group: "Change the model", text: "File a proposed decision on main without a draft, and change or withdraw your own proposals." },
  { name: "draft.create", group: "Drafts", text: "Start a draft." },
  { name: "draft.edit", group: "Drafts", text: "Change one's own drafts (model, title, description)." },
  { name: "draft.edit.any", group: "Drafts", text: "Change anyone's draft." },
  { name: "draft.discard", group: "Drafts", text: "Discard one's own drafts." },
  { name: "draft.discard.any", group: "Drafts", text: "Discard anyone's draft." },
  { name: "draft.apply", group: "Drafts", text: "Apply a draft to main." },
  { name: "commit", group: "History", text: "Commit the model folder to git, and choose whether dp commits when a draft is applied." },
  { name: "push", group: "History", text: "Push the project's commits to its remote, and propose the remote's address." },
  { name: "code", group: "Code", text: "Plan code edits in a draft the person may change; they reach the code folder when the draft is applied." },
  { name: "import", group: "Import", text: "Scan code, fill the intake, check an import file, make an import draft." },
  { name: "import.final", group: "Import", text: "Finalize or reopen an import level; change what the import ignores." },
  { name: "bmo.run", group: "BMO", text: "Preview and run BMO tasks (a task that writes also needs the draft or edit right it writes with)." },
  { name: "testing", group: "System Testing", text: "Open intercept points; pause, change, answer or resend calls." },
  { name: "checklist", group: "Checklist", text: "Add, change, tick, answer and delete checklist items." },
  { name: "reference", group: "Reference notes", text: "Add, change and delete the project's reference notes." },
  {
    name: "people.manage",
    group: "Manage",
    text: "Give people a role in this project; edit, copy and accept its roles; choose more file types that open on the computer that runs dp; choose which other dot paths dp may read on this computer.",
  },
  { name: "hub.admin", group: "Hub", text: "Add and remove projects; add and remove accounts; reset passwords." },
  { name: "credentials", group: "Hub", text: "Add, change, test, back up and remove saved credentials." },
  { name: "bmo.settings", group: "Hub", text: "Change BMO's settings (backend, models, budgets); with sign-in on, let BMO read a picked file on the computer that runs dp." },
];

/** A role of one project (`architecture/roles.json`). `id` is a stable slug kept in the users file; `name` is what people see. */
export interface RoleDef {
  id: string;
  name: string;
  /** In the canonical order of PROJECT_PERMISSIONS. */
  permissions: ProjectPermission[];
  /** The lens the role's holders start in (a built-in or project lens id; one that does not exist falls back to "architect"). */
  defaultLens: string;
  /** Tags and tag-group values the role's holders cannot see (src/core/visibility.ts says what an entry matches). Not empty: the role also does not hold `WITHHELD`. */
  cannotSee: string[];
}

/**
 * What a role with a "Cannot see" list does not hold, whatever its definition says (Wave 19): each of these shows or needs the whole
 * project (the code import, the whole code folder, a commit or a push of every file), or could take the list away (`people.manage`).
 * Every place that asks what a role may do asks `effectivePermissions`, never the definition's own list.
 */
export const WITHHELD: readonly ProjectPermission[] = ["commit", "push", "import", "import.final", "testing", "people.manage"];

type Limited = { permissions: readonly ProjectPermission[]; cannotSee?: readonly string[] };

/** The permissions in the role's definition that its "Cannot see" list keeps from it; none for a role with an empty list. */
export const withheld = (role: Limited): ProjectPermission[] => (role.cannotSee?.length ? role.permissions.filter((p) => WITHHELD.includes(p)) : []);

/** The permissions a role really gives: those of its definition without the withheld ones. */
export const effectivePermissions = (role: Limited): ProjectPermission[] => (role.cannotSee?.length ? role.permissions.filter((p) => !WITHHELD.includes(p)) : [...role.permissions]);

/**
 * The presets: the bundles the three fixed roles held before roles were defined per project, plus `attach` (Wave 16, the
 * owner's answer C4: `attach` is in every preset that holds `comment`). A project whose role definitions were accepted
 * keeps them as they are: it does not gain `attach` by itself (the accept step of SEC-04).
 */
export const PRESETS: readonly RoleDef[] = Object.freeze([
  { id: "architect", name: "Architect", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: [] },
  {
    id: "engineer",
    name: "Engineer",
    permissions: ["open", "comment", "attach", "decision.propose", "draft.create", "draft.edit", "draft.discard", "code", "import", "bmo.run", "testing", "checklist"],
    defaultLens: "engineer",
    cannotSee: [],
  },
  { id: "viewer", name: "Viewer", permissions: ["open", "comment", "attach", "bmo.run"], defaultLens: "architect", cannotSee: [] },
] satisfies RoleDef[]);

/** The preset role ids, in order. */
export const PRESET_IDS: readonly string[] = PRESETS.map((r) => r.id);

/** A preset by id (a copy), or undefined. */
export const presetById = (id: string): RoleDef | undefined => {
  const p = PRESETS.find((r) => r.id === id);
  return p ? { ...p, permissions: [...p.permissions], cannotSee: [...p.cannotSee] } : undefined;
};

/** Words that mean something else where a role id is written (the users file): never a role id. */
export const NOT_ROLE_IDS: readonly string[] = ["none", "default"];

const ROLE_ID_RE = /^[a-z][a-z0-9-]{0,39}$/;

/** A valid role id: a lower-case slug (letters, digits, dashes; starts with a letter; up to 40), not "none" or "default", and
 *  not a name every JavaScript object has (such as "constructor"), so a lookup by id never finds an inherited value. */
export const isRoleId = (id: unknown): id is string => typeof id === "string" && ROLE_ID_RE.test(id) && !NOT_ROLE_IDS.includes(id) && !(id in Object.prototype);

/** Who gains and loses what when one set of role definitions replaces another (`diffRoles` in src/core/roles.ts). */
export interface RoleDiff {
  roles: RoleChange[];
  /** Per person (when the users were given): the permissions they gain and lose in this project. */
  people: { name: string; gained: ProjectPermission[]; lost: ProjectPermission[] }[];
  /** The same in plain words, one line each ("Reviewer gains `draft.apply`."). */
  lines: string[];
}

export interface RoleChange {
  id: string;
  name: string;
  change: "added" | "removed" | "changed";
  gained: ProjectPermission[];
  lost: ProjectPermission[];
  /** Set when the name changed. */
  renamed?: { from: string; to: string };
  /** Set when the default lens changed. */
  defaultLens?: { from: string; to: string };
  /** Set when the "cannot see" list changed. */
  cannotSee?: { added: string[]; removed: string[] };
}
