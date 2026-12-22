/** A code highlight in words (Wave 5b, COD-04), pure: so that no kind is told by colour alone. */

import type { CodeHighlight, FunctionInfo } from "../../../src/shared/types.js";

const list = (items: number[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** "Pinned", "Changed", "Used by steps 6 and 7"; step 0 is where the data enters. */
export function highlightWord(h: CodeHighlight): string {
  if (h.kind === "pinned") return "Pinned";
  if (h.kind === "changed") return "Changed";
  const steps = h.steps ?? [];
  const numbered = steps.filter((s) => s !== 0);
  const by = numbered.length ? `by step${numbered.length > 1 ? "s" : ""} ${list(numbered)}` : "";
  if (steps.includes(0)) return `Used where the data enters${by ? ` and ${by}` : ""}`;
  return `Used ${by || "by another step"}`;
}

/** "2 changed parts, 1 pinned, 1 used by another step", or "no highlights". */
export function highlightSummary(highlights: CodeHighlight[]): string {
  const count = (kind: CodeHighlight["kind"]) => highlights.filter((h) => h.kind === kind).length;
  const [changed, pinned, imported] = [count("changed"), count("pinned"), count("imported")];
  const parts = [changed ? `${changed} changed part${changed > 1 ? "s" : ""}` : "", pinned ? `${pinned} pinned` : "", imported ? `${imported} used by another step` : ""].filter(Boolean);
  return parts.join(", ") || "no highlights";
}

export const linesText = (from: number, to: number): string => (to > from ? `lines ${from} to ${to}` : `line ${from}`);

/** The function a highlight is about: its own name, else the first function starting in it, else the last starting before it. */
export function highlightName(h: CodeHighlight, functions: FunctionInfo[]): string | null {
  if (h.name) return h.name;
  const sorted = [...functions].sort((a, b) => a.line - b.line);
  return (sorted.find((f) => f.line >= h.from && f.line <= h.to) ?? sorted.filter((f) => f.line <= h.from).pop())?.name ?? null;
}
