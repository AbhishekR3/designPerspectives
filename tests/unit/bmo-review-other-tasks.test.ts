/** The tasks BMO had before its reviews: what explain, ask and challenge send for one small project is byte for byte what it was (the hashes were taken before the reviews were built). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSelectors, planTask, previewOf, type BmoEnv } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { box, boxes } from "./detectorFixture.js";
import { client, ok } from "./helpers.js";
import { LOOP, projectOf } from "./reviewFixture.js";

/** The shop with a note, a decision that has every section (longer than a prompt takes) and code. */
async function shop(): Promise<string> {
  const dir = projectOf({
    ...LOOP,
    containers: [box("a", { notes: "Written by a person.", "code.paths": ["svc"] }, { description: "Takes orders.", technology: "Python" }), ...boxes("b", "c", "d")],
  });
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

// The first four were taken again when lenses got the section "contracts" (Wave 13): the word in the list of what the audience sees is the only thing that changed.
const BEFORE: [string, Record<string, unknown>, string][] = [
  ["explain an element", { task: "explain", element: "a", lens: "architect" }, "8de9fef628b308e4e6696deaa7a74422b862aec1"],
  ["explain a line", { task: "explain", relationship: "a--b", lens: "architect" }, "4e1596d229b721395ba8fbb441be94349ad41952"],
  ["explain a diagram", { task: "explain", diagram: "containers-shop", lens: "architect" }, "f3d533eb5339c992bfd3dac3955e91ec1772fde5"],
  // A question gets the project's roles too: this hash was taken again when a role could hold `commit` (Wave 17a) and `push` (Wave 17c), the only thing that changed.
  ["ask", { task: "ask", text: "What does A do, and why?", refs: ["a", "a--b"] }, "85c8c65aedbce519fd2efddad0200b45528fc05b"],
  ["challenge", { task: "challenge", diagram: "containers-shop" }, "d555cf47ede77cfe54e6c72ee600e37c98adca8e"],
];

describe("the other tasks", () => {
  it.each(BEFORE)("%s sends the same bytes", async (_name, body, hash) => {
    const project = new Project(await shop());
    const disk = new DiskCode(project.codeRoot);
    const e: BmoEnv = { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
    const pv = previewOf(planTask(e, parseSelectors(body)), defaultSettings(), { provider: "fake", model: null, host: null });

    expect(pv.hash).toBe(hash);
  });
});
