/** The spacing scale (Wave 32b): paddings, margins and gaps in the styles of panels, dialogs and pages come from the tokens, so that they are the same everywhere. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const STYLES = path.resolve(import.meta.dirname, "../../ui/src/styles");
/** `canvas.css` is not here: the sizes of a box are what the layout code measures with. */
const FILES = ["base", "layout", "overlays", "panels", "dialogs", "testing", "pages", "home"];

/** A distance that belongs to one thing beside it, not to the scale. */
const OWN: Record<string, string> = {
  "overlays.css .flow-card margin-right": "takes no room in its row, so that the tools stay beside the flow button",
  "dialogs.css .modal-backdrop.top padding-top": "where the search box hangs in the window",
  "home.css .hub-main .home-head padding-right": "room for the bell",
  "home.css :where(:root[data-narrow]) .hub-rail padding-right": "room for the bell, which is above the rail there",
  "pages.css .ref-page-hub .page-head padding-right": "room for the bell",
  "pages.css .rule-body padding": "under the title of the rule, past its switch",
};

/** Every padding, margin and gap with a length of 4px or more written out; below that it is an optical correction. */
function literals(file: string): string[] {
  const css = fs.readFileSync(path.join(STYLES, `${file}.css`), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  let selector = "";
  for (const m of css.matchAll(/([^{};]*)\{|(?<![\w-])(padding|margin|gap|row-gap|column-gap)(-[a-z-]+)?:([^;{}]*);/g)) {
    if (m[1] !== undefined) selector = m[1].trim().replace(/\s+/g, " ");
    else if ([...m[4]!.matchAll(/(\d+(?:\.\d+)?)px/g)].some((n) => Number(n[1]) >= 4)) found.push(`${file}.css ${selector} ${m[2]}${m[3] ?? ""}`);
  }
  return found;
}

describe("the spacing scale", () => {
  it("is used by every padding, margin and gap", () => {
    expect(FILES.flatMap(literals).sort()).toEqual(Object.keys(OWN).sort());
  });

  it("rises, step by step", () => {
    const tokens = fs.readFileSync(path.join(STYLES, "tokens.css"), "utf-8");
    const steps = [...tokens.matchAll(/--space-(\d): (\d+)px;/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(steps).toEqual([
      [1, 4],
      [2, 6],
      [3, 8],
      [4, 12],
      [5, 16],
      [6, 24],
    ]);
  });
});
