/** A static export of a project whose import BMO helped with (COD-17, PRO-18, Wave 15b): nothing of its suggestions, of the cards made from them or of the answers to those is in it, down to the byte. */

import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { interviewPath } from "../../src/import/interviewState.js";
import { tmpDir } from "./helpers.js";
import { readFolder, snapshotOfFolder, writeOut } from "./exportFixture.js";
import { between, BmoWalk, says, thing } from "./interviewBmoFixture.js";
import { REPOS } from "./interviewWalkFixture.js";

it("is byte for byte the export of the same model without BMO", async () => {
  const w = new BmoWalk(tmpDir(), REPOS["a monorepo"]!).begin({ who: ["customers"] });
  w.approve("c1");
  w.bring("c1");
  const plain = await writeOut(w.dir);

  const bird = thing("c1", "system", "Nightingale", { external: true, description: "Sings the Zanzibar song.", cites: [{ kind: "file", path: "CODEOWNERS", text: "Quokka quote" }] });
  const line = between("c1", "own", `card:${bird.id}`, "Whistles to");
  const no = thing("c1", "person", "Ornithologist");
  w.found = { c1: [bird, line, no] };
  w.suggestions = [says("el:shop~about", "description", "Told by the Albatross.")];
  w.say(bird.id, "yes", w.shown(bird.id)).say(line.id, "yes", w.shown(line.id)).say(no.id, "no");
  w.say("el:shop~about", "set", { description: "Told by the Albatross." });
  // Its own file, with the bytes of anything.
  fs.writeFileSync(path.join(path.dirname(interviewPath(w.dir)), "bmo-suggestions.json"), JSON.stringify({ runs: { c1: { says: "Pelican" } } }));
  // They are there to be found, had one of them got out.
  const kept = fs.readFileSync(interviewPath(w.dir), "utf-8");
  for (const word of ["Nightingale", "Zanzibar", "Quokka", "Whistles", "ornithologist", "Albatross"]) expect(kept).toContain(word);

  const with_ = await writeOut(w.dir);
  expect(snapshotOfFolder(with_.out)).toEqual(snapshotOfFolder(plain.out));
  const text = [...readFolder(with_.out)].map(([, data]) => data.toString("utf8")).join("\n");
  for (const word of ["Nightingale", "Zanzibar", "Quokka", "Whistles", "rnithologist", "Albatross", "Pelican"]) expect(text.includes(word), word).toBe(false);
});
