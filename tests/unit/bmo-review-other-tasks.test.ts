/** The tasks BMO had before its reviews: what explain, ask and challenge send for one small project is byte for byte what it was (the hashes were taken before the reviews were built). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSelectors, planTask, previewOf, type BmoEnv } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import type { RulesChange } from "../../src/shared/rules.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { box, boxes } from "./detectorFixture.js";
import { client, ok } from "./helpers.js";
import { LOOP, projectOf } from "./reviewFixture.js";

/** The shop with a note, a decision that has every section (longer than a prompt takes) and code. */
async function shop(rules: RulesChange | null = null): Promise<string> {
  const containers = [box("a", { notes: "Written by a person.", "code.paths": ["svc"] }, { description: "Takes orders.", technology: "Python" }), ...boxes("b", "c", "d")];
  const dir = projectOf({ ...LOOP, containers }, rules);
  fs.mkdirSync(path.join(dir, "svc"));
  fs.writeFileSync(path.join(dir, "svc", "main.py"), "def main():\n    pass\n");
  const c = client(dir);
  const { id } = await ok(
    c.post("/api/decisions", {
      title: "Orders go one way",
      date: "2026-01-02",
      context: "Why it came up. ".repeat(150),
      decision: "A tells B, and B does not call back.",
      consequences: "B cannot ask A.",
      compliance: "Keep `structure/cycle` clean.",
      alternatives: [{ name: "Call back", whyNot: "It loops." }],
      triggers: [{ text: "B needs an answer" }],
      affects: ["a", "b"],
    }),
  );
  await ok(c.put(`/api/decisions/${id}`, { status: "accepted" }));
  return dir;
}

// All five were taken again when dP's name got its capital (PRO-26); nothing else in the prompts changed.
// The first four were taken again when lenses got the section "contracts" (Wave 13): the word in the list of what the audience sees is the only thing that changed.
const BEFORE: [string, Record<string, unknown>, string][] = [
  ["explain an element", { task: "explain", element: "a", lens: "architect" }, "68de98ec92a54fe199354662f3b976c1eba663c5"],
  ["explain a line", { task: "explain", relationship: "a--b", lens: "architect" }, "6f481a73e071e0e42e63db20253b297f4bdf4a7f"],
  ["explain a diagram", { task: "explain", diagram: "containers-shop", lens: "architect" }, "985fdd65ab32ab6ff7e4129322c8dfe549f662ae"],
  // A question gets the project's roles too: this hash was taken again when a role could hold `commit` (Wave 17a) and `push` (Wave 17c), the only thing that changed.
  ["ask", { task: "ask", text: "What does A do, and why?", refs: ["a", "a--b"] }, "98355a43bd9a4de9574276e0073e39d55f974a07"],
  ["challenge", { task: "challenge", diagram: "containers-shop" }, "83d5b98b489560164a2ffd8880707922d3685186"],
];

function shown(dir: string, body: Record<string, unknown>): BmoPreview {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  const e: BmoEnv = { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
  return previewOf(planTask(e, parseSelectors(body)), defaultSettings(), { provider: "fake", model: null, host: null });
}

describe("the other tasks", () => {
  // The container D stands alone, and since Wave 37 a challenge is told so: without that rule nothing of it is in the prompt.
  it.each(BEFORE)("%s sends the same bytes", async (_name, body, hash) => {
    expect(shown(await shop({ overrides: { "c4/unconnected": { off: true } } }), body).hash).toBe(hash);
  });

  it("only a challenge is told of the box with no line, in one line more", async () => {
    const dir = await shop();
    for (const [name, body, hash] of BEFORE) if (name !== "challenge") expect(shown(dir, body).hash, name).toBe(hash);
    // Without the manifest and the marks around each block: they hold the size and a hash of what is in it.
    const lines = (d: string): string[] =>
      shown(d, { task: "challenge", diagram: "containers-shop" })
        .user.split("\n")
        .filter((l) => !/^<<<|^- lint: /.test(l));
    const [off, on] = [await shop({ overrides: { "c4/unconnected": { off: true } } }), dir].map(lines);
    expect(on!.filter((l) => !off!.includes(l))).toEqual([expect.stringContaining('Warning: "D" has no line to anything else')]);
    expect(off!.filter((l) => !on!.includes(l))).toEqual([]);
  });
});
