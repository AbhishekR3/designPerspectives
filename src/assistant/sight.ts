/**
 * BMO, `dp context` and `dp find` for a person whose role has a "Cannot see" list (Wave 19, SEC-04).
 *
 * A prompt is built from the version as the role sees it: `envSeenBy` takes an environment over whole versions (the CLI has one) and gives
 * the one the role works with. The server's selection has such a version already and only adds its sight. Everything that plans, previews
 * or runs then reads `env.view` as it always did; what it needs of another version (a draft's base) it asks `env.sight` for.
 *
 * `visibilityOf` is the second net behind that: the pack takes out what names a hidden part, in case something got past the version.
 * What a person wrote in a part that they can see stays, whatever it names: the text is theirs to read anyway, and a line that goes missing
 * would tell them that they guessed the ID of a hidden part.
 */

import { createHash } from "node:crypto";
import type { CodeSource } from "../core/codeFiles.js";
import { closedCode, type ProjectFolders } from "../core/codeView.js";
import { ModelError } from "../core/modelEdits.js";
import type { ModelSource } from "../core/project.js";
import { closesPath, type HiddenSet } from "../core/visibility.js";
import { isVisibleModel, realOf, type Sight, type VisibleModel } from "../core/visibleModel.js";
import { NEEDS_WHOLE } from "../shared/hidingWords.js";
import type { BmoNotSecretEntry } from "../shared/types.js";
import { idTokens, NO_HIDDEN, type VisibilityRule } from "./contextPack.js";
import type { BmoEnv } from "./runTask.js";

/** A version's code as the role sees it: the wrapper that the server's selection has. */
export const codeSeenIn = (project: ProjectFolders, source: CodeSource, view: VisibleModel): CodeSource => closedCode(project, source, () => view.hidden);

const DRAFT = "draft:";
/** The version a request or a stored turn is about. */
export type Shown = Pick<BmoEnv, "drafts"> & { view: Pick<BmoEnv["view"], "src" | "ref"> };

/** The copy of main that the draft shown was made from: what is hidden in it is hidden in the draft too. */
export const draftBaseOf = ({ drafts, view: { ref } }: Shown): ModelSource[] => (ref.startsWith(DRAFT) ? [drafts.base(ref.slice(DRAFT.length))] : []);

/**
 * The environment as a role sees it, from one over whole versions. `sight`: `sightOf(project, rule)`, or null for somebody who sees
 * everything, who gets `env` itself. What the base of a draft hides is hidden in the draft too.
 */
export function envSeenBy(env: BmoEnv, sight: Sight | null): BmoEnv {
  if (!sight) return env;
  const { src, ref, code } = env.view;
  const view = sight.see(src, ...draftBaseOf(env));
  return { ...env, sight, view: { src: view, ref, code: codeSeenIn(env.project, code, view) } };
}

/** The version of `env` as the role sees it; null when the person sees everything. A version and a sight that do not belong together are the caller's mistake, and then nothing is built. */
export function viewIn(env: Pick<BmoEnv, "sight" | "view">): VisibleModel | null {
  const { src } = env.view;
  if (!env.sight && !isVisibleModel(src)) return null;
  if (!env.sight || !isVisibleModel(src)) throw new Error("The version is not the one that the role sees (envSeenBy).");
  return src;
}

/**
 * What a role sees in one version, as a hash to compare: its list and all that it hides there. "" for a person who sees everything. A code
 * path that visible parts hold counts only inside a hidden one, where it decides what is closed: any other says nothing of what is hidden.
 */
export function sightKey(sight: Sight | null, src: ModelSource): string {
  if (!sight) return "";
  const { everything, elements, relationships, names, decisions, code } = isVisibleModel(src) ? src.hidden : sight.see(src).hidden;
  const inside = code.open.filter((p) => code.hidden.some((h) => h === "." || p === h || p.startsWith(`${h}/`)));
  const said = [sight.rule.cannotSee, elements, relationships, names, decisions, code.hidden, inside].map((x) => [...x].sort());
  return createHash("sha256")
    .update(JSON.stringify(["dp-bmo-sight", everything, said]), "utf-8")
    .digest("hex");
}

/**
 * `sightKey` of the version in `shown` by itself, "" without a rule. A version it is compared with only hides more, so it does not count: the
 * key of a turn is the same whatever stands beside it when it is looked at again.
 */
export const shownKey = (sight: Sight | null, shown: Shown): string => (sight ? sightKey(sight, sight.see(realOf(shown.view.src), ...draftBaseOf(shown))) : "");

/**
 * The entries of a project's "not a secret" list that a person with a rule may read: a key name in a file of the code folder that is not
 * closed, or in an item of dp's own text (`object:<id>`) that is about nothing hidden. A pattern names no place.
 */
export function entriesSeen(entries: readonly BmoNotSecretEntry[], hidden: HiddenSet): BmoNotSecretEntry[] {
  const closed = closesPath(hidden);
  const numbers = new Set([...hidden.decisions].map((file) => file.split("-")[0]));
  return entries.filter((e) => {
    if (!("path" in e) || e.path === undefined) return true;
    const about = e.path.slice(e.path.indexOf(":") + 1);
    return ![e.path, about].some(closed) && !about.split(/[:#]/).some((x) => hidden.ids.has(x) || numbers.has(x));
  });
}

/** Refuse what needs the whole project to a person with a rule. */
export function needWhole(env: Pick<BmoEnv, "sight">): void {
  if (env.sight) throw new ModelError(NEEDS_WHOLE);
}

/** A draft's title and description as the person may read them: fixed words when the draft touches a part that they cannot see. */
export function draftWords({ drafts, sight, person }: Pick<BmoEnv, "drafts" | "sight" | "person">, id: string): { title: string; description: string } {
  const { title, description } = drafts.info(id, sight, person);
  return { title, description };
}

/** Every text in a value, as it is and on one line (a pack puts names on one), with the texts in a `dp.*` value, which is JSON. */
function* textsIn(v: unknown): Generator<string> {
  if (typeof v === "string") {
    yield v;
    const line = v.replace(/\s+/g, " ").trim();
    if (line !== v) yield line;
    if (/^[[{]/.test(v)) {
      let inner: unknown;
      try {
        inner = JSON.parse(v);
      } catch {
        return; // words that only look like it
      }
      yield* textsIn(inner);
    }
  } else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      if (!Array.isArray(v)) yield k;
      yield* textsIn(x);
    }
  }
}

const IN_WORD = /[\p{L}\p{N}_]/u;

/** Whether a text has a name in it as it is, not as a part of a longer word ("Pay" in "Payments"). */
function holdsName(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (!IN_WORD.test(text.charAt(at - 1)) && !IN_WORD.test(text.charAt(at + name.length))) return true;
  }
  return false;
}

/**
 * The rule for the packs of a version (`contextPack.ts`), from what is hidden in the whole one; NO_HIDDEN for a person who sees everything.
 * `also`: another version, as they see it, that the pack tells of (a draft's base). `read`: what else of the pack they typed or can read
 * themselves (the threads they see, the words of a draft): a line left out for a word in it would tell them that a guess of theirs is the
 * name of something hidden.
 */
export function visibilityOf(src: ModelSource, also?: ModelSource, read?: () => unknown): VisibilityRule {
  if (!isVisibleModel(src)) return NO_HIDDEN;
  const { hidden } = src;
  let own: { text: string; words: ReadonlySet<string> } | undefined;
  // What the versions say themselves, read once and only when a text of the pack does name something hidden.
  const said = (): NonNullable<typeof own> => {
    if (!own) {
      const text = [...textsIn([src, also].map((s) => s && [s.workspace, s.sidecar, s.decisions])), ...textsIn(read?.())].join("\n");
      own = { text, words: new Set(idTokens(text)) };
    }
    return own;
  };
  return {
    ids: hidden.ids,
    paths: hidden.code.hidden.filter((p) => p !== "."),
    role: {
      names: [...hidden.names].filter((n) => n.trim() !== "").sort(),
      closes: closesPath(hidden),
      saysWord: (word) => said().words.has(word),
      saysName: (name) => holdsName(said().text, name),
    },
  };
}
