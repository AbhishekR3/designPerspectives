/** What a search for a BMO prompt never finds (Wave 14b): files that the file gate closes, and those that a role with a "Cannot see" list cannot see. They are not in the prompt, the words, the counts or the note, and the person's prompt is the one of a project that never had them. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { planWithSearch, withFound } from "../../src/assistant/retrieval/forPrompt.js";
import { parseSelectors } from "../../src/assistant/runTask.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { writeState } from "../../src/import/analysis.js";
import { intakePath, writeIntake } from "../../src/import/intake.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { ask, envOf, foundIn, foundPaths, place as shopWith, QUESTION, searched } from "./bmoSearchFixture.js";
import { client, ok, tmpDir, type Client } from "./helpers.js";
import { write, type Files } from "./retrievalFixture.js";

const says = (word: string): string => `export const wombat = quokka + ${word};\n`;

describe("what the file gate closes", () => {
  const OPEN = ["docs/guide.md", "src/app.ts"];
  const CLOSED = [
    ".env",
    ".hidden/a.ts",
    "src/.local.ts",
    "private/plan.ts", // the intake's must-not-open list
    "src/vendor/lib.ts", // the intake's scope.exclude
    "legacy/old.ts", // the import ignore list
    "keys/server.pem", // denied by name
    "config/credentials.json",
    "deploy/prod.env",
    "node_modules/pkg/index.js",
    "architecture/decisions/0099-x.md", // the project's own folders
    "architecture/import/handoff/bmo/prompt.md",
    ".dp/bmo/runs/a.json",
  ];
  const project = () => {
    const p = shopWith(Object.fromEntries([...OPEN.map((f) => [f, says("open")]), ...CLOSED.map((f) => [f, says("zqxclosed")])]) as Files);
    const outside = tmpDir();
    write(outside, { "leak.ts": says("zqxclosed") });
    for (const [link, to] of Object.entries({ "env-link.ts": ".env", "pem-link.ts": "keys/server.pem", "private-link.ts": "private/plan.ts", "own-link": "architecture" }))
      fs.symlinkSync(path.join(p.root, to), path.join(p.root, link));
    fs.symlinkSync(path.join(outside, "leak.ts"), path.join(p.root, "out-link.ts"));
    writeIntake(p.root, { mustNotOpen: ["private/**"], scope: { exclude: ["src/vendor/**"] } });
    writeState(p.root, { ignore: ["legacy/**"], levels: { c1: false, c2: false, c3: false, c4: false } });
    return p;
  };

  it("is not found: dot files, closed, ignored and denied files, the project's own folders, and links to them or out of the folder", async () => {
    const { pv } = await searched(envOf(project()), ask());
    expect(foundPaths(pv)).toEqual(OPEN);
    expect(pv.search).toEqual({ pieces: 2, words: ["wombat", "quokka"] });
    expect(JSON.stringify(pv)).not.toMatch(/zqxclosed|leak|-link/);
    // Its own word finds nothing, and nothing tells that there is something.
    const own = (await searched(envOf(project()), ask("Where is zqxclosed?"))).pv;
    expect([own.files, own.search]).toEqual([[], { pieces: 0, words: [] }]);
  });

  it("rules that cannot be read close every file: nothing is searched, and the preview says why", async () => {
    const p = project();
    fs.writeFileSync(intakePath(p.root), "{ not json");
    const { pv } = await searched(envOf(p), ask());
    expect(pv.files).toEqual([]);
    expect(pv.search).toMatchObject({ pieces: 0, words: [], note: expect.stringMatching(/^The code was not searched: the import intake or ignore list has problems/) });
  });

  it("a file that is closed after the search: its piece is not sent when the prompt is built", async () => {
    const p = project();
    const env = envOf(p);
    const sel = parseSelectors({ ...ask() });
    const { found } = await planWithSearch(env, sel, {});
    expect(found!.pieces.map((x) => x.path).sort()).toEqual(OPEN);
    const sent = () =>
      withFound(env, sel, {}, found!)
        ?.pack!.attachments.map((a) => a.path)
        .sort();
    expect(sent()).toEqual(OPEN);
    writeIntake(p.root, { mustNotOpen: ["private/**", "src/app.ts"], scope: { exclude: ["src/vendor/**"] } });
    expect(sent()).toEqual(["docs/guide.md"]);
    writeIntake(p.root, { mustNotOpen: ["private/**", "src/app.ts", "docs/**"], scope: { exclude: ["src/vendor/**"] } });
    expect(sent(), "with none left it is no plan with found code").toBeUndefined();
  });
});

describe("a person whose role has a list", () => {
  const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
  const USERS = [
    { name: "ada", role: "architect" },
    { name: "gina", role: "guest" },
  ];
  const text = (name: string, words: string, count: number): string =>
    Array.from({ length: count }, (_, i) => `export function ${name}${i}() {\n${"  step(value);\n".repeat(12)}  // ${words}\n}\n`).join("\n");
  const OPEN: Files = {
    "src/a.ts": "export const wombat = quokka;\n",
    "src/orders/o.ts": `${text("fill", "nothing here", 60)}\nexport const last = wombat(quokka);\n`,
    "src/web/page.ts": "export const page = 1;\n",
    "docs/guide.md": "# Guide\n\nThe wombat comes first.\n",
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/many/f${i}.ts`, `export const word${i} = ${i % 3 ? "wombat" : "quokka"};\n`])),
  };
  const HIDDEN: Files = {
    "src/vault/keys.ts": text("zqxKeys", "wombat quokka wombat quokka", 8),
    "src/vault/wombat/quokka.ts": `export const zqx = wombat + quokka;\n`,
    "src/sign.ts": "export function zqxSign() { return wombat(quokka); }\n",
    "lib/keys/k.md": "# Wombat quokka zqx\n\nThe quokka of the wombat.\n",
  };
  const ASKED: [string, object][] = [
    ["no object", ask()],
    ["a diagram", ask(QUESTION, { diagram: "containers-shop" })],
    ["a word of the hidden files", ask("Where is zqxSign?")],
    ["an object with hidden parts under its code path", ask(QUESTION, { refs: ["api"] })],
    ["an object", ask(QUESTION, { refs: ["orders"] })],
    ["an explanation", { task: "explain", element: "api", lens: "architect" }],
    ["a review", { task: "antipattern-review", element: "api", entries: ["list:no-failure-behaviour"] }],
  ];

  async function place(files: Files): Promise<{ root: string; ada: Client; gina: Client }> {
    const { root } = shopWith(files, (ws, sc) => updateElement(ws, sc, "vault", { codePaths: ["src/vault"] }));
    saveRoles(root, [...presetRoles(), role("guest", "Access: Secret")], null);
    const base = client(root, { users: USERS, bmoBackend: fakeBackend({}) });
    return { root, ada: await base.as("ada"), gina: await base.as("gina") };
  }
  const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));

  it("gets, for every request, exactly the prompt of a project that never had the hidden files, also after somebody who sees them", async () => {
    const [all, bare] = [await place({ ...OPEN, ...HIDDEN }), await place(OPEN)];
    const found: string[] = [];
    for (const [what, body] of ASKED) {
      const whole = await preview(all.ada, body);
      const [mine, never] = [await preview(all.gina, body), await preview(bare.gina, body)];
      expect(mine, what).toEqual(never);
      expect(JSON.stringify({ ...mine, user: mine.user.replace(/<<<DATA name="question"[\s\S]*?<<<END DATA[^>]*>>>/, "") }), what).not.toMatch(/zqx|src\/vault|lib\/keys|sign\.ts/);
      found.push(...foundIn(mine));
      if (what === "no object") {
        expect(foundPaths(whole)).toEqual(expect.arrayContaining(["src/sign.ts", "src/vault/wombat/quokka.ts"]));
        expect(whole.search).not.toEqual(mine.search);
      }
    }
    // The comparison is about something: the search did find pieces for her.
    expect(found).toEqual(expect.arrayContaining(["src/a.ts:1"]));
  }, 60_000);

  it("a question only hidden files answer finds nothing, and the preview says what it says when there is nothing", async () => {
    const { gina } = await place({ ...HIDDEN, "src/web/page.ts": "export const page = 1;\n" });
    const pv = await preview(gina, ask());
    expect([pv.files, pv.search]).toEqual([[], { pieces: 0, words: [] }]);
  });
});
