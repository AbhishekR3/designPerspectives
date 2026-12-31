/** Digests of a large code folder (COD-13): 3,000 files in 60 parts, within time budgets, with others served meanwhile and nothing called up to date that was not read. */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import * as ops from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { digestStates } from "../../src/import/digests.js";
import * as words from "../../src/shared/digestWords.js";
import type { DigestsResponse } from "../../src/shared/types.js";
import { build, built } from "./digestFixture.js";
import { scaleFactor } from "./largeModel.js";

/** 6 containers of 9 components each, 60 parts, 50 files in each. */
const CONTAINERS = 6;
const COMPONENTS = 9;
const FILES = 50;
const PARTS = CONTAINERS * (COMPONENTS + 1);

/** Three times what was measured alone on the reference machine (milliseconds), for a slower one times `DP_SCALE_FACTOR`. */
const BUDGET = {
  coldBuild: 3_000 * scaleFactor, // measured 886 to 965 ms
  warmLook: 700 * scaleFactor, // measured 182 to 210 ms
  firstLook: 600 * scaleFactor, // measured 175 to 189 ms: the listing and the gate, no file read
  held: 250 * scaleFactor, // measured 21 to 48 ms
};

/** The fastest of up to three runs is within the budget (as `timedBest` in scale.test.ts). */
async function timedBest<T>(label: string, budget: number, fn: () => Promise<T>, runs = 3): Promise<T> {
  let best = Infinity;
  let out: T | undefined;
  for (let n = 0; n < runs && !(best < budget); n++) {
    const t0 = performance.now();
    out = await fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.info(`SCALE ${label}: ${Math.round(best)} ms (budget ${budget} ms)`);
  expect(best, `${label} took ${Math.round(best)} ms, budget ${budget} ms`).toBeLessThan(budget);
  return out as T;
}

/** The longest that a timer of a few milliseconds was held up while `fn` ran. */
async function longestHold<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let last = performance.now();
  let worst = 0;
  const tick = (): void => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  };
  const timer = setInterval(tick, 3);
  try {
    return await fn();
  } finally {
    tick();
    clearInterval(timer);
    console.info(`SCALE ${label}, a timer was held up: ${Math.round(worst)} ms (limit ${BUDGET.held} ms)`);
    expect(worst, `${label} held a timer up for ${Math.round(worst)} ms`).toBeLessThan(BUDGET.held);
  }
}

let made: string;
function generate(root: string): Project {
  initProject(root, { name: "Large" });
  const project = new Project(root);
  project.edit((ws, sc) => {
    const el = (kind: string, id: string, parentId?: string, codePath?: string): void => {
      ops.createElement(ws, { kind, id, name: id, parentId });
      if (codePath) ops.updateElement(ws, sc, id, { codePaths: [codePath] });
    };
    el("softwareSystem", "large");
    for (let c = 0; c < CONTAINERS; c++) {
      el("container", `c${c}`, "large", `src/c${c}`);
      for (let k = 0; k < COMPONENTS; k++) el("component", `c${c}-k${k}`, `c${c}`, `src/c${c}/k${k}`);
    }
  });
  for (let c = 0; c < CONTAINERS; c++)
    for (let k = 0; k <= COMPONENTS; k++) {
      const dir = path.join(root, "src", `c${c}`, k < COMPONENTS ? `k${k}` : "own");
      fs.mkdirSync(dir, { recursive: true });
      for (let f = 0; f < FILES; f++)
        fs.writeFileSync(
          path.join(dir, `f${f}.ts`),
          `import { a${(f + 1) % FILES} } from "./f${(f + 1) % FILES}.js";\nimport { a0 } from "../../c${(c + 1) % CONTAINERS}/k0/f0.js";\n` +
            Array.from({ length: 8 }, (_, i) => `export function ${i ? `step${f}_${i}` : `a${f}`}(x: string): string {\n  return x.trim() + "${i}";\n}\n`).join(""),
        );
    }
  return project;
}

/** A file written a moment ago is read again at each look: an hour later none is that new. */
const later = (): void => {
  const now = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => now() + 3_600_000);
};

const count = (res: DigestsResponse, state: string): number => res.rows.filter((r) => r.state === state).length;

beforeAll(() => {
  made = fs.mkdtempSync(path.join(fs.realpathSync((process.env.TMPDIR ?? "/tmp").replace(/\/$/, "")), "dp-digest-scale-"));
});
afterAll(() => {
  vi.restoreAllMocks();
  fs.rmSync(made, { recursive: true, force: true });
});

describe("digests of 3,000 files in 60 parts", () => {
  it("are built cold, and looked at warm, within their budgets while others are served", { timeout: 120_000 }, async () => {
    const project = generate(path.join(made, "one"));
    later();
    const result = await timedBest("cold build", BUDGET.coldBuild, () => longestHold("cold build", () => build(project)), 1);
    expect([result.built.length, result.refused]).toEqual([PARTS, []]);
    await digestStates(project, { budgetMs: null });
    const reads = vi.spyOn(DiskCode.prototype, "read");
    const res = await timedBest("warm look", BUDGET.warmLook, () => longestHold("warm look", () => digestStates(project, { budgetMs: null })));
    expect([count(res, "current"), res.map.state]).toEqual([PARTS, "current"]);
    expect(reads.mock.calls.filter(([file]) => file.startsWith("src/"))).toEqual([]);
    reads.mockRestore();
  });

  it("are not called up to date by a look that ran out of time, and the next looks go on from there", { timeout: 120_000 }, async () => {
    const root = path.join(made, "two");
    fs.cpSync(path.join(made, "one"), root, { recursive: true });
    const project = new Project(root);
    const none = await timedBest("look with no time to read", BUDGET.firstLook, () => digestStates(project, { budgetMs: 0 }), 1);
    expect([count(none, "not-checked"), none.notChecked, none.map.state]).toEqual([PARTS, PARTS, "not-checked"]);
    let left = PARTS;
    let looks = 0;
    for (; left > 0 && looks < 200; looks++) {
      const res = await longestHold("look with a budget", () => digestStates(project, { budgetMs: 60 }));
      expect(count(res, "current") + count(res, "not-checked")).toBe(PARTS);
      expect(res.notChecked).toBeLessThanOrEqual(left);
      left = res.notChecked;
    }
    expect(left).toBe(0);
    console.info(`SCALE looks of 60 ms of reading until all was checked: ${looks}`);
    expect(looks).toBeGreaterThan(1);
  });
});

describe("what a repository can bring to make the work large", () => {
  it("of large files that belong to no part only so many are read", async () => {
    const project = await built();
    const digests = path.join(project.root, "architecture", "import", "digests");
    fs.writeFileSync(path.join(digests, "x.json"), JSON.stringify(Array.from({ length: 150_000 }, (_, n) => ({ n }))));
    for (let n = 0; n < 250; n++) fs.linkSync(path.join(digests, "x.json"), path.join(digests, `x${n}.json`));
    const opened = vi.spyOn(fs, "openSync");
    expect((await longestHold("look at files dP does not know", () => digestStates(project))).gone).toEqual([]);
    const read = opened.mock.calls.filter(([file]) => /\/x\d*\.json$/.test(String(file))).length;
    opened.mockRestore();
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(60); // 64 MB of files of 1.7 MB
  });

  it("a model whose parts all have the same code is refused, in a look and in a build", { timeout: 60_000 }, async () => {
    const root = path.join(made, "shared");
    initProject(root, { name: "Shared" });
    const project = new Project(root);
    project.edit((ws, sc) => {
      ops.createElement(ws, { kind: "softwareSystem", id: "s", name: "s" });
      ops.createElement(ws, { kind: "container", id: "c", name: "c", parentId: "s" });
      ops.createElement(ws, { kind: "component", id: "k", name: "k", parentId: "c" });
      ops.updateElement(ws, sc, "k", { codePaths: ["src"] });
      const inside = ws.model.softwareSystems[0]!.containers![0]!.components!;
      for (let n = 1; n < 1_100; n++) inside.push({ ...structuredClone(inside[0]!), id: `k${n}`, name: `k${n}` });
    });
    fs.mkdirSync(path.join(root, "src"));
    for (let n = 0; n < 1_000; n++) fs.writeFileSync(path.join(root, "src", `f${n}.ts`), "");
    expect(await digestStates(project)).toMatchObject({ problem: words.TOO_MUCH_SHARED, notChecked: 0 });
    await expect(build(project)).rejects.toThrow(words.TOO_MUCH_SHARED);
  });
});
