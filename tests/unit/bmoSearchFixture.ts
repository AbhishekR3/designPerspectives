/** Fixtures of the tests of the code a search finds for a BMO prompt (Wave 14b): the shop of visibleFixture.ts with code of its own, files too long for one excerpt, a request planned with and without the search, and the excerpts and doc sections of a prompt read back by path and line, with what makes them right. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { planWithSearch, type SearchHow } from "../../src/assistant/retrieval/forPrompt.js";
import { INDEX_FILE, INDEX_FOLDER } from "../../src/assistant/retrieval/store.js";
import { parseSelectors, planOptionsOf, planTask, previewOf, type BmoEnv, type Planned } from "../../src/assistant/runTask.js";
import { defaultSettings, parseSettings, type BmoSettings } from "../../src/assistant/settings.js";
import { diskCodeOf } from "../../src/core/codeFiles.js";
import { withoutOwnFolders } from "../../src/core/codeView.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { MASK } from "../../src/shared/secretFields.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { write, type Files } from "./retrievalFixture.js";
import { shop } from "./visibleFixture.js";

export const DEST = { provider: "fake", model: null, host: null };
export const PASSWORD = "Sup3rS3cretPw!";

/** Functions about nothing that a test asks for, five lines each: more than about 180 of them do not go into one excerpt. */
export const filler = (name: string, count: number): string =>
  Array.from({ length: count }, (_, i) => `export function ${name}Step${i}(x: string): string {\n  const y = x + "-${name}-${i}";\n  return y.trim();\n}\n`).join("\n");

/** A function long enough to be a piece of its own, with `words` in its last line but one. */
export const fn = (name: string, words: string): string =>
  `function ${name}() {\n${Array.from({ length: 12 }, (_, i) => `  use(step${i}, value${i}, more${i}, rest${i});\n`).join("")}  // ${words}\n}\n`;

/** What the long file of the orders says at its end only. */
export const TAIL = `export function wombatQuokka(times: number) {\n  // The wombat has no quokka.\n  const password = "${PASSWORD}";\n  return times < 3;\n}\n`;
export const LONG = "src/orders/long.ts";
/** The code of the shop: the orders have a file that is cut before its end, and the words of that end stand elsewhere too, where nothing of the orders is. */
export const CODE: Files = {
  [LONG]: `${filler("fill", 200)}\n${TAIL}`,
  "src/orders/a.ts": "export const a = 1;\n",
  "lib/other.ts": "export const wombatQuokkaElsewhere = 'wombat quokka';\n",
};
export const LONG_LINES = CODE[LONG]!.split("\n").length - 1;
/** The first line of the end of the long file, which is five lines long. */
export const TAIL_AT = LONG_LINES - 4;
export const QUESTION = "When does the wombat get a quokka?";

/** The shop with these files; `change`: an edit of its model. */
export function place(files: Files = CODE, change?: Parameters<typeof shop>[0]): Project {
  const project = shop(change);
  write(project.root, files);
  return project;
}

/** A version of a project as the server gives it to BMO, for somebody who sees everything: the project's own folders are not in its code. */
export function envOf(project: Project, over: Partial<BmoEnv["view"]> = {}): BmoEnv {
  const disk = diskCodeOf(project);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: withoutOwnFolders(project, disk), ...over } };
}

/** Settings of a model with this context window. */
export function windowOf(tokens: number): BmoSettings {
  const r = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": tokens } });
  if (!r.settings) throw new Error(JSON.stringify(r.errors));
  return r.settings;
}

export interface Asked {
  plan: Planned;
  pv: BmoPreview;
}
/** What the preview says of a request, with the code that a search finds for it. */
export async function searched(env: BmoEnv, body: object, o: { settings?: BmoSettings; how?: SearchHow } = {}): Promise<Asked> {
  const s = o.settings ?? defaultSettings();
  const plan = await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(s), o.how);
  return { plan, pv: previewOf(plan, s, DEST) };
}
/** The same request as it was before there was a search. */
export function unsearched(env: BmoEnv, body: object, s: BmoSettings = defaultSettings()): Asked {
  const plan = planTask(env, parseSelectors({ ...body }), planOptionsOf(s));
  return { plan, pv: previewOf(plan, s, DEST) };
}
export const ask = (text = QUESTION, more: object = {}): object => ({ task: "ask", text, ...more });

/** `path:first line` of each piece that a search found, as the preview lists them. */
export const foundIn = (pv: Pick<BmoPreview, "files">): string[] => pv.files.filter((f) => f.found).map((f) => `${f.path}:${f.first}`);
export const foundPaths = (pv: Pick<BmoPreview, "files">): string[] => [...new Set(pv.files.filter((f) => f.found).map((f) => f.path))].sort();

export interface Excerpt {
  path: string;
  /** What stands in brackets behind the path. */
  note: string;
  lines: { n: number; text: string }[];
}
/** The excerpts in the code block of a prompt. */
export const excerptsOf = (user: string): Excerpt[] => excerptsIn(blocks(user).code);
/** The sections of Markdown files in the docs block of a prompt. */
export const docsOf = (user: string): Excerpt[] => excerptsIn(blocks(user).docs).map((e) => ({ ...e, path: e.path.replace(/ § .*$/, "") }));

function excerptsIn(block = ""): Excerpt[] {
  return [...block.matchAll(/^### (.+?) \(((?:first|lines|\d).*)\)\n```\n([\s\S]*?)\n```$/gm)].map((m) => ({
    path: m[1]!,
    note: m[2]!,
    lines: m[3]!.split("\n").map((l) => {
      const at = l.indexOf(": ");
      return { n: Number(l.slice(0, at)), text: l.slice(at + 2) };
    }),
  }));
}

/** `path:line` of every line of a file that a prompt holds, as an excerpt of the code or in a section of the docs, and those it holds twice. */
export function linesSent(user: string): { sent: Set<string>; twice: string[] } {
  const all = [...excerptsOf(user), ...docsOf(user)].flatMap((e) => e.lines.map((l) => `${e.path}:${l.n}`));
  return { sent: new Set(all), twice: all.filter((x, i) => all.indexOf(x) !== i) };
}

/** `path:line` of every line that the manifest of a prompt names as left out. */
export const linesNamed = (pv: Pick<BmoPreview, "pack">): string[] =>
  pv.pack.leftOut.flatMap(({ what }) => {
    const m = /^(.+?)(?: § .*)?, lines ([\d, -]+)$/.exec(what);
    return (m?.[2]!.split(", ") ?? []).flatMap((run) => {
      const [from, to = from] = run.split("-").map(Number) as [number, number?];
      return Array.from({ length: to - from + 1 }, (_, i) => `${m![1]}:${from + i}`);
    });
  });

/** Every line of a prompt's files is that line of its file (a masked one but for its value), its title says which lines they are, none is there twice, and none that is there is named as left out. */
export function linesAreRight(pv: BmoPreview, files: Files): void {
  const all = [...excerptsOf(pv.user), ...docsOf(pv.user)];
  for (const e of all) {
    for (const [i, { n, text }] of e.lines.entries()) {
      expect(n, e.path).toBe(e.lines[0]!.n + i);
      const real = files[e.path]!.split("\n")[n - 1];
      if (text.includes(MASK) && !real?.includes(MASK)) expect(real, `${e.path}:${n}`).toContain(text.slice(0, text.indexOf(MASK)));
      else expect(text, `${e.path}:${n}`).toBe(real);
    }
    const said = /^lines (\d+)-(\d+)/.exec(e.note);
    if (said) expect([Number(said[1]), Number(said[2])], e.path).toEqual([e.lines[0]!.n, e.lines.at(-1)!.n]);
  }
  const { sent, twice } = linesSent(pv.user);
  expect(twice, "sent twice").toEqual([]);
  expect(sent.size).toBeGreaterThan(0);
  expect(
    linesNamed(pv).filter((l) => sent.has(l)),
    "sent, and named as left out",
  ).toEqual([]);
  // The rows of the preview are the excerpts of the prompt, one for one.
  const rows = (l: { path: string; first: number; lines: number }[]): string[] => l.map((f) => `${f.path}:${f.first}+${f.lines}`).sort();
  expect(rows(pv.files.map((f) => ({ ...f, first: f.first ?? 1 })))).toEqual(rows(all.map((e) => ({ path: e.path, first: e.lines[0]!.n, lines: e.lines.length }))));
}

export const indexFile = (root: string): string => path.join(root, INDEX_FOLDER, INDEX_FILE);
export const hasIndex = (root: string): boolean => fs.existsSync(indexFile(root));

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
