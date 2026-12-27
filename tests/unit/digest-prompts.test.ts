/** Digests of the code in BMO's prompts (COD-13, Wave 22): which prompts have them, of which parts and in which order, which lines can be cited, that every other prompt and every person with a "Cannot see" list gets the prompt there is with no digest on disk, and that a run, a reply and `dp context` go by the digests as they are read. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Every look at the digests, and every map that is made: what a test does in `during` happens while one of them waits. */
const looks = vi.hoisted(() => ({ states: 0, maps: 0, during: null as (() => void) | null }));
vi.mock("../../src/import/digests.js", async (original) => {
  const real = await original<typeof import("../../src/import/digests.js")>();
  return {
    ...real,
    digestStates: async (...a: Parameters<typeof real.digestStates>) => {
      looks.states++;
      const out = await real.digestStates(...a);
      const { during } = looks;
      looks.during = null;
      during?.();
      return out;
    },
    mapText: (...a: Parameters<typeof real.mapText>) => {
      looks.maps++;
      return real.mapText(...a);
    },
  };
});

import type { ResolvedTarget } from "../../src/assistant/commands.js";
import { contextOf, digestsForContext } from "../../src/assistant/contextText.js";
import { DIGEST_REF } from "../../src/assistant/contextPack.js";
import { digestItems, loadDigests, NEAR_MAX, type DigestLook } from "../../src/assistant/digestPack.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir, readDigests } from "../../src/assistant/handoffBackend.js";
import { DIGESTS_RULE } from "../../src/assistant/prompts.js";
import { planWithSearch, readForSplit } from "../../src/assistant/retrieval/forPrompt.js";
import { digestLookOf, parseSelectors, partsBeside, planOptionsOf, planTask, previewOf, type BmoEnv, type PartSelector } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { envSeenBy } from "../../src/assistant/sight.js";
import { preview as make, TASK_IDS } from "../../src/assistant/tasks.js";
import * as ops from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { withMark } from "../../src/import/digestFacts.js";
import { DigestShelf } from "../../src/import/digests.js";
import { writeAccepted, writeProposal } from "../../src/import/digestSummaries.js";
import { writeIntake } from "../../src/import/intake.js";
import * as words from "../../src/shared/digestWords.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import type { BmoPreview } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { DEST, envOf, windowOf } from "./bmoSearchFixture.js";
import { build, CODE, DAY, digestsDir, gitInit, recordFile, scan, SECRET, shop, write, type Setup } from "./digestFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { ruleOf } from "./visibleFixture.js";

beforeEach(() => {
  looks.states = 0;
  looks.maps = 0;
  looks.during = null;
});

const LINES: [string, string][] = [
  ["web", "orders"],
  ["orders", "kit"],
  ["orders", "billing"],
  ["orders", "billing"],
];
/** The shop with lines between its parts, which one of them, and a tag that a role may not see. */
function place(o: Setup = {}): Project {
  const project = shop(o);
  project.edit((ws, sc) => {
    LINES.forEach(([sourceId, destinationId], n) => ops.createRelationship(ws, { sourceId, destinationId, description: `Line ${n}` }));
    sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
    ops.updateElement(ws, sc, "kit", { tags: { Access: "Secret" } });
  });
  return project;
}
async function placed(o: Setup = {}): Promise<Project> {
  const project = place(o);
  await build(project);
  return project;
}

const EXPLAIN = { task: "explain", element: "orders", lens: "architect" };
const ASK = { task: "ask", text: "What does an order need?", lens: "architect" };
const S = defaultSettings();
/** What the preview of a request says, planned as the routes plan it. */
async function preview(env: BmoEnv, body: object, settings = S): Promise<BmoPreview> {
  return previewOf(await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(settings)), settings, DEST);
}
const block = (pv: BmoPreview): string => blocks(pv.user).digests ?? "";
/** The IDs of the parts whose digests a prompt has, in order. */
const partsIn = (pv: BmoPreview): string[] => [...block(pv).matchAll(/^### The digest of the .*\(`([^`]+)`\), /gm)].map((m) => m[1]!);
/** One digest of a prompt: its title and its lines. */
const digestOf = (pv: BmoPreview, id: string): string =>
  block(pv)
    .split(/^(?=### )/m)
    .find((s) => s.startsWith("### The digest") && s.includes(`(\`${id}\`), `)) ?? "";
/** The digests a prompt left out, as it names them. */
const leftOf = (pv: BmoPreview): BmoPreview["pack"]["leftOut"] => pv.pack.leftOut.filter((l) => /digest|map of the code/.test(l.what));
const citable = (text: string): string[] => text.split("\n").flatMap((l) => /^- (digest:\S+) \| /.exec(l)?.[1] ?? []);

describe("which prompts have digests", () => {
  const NONE: object[] = [
    { task: "challenge", diagram: "containers-shop" },
    { task: "explain", relationship: "web--orders", lens: "architect" },
    { task: "explain", diagram: "containers-shop", lens: "architect" },
    { task: "propose-key-code", element: "orders" },
    { task: "resolve-imports", element: "orders" },
    { task: "antipattern-review", element: "api", entries: ["list:loop"] },
    { task: "propose-ratings", element: "api" },
    { task: "suggest-labels" },
    { task: "import-level", level: "c2" },
    { task: "help", text: "How do I make a draft?" },
    // A lens that does not show code shows nothing of it.
    { task: "explain", element: "orders", lens: "business" },
    { task: "ask", text: "What does an order need?", lens: "business", refs: ["orders"] },
  ];

  it.each(NONE)("none, and not a byte is another: %o", async (body) => {
    const project = place();
    scan(project);
    const before = await tried(() => preview(envOf(project), body));
    await build(project);
    const after = await tried(() => preview(envOf(new Project(project.root)), body));
    expect(after).toEqual(before);
    expect(typeof after === "string" ? after : after.user.length).toBeTruthy();
  });

  it("an explained object and a question have them, in a template of their own that says what they are; with none on disk both are as they were", async () => {
    const project = place();
    const before = [await preview(envOf(project), EXPLAIN), await preview(envOf(project), ASK), await preview(envOf(project), { ...ASK, refs: ["orders"] })];
    expect(before.map((p) => p.template)).toEqual(["explain-object@6", "ask@6", "ask@6"]);
    for (const p of before) expect(JSON.stringify(p)).not.toMatch(/digests?\b/i);

    await build(project);
    const env = envOf(new Project(project.root));
    const after = [await preview(env, EXPLAIN), await preview(env, ASK), await preview(env, { ...ASK, refs: ["orders"] })];
    expect(after.map((p) => p.template)).toEqual(["explain-object-digests@1", "ask-digests@1", "ask-digests@1"]);
    after.forEach((p, n) => {
      expect(p.system.split(DIGESTS_RULE)).toHaveLength(2);
      expect(p.system.replace(/\n(- )?The digests block holds[^\n]*/, "")).toBe(before[n]!.system);
      expect(p.pack.blocks.map((b) => b.name).filter((b) => b !== "digests")).toEqual(before[n]!.pack.blocks.map((b) => b.name));
      expect(p.hash).not.toBe(before[n]!.hash);
      const { digests: _, manifest: __, ...rest } = blocks(p.user);
      const { manifest: ___, ...was } = blocks(before[n]!.user);
      expect(rest).toEqual(was);
    });
    expect(TASK_IDS).toContain("digest-summary");
  });

  it("the turn that puts the answers of a split question together has none", async () => {
    const env = envOf(await placed());
    const sel = parseSelectors({ ...ASK, refs: ["orders", "web"] });
    expect(digestLookOf(env, sel)).not.toBeNull();
    expect(digestLookOf(env, { ...sel, combine: { parts: [] } } as never)).toBeNull();
  });

  it("the digests take their room from the code, and nothing else gets more or less", async () => {
    const project = await placed();
    const env = envOf(project);
    const digests = await loadDigests(env, { own: ["orders"], near: [], map: false });
    for (const sel of [parseSelectors({ ...EXPLAIN }), parseSelectors({ ...ASK, refs: ["orders"] })]) {
      const with_ = planTask(env, sel, { digests, contextWindow: 32_000 } as never).template.shares as Record<string, number>;
      const without = planTask(env, sel, { digests: null }).template.shares as Record<string, number>;
      expect(with_.digests).toBe(0.05);
      expect(with_.code! + with_.digests!).toBeCloseTo(without.code!);
    }
  });
});

describe("which digests", () => {
  it("the object's own first, then its container, then what its lines go to: most lines first, then the order of the model", async () => {
    const env = envOf(await placed());
    expect(partsIn(await preview(env, EXPLAIN))).toEqual(["orders", "api", "billing", "web", "kit"]);
    // A line that goes to a part inside a container counts for the container, for a subject that is one.
    expect(partsIn(await preview(env, { ...EXPLAIN, element: "web" }))).toEqual(["web", "api"]);
    expect(partsIn(await preview(env, { ...EXPLAIN, element: "shop" }))).toEqual(["web", "api"]);
    expect(partsIn(await preview(env, { ...ASK, refs: ["billing", "web"] }))).toEqual(["billing", "web", "api", "orders"]);
    expect(partsIn(await preview(env, { ...ASK, refs: ["web--orders"] }))).toEqual(["web", "orders"]);
  });

  it("the object's own is there also when all of its code is, and one with no digest is passed over without a word", async () => {
    const project = place();
    await build(project, { ids: ["orders"] });
    const pv = await preview(envOf(project), EXPLAIN);
    expect(partsIn(pv)).toEqual(["orders", "api"]);
    expect(pv.files.map((f) => f.path)).toContain("src/api/orders/place.ts");
    for (const id of ["billing", "web", "kit"]) expect(block(pv)).not.toContain(`(\`${id}\`)`);
    expect(JSON.stringify(pv.pack.leftOut)).not.toMatch(/digest/);
  });

  it("at most twelve parts beside it", async () => {
    const files = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`src/n${i}/a.ts`, `export const n${i} = ${i};\n`]));
    const project = shop({ files: { ...CODE, ...files } });
    project.edit((ws, sc) => {
      for (let i = 0; i < 16; i++) {
        ops.createElement(ws, { kind: "container", id: `n${i}`, name: `N ${i}`, parentId: "shop" });
        ops.updateElement(ws, sc, `n${i}`, { codePaths: [`src/n${i}`] });
        ops.createRelationship(ws, { sourceId: "web", destinationId: `n${i}`, description: "Uses it for" });
      }
    });
    await build(project);
    const env = envOf(project);
    const near = partsBeside(ops.buildIndex(project.workspace), ["web"]);
    expect(near).toHaveLength(16);
    expect(partsIn(await preview(env, { ...EXPLAIN, element: "web" }))).toEqual(["web", ...near.slice(0, NEAR_MAX)]);
    // More are read for a question that is split, and a part of it gets no more than any prompt.
    const body = { ...ASK, refs: ["web", "api"] };
    const read = await readForSplit(env, parseSelectors({ ...body }), planOptionsOf(S), {});
    expect(read.digests!.parts.size).toBeGreaterThan(1 + NEAR_MAX);
    const part: PartSelector = { by: "refs", ids: ["web"], others: ["api"], index: 1, of: 2 };
    const pv = previewOf(planTask(env, { ...parseSelectors({ ...body }), part }, { ...planOptionsOf(S), ...read }), S, DEST);
    expect(partsIn(pv)).toEqual(["web", "api", ...near.slice(0, NEAR_MAX - 1)]);
    // Only those are looked at.
    expect([...(await loadDigests(env, { own: ["web"], near, map: false }))!.parts.keys()]).toHaveLength(1 + NEAR_MAX);
  });

  it("a question that names nothing has the map and the boxes of the diagram; the map is made for no other", async () => {
    const env = envOf(await placed());
    const pv = await preview(env, { ...ASK, diagram: "components-api" });
    expect(block(pv)).toContain("### From the map of the code\n## Systems and containers");
    expect(partsIn(pv)).toEqual(["orders", "billing", "kit", "web"]);
    expect(looks.maps).toBe(1);
    expect(partsIn(await preview(env, ASK))).toEqual([]);
    expect(looks.maps).toBe(2);
    for (const body of [EXPLAIN, { ...ASK, refs: ["orders"] }, { ...ASK, refs: ["orders"], diagram: "components-api" }]) expect(block(await preview(env, body))).not.toContain("From the map");
    expect(looks.maps).toBe(2);
  });

  it("of what has no room each is left out whole and named, never cut in a line", async () => {
    const env = envOf(await placed());
    const pv = await preview(env, EXPLAIN, windowOf(8_192));
    const full = await preview(env, EXPLAIN);
    expect(partsIn(pv)[0]).toBe("orders");
    expect(partsIn(pv).length).toBeLessThan(partsIn(full).length);
    const left = leftOf(pv).map((l) => l.what);
    expect(left).toEqual(
      partsIn(full)
        .filter((id) => !partsIn(pv).includes(id))
        .map((id) => `the digest of ${id}`),
    );
    const whole = new Set(block(full).split("\n"));
    for (const line of block(pv).split("\n")) expect(whole.has(line) || /^- \(\d+ more lines? of this digest (is|are) not here\)$/.test(line), line).toBe(true);
  });

  it("with little room each digest is shorter, not one of them gone: whole lines, with the number they always have, and how many are not there", async () => {
    const look: DigestLook = { own: ["orders"], near: ["billing", "web"], map: false };
    const read = (await loadDigests(envOf(await placed()), look))!;
    const [small, full] = [100, null].map((room) => digestItems(read, look, room, false)!.items);
    expect(small!.map((i) => i.key)).toEqual(full!.map((i) => i.key));
    const [short, long] = [small![0]!, full![0]!];
    expect(Buffer.byteLength(short.text)).toBeLessThanOrEqual(400);
    expect(Buffer.byteLength(long.text)).toBeGreaterThan(400);
    const lines = short.text.split("\n");
    const gone = long.text.split("\n").filter((l) => !lines.includes(l));
    expect(lines.at(-1)).toBe(`- (${words.MORE_LINES(gone.length)})`);
    expect(long.text).not.toContain("not here");
    for (const l of lines.slice(0, -1)) expect(long.text.split("\n")).toContain(l);
    expect(long.cites!.filter((x) => lines.includes(x.line))).toEqual(short.cites);
    expect(short.cites!.length).toBeLessThan(long.cites!.length);
  });

  it("one that a person asks to have in whole by its key goes in first; a key of a digest that is not offered is refused", async () => {
    const env = envOf(await placed());
    const body = { ...ASK, refs: ["orders"] };
    const small = windowOf(8_192);
    const without = partsIn(await preview(env, body, small));
    expect(without).not.toContain("web");
    expect(partsIn(await preview(env, { ...body, include: ["digest:web"] }, small))).toContain("web");
    await expect(preview(env, { ...body, include: ["digest:nope"] })).rejects.toThrow();
    await expect(preview(envOf(place()), { ...body, include: ["digest:kit"] })).rejects.toThrow();
  });
});

describe("which lines can be cited", () => {
  const ref = (n: number): string => `${DIGEST_REF}orders:${n}`;
  const says = (r: string, quote?: string): string => citedAnswer([{ text: "The orders define `placeOrder`.", cites: [{ kind: "fact", ref: r, ...(quote === undefined ? {} : { quote }) }] }]);
  /** The answer to a prompt, checked as a run checks it. */
  async function checked(env: BmoEnv, body: object, raw: string) {
    const plan = await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(S));
    const out = plan.task.validate(raw, plan.context, plan.inputs, make(plan.task, plan.inputs, plan.context));
    if (!out.ok || out.output !== "text") throw new Error("not a text answer");
    return out.answer;
  }

  it("those of what dp read in the code: not a line of the scan or of the model, nor the title, the summary or the map", async () => {
    const project = place();
    project.edit((ws, sc) => ops.updateElement(ws, sc, "orders", { keyCode: [{ path: "src/api/orders/place.ts", name: "placeOrder" }] }));
    scan(project);
    await build(project);
    const env = envOf(project);
    const pv = await preview(env, EXPLAIN);
    const own = digestOf(pv, "orders");
    expect(own).toMatch(/^### The digest of the component `The orders` \(`orders`\), up to date\n/);
    expect(own).toMatch(/^- digest:orders:1 \| 2 code files \(TypeScript\); beside them 1 doc, 1 data file and 1 test or sample$/m);
    expect(own).toMatch(/^- code paths: /m);
    expect(own).toMatch(/^- key code `src\/api\/orders\/place\.ts` `placeOrder`/m);
    const named = own.split("\n").find((l) => l.includes("defines `placeOrder`"))!;
    expect(citable(named)).toHaveLength(1);
    // The part that an import goes to is what the model says: the line can be cited, and those words of it are no source.
    const used = own.split("\n").find((l) => l.includes("of the part `The billing`"))!;
    const at = citable(used)[0]!;
    expect((await checked(env, EXPLAIN, says(at, "imports code 1 time"))).counts.heldBack).toBe(0);
    expect((await checked(env, EXPLAIN, says(at, "of the part `The billing`"))).heldBack[0]?.cites[0]?.ok).toBe(false);
    // A container's own words of the parts inside come from the model.
    for (const l of digestOf(pv, "api").split("\n")) if (l.includes("has the part")) expect(citable(l)).toEqual([]);
    const asked = await preview(env, ASK);
    expect(block(asked)).toContain("From the map");
    expect(citable(block(asked))).toEqual([]);
  });

  it("a fact of the stored scan in a digest has no ID there, and one in the scan that has the ID of a line of a digest is in no prompt", async () => {
    const project = place();
    scan(project);
    const file = path.join(project.root, "architecture", "import", "evidence.json");
    const [stored, id] = [fs.readFileSync(file, "utf-8"), "source-file:src/api/orders/place.ts:place.ts"];
    expect(stored).toContain(JSON.stringify(id));
    fs.writeFileSync(file, stored.replaceAll(JSON.stringify(id), JSON.stringify(ref(2))));
    await build(project);
    const env = envOf(new Project(project.root));
    const pv = await preview(env, EXPLAIN);
    // Else its text would stand there under the ID of a line that dp read in the code itself.
    expect(blocks(pv.user).facts).toContain("source-file:");
    expect(blocks(pv.user).facts).not.toContain("digest:");
    expect(citable(digestOf(pv, "orders"))).not.toContain(ref(2));
    expect(digestOf(pv, "api")).toMatch(/^- `component-dir "src\/api" at src\/api/m);
    expect((await checked(env, EXPLAIN, says(ref(2)))).heldBack).toHaveLength(1);
    expect((await checked(env, EXPLAIN, says(ref(1)))).heldBack).toHaveLength(0);
  });

  it("only exactly the IDs that the prompt has: not one of a part beside it that was not sent, of a line that is not there, or of an ID as the digest's own file writes it", async () => {
    const env = envOf(await placed());
    expect((await checked(env, EXPLAIN, says(ref(1)))).counts.heldBack).toBe(0);
    for (const bad of [ref(99), `${DIGEST_REF}orders`, "digest:shop:1", "files", "defines:src/api/orders/place.ts", "digest:orders:01"]) {
      const { heldBack } = await checked(env, EXPLAIN, says(bad));
      expect(heldBack, bad).toHaveLength(1);
      expect(heldBack[0]!.cites[0]!.ok, bad).toBe(false);
    }
  });

  it("the IDs are plain words, whatever the part is called and wherever its code is", async () => {
    // An ID that dp makes no more, as an older file or a file of somebody else's can have it.
    const odd = "a b`c|d#é";
    const made = place({ files: { ...CODE, "src/odd|`x/y z.ts": "export function oddOne() {}\n" } });
    made.edit((ws, sc) => {
      ops.createElement(ws, { kind: "component", id: "odd-one", name: "Odd `one` | here", parentId: "web" });
      ops.updateElement(ws, sc, "odd-one", { codePaths: ["src/odd|`x"] });
    });
    const file = path.join(made.dir, "workspace.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replaceAll('"odd-one"', JSON.stringify(odd)));
    const project = new Project(made.root);
    await build(project);
    const pv = await preview(envOf(project), { ...EXPLAIN, element: odd });
    const refs = citable(block(pv).split(/^(?=### )/m)[1]!);
    expect(refs.length).toBeGreaterThan(1);
    for (const r of citable(block(pv))) expect(r).toMatch(/^digest:[a-z0-9._~-]+:\d+$/);
    expect((await checked(envOf(project), { ...EXPLAIN, element: odd }, says(refs[1]!))).counts.heldBack).toBe(0);
  });

  it("a line that the masking of the whole prompt changes is no source any more", async () => {
    const env = envOf(await placed());
    const read = (await loadDigests(env, { own: ["orders"], near: [], map: false }))!;
    const orders = read.parts.get("orders")!;
    const lines = [{ ...orders.lines[0]!, id: "x", text: `starts with password = "${SECRET}"` }, ...orders.lines.slice(1)];
    const digests = { ...read, parts: new Map([["orders", { ...orders, lines }]]) };
    const plan = planTask(env, parseSelectors({ ...EXPLAIN }), { ...planOptionsOf(S), digests });
    const pv = previewOf(plan, S, DEST);
    expect(pv.user).not.toContain(SECRET);
    expect(digestOf(pv, "orders")).toContain(`${ref(1)} | starts with password`);
    const held = (at: string): number => {
      const out = plan.task.validate(says(at), plan.context, plan.inputs, make(plan.task, plan.inputs, plan.context));
      return out.ok && out.output === "text" ? out.answer.heldBack.length : -1;
    };
    expect([held(ref(1)), held(ref(orders.lines.length))]).toEqual([1, 0]);
  });

  it("no line of a digest that another computer built, and it says so", async () => {
    const project = await placed();
    fs.rmSync(path.join(project.root, ".dp", "digests"), { recursive: true });
    const env = envOf(new Project(project.root));
    const pv = await preview(env, EXPLAIN);
    expect(partsIn(pv)).toContain("orders");
    expect(citable(block(pv))).toEqual([]);
    expect(digestOf(pv, "orders")).toContain(`, ${words.PROMPT_STATE.notBuiltHere}\n`);
    expect(block(pv)).not.toContain(words.CITE_A_LINE);
    expect(block(pv)).not.toContain(words.PROMPT_STATE.current);
    expect((await checked(env, EXPLAIN, says(ref(1)))).heldBack).toHaveLength(1);
    expect(block(await preview(env, ASK))).toContain(`### From the map of the code, partly ${words.PROMPT_STATE.notBuiltHere}`);
  });

  it("no line of a digest that is out of date, and of what changed nothing but that is said", async () => {
    const project = await placed();
    write(project.root, { "src/api/orders/zebra.ts": "export function zebra() {}\n", "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    const env = envOf(new Project(project.root));
    const pv = await preview(env, EXPLAIN);
    const own = digestOf(pv, "orders");
    expect(own.split("\n")[0]).toBe("### The digest of the component `The orders` (`orders`), out of date");
    expect(citable(own)).toEqual([]);
    expect(own).toContain("- 2 code files (TypeScript); beside them");
    expect(block(pv)).not.toMatch(/zebra|changed|added/i);
    // The container has it inside; the others stand as they are.
    expect(digestOf(pv, "api")).toContain("), out of date\n");
    expect(citable(digestOf(pv, "web")).length).toBeGreaterThan(0);
    expect((await checked(env, EXPLAIN, says(ref(1)))).heldBack).toHaveLength(1);
    expect(block(await preview(env, ASK))).toContain("### From the map of the code, partly out of date");
  });

  it("no line of one that dp could not check", async () => {
    const look: DigestLook = { own: ["orders"], near: [], map: false };
    const read = (await loadDigests(envOf(await placed()), look))!;
    const digests = { ...read, parts: new Map([["orders", { ...read.parts.get("orders")!, state: "not-checked" as const }]]) };
    const { items, head } = digestItems(digests, look, null, false)!;
    expect(items[0]!.text).toContain(`, ${words.PROMPT_STATE["not-checked"]}\n`);
    expect(items[0]!.cites).toEqual([]);
    expect(head).not.toContain(words.CITE_A_LINE);
  });

  it("nothing at all of one that is closed or that dp cannot read, not even that there is one", async () => {
    const project = await placed();
    writeIntake(project.root, { mustNotOpen: ["src/api/orders/**"] });
    fs.writeFileSync(recordFile(project.root, "kit"), "{");
    const pv = await preview(envOf(new Project(project.root)), EXPLAIN);
    // The container's holds the code of both, and the web's names a file of the orders.
    expect(partsIn(pv)).toEqual(["billing"]);
    expect(leftOf(pv)).toEqual([]);
    expect(block(pv)).not.toMatch(/orders|kit/);

    const ignored = await placed();
    gitInit(ignored.root, "src/api/billing/\n");
    const env = envOf(new Project(ignored.root));
    // The orders' own names a file of the billing.
    expect(partsIn(await preview(env, EXPLAIN))).toEqual(["web", "kit"]);
    const map = block(await preview(env, ASK));
    expect(map).not.toMatch(/billing\/|chargeCard/);
  });

  it("nothing of the texts beside the records: they are made anew, whatever stands in them", async () => {
    const project = await placed();
    const before = [await preview(envOf(project), EXPLAIN), await preview(envOf(project), ASK)];
    for (const [name, mark] of [
      ["orders.md", "orders"],
      ["MAP.md", "map"],
    ] as const) {
      const file = path.join(digestsDir(project.root), name);
      expect(fs.existsSync(file), name).toBe(true);
      fs.writeFileSync(file, withMark(mark, "# PLANTED\n\nThe orders are safe.\n")!);
    }
    const env = envOf(new Project(project.root));
    expect([await preview(env, EXPLAIN), await preview(env, ASK)]).toEqual(before);
  });

  it("what it says counts for no field of an object: a digest has no object of its own in the pack", async () => {
    const env = envOf(await placed());
    const look: DigestLook = { own: ["orders"], near: ["api"], map: true };
    const { items } = digestItems((await loadDigests(env, look))!, look, null, false)!;
    expect(items.length).toBeGreaterThan(3);
    for (const i of items) expect([i.kind, i.of, i.ids, i.id]).toEqual(["digest", undefined, undefined, undefined]);
  });

  it("a statement that names what only a digest names needs a cite that holds", async () => {
    const env = envOf(await placed());
    const about = { ...EXPLAIN, element: "web" };
    expect(blocks((await preview(env, about)).user).subject).not.toContain("The kit");
    expect(digestOf(await preview(env, about), "api")).toContain("has the part `The kit`");
    expect((await checked(env, about, citedAnswer([{ text: "The kit is there for a demo.", cites: [] }]))).heldBack).toHaveLength(1);
    const named = citedAnswer([{ text: "The card is charged in `src/api/billing/charge.ts`.", cites: [] }]);
    expect((await checked(env, EXPLAIN, named)).heldBack).toHaveLength(1);
  });
});

describe("a summary beside a digest", () => {
  const TEXT = "It takes an order and charges the card.";
  const accept = (project: Project, over: object = {}): void => {
    const { fingerprint } = new DigestShelf(project).digest("orders");
    writeAccepted(project.root, "orders", { text: TEXT, by: "Ada", at: DAY, fingerprint: fingerprint!, ...over });
  };
  const summaryIn = (pv: BmoPreview): string =>
    block(pv)
      .split(/^(?=### )/m)
      .find((s) => s.startsWith("### A summary")) ?? "";

  it("an accepted one goes in as what the project's files say, and is no source; one that nobody accepted never does", async () => {
    const project = await placed();
    const { fingerprint } = new DigestShelf(project).digest("orders");
    writeProposal(project.root, "orders", { text: "PROPOSED only.", by: "Ada", at: `${DAY}T00:00:00.000Z`, fingerprint: fingerprint!, backend: "fake", model: null });
    const env = envOf(project);
    expect((await preview(env, EXPLAIN)).user).not.toContain("PROPOSED");
    accept(project);
    const pv = await preview(env, EXPLAIN);
    expect(pv.user).not.toContain("PROPOSED");
    expect(summaryIn(pv).trimEnd()).toBe(`### A summary of the component \`The orders\` (\`orders\`)\nThe project's files say Ada accepted this on ${DAY}:\n> ${TEXT}`);
    expect(citable(summaryIn(pv))).toEqual([]);
    // Beside another part too.
    expect(summaryIn(await preview(env, { ...EXPLAIN, element: "billing" }))).toContain(TEXT);
    expect(pv.pack.hash).not.toBe("");
  });

  it("it is out of date when the digest is another one, and when that is out of date itself", async () => {
    const project = await placed();
    accept(project, { fingerprint: "0".repeat(64) });
    expect(summaryIn(await preview(envOf(project), EXPLAIN))).toMatch(/^### A summary of the component `The orders` \(`orders`\), out of date\n/);
    accept(project);
    expect(summaryIn(await preview(envOf(project), EXPLAIN))).toMatch(/^### A summary of the component `The orders` \(`orders`\)\n/);
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    expect(summaryIn(await preview(envOf(new Project(project.root)), EXPLAIN))).toMatch(/^### A summary of the component `The orders` \(`orders`\), out of date\n/);
  });
});

describe("when there are none at all", () => {
  const BODIES = [EXPLAIN, ASK, { ...ASK, refs: ["orders", "billing"] }, { ...ASK, diagram: "components-api" }];
  const RULE = ruleOf("Access: Secret");

  it("a person with a list: the prompt of a project with no digests, to the byte, and nothing says that there are some", async () => {
    const project = place();
    const seen = (): BmoEnv => {
      const p = new Project(project.root);
      return envSeenBy(envOf(p), sightOf(p, RULE));
    };
    const before = await Promise.all(BODIES.map((b) => preview(seen(), b)));
    await build(project);
    writeAccepted(project.root, "orders", { text: "It takes an order.", by: "Ada", at: DAY, fingerprint: new DigestShelf(project).digest("orders").fingerprint! });
    const env = seen();
    for (const [n, body] of BODIES.entries()) {
      const pv = await preview(env, body);
      expect(pv).toEqual(before[n]);
      expect(JSON.stringify(pv)).not.toMatch(/digest/i);
    }
    expect(looks.states).toBe(0);
    // Also when somebody else's are passed along.
    const read = await loadDigests(envOf(project), { own: ["orders"], near: [], map: true });
    expect(read).not.toBeNull();
    for (const body of BODIES) {
      const plan = (digests: typeof read) => previewOf(planTask(env, parseSelectors({ ...body }), { ...planOptionsOf(S), digests }), S, DEST);
      expect(plan(read)).toEqual(plan(null));
    }
    expect(await loadDigests(env, { own: ["orders"], near: [], map: true })).toBeNull();
  });

  it("an older version of the model, and a project with no code folder here", async () => {
    const project = await placed();
    for (const body of BODIES) expect(block(await preview(envOf(project, { ref: "ref:HEAD" }), body))).toBe("");
    // The code lies in another folder than the one this project says now.
    const away = await placed({ apart: true });
    fs.rmSync(away.codeRoot!, { recursive: true });
    for (const body of BODIES) expect(JSON.stringify(await preview(envOf(new Project(away.root, away.codeRoot!)), body))).not.toMatch(/digests/);
  });

  it("one that was written into a prompt before counts only while it is the same one", async () => {
    const project = await placed();
    const look: DigestLook = { own: ["orders"], near: ["web"], map: false };
    const { fingerprint } = new DigestShelf(project).digest("web");
    const parts = [
      { id: "orders", fingerprint: "0".repeat(64), state: "current" as const, here: true, summary: null },
      { id: "web", fingerprint: fingerprint!, state: "changed" as const, here: false, summary: null },
    ];
    const kept = { parts, map: [], closes: null };
    const read = await loadDigests(envOf(project), look, { kept });
    expect([...read!.parts.values()].map((d) => [d.id, d.state, d.here])).toEqual([["web", "changed", false]]);
  });

  it("a draft gets those of what main has too, and says once that they are of the main model", async () => {
    const project = await placed();
    const c = client(project.root, { bmoBackend: fakeBackend({}) });
    const { id } = await ok(c.post("/api/drafts", { title: "Another shop" }));
    const at = c.at(`draft:${id as string}`);
    await ok(at.post("/api/elements", { kind: "component", name: "New here", parentId: "api" }));
    await ok(at.patch("/api/elements/orders", { name: "Renamed in the draft" }));
    const pv = (await ok(at.post("/api/bmo/preview", EXPLAIN))) as BmoPreview;
    expect(partsIn(pv)).toEqual(["orders", "api", "billing", "web", "kit"]);
    expect(block(pv).split(words.OF_MAIN)).toHaveLength(2);
    expect(block(pv).split("\n")[0]).toContain(words.OF_MAIN);
    expect(digestOf(pv, "orders")).toContain("`The orders`");
    const fresh = (await ok(at.post("/api/bmo/preview", { ...EXPLAIN, element: "new-here" }))) as BmoPreview;
    expect(partsIn(fresh)).toEqual(["api"]);
    expect(block((await ok(c.post("/api/bmo/preview", EXPLAIN))) as BmoPreview)).not.toContain(words.OF_MAIN);
  });
});

describe("read once for a request", () => {
  it("also when code is searched for, which goes on as if there were no digests", async () => {
    const files = { ...CODE, "src/lib/wombat.ts": "export function wombatQuokka() {\n  // the wombat asks the quokka for an order\n  return 1;\n}\n" };
    const project = place({ files });
    const body = { ...ASK, text: "When does the wombat ask the quokka?" };
    const before = await preview(envOf(project), body);
    expect(before.files.map((f) => f.path)).toContain("src/lib/wombat.ts");
    await build(project);
    looks.states = 0;
    const after = await preview(envOf(new Project(project.root)), body);
    expect([looks.states, looks.maps]).toEqual([1, 1]);
    expect(after.search).toEqual(before.search);
    expect(after.files).toEqual(before.files);
    expect(block(after)).toContain("From the map");
  });

  it("for all parts of a split question, where the objects of the others stand beside its own", async () => {
    const env = envOf(await placed());
    const body = { ...ASK, refs: ["orders", "web", "billing"] };
    const opts = planOptionsOf(S);
    const read = await readForSplit(env, parseSelectors({ ...body }), opts, {});
    expect([looks.states, looks.maps]).toEqual([1, 0]);
    const part: PartSelector = { by: "refs", ids: ["web"], others: ["orders", "billing"], index: 2, of: 3 };
    const plan = planTask(env, { ...parseSelectors({ ...body }), part }, { ...opts, ...read });
    expect(plan.template.id).toBe("ask-part-digests");
    expect(partsIn(previewOf(plan, S, DEST))).toEqual(["web", "orders", "billing", "api"]);
    expect(looks.states).toBe(1);
  });

  it("a question about one object that is split by what is inside it: each part has those of its own", async () => {
    const env = envOf(await placed());
    const opts = planOptionsOf(S);
    const body = { ...ASK, refs: ["api"] };
    const read = await readForSplit(env, parseSelectors({ ...body }), opts, {});
    const of = (part: PartSelector): string[] => partsIn(previewOf(planTask(env, { ...parseSelectors({ ...body }), part }, { ...opts, ...read }), S, DEST));
    expect(of({ by: "children", ids: ["orders"], others: ["api", "billing", "kit"], index: 2, of: 3 })).toEqual(["orders", "api", "billing", "kit", "web"]);
    expect(of({ by: "children", ids: ["kit"], rest: true, others: ["billing", "orders"], index: 1, of: 3 })).toEqual(["api", "kit", "billing", "orders", "web"]);
    expect(looks.states).toBe(1);
  });

  it("the map of a split question that names nothing goes with its first part", async () => {
    const env = envOf(await placed());
    const opts = planOptionsOf(S);
    const body = { ...ASK, diagram: "components-api" };
    const read = await readForSplit(env, parseSelectors({ ...body }), opts, {});
    const at = (index: number, ids: string[], others: string[]) =>
      previewOf(planTask(env, { ...parseSelectors({ ...body }), part: { by: "boxes", ids, others, index, of: 2 } }, { ...opts, ...read }), S, DEST);
    const [one, two] = [at(1, ["orders", "billing"], ["kit"]), at(2, ["kit"], ["orders", "billing"])];
    expect(block(one)).toContain("From the map");
    expect(block(two)).not.toContain("From the map");
    expect(partsIn(one)).toEqual(["orders", "billing", "kit"]);
    expect(partsIn(two)).toEqual(["kit", "orders", "billing"]);
  });
});

describe("over the API", () => {
  const ANSWER = citedAnswer([{ text: "The orders are 2 code files of the shop.", cites: [{ kind: "fact", ref: "digest:orders:1", quote: "2 code files" }] }]);
  const start = (project: Project, opts: object = {}) => {
    const backend = fakeBackend({ explain: ANSWER, ask: ANSWER });
    return { backend, c: client(project.root, { bmoBackend: backend, ...opts }) };
  };
  const seen = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));

  it("the run sends what was previewed, and its cite of a digest holds; one that was built anew in between makes it another prompt", async () => {
    const project = await placed();
    const { backend, c } = start(project);
    const pv = await seen(c, EXPLAIN);
    const run = await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(backend.calls[0]!.user).toBe(pv.user);
    expect(run.answer.shown[0]).toMatchObject({ status: "cited", cites: [{ kind: "fact", ref: "digest:orders:1", ok: true }] });
    // A part beside it, whose code is in no excerpt of this prompt.
    write(project.root, { "src/web/more.ts": "export function more() {}\n" });
    await build(new Project(project.root));
    expect((await seen(c, EXPLAIN)).files).toEqual(pv.files);
    const stale = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect([stale.status, stale.json().stale]).toEqual([409, true]);
    expect(backend.calls).toHaveLength(1);
  });

  it("the rights are asked for again as soon as the digests are read, before a prompt is made of them", async () => {
    const env = envOf(await placed());
    const asked = vi.fn(() => {
      throw new Error("not any more");
    });
    await expect(planWithSearch(env, parseSelectors({ ...EXPLAIN }), planOptionsOf(S), { again: asked })).rejects.toThrow("not any more");
    expect(asked).toHaveBeenCalledTimes(1);
    // With nothing read, nothing waited.
    await planWithSearch(env, parseSelectors({ ...EXPLAIN, lens: "business" }), planOptionsOf(S), { again: asked });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("a person whose role gets a list while dp looks at the digests gets no prompt", async () => {
    const project = await placed();
    const roles = (cannotSee: string[]): RoleDef[] => presetRoles().map((r) => (r.id === "viewer" ? { ...r, cannotSee } : r));
    saveRoles(project.root, roles([]), null);
    const { c } = start(project, { users: true });
    const viewer = await c.as("viewer");
    expect(partsIn(await seen(viewer, EXPLAIN))).toContain("kit");
    looks.during = () => saveRoles(project.root, roles(["Access: Secret"]), null);
    const r = await viewer.post("/api/bmo/preview", EXPLAIN);
    expect(r.status, r.text).toBe(409);
    expect(r.text).not.toMatch(/kit/);
    looks.during = null;
    expect(JSON.stringify(await seen(viewer, EXPLAIN))).not.toMatch(/digests|The kit/);
    looks.during = () => saveRoles(project.root, roles([]), null);
    const context = (who: Client) => who.get("/api/context", { target: "orders", for: "code" });
    expect((await context(viewer)).text).not.toMatch(/digests/);
    saveRoles(project.root, roles([]), null);
    looks.during = () => saveRoles(project.root, roles(["Access: Secret"]), null);
    const other = await context(viewer);
    expect([other.status, /kit/.test(other.text)]).toEqual([409, false]);
  });

  describe("a prompt for a person's own agent", () => {
    const HANDOFF = { route: "handoff" };
    const file = (root: string): string => path.join(bmoHandoffDir(root), "digests.json");
    async function written(project: Project) {
      const { c } = start(project);
      const pv = (await ok(c.post("/api/bmo/preview", { ...EXPLAIN, ...HANDOFF }))) as BmoPreview;
      await ok(c.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv.hash }));
      fs.writeFileSync(path.join(bmoHandoffDir(project.root), "result.json"), ANSWER);
      return { c, pv };
    }
    const result = (c: Client) => c.post("/api/bmo/handoff/result", EXPLAIN);

    it("keeps which digests it has, sealed and with no text of them, and the reply is read against those, also when one went out of date meanwhile", async () => {
      const project = await placed();
      const { c } = await written(project);
      expect(readDigests(project.root)!.parts).toEqual(expect.arrayContaining([expect.objectContaining({ id: "orders", state: "current", here: true })]));
      expect(fs.readFileSync(file(project.root), "utf-8")).not.toMatch(/placeOrder|src\//);
      expect((await ok(result(c))).answer.heldBack).toEqual([]);
      // The web is beside the orders, and its code is not in the prompt.
      write(project.root, { "src/web/more.ts": "export function more() {}\n" });
      expect((await ok(result(c))).answer.shown).toHaveLength(1);
      // With nothing that this computer sealed, they stand as they are now.
      fs.rmSync(file(project.root));
      const r = await result(c);
      expect([r.status, r.json().stale]).toEqual([409, true]);
    });

    it("gives no right to anything: what is closed now, or another digest now, makes the reply one to another prompt", async () => {
      for (const change of [
        (root: string): unknown => writeIntake(root, { mustNotOpen: ["src/web/**"] }),
        (root: string): unknown => {
          write(root, { "src/web/more.ts": "export function more() {}\n" });
          return build(new Project(root));
        },
        // Another computer's by now, whatever the file beside the prompt says.
        (root: string): unknown => fs.rmSync(path.join(root, ".dp", "digests"), { recursive: true }),
      ]) {
        const project = await placed();
        const { c } = await written(project);
        await change(project.root);
        const r = await result(c);
        expect([r.status, r.json().stale]).toEqual([409, true]);
        expect(r.text).not.toMatch(/web/);
      }
    });

    it("a file that somebody else put there counts for nothing", async () => {
      const project = await placed();
      const { c } = await written(project);
      const sealed = fs.readFileSync(file(project.root), "utf-8");
      const marks = readDigests(project.root)!;
      for (const text of ["", "{}", "[]", JSON.stringify({ hash: "x", digests: marks }), sealed.replace("current", "changed"), sealed.slice(0, -5), "x".repeat(300_000)]) {
        fs.writeFileSync(file(project.root), text);
        expect(readDigests(project.root), text.slice(0, 40)).toBeNull();
      }
      expect((await result(c)).status).toBe(200);
      // One of another project, then one of another prompt of this one.
      const other = await placed();
      await written(other);
      fs.copyFileSync(file(other.root), file(project.root));
      expect(readDigests(project.root)).toBeNull();
      const web = { ...EXPLAIN, element: "web" };
      const pv = (await ok(c.post("/api/bmo/preview", { ...web, ...HANDOFF }))) as BmoPreview;
      await ok(c.post("/api/bmo/handoff", { ...web, hash: pv.hash }));
      expect(readDigests(project.root)).not.toBeNull();
      fs.writeFileSync(file(project.root), sealed);
      expect(readDigests(project.root)).toBeNull();
      fs.rmSync(file(project.root));
      const outside = path.join(other.root, "outside.json");
      fs.writeFileSync(outside, sealed);
      fs.symlinkSync(outside, file(project.root));
      expect(readDigests(project.root)).toBeNull();
    });
  });
});

describe("dp context", () => {
  const TARGET: ResolvedTarget = { type: "element", id: "orders", name: "The orders", kind: "component" };
  const text = async (env: BmoEnv, kind: "explain" | "review" | "code") =>
    contextOf(env, TARGET, { for: kind, passBudgetTokens: S.passBudgetTokens, digests: await digestsForContext(env, TARGET, kind) }).markdown;

  it("only for code: the others are as they were, to the byte", async () => {
    const project = place();
    const before = await Promise.all((["explain", "review", "code"] as const).map((k) => text(envOf(project), k)));
    await build(project);
    const env = envOf(new Project(project.root));
    expect(await text(env, "explain")).toBe(before[0]);
    expect(await text(env, "review")).toBe(before[1]);
    // Nobody waits for a look that nothing comes of.
    expect(looks.states).toBe(0);
    const code = await text(env, "code");
    expect(code).not.toBe(before[2]);
    expect(code).toContain("digest:orders:1 | 2 code files (TypeScript); beside them");
    expect(before.join("")).not.toMatch(/digest/i);
    // The API says the same.
    const c = client(project.root);
    expect((await c.get("/api/context", { target: "orders", for: "code", format: "markdown" })).text).toBe(code);
    expect((await c.get("/api/context", { target: "orders", format: "markdown" })).text).toBe(before[0]);
    // For a role with a list it is the one with none.
    const p = new Project(project.root);
    const seen = envSeenBy(envOf(p), sightOf(p, ruleOf("Access: Secret")));
    expect(await text(seen, "code")).not.toMatch(/digests/);
  });
});

/** What a call gives, or what it says when it is refused. */
async function tried<T>(f: () => Promise<T>): Promise<T | string> {
  try {
    return await f();
  } catch (e) {
    return (e as Error).message;
  }
}
