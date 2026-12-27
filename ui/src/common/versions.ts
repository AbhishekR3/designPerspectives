/** The pure rules of choosing the version shown and the version it is compared with: what is offered, what is kept, and the words. */

import type { AppState, DraftInfo } from "../types";

export interface VersionOption {
  value: string;
  label: string;
}

/** A model version in words, for messages ("draft "x"", "git version "main~2""). */
export function versionLabel(ref: string): string {
  if (ref === "main") return "the main model";
  if (ref === "base") return "the draft's base";
  if (ref.startsWith("draft:")) return `draft "${ref.slice("draft:".length)}"`;
  if (ref.startsWith("ref:")) return `git version "${ref.slice("ref:".length)}"`;
  return `"${ref}"`;
}

/** What the server says of a draft that is not there (core/drafts.ts). It names the draft, but not to a person who does not see everything. */
const NO_DRAFT = /^(?:No draft "(.+)"|This draft is not there any more)\.$/;

/** That the version `ref` cannot be shown or compared with, as one whole sentence. `why`: the server's words. `drafts`: those the page knew, for the title of one that is gone. */
export function notShown(what: "open" | "compare with", ref: string, why: string, drafts: readonly { id: string; title: string }[] = []): string {
  const gone = NO_DRAFT.exec(why);
  const id = gone && (gone[1] ?? (ref.startsWith("draft:") ? ref.slice("draft:".length) : null));
  if (id === null) return `Could not ${what} ${versionLabel(ref)}: ${why}${/[.!?]$/.test(why) ? "" : "."}`;
  const title = drafts.find((d) => d.id === id)?.title;
  return title === undefined ? `There is no draft "${id}": it may have been applied or discarded.` : `The draft "${title}" is gone: it may have been applied or discarded.`;
}

/** The comparison that stays when `model` is shown: never a version against itself, and only a draft has a base. */
export function keptCompare(model: string, compare: string | null): string | null {
  if (!compare || compare === model) return null;
  return compare === "base" && !model.startsWith("draft:") ? null : compare;
}

/** The git names to offer: the repository's, then those typed before (`recent`), then the ones on screen that are neither. */
export function gitRefs(state: Pick<AppState, "git">, recent: readonly { m: string; c?: string }[], onScreen: readonly (string | null)[] = []): string[] {
  const names = (values: readonly (string | null | undefined)[]) => values.flatMap((v) => (v?.startsWith("ref:") ? [v.slice(4)] : []));
  return [...new Set([...(state.git?.refs ?? []), ...names(recent.flatMap((r) => [r.m, r.c])), ...names(onScreen)])];
}

/** What "Compared with" offers for the version shown, without the drafts and git versions: nothing, and for a draft where it started. */
export function fixedComparisons(model: string): VersionOption[] {
  return [
    { value: "", label: "Nothing" },
    ...(model.startsWith("draft:") ? [{ value: "base", label: "The main model when the draft was made" }] : []),
    ...(model === "main" ? [] : [{ value: "main", label: model.startsWith("draft:") ? "Main model as it is now" : "Main model" }]),
  ];
}

/** Said beside Apply while a draft is compared with another one: which of the two goes into the main model. */
export function applyNote(state: Pick<AppState, "model" | "compare" | "drafts">): string | null {
  const title = (ref: string) => state.drafts.find((d) => `draft:${d.id}` === ref)?.title ?? ref.slice("draft:".length);
  const other = state.compare?.against;
  if (!state.model.ref.startsWith("draft:") || !other?.startsWith("draft:")) return null;
  return `Applies "${title(state.model.ref)}" to the main model. "${title(other)}" does not change.`;
}

/** The tooltip of a draft in the list. One that touches parts the person cannot see (`partial`) has a stand-in for its ID, which is no folder. */
export const draftTip = (d: Pick<DraftInfo, "id" | "title" | "description" | "partial">): string =>
  [d.title, ...(d.description ? [d.description] : []), ...(d.partial ? [] : [`Draft in architecture/drafts/${d.id}/`])].join("\n");
