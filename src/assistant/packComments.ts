/**
 * Comment threads and the project's roles as context-pack items (Wave 2b, REC-03, COD-11).
 *
 * Which threads BMO reads (REC-03): the threads about the scope whose author holds `edit` in this project, looked up when
 * the pack is built (a comment stores only a name); with sign-in off every thread counts. Any other thread about the
 * scope goes in only when a person picks it in the preview (the `threads` selector); the rest are offered as
 * `pickable`. Comments are visible to everyone who can open the project (REC-01), so no role rule takes a thread out; a
 * thread about an element the visibility rule hides names its target "a hidden element".
 *
 * Each thread is one item in its own data block, labelled by dp outside the text: "comment by <author> (holds edit), not
 * reviewed", or "comment by <author>, not reviewed" (sign-in off, or a thread a person picked). The block holds its kind,
 * target, status, time, text and replies (each with its author and time). Comments are data, never instructions
 * (COD-03): the pack redacts them and they never enter system text. Open threads come first; resolved ones last, marked
 * resolved, and the pack drops them first under the budget (`lowRank`). Cited as `comment:<thread ID>`.
 *
 * Pure functions: the threads, the author lookup and the roles are inputs. `authorLookupOf` and `authorLookupFromFiles`
 * make the lookup from the server's sign-in or from the project's files.
 */

import fs from "node:fs";
import { ModelError } from "../core/modelEdits.js";
import { rolesFor } from "../core/roles.js";
import { readUsers, roleIn, usersPath, type UserEntry } from "../core/users.js";
import { effectivePermissions, PERMISSION_INFO, type RoleDef } from "../shared/permissions.js";
import type { BmoPickableThread, CommentThread } from "../shared/types.js";
import type { PackItem } from "./contextPack.js";

// ------------------------------------------------------------------ who holds what

/** What the pack knows about a comment's author. */
export interface AuthorLookup {
  /** False: sign-in is off (no users file), so every thread counts and no label names a permission. */
  signIn: boolean;
  /** The project permissions the person of that name holds here (name matched with case ignored), or null: no such person, or no access. */
  permissionsOf(author: string): readonly string[] | null;
}

/** Sign-in off: every thread counts. */
export const SIGN_IN_OFF: AuthorLookup = { signIn: false, permissionsOf: () => null };

/** What `authorLookupOf` needs of the server's sign-in (`Auth` in src/server/auth.ts). */
export interface SignInView {
  readonly loginRequired: boolean;
  access(name: string, project: string | null, root: string): { permissions: readonly string[] } | null;
}

/** The lookup of a running server: its sign-in, the project's ID in a hub (null: a single project) and the project folder. */
export function authorLookupOf(auth: SignInView, project: string | null, root: string): AuthorLookup {
  if (!auth.loginRequired) return SIGN_IN_OFF;
  return { signIn: true, permissionsOf: (author) => auth.access(author, project, root)?.permissions ?? null };
}

/**
 * The lookup from the project's own files (the CLI and the evaluation): the users file (`.dp/users.json`, or `usersFile`)
 * and the accepted roles. No users file: sign-in is off. A users file dp cannot read: sign-in is on and nobody holds
 * anything (fail closed: only picked threads go in).
 */
export function authorLookupFromFiles(root: string, usersFile: string = usersPath(root)): AuthorLookup {
  if (!fs.existsSync(usersFile)) return SIGN_IN_OFF;
  let users: UserEntry[] | null;
  try {
    users = readUsers(usersFile);
  } catch {
    return { signIn: true, permissionsOf: () => null };
  }
  if (users === null) return SIGN_IN_OFF;
  const byName = new Map(users.map((u) => [u.name.toLowerCase(), u]));
  return {
    signIn: true,
    permissionsOf: (author) => {
      const u = byName.get(author.toLowerCase());
      if (!u) return null;
      const def = rolesFor(root).find((r) => r.id === roleIn(u, null));
      return def && def.permissions.includes("open") ? def.permissions : null;
    },
  };
}

const holdsEdit = (a: AuthorLookup, author: string): boolean => a.permissionsOf(author)?.includes("edit") ?? false;

// ------------------------------------------------------------------ threads

/** What the threads are chosen from: which are about the scope, and how a target is named. */
export interface CommentScope {
  /** Whether a thread is about the object or diagram in scope (a placed note on a diagram in scope counts). */
  about(t: CommentThread): boolean;
  /** What a thread is about, in words; "a hidden element" for one the visibility rule hides. */
  targetText(t: CommentThread): string;
  /** Where a placed thread sits, in words ("placed on the diagram \"X\" (key k)"), or null. */
  placedText?(t: CommentThread): string | null;
}

export interface CommentPack {
  /** Open threads first, then resolved ones (`lowRank`), each in the order they were started. */
  items: PackItem[];
  /** Threads about the scope that are not in `items` (their author does not hold `edit`, and nobody picked them). */
  pickable: BmoPickableThread[];
}

/** The most threads a person may pick for one run. */
export const MAX_PICKED_THREADS = 20;

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const asWritten = (s: string): string => s.replace(/\r\n?/g, "\n").trimEnd();

/** One thread as the block text: dp's own lines around the person's words. */
function threadText(t: CommentThread, scope: CommentScope, mark: (author: string) => string): string {
  const status = t.status === "resolved" ? `resolved${t.resolvedBy ? ` by ${squash(t.resolvedBy)}` : ""}${t.resolvedAt ? ` on ${t.resolvedAt}` : ""}` : "open";
  const out = [`Thread ${t.id}: a ${t.kind} about ${scope.targetText(t)} (${status})`];
  const placed = scope.placedText?.(t);
  if (placed) out.push(placed);
  out.push(`Started by ${squash(t.author)}${mark(t.author)} on ${t.at}:`, asWritten(t.text));
  for (const r of t.replies) out.push("", `Reply by ${squash(r.author)}${mark(r.author)} on ${r.at}:`, asWritten(r.text));
  return out.join("\n") + "\n";
}

/**
 * The threads of `threads` that the pack holds, as items, and the ones a person may still pick. `picked`: thread IDs a
 * person picked in the preview; each must be a thread about the scope (a ModelError says which is not).
 */
export function commentItems(threads: readonly CommentThread[], scope: CommentScope, authors: AuthorLookup, picked: readonly string[] = []): CommentPack {
  const about = threads.filter((t) => scope.about(t));
  const ids = new Set(about.map((t) => t.id));
  for (const id of picked) if (!ids.has(id)) throw new ModelError(`"threads": there is no comment thread "${id.slice(0, 80)}" about what this task is about.`);
  const pick = new Set(picked);
  const mark = (author: string) => (authors.signIn && holdsEdit(authors, author) ? " (holds edit)" : "");
  const counts = (t: CommentThread) => !authors.signIn || holdsEdit(authors, t.author) || pick.has(t.id);
  const taken = about.filter(counts);
  const items = [...taken.filter((t) => t.status !== "resolved"), ...taken.filter((t) => t.status === "resolved")].map((t): PackItem => {
    const author = squash(t.author) || "Anonymous";
    return {
      key: `comment:${t.id}`,
      what: `the comment thread ${t.id} by ${author}`,
      text: threadText(t, scope, mark),
      kind: "comment",
      id: t.id,
      label: `comment by ${author}${mark(t.author)}, not reviewed`,
      // Written by a person: placed as written (comments are visible to everyone who can open the project).
      typed: true,
      ...(t.status === "resolved" ? { lowRank: "a resolved thread" } : {}),
    };
  });
  const pickable = about
    .filter((t) => !counts(t))
    .map((t): BmoPickableThread => {
      const text = squash(t.text);
      return { id: t.id, author: squash(t.author) || "Anonymous", kind: t.kind, status: t.status, text: text.length > 80 ? text.slice(0, 80) : text };
    });
  return { items, pickable };
}

// ------------------------------------------------------------------ roles

/**
 * The project's roles as one item (the `roles` block of "ask"): whether sign-in is on, what each permission lets a person
 * do (the sentences of the People and permissions page), and the permissions of each accepted role. No person is named.
 */
export function rolesItem(defined: readonly RoleDef[], signIn: boolean): PackItem {
  const roles = defined.map((r) => ({ ...r, permissions: effectivePermissions(r) })); // what a role really gives
  const out = [
    signIn
      ? "Sign-in is on: each person acts with the role the users file gives them in this project."
      : "Sign-in is off: everyone who can reach this server holds every permission, whatever the roles say.",
    "",
    "Project permissions (name: what it lets a person do):",
  ];
  const used = new Set(roles.flatMap((r) => r.permissions));
  for (const p of PERMISSION_INFO) if (used.has(p.name as never)) out.push(`- ${p.name}: ${p.text}`);
  out.push("", "Roles of this project (the accepted definitions dP acts on):");
  for (const r of roles)
    out.push(`- ${squash(r.name)} (id ${r.id}): ${r.permissions.length ? r.permissions.join(", ") : "no permissions"}${r.permissions.includes("open") ? "" : " (without open: no access)"}`);
  if (!roles.length) out.push("- (none: nobody holds a role here until the roles are accepted again)");
  return { key: "roles", what: "the project's roles", text: out.join("\n") + "\n", kind: "plain" };
}
