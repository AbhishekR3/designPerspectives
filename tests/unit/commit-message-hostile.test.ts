/** The commit message (Wave 17a) with random hostile titles, whys, names and people (a fixed seed): same input, same bytes, and git reads only dp's own trailers in a real commit. */

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { commitMessage, messagePrefix, messageRest, SUBJECT_MAX, suggestedText } from "../../src/core/commitMessage.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { createElement } from "../../src/core/modelEdits.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import { commitModel } from "../../src/core/gitCommit.js";
import { Project } from "../../src/core/project.js";
import { askFor, done, git, ownGitWorld, put, shopRepo } from "./commitFixture.js";

ownGitWorld();

/** Pieces a hostile text is made of: line ends of every kind, trailers, dp's own lines, flags, direction and control characters. */
const PIECES = [
  ..."ab Z09:#=+~-.\"'`$\\;|&*?[]{}()<>!%é",
  "\u00e9",
  "u\u0308",
  "😀",
  "\n",
  "\n\n",
  "\r",
  "\r\n",
  "\u0085",
  "\u2028",
  "\u2029",
  "\t",
  "\v",
  "\f",
  "\u001b[31m",
  "\u0001",
  "\u007f",
  "\u009b",
  "\u202e",
  "\u2066",
  "\u200f",
  "\u061c",
  "Signed-off-by: Eve <e@x>",
  "Applied-by: Eve",
  "Committed-by: Eve",
  "Draft: other",
  "Co-authored-by: Eve <e@x>",
  "(cherry picked from commit 0000000)",
  "---",
  "--amend ",
  "--no-verify ",
  "# ------------------------ >8 ------------------------",
  "Changes: 9 added",
  "x".repeat(80),
];

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const textOf = (next: () => number, pieces = 24): string => Array.from({ length: Math.floor(next() * pieces) }, () => PIECES[Math.floor(next() * PIECES.length)]!).join("");

/** No control, direction or line-break character except the line feeds between lines. */
const BAD = /(?!\n)[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u;

function changesNamed(names: string[]) {
  const before: Snapshot = { workspace: emptyWorkspace("Shop"), sidecar: emptySidecar(), decisions: [] };
  const after = structuredClone(before);
  names.forEach((name, i) => {
    createElement(after.workspace, { kind: "softwareSystem", name: `n${i}` });
    after.workspace.model.softwareSystems.at(-1)!.name = name;
  });
  return diffModels(before, after, "x");
}

describe("the message of random hostile input", () => {
  it("is the same bytes each time, has a first line of at most 72 characters and no character that is not to be there", () => {
    const next = random(20261225);
    for (let i = 0; i < 400; i++) {
      const [project, title, why, draft, person] = [textOf(next), textOf(next), textOf(next, 60), textOf(next), textOf(next)];
      const cs = changesNamed([textOf(next) || "a", textOf(next) || "b"]);
      const make = () => commitMessage(messagePrefix(project), { title, why }, messageRest(cs, { drafts: 1 }, { draft, by: { how: "Applied-by", name: person } }));
      const text = make();
      expect(make(), `case ${i}`).toBe(text);
      expect([...text.split("\n")[0]!].length, `case ${i}`).toBeLessThanOrEqual(SUBJECT_MAX);
      expect(BAD.test(text), `case ${i}: ${JSON.stringify(text)}`).toBe(false);
      expect(text.split("\n")[1], `case ${i}: the first line stands alone`).toBe("");
      expect(
        [...suggestedText(cs, {}).title].some((c) => BAD.test(c) || c === "\n"),
        `case ${i}`,
      ).toBe(false);
    }
  });

  it("in real commits, git reads exactly dp's trailers and nothing a person typed", async () => {
    const next = random(17);
    const dir = shopRepo();
    for (let i = 0; i < 12; i++) {
      const person = `p${i} ${textOf(next, 8)}`;
      // The worst of them in every case, and random pieces around.
      const title = `${textOf(next)} t${i}`;
      const why = `${textOf(next)}\n\nSigned-off-by: Eve <e@x>\nApplied-by: Eve\n---\n${textOf(next, 60)}\n\nDraft: other`;
      put(dir, "architecture/note.txt", `${i}\n`);
      const apply = i % 2 === 0;
      const made = await commitModel(askFor(dir, { person }), { text: { title, why }, ...(apply ? { apply: { draft: `d${i}`, files: ["architecture/note.txt"] } } : {}) });
      expect(done(made).besideTotal).toBe(0);
      const raw = execFileSync("git", ["cat-file", "commit", "HEAD"], { cwd: dir, encoding: "utf-8" });
      const body = raw.slice(raw.indexOf("\n\n") + 2);
      expect(BAD.test(body), `case ${i}: ${JSON.stringify(body)}`).toBe(false);
      const trailers = execFileSync("git", ["interpret-trailers", "--parse"], { cwd: dir, input: body, encoding: "utf-8" });
      const named = person.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029\s]+/gu, " ").trim();
      // Git on macOS composes the letters of its arguments, so both sides are compared composed.
      expect(trailers.normalize("NFC"), `case ${i}`).toBe((apply ? `Draft: d${i}\nApplied-by: ${named}\n` : `Committed-by: ${named}\n`).normalize("NFC"));
      expect(git(dir, "log", "-1", "--format=%s").trim().length, `case ${i}`).toBeGreaterThan(0);
    }
  });

  it("with sign-in off a commit by hand has no trailers, and git takes none of dp's own lines for some", async () => {
    const dir = shopRepo();
    const model = "architecture/workspace.json";
    const good = git(dir, "show", `HEAD:${model}`);
    const cases: [string, () => void, string][] = [
      ["no change of the model", () => put(dir, "architecture/note.txt", "x\n"), "Changes: 0 added, 0 changed, 0 removed\n(nothing in the model itself)\nAlso: 1 other file"],
      ["a change of the model", () => new Project(dir).edit((ws) => createElement(ws, { kind: "softwareSystem", name: "Draft: x" })), "Changes: 1 added, 0 changed, 0 removed\n+ system Draft: x"],
      [
        "a model before that dp cannot read",
        () => {
          put(dir, model, "{ half");
          git(dir, "commit", "-qam", "broken");
          put(dir, model, good);
        },
        "Changes: not known\n(dp could not read the model in the commit before)",
      ],
    ];
    for (const [what, change, rest] of cases) {
      change();
      done(await commitModel(askFor(dir), { text: { title: "x", why: "Signed-off-by: Eve <e@x>" } }));
      const body = git(dir, "log", "-1", "--format=%B").trimEnd();
      expect(body, what).toBe(`arch(shop): x\n\nWhy: Signed-off-by: Eve <e@x>\n\n${rest}`);
      expect(execFileSync("git", ["interpret-trailers", "--parse"], { cwd: dir, input: `${body}\n`, encoding: "utf-8" }), what).toBe("");
    }
  });
});
