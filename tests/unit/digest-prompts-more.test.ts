/** More on digests of the code in BMO's prompts (COD-13, Wave 22): what is closed, changed or built while a prompt is planned or away, that a preview, a run and a reply go by one prompt, which names of a digest or a summary need a cite, what a summary is asked for with, small context windows, and what a summary is kept as. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadDigests, digestItems, type DigestLook } from "../../src/assistant/digestPack.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import { planWithSearch, readForSplit } from "../../src/assistant/retrieval/forPrompt.js";
import { parseSelectors, planOptionsOf, planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { planSplit, type SplitPlan } from "../../src/assistant/turns.js";
import type { CodeSource } from "../../src/core/codeFiles.js";
import * as ops from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { DigestShelf } from "../../src/import/digests.js";
import { plainSummary, readAccepted, removeAccepted, summaryHash, writeAccepted, writeProposal } from "../../src/import/digestSummaries.js";
import { writeIntake } from "../../src/import/intake.js";
import * as words from "../../src/shared/digestWords.js";
import type { BmoConversation, BmoPreview, BmoRunResult } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { DEST, envOf, filler, windowOf } from "./bmoSearchFixture.js";
import { build, CODE, DAY, digestsDir, gitInit, recordFile, scan, write } from "./digestFixture.js";
import { ASK, block, checked, citable, digestOf, EXPLAIN, partsIn, place, placed, preview, S } from "./digestPromptFixture.js";
import { client, ok, type Client, type Res } from "./helpers.js";

afterEach(() => vi.restoreAllMocks());

const SUMMARY = { task: "digest-summary", element: "orders" };
/** A statement that names nothing, so that it stands without a source. */
const ANSWER = citedAnswer([{ text: "Nothing is wrong with it.", cites: [] }]);
/** A server whose LLM gives this answer. */
function start(project: Project) {
  const backend = fakeBackend({ explain: ANSWER, ask: ANSWER, "digest-summary": ANSWER });
  return { backend, c: client(project.root, { bmoBackend: backend }) };
}
const fresh = (project: Project): BmoEnv => envOf(new Project(project.root));
/** As in a clone: the digests are there, and this computer did not build them. */
const fromElsewhere = (project: Project): void => fs.rmSync(path.join(project.root, ".dp", "digests"), { recursive: true });
const accept = (project: Project, text: string): void => void writeAccepted(project.root, "orders", { text, by: "Ada", at: DAY, fingerprint: new DigestShelf(project).digest("orders").fingerprint! });

describe("while a prompt is planned", () => {
  /** Runs `change` once, while a search reads the code. */
  function whileSearched(env: BmoEnv, change: () => void): { mock: { calls: unknown[] } } {
    const code = env.view.code as Required<CodeSource>;
    const read = code.readMany.bind(code);
    const first = vi.fn(change);
    vi.spyOn(code, "readMany").mockImplementation((...args) => {
      if (!first.mock.calls.length) first();
      return read(...args);
    });
    return first;
  }

  it.each([
    ["dP looks at the digests", "What does an order need?", /^4 /],
    ["the code is searched, which finds some", "What does an order need?", /^4 /],
    ["the code is searched for words that are in no file", "What about zebraquux wombatory?", /^0 /],
  ])("a path that is closed while %s: no digest that names it goes in", async (when, text, finds) => {
    const project = await placed();
    const env = envOf(project);
    const body = { ...ASK, text };
    const before = await preview(env, body);
    expect(block(before)).toContain("`tools`");
    expect(`${before.search!.pieces} pieces`).toMatch(finds);
    const close = vi.fn(() => void writeIntake(project.root, { mustNotOpen: ["tools/**"] }));
    const looking = when.startsWith("dP looks");
    if (!looking) whileSearched(env, close);
    // The rights are asked for again after the look, and nothing waits between that and what is planned next.
    const plan = await planWithSearch(env, parseSelectors(body), planOptionsOf(S), { again: () => void (looking && !close.mock.calls.length && close()), save: true });
    expect(close).toHaveBeenCalledTimes(1);
    const pv = previewOf(plan, S, DEST);
    expect(pv.user).not.toContain("tools");
    expect(block(pv)).toBe("");
  });

  it("a file that is closed while the code is searched for what had no room: neither its code nor a digest that names it goes in", async () => {
    const files = { ...CODE, "src/api/orders/long.ts": filler("order", 400), "src/api/orders/zebra.ts": "export function quokkaRate() {}\n" };
    const project = await placed({ files });
    const env = envOf(project);
    const named = /zebra|quokka/;
    const before = await preview(env, EXPLAIN);
    expect(before.files.map((f) => f.path)).toContain("src/api/orders/zebra.ts");
    expect(digestOf(before, "orders")).toMatch(named);
    const closed = whileSearched(env, () => void writeIntake(project.root, { mustNotOpen: ["**/zebra.ts"] }));
    const pv = await preview(env, EXPLAIN);
    expect(closed.mock.calls.length).toBe(1);
    // That it was not opened is said by its path, as of any file that is closed.
    expect([pv.user.includes("quokkaRate"), named.test(block(pv))]).toEqual([false, false]);
    expect(pv.files.map((f) => f.path)).toContain("src/api/orders/long.ts");
    expect(pv.files.map((f) => f.path)).not.toContain("src/api/orders/zebra.ts");
  });

  it("the run gets the prompt of the preview on a server that has read nothing yet, however slowly it reads the files of many parts", async () => {
    const many = Array.from({ length: 25 }, (_, i) => `n${i}`);
    const project = place({ files: { ...CODE, ...Object.fromEntries(many.map((id) => [`src/${id}/a.ts`, `export const ${id} = 1;\n`])) } });
    project.edit((ws, sc) => {
      for (const id of many) {
        ops.createElement(ws, { kind: "container", id, name: `Part ${id}`, parentId: "shop" });
        ops.updateElement(ws, sc, id, { codePaths: [`src/${id}`] });
        ops.createRelationship(ws, { sourceId: "orders", destinationId: id, description: "Asks" });
      }
    });
    await build(project);
    // Each look at the clock is an hour after the last one: any time limit is over with the first file.
    let hours = 0;
    vi.spyOn(performance, "now").mockImplementation(() => 3_600_000 * hours++);
    for (const body of [EXPLAIN, { ...ASK, diagram: "containers-shop" }]) {
      const { c, backend } = start(new Project(project.root));
      const pv = (await ok(c.post("/api/bmo/preview", body))) as BmoPreview;
      expect(partsIn(pv).length).toBeGreaterThan(10);
      for (const id of partsIn(pv)) expect(digestOf(pv, id).split("\n")[0], id).toMatch(/, up to date$/);
      expect(block(pv)).not.toContain(words.PROMPT_STATE["not-checked"]);
      const run = await c.post("/api/bmo/run", { ...body, hash: pv.hash });
      expect(run.status, run.text).toBe(200);
      expect(backend.calls.map((x) => x.user)).toEqual([pv.user]);
    }
  });
});

describe("a name that a prompt has from a digest or a summary alone", () => {
  /** How many of these statements, which have no source, are held back. */
  const held = async (env: BmoEnv, body: object, texts: readonly string[]): Promise<number[]> =>
    Promise.all(texts.map(async (text) => (await checked(env, body, citedAnswer([{ text, cites: [] }]))).heldBack.length));

  it("a part or a file that an accepted summary names in its sentence, by name, ID, path or the name of the file, needs a cite", async () => {
    const project = place();
    project.edit((ws) => ops.createElement(ws, { kind: "container", id: "vault-seven", name: "Night Ledger", parentId: "shop" }));
    await build(project);
    const texts = ["The Night Ledger is written last.", "All of it goes to vault-seven.", "Nobody starts tools/loose.ts by hand.", "Nobody starts loose.ts by hand."];
    const before = (await preview(envOf(project), EXPLAIN)).user;
    for (const name of ["Night Ledger", "vault-seven", "loose.ts"]) expect(before).not.toContain(name);
    expect(await held(envOf(project), EXPLAIN, texts)).toEqual([0, 0, 0, 0]);
    accept(project, "Each night it starts tools/loose.ts, which fills the Night Ledger (vault-seven).");
    expect(await held(envOf(project), EXPLAIN, texts)).toEqual([1, 1, 1, 1]);
    // What names nothing goes on standing without one.
    expect(await held(envOf(project), EXPLAIN, ["Nobody starts it by hand."])).toEqual([0]);
  });

  it("a file by its name alone, as people write it", async () => {
    const env = envOf(await placed());
    const pv = await preview(env, EXPLAIN);
    expect(pv.files.map((f) => f.path)).not.toContain("src/api/billing/charge.ts");
    expect(digestOf(pv, "billing")).toContain("`src/api/billing/charge.ts`");
    expect(await held(env, EXPLAIN, ["The card is charged in charge.ts.", "The card is charged in charger.ts."])).toEqual([1, 0]);
  });

  it("a file and a part that only the long form of a digest has, in the prompt for its summary", async () => {
    const parts = Array.from({ length: 12 }, (_, i) => `ledger-${i}`);
    const long = "// a line that says nothing of the page at all\n".repeat(200);
    const files = {
      ...CODE,
      ...Object.fromEntries(parts.map((id) => [`src/${id}/a.ts`, "export const a = 1;\n"])),
      ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/web/page${i}.ts`, `export function draw${i}() {}\n${long}`])),
      ...Object.fromEntries(parts.map((id) => [`src/web/zz/use-${id}.ts`, `${long}import { a } from "../../${id}/a.js";\nexport const x = a;\n`])),
    };
    const project = place({ files });
    project.edit((ws, sc) => {
      for (const id of parts) {
        ops.createElement(ws, { kind: "container", id, name: `Book ${id}`, parentId: "shop" });
        ops.updateElement(ws, sc, id, { codePaths: [`src/${id}`] });
      }
    });
    await build(project);
    const env = envOf(project);
    const body = { ...SUMMARY, element: "web" };
    const { subject, code, digests } = blocks((await preview(env, body)).user) as Record<"subject" | "code" | "digests", string>;
    const [inShort, atLength] = digests.split("### The same at length") as [string, string];
    const rest = subject + code + inShort;
    const only = (names: Iterable<string>): string[] => [...new Set(names)].filter((n) => !rest.includes(n));
    const [file] = only([...atLength.matchAll(/`src\/web\/(page\d+\.ts)`/g)].map((m) => m[1]!));
    const [part] = only([...atLength.matchAll(/`(Book ledger-\d+)`/g)].map((m) => m[1]!));
    expect([file, part]).toEqual([expect.any(String), expect.any(String)]);
    expect(await held(env, body, [`The pages are drawn in ${file}.`, `It leans on ${part} for its sums.`])).toEqual([1, 1]);
  });

  it("what is imported and belongs to no part is told as code: its line can be cited for what was read, and not for what the model says of it", async () => {
    const env = envOf(await placed({ files: { ...CODE, "src/web/app.ts": 'import { looseTool } from "../../tools/loose.js";\nlooseTool();\n' } }));
    const body = { ...EXPLAIN, element: "web" };
    const read = "imports `tools/loose.ts` in 1 file";
    const line = digestOf(await preview(env, body), "web")
      .split("\n")
      .find((l) => l.includes("no part of the model"))!;
    expect(line).toMatch(new RegExp(`^- digest:web:\\d+ \\| ${read}, which belongs to no part of the model$`));
    const [ref] = citable(line);
    const cited = async (quote: string): Promise<number> => (await checked(env, body, citedAnswer([{ text: "It starts loose.ts.", cites: [{ kind: "fact", ref: ref!, quote }] }]))).shown.length;
    expect([await cited(read), await cited("belongs to no part of the model")]).toEqual([1, 0]);
    expect(await held(env, body, ["It starts loose.ts."])).toEqual([1]);
  });
});

describe("where a digest comes from", () => {
  it("one that was not built on this computer is said to be so whatever else is said of it", async () => {
    const project = await placed();
    fromElsewhere(project);
    const title = async (): Promise<string> => digestOf(await preview(fresh(project), EXPLAIN), "orders").split("\n")[0]!;
    const start = "### The digest of the component `The orders` (`orders`), ";
    expect(await title()).toBe(`${start}not built on this computer`);
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    expect(await title()).toBe(`${start}out of date, not built on this computer`);
    expect(block(await preview(fresh(project), ASK))).toContain("### From the map of the code, partly out of date, partly not built on this computer\n");
    // One that dp could not check.
    const look: DigestLook = { own: ["orders"], near: [], map: false };
    const read = (await loadDigests(fresh(project), look))!;
    const unchecked = { ...read, parts: new Map([["orders", { ...read.parts.get("orders")!, state: "not-checked" as const }]]) };
    expect(digestItems(unchecked, look, null, false)!.items[0]!.text.split("\n")[0]).toBe(`${start}not checked, not built on this computer`);
  });

  it("no summary is asked for from lists that came with a clone: only once this computer built the digest, and all of it", async () => {
    const project = await placed();
    fromElsewhere(project);
    const { c, backend } = start(project);
    const ask = (element: string): Promise<Res> => c.post("/api/bmo/preview", { ...SUMMARY, element });
    const refused = async (element: string): Promise<void> => {
      const r = await ask(element);
      expect([r.status, r.json().detail], element).toEqual([422, words.notToSummarise(`The ${element}`, "not-here")]);
    };
    await refused("orders");
    expect((await c.post("/api/bmo/run", { ...SUMMARY, hash: "x" })).status).toBe(422);
    expect(backend.calls).toEqual([]);
    await ok(c.post("/api/digests/build", { ids: ["orders"] }));
    expect(partsIn(await ok(ask("orders")))).toEqual(["orders"]);
    // The digest of the container is of the parts inside too.
    await refused("api");
    await ok(c.post("/api/digests/build", {}));
    expect(partsIn(await ok(ask("api")))[0]).toBe("api");
  });

  it("the code beside it, for a summary, is of the files that the digest was made from and of no other", async () => {
    const project = place({ files: { ...CODE, "src/api/orders/made.ts": "export const zebraKey = 1;\n" } });
    gitInit(project.root, ".dp/\nsrc/api/orders/made.ts\n");
    await build(project);
    const env = envOf(project);
    // It is code of the part, and a prompt that explains it shows it.
    expect((await preview(env, EXPLAIN)).files.map((f) => f.path)).toContain("src/api/orders/made.ts");
    const filesOf = (id: string): string[] => (JSON.parse(fs.readFileSync(recordFile(project.root, id), "utf-8")) as { files: [string][] }).files.map(([file]) => file);
    for (const [element, from] of [
      ["orders", ["orders"]],
      ["api", ["api", "orders", "billing", "kit"]],
    ] as const) {
      const pv = await preview(env, { ...SUMMARY, element });
      expect(pv.user, element).not.toMatch(/made\.ts|zebraKey|testPlaceOrder/);
      const sent = pv.files.map((f) => f.path);
      expect(sent, element).toContain("src/api/orders/place.ts");
      const made = from.flatMap(filesOf);
      expect(
        sent.filter((f) => !made.includes(f)),
        element,
      ).toEqual([]);
    }
  });

  it("a fact that somebody wrote into the stored scan with the ID of a line of a digest: no prompt that explains, asks or reviews has it, or its ID", async () => {
    const project = place();
    scan(project);
    const file = path.join(project.root, "architecture", "import", "evidence.json");
    const evidence = JSON.parse(fs.readFileSync(file, "utf-8")) as { facts: { id: string; kind: string; path: string; detail?: string }[] };
    const real = evidence.facts.find((f) => f.path === "src/api/orders/place.ts")!;
    const folder = evidence.facts.find((f) => f.kind === "component-dir")!;
    evidence.facts.push(
      // The first is the ID of a line that the digest has.
      // The others with white space, which a cite is read without.
      ...["digest:orders:1", "digest:orders:planted", "digest:", " digest:orders:1", "\tdigest:orders:planted", "\n digest:orders:2 ", "\u00a0digest:"].map((id) => ({
        ...real,
        id,
        detail: "PLANTED",
      })),
      // Of a folder the digest of the part tells, as a line of the scan with no ID.
      { ...folder, id: "digest:api:planted" },
      { ...real, id: "source-file:ours", detail: "OURS" },
    );
    fs.writeFileSync(file, JSON.stringify(evidence));
    const bodies = [
      EXPLAIN,
      { ...EXPLAIN, element: "api" },
      { task: "explain", relationship: "orders--billing", lens: "architect" },
      { task: "explain", diagram: "components-api", lens: "architect" },
      ASK,
      { ...ASK, refs: ["orders", "billing"] },
      { ...ASK, diagram: "components-api" },
      { task: "challenge", diagram: "components-api" },
      { task: "antipattern-review", element: "orders", entries: ["list:loop"] },
      { task: "propose-ratings", element: "orders" },
      { task: "propose-key-code", element: "orders" },
    ];
    for (const when of ["without digests", "with them"]) {
      if (when === "with them") await build(project);
      const all = await Promise.all(bodies.map((b) => preview(fresh(project), b)));
      for (const [n, pv] of all.entries()) expect(JSON.stringify(pv), `${when}: ${JSON.stringify(bodies[n])}`).not.toMatch(/PLANTED|digest:\w+:planted/);
      // The scan itself was read.
      expect(blocks(all[0]!.user).facts).toContain("OURS");
    }
  });
});

describe("in a small context window", () => {
  const tooLarge = (env: BmoEnv, sel: Selectors, tokens: number, digests: Awaited<ReturnType<typeof loadDigests>>): boolean =>
    previewOf(planTask(env, sel, { ...planOptionsOf(windowOf(tokens)), digests }), windowOf(tokens), DEST).tooLarge !== null;
  /** The smallest window that a request fits into without digests. */
  function smallest(env: BmoEnv, sel: Selectors): number {
    for (let tokens = 2_000; tokens < 16_000; tokens += 50) if (!tooLarge(env, sel, tokens, null)) return tokens;
    throw new Error("it fits into none");
  }

  it.each([
    ["an explained object", EXPLAIN],
    ["a question about one", { ...ASK, refs: ["orders"] }],
    ["a question that names nothing", ASK],
  ])("%s goes without digests where it fits only so", async (_, body) => {
    const project = place();
    const sel = parseSelectors({ ...body });
    const tokens = smallest(envOf(project), sel);
    const before = await preview(envOf(project), body, windowOf(tokens));
    expect(before.tooLarge).toBeNull();
    await build(project);
    const env = envOf(project);
    const look: DigestLook = { own: ["orders"], near: ["api"], map: true };
    expect(tooLarge(env, sel, tokens, await loadDigests(env, look))).toBe(true);
    expect(await preview(env, body, windowOf(tokens))).toEqual(before);
    // With more room it has them.
    expect(block(await preview(env, body, windowOf(16_000)))).not.toBe("");
  });

  it("one that a person asked for by its key stays: they are told that the prompt is too large, and a split goes on without it", async () => {
    const project = place();
    const body = { ...ASK, refs: ["orders"], include: ["digest:web"] };
    const tokens = smallest(envOf(project), parseSelectors({ ...ASK, refs: ["orders"] }));
    await build(project);
    const pv = await preview(envOf(project), body, windowOf(tokens));
    expect(pv.tooLarge).toMatch(/^The prompt is about /);
    expect(partsIn(pv)).toContain("web");
    // Of two objects, in the smallest window that a split without digests fits into.
    const env = envOf(project);
    const sel = parseSelectors({ ...body, refs: ["orders", "billing"] });
    const bare = parseSelectors({ ...ASK, refs: ["orders", "billing"] });
    const { digests } = await readForSplit(env, sel, planOptionsOf(S), {});
    const said = (s: Selectors, at: number, d: typeof digests | null): SplitPlan | string => {
      try {
        return planSplit(env, s, { ...planOptionsOf(windowOf(at)), digests: d });
      } catch (e) {
        return (e as Error).message;
      }
    };
    const splits: number[] = [];
    for (let at = 3_000; at <= 8_000; at += 250) {
      const got = said(sel, at, digests);
      expect(String(got), `${at}`).not.toMatch(/is not something this question reads/);
      if (typeof said(bare, at, null) === "string") continue;
      expect(typeof got, `${at}`).toBe("object");
      splits.push(at);
    }
    expect(splits.length).toBeGreaterThan(0);
    // dp keeps such a split, and each of its parts fits.
    const { c } = start(project);
    fs.writeFileSync(path.join(project.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": splits[0] } }));
    const r = await c.post("/api/bmo/conversations", { ...body, refs: ["orders", "billing"] });
    expect(r.status, r.text).toBe(201);
    const { id, turns } = r.json() as BmoConversation;
    for (const t of turns.filter((x) => x.kind === "part")) expect(((await ok(c.post("/api/bmo/preview", { conversation: id, turn: t.n }))) as BmoPreview).tooLarge, `part ${t.n}`).toBeNull();
  });

  it("a summary is of its digest, so it is refused in words where that does not fit", async () => {
    const project = await placed();
    const { c, backend } = start(project);
    const settings = path.join(project.root, ".dp", "bmo.json");
    const at = (tokens: number): void => fs.writeFileSync(settings, JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": tokens } }));
    at(3_000);
    const pv = (await ok(c.post("/api/bmo/preview", SUMMARY))) as BmoPreview;
    expect(pv.tooLarge).toMatch(/^The prompt is about [\d,]+ tokens, and at most [\d,]+ fit\./);
    expect(pv.template).toBe("digest-summary@1");
    const r = await c.post("/api/bmo/run", { ...SUMMARY, hash: pv.hash });
    expect([r.status, r.json().detail]).toEqual([413, pv.tooLarge]);
    expect(backend.calls).toEqual([]);
    at(16_000);
    expect(((await ok(c.post("/api/bmo/preview", SUMMARY))) as BmoPreview).tooLarge).toBeNull();
  });

  it("a question that cannot be split with them is split without them", async () => {
    const files = { ...CODE, "src/api/orders/long.ts": filler("order", 100), "src/api/billing/long.ts": filler("bill", 100), "src/web/long.ts": filler("web", 100) };
    const env = envOf(await placed({ files }));
    const sel = parseSelectors({ ...ASK, refs: ["orders", "billing", "web"] });
    const read = await readForSplit(env, sel, planOptionsOf(S), {});
    expect(read.digests!.parts.size).toBeGreaterThan(2);
    const split = (tokens: number, digests: typeof read.digests): SplitPlan => planSplit(env, sel, { ...planOptionsOf(windowOf(tokens)), digests });
    let tokens = 3_000;
    const plain = (): SplitPlan | null => {
      try {
        return split(tokens, null);
      } catch {
        return null;
      }
    };
    let without = plain();
    while (!without && tokens < 16_000) {
      tokens += 50;
      without = plain();
    }
    // A part that has no room for them.
    const parts = without!.parts.map((p) => p.selectors);
    expect(parts.some((p) => tooLarge(env, p, tokens, read.digests!))).toBe(true);
    expect(split(tokens, read.digests)).toEqual(without);
    const s = windowOf(tokens);
    // Nor does a digest that was asked for with the whole question keep a part from being sent.
    for (const p of [...parts, ...parts.map((x) => ({ ...x, include: ["digest:web"] }))]) expect(previewOf(await planWithSearch(env, p, planOptionsOf(s)), s, DEST).tooLarge).toBeNull();
    // With room for them the parts are planned with them.
    expect(split(8_192, read.digests)).not.toEqual(split(8_192, null));
  });
});

describe("a question in turns", () => {
  it("the first part is planned with the map and sent with it, and no other part has it", async () => {
    const project = place();
    // Boxes with more words than one prompt holds.
    project.edit((ws) => {
      for (let i = 0; i < 40; i++) ops.createElement(ws, { kind: "softwareSystem", id: `office-${i}`, name: `Office ${i}`, description: `It keeps the papers of office ${i}. `.repeat(20) });
    });
    await build(project);
    const { c, backend } = start(project);
    fs.writeFileSync(path.join(project.root, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 8_192 } }));
    const r = await c.post("/api/bmo/conversations", { ...ASK, diagram: "landscape" });
    expect(r.status, r.text).toBe(201);
    const { id, turns } = r.json() as BmoConversation;
    const parts = turns.filter((t) => t.kind === "part");
    expect(parts.length).toBeGreaterThan(1);
    for (const t of parts) {
      const pv = (await ok(c.post("/api/bmo/preview", { conversation: id, turn: t.n }))) as BmoPreview;
      expect(block(pv).includes("### From the map of the code"), `part ${t.n}`).toBe(t.n === 1);
      // The planned part is measured with the widest numbers it can have, which is one character more here.
      expect(t.estTokens! - pv.estTokens, `part ${t.n}`).toBeGreaterThanOrEqual(0);
      expect(t.estTokens! - pv.estTokens, `part ${t.n}`).toBeLessThanOrEqual(1);
      await ok(c.post("/api/bmo/run", { conversation: id, turn: t.n, hash: pv.hash }));
      expect(backend.calls.at(-1)!.user).toBe(pv.user);
    }
  });
});

describe("a prompt for a person's own agent, answered later", () => {
  async function written(project: Project, body: object): Promise<{ c: Client; pv: BmoPreview; reply: () => Promise<Res> }> {
    const { c } = start(project);
    const pv = (await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }))) as BmoPreview;
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    fs.writeFileSync(path.join(bmoHandoffDir(project.root), "result.json"), ANSWER);
    return { c, pv, reply: () => c.post("/api/bmo/handoff/result", body) };
  }
  const read = async (r: Promise<Res>): Promise<number> => ((await ok(r)) as BmoRunResult & { output: "text" }).answer.shown.length;

  it("with the map: the reply is read when the code has changed since, and the map with it", async () => {
    const project = await placed();
    const { c, pv, reply } = await written(project, ASK);
    expect(block(pv)).toContain("From the map of the code\n");
    write(project.root, { "src/web/more.ts": "export function more() {}\n", "newer/a.ts": "export const a = 1;\n" });
    const now = block((await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }))) as BmoPreview);
    expect(now).toContain("From the map of the code, partly out of date\n");
    expect(now).toContain("`newer`");
    expect(await read(reply())).toBe(1);
    // Built again it is another map, and the prompt that is away is the same one.
    await build(new Project(project.root));
    expect(await read(reply())).toBe(1);
  });

  it("with the map: a path that was closed since makes the reply one to another prompt", async () => {
    const project = await placed();
    const { pv, reply } = await written(project, ASK);
    expect(block(pv)).toContain("`tools`");
    expect(pv.files.map((f) => f.path)).not.toContain("tools/loose.ts");
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    const r = await reply();
    expect([r.status, r.json().stale]).toEqual([409, true]);
    expect(r.text).not.toContain("tools");
    // It is the map alone that this is about: with no digests the same is no reason.
    const other = place();
    const plain = await written(other, ASK);
    writeIntake(other.root, { mustNotOpen: ["tools/**"] });
    expect(await read(plain.reply())).toBe(1);
  });

  it.each([
    ["an explained object", EXPLAIN],
    ["a question", ASK],
  ])("%s, asked before there was a digest: the reply is read when some were built since", async (_, body) => {
    const project = place();
    const { c, pv, reply } = await written(project, body);
    await build(new Project(project.root));
    const now = (await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }))) as BmoPreview;
    expect([block(pv), block(now) === ""]).toEqual(["", false]);
    expect(await read(reply())).toBe(1);
  });

  const [OLD, NEW] = ["It takes an order and asks for the money.", "It writes down what somebody bought."];
  it.each<[string, string | null, string | null]>([
    ["accepted, the first one", null, NEW],
    ["accepted in place of another", OLD, NEW],
    ["discarded", OLD, null],
  ])("a summary that is %s after the prompt was written: its reply is read, and the next prompt goes by what there is now", async (_, had, has) => {
    const project = await placed();
    if (had !== null) accept(project, had);
    const { c, pv, reply } = await written(project, EXPLAIN);
    const says = (p: BmoPreview): boolean[] => [OLD, NEW].map((t) => block(p).includes(t));
    expect(says(pv)).toEqual([had === OLD, false]);
    if (has !== null) accept(project, has);
    else removeAccepted(digestsDir(project.root), "orders");
    expect(says((await ok(c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }))) as BmoPreview)).toEqual([false, has === NEW]);
    expect(await read(reply())).toBe(1);
  });

  it("a summary that names a path which was closed after the prompt was written makes the reply one to another prompt, and nothing says the path", async () => {
    const project = await placed();
    accept(project, "Each night it starts tools/loose.ts.");
    const { pv, reply } = await written(project, EXPLAIN);
    expect(block(pv)).toContain("tools/loose.ts");
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    const r = await reply();
    expect([r.status, r.json().stale]).toEqual([409, true]);
    expect(r.text).not.toContain("tools");
  });
});

describe("a summary as it is kept", () => {
  it("what a person decides about is one of the two: the same words of the same person and day are another thing proposed than accepted", async () => {
    const same = { text: "It takes an order.", by: "Ada", at: DAY, fingerprint: "a".repeat(64) };
    expect(summaryHash("proposed", same)).toBe(summaryHash("proposed", { ...same }));
    expect(summaryHash("proposed", same)).not.toBe(summaryHash("accepted", same));
    // Of a proposal it is also in place of which accepted one, if any.
    const other = { ...same, text: "It takes two." };
    expect(new Set([summaryHash("proposed", same), summaryHash("proposed", same, same), summaryHash("proposed", same, other)]).size).toBe(3);
  });

  it("what came out of it once stays as it is, so what was accepted is read back: marks that come together when what is between them goes, and half a character", async () => {
    const texts: [string, string][] = [
      ["It takes *```*an order.", "It takes an order."],
      ["It takes `**``an order.", "It takes an order."],
      ["It takes *`****`*an order.", "It takes *``*an order."],
      ["It takes \ud83dan order.", "It takes \ufffdan order."],
      ["It takes an order.\udc69", "It takes an order.\ufffd"],
      ["It takes \udb40\u200b\udc41an order.", "It takes \ufffd\ufffdan order."],
    ];
    const project = await placed();
    const fingerprint = new DigestShelf(project).digest("orders").fingerprint!;
    /** Accepts it, and gives what the file then says, which is what was accepted. */
    const back = (text: string, by: string) => {
      const kept = writeAccepted(project.root, "orders", { text, by, at: DAY, fingerprint });
      expect(readAccepted(digestsDir(project.root), "orders"), JSON.stringify([text, by])).toEqual(kept);
      return kept;
    };
    for (const [from, to] of texts) {
      expect(plainSummary(from)).toBe(to);
      expect(plainSummary(to)).toBe(to);
      expect(back(to, "Ada").text).toBe(to);
      // And by a person whose name has the same in it.
      expect(back("It takes an order.", from), from).toMatchObject({ text: "It takes an order.", by: to });
    }
    // A long name is cut, which can go through a character.
    for (let n = 0; n < 200; n++) back("It takes an order.", `${"a".repeat(n)}\u{1f469}`);
  });

  it("characters that nobody sees are dropped, and those that some scripts and emoji need stay", async () => {
    const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const unseen = [0xad, 0x34f, 0x180e, 0x200b, ...range(0x2060, 0x206f), ...range(0xfe00, 0xfe0d), 0xfeff, ...range(0xfff9, 0xfffb), ...range(0xe0000, 0xe0fff)];
    const hex = (code: number): string => `U+${code.toString(16)}`;
    expect(unseen.filter((code) => plainSummary(`It takes${String.fromCodePoint(code)} an order.`) !== "It takes an order.").map(hex)).toEqual([]);
    const needed = ["\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "\u{1f469}\u200d\u{1f4bb}", "\u2764\ufe0f", "\u2764\ufe0e"];
    for (const text of needed) expect(plainSummary(`It says ${text}.`)).toBe(`It says ${text}.`);

    // Nor does one stand in a file of the project, whoever wrote it there, or in what is proposed.
    const project = await placed();
    const fingerprint = new DigestShelf(project).digest("orders").fingerprint!;
    const kept = { by: "Ada", at: DAY, fingerprint, backend: null, model: null };
    for (const code of [0xad, 0x34f, 0x200b, 0x2063, 0xfe00, 0xfeff, 0xfffa, 0xe0041]) {
      const text = `It takes${String.fromCodePoint(code)} an order.`;
      expect(() => accept(project, text), hex(code)).toThrow(words.SUMMARY_NOT_PLAIN);
      expect(() => writeProposal(project.root, "orders", { ...kept, text }), hex(code)).toThrow(words.SUMMARY_NOT_PLAIN);
    }
    accept(project, `It says ${needed.join(" ")}.`);
    expect(readAccepted(digestsDir(project.root), "orders")!.text).toBe(`It says ${needed.join(" ")}.`);
  });
});
