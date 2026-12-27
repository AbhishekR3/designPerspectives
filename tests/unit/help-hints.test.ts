/** The help card's hints in a static export: only those whose needs the page meets, and the overlay hint names only the overlays it has. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILTIN_LENSES } from "../../src/core/designPerspectivesFile.js";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS, hintsFor, hintText, overlayHintText, type HintNeed } from "../../src/shared/helpHints.js";

const ids = (hints: { id: string; needs?: HintNeed }[], has: (n: HintNeed) => boolean) => hintsFor(hints, has).map((h) => h.id);

describe("hints by what the page has", () => {
  it("keeps every hint where everything is there", () => {
    expect(hintsFor(HELP_HINTS, () => true)).toEqual(HELP_HINTS);
    expect(overlayHintText(() => true)).toBe(HELP_HINTS.find((h) => h.id === "hint-colour-overlays")!.text);
  });

  it("leaves out editing, BMO, rules, testing and what the export does not hold", () => {
    const has = (n: HintNeed) => n === "findings" || n === "reference";
    const help = ids(HELP_HINTS, has);
    expect(help).toEqual(expect.arrayContaining(["hint-select", "hint-findings-page", "hint-reference-notes", "hint-data-access-page"]));
    for (const id of ["hint-add", "hint-comments", "hint-checklist", "hint-own-agent", "hint-rules-page", "hint-metrics-page"]) expect(help, id).not.toContain(id);
    const keys = ids(SHORTCUT_HINTS, has);
    expect(keys).toContain("hint-key-search");
    for (const id of ["hint-key-checklist", "hint-key-rename", "hint-key-delete", "hint-key-copy-paste", "hint-key-undo-redo"]) expect(keys, id).not.toContain(id);
    expect(ids(TESTING_SHORTCUT_HINTS, has)).toEqual([]);
  });

  it("the hint about your own agent names the fold the reply goes into as the page does", () => {
    const label = "or paste the answer here";
    expect(fs.readFileSync("ui/src/common/BmoHandoff.tsx", "utf-8")).toContain(`"${label}"`);
    expect(HELP_HINTS.find((h) => h.id === "hint-own-agent")!.text).toContain(`A chat app: copy the prompt, then open “${label}” and paste the reply.`);
  });

  it("speaks of editing only where something can be edited", () => {
    const text = (id: string, has: (n: HintNeed) => boolean) =>
      hintText(
        HELP_HINTS.find((h) => h.id === id)!,
        has,
      );
    for (const id of ["hint-select", "hint-checklist", "hint-reference-notes", "hint-findings-page"]) {
      const looking = text(id, (n) => n !== "edit");
      expect(looking, id).not.toMatch(/\b(edit|add|fix|acknowledge|write|right-click)\b/i);
      expect(
        text(id, () => true),
        id,
      ).toBe(HELP_HINTS.find((h) => h.id === id)!.text);
    }
    expect(text("hint-colour-overlays", () => false)).toBe(overlayHintText(() => false));
  });

  it("has a row for each built-in lens, in the order of the picker, and says the same in its sentence", () => {
    const rows = HELP_HINTS.flatMap((h) => (h.lens ? [{ ...h.lens, text: h.text }] : []));
    expect(rows.map((r) => r.name)).toEqual(BUILTIN_LENSES.map((l) => l.name));
    for (const r of rows) {
      expect(r.text).toContain(r.audience);
      expect(r.text).toContain(r.shows);
    }
  });

  it("speaks of what a role cannot see where roles can be changed, and does not promise that the files are closed", () => {
    const hint = HELP_HINTS.find((h) => h.id === "hint-cannot-see")!;
    expect(hint.text).toContain("whoever has the repository can read all of it");
    expect(ids(HELP_HINTS, (n) => n !== "edit")).not.toContain("hint-cannot-see");
  });

  it("names findings and coupling on the overlay hint only when they are there", () => {
    expect(overlayHintText(() => false)).toBe("Bottom left: colour boxes by a tag group, technology, characteristic or cost; click a value to focus on or hide those boxes.");
    expect(overlayHintText((n) => n === "findings")).toContain("characteristic, cost or findings;");
  });
});
