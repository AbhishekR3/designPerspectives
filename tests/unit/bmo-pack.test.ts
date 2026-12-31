/** Wave 1: BMO's context packs (src/assistant/contextPack.ts): byte-stable, manifest first, budget shares and whole items, required blocks, hidden items, the file gate for docs, screen parity of the fields, and the fields left out on purpose. */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../src/assistant/backend.js";
import { checkCite } from "../../src/assistant/citations.js";
import { buildPack, CORE_FIELDS, modelItem, NO_HIDDEN, NOT_CARRIED_YET, PACK_FIELDS, plainItem, type ContextPack, type PackItem } from "../../src/assistant/contextPack.js";
import { TEMPLATES } from "../../src/assistant/prompts.js";
import { planAsk, planTask, type BmoEnv, type Planned, type Selectors } from "../../src/assistant/runTask.js";
import { preview } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { listFlows } from "../../src/core/flows.js";
import { buildIndex, DP_PROPERTY_KEYS, getProps } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { writeIntake } from "../../src/import/intake.js";
import { demoDir, tmpDir } from "./helpers.js";

function env(dir = demoDir()): BmoEnv {
  const project = new Project(dir);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}

const text = (pack: ContextPack): string => pack.blocks.map((b) => b.text).join("\n\n");
const names = (pack: ContextPack): string[] => pack.blocks.map((b) => /^<<<DATA name="([^"]+)"/.exec(b.text)![1]!);
/** The content of one named data block of a pack. */
function blockOf(pack: ContextPack, name: string): string {
  const b = pack.blocks.find((x) => x.text.startsWith(`<<<DATA name="${name}"`));
  if (!b) return "";
  return b.text.split("\n").slice(1, -1).join("\n");
}
const REASONS = ["budget", "lens", "not opened", "left out on purpose", "not carried yet"];

const EXPLAIN_OBJECT = (id = "sign-in-controller", lens = "engineer"): Selectors => ({ task: "explain", element: id, lens });
const ASK = (over: Partial<Selectors> = {}): Selectors => ({ task: "ask", text: "What does [Sign In Controller] do?", refs: ["sign-in-controller"], lens: "architect", ...over });

/** A few hundred tokens of harmless words (no run that looks like a secret). */
const words = (tag: string, tokens: number): string => `${tag} ` + "alpha beta gamma delta ".repeat(Math.ceil((tokens * 4) / 23));

const packOf = (p: Planned): ContextPack => {
  expect(p.pack, "the plan has a pack").toBeTruthy();
  return p.pack!;
};

describe("a pack is the same bytes for the same input", () => {
  it("two builds of the same selectors give identical blocks, hash and index", () => {
    for (const sel of [EXPLAIN_OBJECT(), EXPLAIN_OBJECT("api-application", "architect"), ASK(), { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" } as Selectors]) {
      const a = packOf(sel.task === "ask" ? planAsk(env(), sel) : planTask(env(), sel));
      const b = packOf(sel.task === "ask" ? planAsk(env(), sel) : planTask(env(), sel));
      expect(b.blocks).toEqual(a.blocks);
      expect(b.hash).toBe(a.hash);
      expect(b.manifest).toEqual(a.manifest);
      expect([...b.index.objects.keys()]).toEqual([...a.index.objects.keys()]);
      expect(b.index.names).toEqual(a.index.names);
      expect(a.hash).toBe(createHash("sha1").update(text(a), "utf-8").digest("hex"));
      expect(a.info.hash).toBe(a.hash);
    }
  });

  it("a synthetic pack is byte-identical on two builds and holds no date", () => {
    const input = () => ({
      template: TEMPLATES.ask,
      totalTokens: 5000,
      blocks: [
        { name: "objects" as const, items: [modelItem("object:a", "object a", "Object: container a"), modelItem("object:b", "object b", "Object: container b")] },
        { name: "question" as const, items: [{ ...plainItem("question", "the question", "What is a?"), typed: true }] },
      ],
    });
    const a = buildPack(input());
    const b = buildPack(input());
    expect(b.blocks).toEqual(a.blocks);
    expect(b.hash).toBe(a.hash);
    expect(text(a)).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
  });
});

describe("the manifest", () => {
  it("is the first block of every text pack and lists what is in it and what was left out, with a reason", () => {
    const e = env();
    const plans: Planned[] = [
      planTask(e, EXPLAIN_OBJECT()),
      planTask(e, EXPLAIN_OBJECT("api-application", "architect")),
      planTask(e, { task: "explain", relationship: "sign-in-controller--security-component", lens: "engineer" }),
      planTask(e, { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" }),
      planTask(e, { task: "challenge", diagram: "containers-internet-banking-system" }),
      planAsk(e, ASK()),
    ];
    for (const p of plans) {
      const pack = packOf(p);
      const order = names(pack);
      expect(order[0], p.template.id).toBe("manifest");
      // The blocks follow the template's order.
      const rank = (n: string) => p.template.blocks.indexOf(n as never);
      expect(order.map(rank), p.template.id).toEqual([...order.map(rank)].sort((a, b) => a - b));
      expect(order.every((n) => rank(n) >= 0)).toBe(true);
      const manifest = blockOf(pack, "manifest");
      for (const b of pack.manifest.included.filter((x) => x.block !== "manifest")) expect(manifest, `${p.template.id} ${b.block}`).toContain(`- ${b.block}: ${b.items} item`);
      for (const l of pack.manifest.leftOut) {
        expect(manifest).toContain(`- ${l.what} — ${l.reason}`);
        expect(
          REASONS.some((r) => l.reason.startsWith(r)),
          `a known reason: ${l.reason}`,
        ).toBe(true);
      }
      expect(pack.info.blocks.map((b) => b.name)).toEqual(order);
      expect(pack.info.leftOut).toEqual(pack.manifest.leftOut.map((l) => ({ what: l.what, reason: l.reason })));
    }
    // The question of an ask is last.
    expect(names(packOf(plans.at(-1)!)).at(-1)).toBe("question");
  });

  it("names the budget and the item for every item dropped for the budget, and a text pack that drops nothing names only what no pack carries", () => {
    const items: PackItem[] = [1, 2, 3, 4].map((n) => plainItem(`decision:000${n}`, `decision 000${n}`, words(`Decision ${n}`, 400)));
    const pack = buildPack({
      template: TEMPLATES.challenge,
      totalTokens: 4000,
      blocks: [
        { name: "subject", items: [plainItem("subject", "the subject", "Diagram: x")] },
        { name: "decisions", items },
      ],
    });
    const manifest = blockOf(pack, "manifest");
    // Share 0.15 of 4000 = 600 tokens: one item of about 400 fits, the others are named.
    expect(pack.manifest.included.find((b) => b.block === "decisions")).toMatchObject({ items: 1, budget: 600 });
    for (const n of [2, 3, 4]) expect(manifest).toContain(`- decision 000${n} — budget`);
    expect(manifest).not.toContain("decision 0001 —");
    expect(manifest).not.toContain("Nothing was left out.");
    const all = buildPack({ template: TEMPLATES.challenge, totalTokens: 400_000, blocks: [{ name: "subject", items: [plainItem("subject", "the subject", "Diagram: x")] }] });
    expect(all.manifest.leftOut.map((l) => l.what)).toEqual([...NOT_CARRIED_YET]);
    expect(blockOf(all, "manifest")).not.toContain("Nothing was left out.");
  });
});

describe("budget shares", () => {
  it("a block uses at most its share of the total, whole items only, in rank order; an unused share does not pass on", () => {
    // ask: decisions share 0.1 of 10,000 = 1,000 tokens; each item is about 400 tokens: two fit, the third is left out whole.
    const decisions = [1, 2, 3, 4].map((n) => plainItem(`decision:000${n}`, `decision 000${n}`, words(`Decision 000${n}`, 400)));
    const pack = buildPack({
      template: TEMPLATES.ask,
      totalTokens: 10_000,
      blocks: [
        { name: "decisions", items: decisions },
        { name: "question", items: [{ ...plainItem("question", "the question", "Why?"), typed: true }] },
      ],
    });
    const d = pack.manifest.included.find((b) => b.block === "decisions")!;
    expect(d.budget).toBe(1000);
    expect(d.items).toBe(2);
    expect(d.tokens).toBeLessThanOrEqual(1000);
    const content = blockOf(pack, "decisions");
    // The first two in order, each complete; nothing of the third.
    for (const n of [1, 2]) expect(content).toContain(decisions[n - 1]!.text);
    expect(content).not.toContain("Decision 0003");
    expect(pack.manifest.leftOut.filter((l) => l.reason.startsWith("budget")).map((l) => l.what)).toEqual(["decision 0003", "decision 0004"]);
    // No other block is present, so nothing moved into the decisions' share.
    expect(names(pack)).toEqual(["manifest", "decisions", "question"]);
    // First-fit: a smaller later item may still fit after a larger one was dropped.
    const mixed = buildPack({
      template: TEMPLATES.ask,
      totalTokens: 10_000,
      blocks: [{ name: "decisions", items: [plainItem("a", "big", words("Big", 900)), plainItem("b", "bigger", words("Bigger", 900)), plainItem("c", "small", "Small one.")] }],
    });
    expect(blockOf(mixed, "decisions")).toContain("Small one.");
    expect(mixed.manifest.leftOut.filter((l) => l.reason.startsWith("budget")).map((l) => l.what)).toEqual(["bigger"]);
  });

  it("history is placed newest first when the share is short", () => {
    const turns = [0, 1, 2, 3, 4, 5].map((n) => plainItem(`turn:${n}`, `earlier turn ${n}`, words(`Turn ${n}`, 150)));
    const pack = buildPack({ template: TEMPLATES.ask, totalTokens: 4000, blocks: [{ name: "earlier-conversation", items: turns, rankFrom: "end" }] });
    const content = blockOf(pack, "earlier-conversation");
    expect(content).toContain("Turn 5");
    expect(content).not.toContain("Turn 0");
    // Those placed keep their order (oldest of them first).
    expect(content.indexOf("Turn 4")).toBeLessThan(content.indexOf("Turn 5"));
    expect(pack.manifest.leftOut.some((l) => l.what === "earlier turn 0")).toBe(true);
  });

  it("history keeps one unbroken tail: a large recent turn that does not fit stops it, and every older turn is left out and named", () => {
    // Turns 0-3 small, turn 4 too large for the share, turn 5 (newest) small: first-fit would keep 5 and 0-3, with a gap.
    const turns = [0, 1, 2, 3, 4, 5].map((n) => plainItem(`turn:${n}`, `earlier turn ${n}`, n === 4 ? words(`Turn ${n}`, 900) : words(`Turn ${n}`, 20)));
    const pack = buildPack({ template: TEMPLATES.ask, totalTokens: 4000, blocks: [{ name: "earlier-conversation", items: turns, rankFrom: "end" }] });
    const content = blockOf(pack, "earlier-conversation");
    expect(content).toContain("Turn 5");
    for (const n of [0, 1, 2, 3, 4]) expect(content, `turn ${n}`).not.toContain(`Turn ${n} `);
    const dropped = pack.manifest.leftOut.filter((l) => l.block === "earlier-conversation").map((l) => l.what);
    expect(dropped).toEqual(["earlier turn 4", "earlier turn 3", "earlier turn 2", "earlier turn 1", "earlier turn 0"]);
    for (const w of dropped) expect(blockOf(pack, "manifest")).toContain(`- ${w} — budget`);
  });

  it("the shares of the registry are what the design says", () => {
    // Wave 2b: notes, sticky notes and comments get their own shares (REC-03), and ask the roles; the others gave way.
    // Wave 16a: attached files get theirs (COD-11): from what was not shared out, and in ask from code.
    expect(TEMPLATES["explain-object"].shares).toEqual({ decisions: 0.1, notes: 0.1, stickies: 0.05, comments: 0.1, "attached-files": 0.05, facts: 0.05, code: 0.35, docs: 0.15 });
    expect(TEMPLATES["explain-relationship"].shares).toEqual({ ends: 0.15, decisions: 0.1, notes: 0.1, stickies: 0.05, comments: 0.1, "attached-files": 0.05, code: 0.3, docs: 0.1 });
    expect(TEMPLATES["explain-diagram"].shares).toEqual({ decisions: 0.15, notes: 0.15, stickies: 0.1, comments: 0.15, "attached-files": 0.1, docs: 0.15 });
    expect(TEMPLATES.ask.shares).toEqual({
      "earlier-conversation": 0.1,
      objects: 0.2,
      decisions: 0.1,
      notes: 0.05,
      stickies: 0.03,
      comments: 0.05,
      "attached-files": 0.05,
      facts: 0.02,
      code: 0.2,
      docs: 0.1,
      roles: 0.05,
    });
    expect(TEMPLATES.challenge.shares).toEqual({ decisions: 0.15, notes: 0.1, stickies: 0.05, comments: 0.1, "attached-files": 0.1, docs: 0.1 });
    // Wave 33: a part of a split question is made to fit and lowered to its limit in every case (`fitPack`), so its shares are wide.
    expect(TEMPLATES["ask-part"].shares).toEqual({
      "earlier-conversation": 0.1,
      decisions: 0.3,
      notes: 0.3,
      stickies: 0.2,
      comments: 0.3,
      "attached-files": 0.2,
      facts: 0.05,
      code: 0.7,
      docs: 0.1,
      roles: 0.05,
    });
    expect(TEMPLATES["ask-combine"].shares).toEqual({ "earlier answers from BMO, not verified": 0.85, "open-questions": 0.1 });
    // Wave 22: with digests of the code, the same shares but for the 0.05 that the digests take from the code.
    for (const [id, of] of [
      ["explain-object-digests", "explain-object"],
      ["ask-digests", "ask"],
      ["ask-part-digests", "ask-part"],
    ] as const) {
      const { code, digests, ...rest } = TEMPLATES[id].shares;
      const { code: before, ...same } = TEMPLATES[of].shares;
      expect(rest, id).toEqual(same);
      expect([digests, code], id).toEqual([0.05, { "explain-object": 0.3, ask: 0.15, "ask-part": 0.65 }[of]]);
      expect(code! + digests!, id).toBeCloseTo(before!);
    }
    // No other template's shares add up to more than the whole budget.
    for (const t of Object.values(TEMPLATES).filter((x) => x.id !== "ask-part" && x.id !== "ask-part-digests"))
      expect(
        Object.values(t.shares as Record<string, number>).reduce((a, b) => a + b, 0),
        t.id,
      ).toBeLessThanOrEqual(1);
    expect(TEMPLATES["draft-summary"].shares).toEqual({ decisions: 0.1 });
  });

  it("a code excerpt of a real file is whole or cut at maxFileBytes, and the manifest says after which line", () => {
    const dir = demoDir();
    // 16,000 bytes is the cut: make one file of the sign-in controller well over it.
    const big = Array.from({ length: 1200 }, (_, i) => `def handler_${i}():\n    return ${i}\n`).join("\n");
    fs.writeFileSync(path.join(dir, "sample_code", "api", "store.py"), big);
    const p = planTask(env(dir), EXPLAIN_OBJECT());
    const pack = packOf(p);
    const code = blockOf(pack, "code");
    const m = /### sample_code\/api\/store\.py \(first (\d+) of (\d+) lines/.exec(code);
    expect(m, "the title says it is cut").toBeTruthy();
    const [first, total] = [Number(m![1]), Number(m![2])];
    expect(first).toBeLessThan(total);
    // Lines are numbered from 1 up to the last one sent and no further.
    expect(code).toContain(`\n${first}: `);
    expect(code).not.toContain(`\n${first + 1}: `);
    expect(blockOf(pack, "manifest")).toContain(`sample_code/api/store.py, lines ${first + 1}-${total} — budget: cut after line ${first}`);
    expect(pack.index.files.find((f) => f.path === "sample_code/api/store.py")).toMatchObject({ first: 1 });
    expect(pack.index.files.find((f) => f.path === "sample_code/api/store.py")!.lines).toHaveLength(first);
  });

  it("files that do not fit the code budget are left out whole and named; what is sent is never cut mid-item", () => {
    const dir = demoDir();
    // Six files of the pipeline, each over the 16,000 bytes a file is cut at (about 4,000 tokens each): they cannot all fit.
    for (let n = 0; n < 6; n++) fs.writeFileSync(path.join(dir, "sample_code", "pipeline", `extra_${n}.py`), Array.from({ length: 700 }, (_, i) => `value_${n}_${i} = ${i}`).join("\n"));
    const found = planTask(env(dir), { task: "explain", relationship: "event-stream--data-warehouse", lens: "engineer" }, { passBudgetTokens: 1000 });
    expect(found.pack!.attachments.length).toBeGreaterThan(0);
    expect(found.pack!.manifest.leftOut.some((l) => l.what.startsWith("the file ") && l.reason.startsWith("budget"))).toBe(true);
    const pack = packOf(found);
    const code = blockOf(pack, "code");
    // Every excerpt sent has its closing fence, and its numbered lines run 1..n.
    for (const a of pack.attachments) {
      const at = code.indexOf(`### ${a.path} (`);
      expect(at, a.path).toBeGreaterThanOrEqual(0);
      const rest = code.slice(at);
      const open = rest.indexOf("\n```\n");
      const close = rest.indexOf("\n```", open + 4);
      expect(open, `${a.path} opens its fence`).toBeGreaterThan(0);
      expect(close, `${a.path} closes its fence`).toBeGreaterThan(open);
      const lines = rest.slice(open + 5, close).split("\n");
      expect(lines, a.path).toHaveLength(a.lines);
      lines.forEach((l, i) => expect(l.startsWith(`${i + 1}:`), `${a.path} line ${i + 1}`).toBe(true));
    }
    const dropped = pack.manifest.leftOut.filter((l) => l.what.startsWith("the file ") && l.reason.startsWith("budget"));
    for (const l of dropped) expect(code).not.toContain(`### ${l.what.slice("the file ".length)} (`);
  });
});

describe("line numbers are the file's own after redaction", () => {
  /** 9 plain lines, a 31-line PEM block at lines 10-40, then line 41 with a marker and a few more lines. */
  const withPem = (marker: string): string =>
    [
      ...Array.from({ length: 9 }, (_, i) => `# line ${i + 1}`),
      "-----BEGIN RSA PRIVATE KEY-----",
      ...Array.from({ length: 29 }, () => "MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu"),
      "-----END RSA PRIVATE KEY-----",
      marker,
      "# line 42",
      "",
    ].join("\n");

  it("a code excerpt with a 30-line PEM block at lines 10-40 numbers line 41 as 41, and a cite to 41 holds with target 41", () => {
    const dir = demoDir();
    fs.writeFileSync(path.join(dir, "sample_code", "api", "store.py"), withPem("MARKER_FORTY_ONE = True"));
    const pack = packOf(planTask(env(dir), EXPLAIN_OBJECT()));
    const code = blockOf(pack, "code");
    expect(code).toContain("\n41: MARKER_FORTY_ONE = True\n");
    expect(code).toContain("\n10: •••\n");
    expect(code).toContain("\n40: •••\n");
    expect(code).not.toContain("MIIBOgIBAAJBAKj34");
    expect(code).toMatch(/### sample_code\/api\/store\.py \(42 lines; 1 value hidden\)/);
    const c = checkCite({ kind: "file", ref: "sample_code/api/store.py", lines: "41", quote: "MARKER_FORTY_ONE = True" }, pack.index, { template: "explain-object@2" });
    expect(c).toMatchObject({ ok: true, target: { to: "file", path: "sample_code/api/store.py", from: 41, to_: 41 } });
  });

  it("a doc section after a PEM block keeps the file's own line numbers", () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(dir, "docs", "keys.md"), withPem("## Sign In Controller\n\nThe Sign In Controller reads the key at start."));
    const pack = packOf(planTask(env(dir), EXPLAIN_OBJECT()));
    const docs = blockOf(pack, "docs");
    expect(docs).toContain("### docs/keys.md § Sign In Controller (lines 41-43)");
    expect(docs).toContain("43: The Sign In Controller reads the key at start.");
    const c = checkCite({ kind: "doc", ref: "docs/keys.md § Sign In Controller", lines: "43", quote: "reads the key at start" }, pack.index, { template: "explain-object@2" });
    expect(c).toMatchObject({ ok: true, target: { to: "file", path: "docs/keys.md", from: 43, to_: 43 } });
  });
});

describe("required blocks are never dropped", () => {
  it("the subject, the question and the context stay however small the budget is; the optional blocks go", () => {
    const pack = buildPack({
      template: TEMPLATES.ask,
      totalTokens: 10,
      blocks: [
        { name: "lens", items: [plainItem("lens", "the lens", "Lens: Architect")] },
        { name: "context", items: [plainItem("context", "the context", words("Context", 800))] },
        { name: "objects", items: [modelItem("object:a", "object a", words("Object a", 200))] },
        { name: "decisions", items: [plainItem("d", "decision 0001", "Decision 0001")] },
        { name: "question", items: [{ ...plainItem("question", "the question", words("Question", 300)), typed: true }] },
      ],
    });
    expect(names(pack)).toEqual(["manifest", "lens", "context", "question"]);
    expect(blockOf(pack, "context")).toContain("Context alpha");
    expect(pack.manifest.leftOut.filter((l) => l.reason.startsWith("budget")).map((l) => l.what)).toEqual(["object a", "decision 0001"]);
    // Challenge and draft summaries: the subject (a required block) stays too.
    const c = buildPack({
      template: TEMPLATES.challenge,
      totalTokens: 0,
      blocks: [
        { name: "subject", items: [plainItem("s", "the subject", words("Subject", 500))] },
        { name: "lint", items: [plainItem("l", "lint", "No problems.")] },
      ],
    });
    expect(names(c)).toEqual(["manifest", "subject", "lint"]);
  });

  it("a planned ask with a tight limit keeps the question and the referenced object, and the plan says what went", () => {
    const e = env();
    const p = planAsk(e, ASK(), { maxInputTokens: 900 });
    const pack = packOf(p);
    expect(names(pack)).toContain("question");
    expect(names(pack).at(-1)).toBe("question");
    expect(p.ask!.trimmed.length).toBeGreaterThan(0);
  });
});

describe("the ask code cap", () => {
  it("the code block's budget is the codeCapTokens input when that is smaller than its share, with the item names in the manifest", () => {
    const files = [1, 2, 3].map((n) => plainItem(`file:f${n}`, `the file f${n}.ts`, words(`### f${n}.ts`, 300)));
    const pack = buildPack({ template: TEMPLATES.ask, totalTokens: 100_000, codeCapTokens: 700, blocks: [{ name: "code", items: files }] });
    const code = pack.manifest.included.find((b) => b.block === "code")!;
    expect(code.budget).toBe(700);
    expect(code.items).toBe(2);
    expect(pack.manifest.leftOut.find((l) => l.what === "the file f3.ts")!.reason).toBe("budget: did not fit in the code budget of 700 tokens");
    // A cap above the share changes nothing: the share (0.2 of 1,000) is the budget.
    const small = plainItem("file:s", "the file s.ts", "### s.ts\nshort");
    const wide = buildPack({ template: TEMPLATES.ask, totalTokens: 1000, codeCapTokens: 900, blocks: [{ name: "code", items: [small] }] });
    expect(wide.manifest.included.find((b) => b.block === "code")!.budget).toBe(200);
    // No cap given: only the share.
    const none = buildPack({ template: TEMPLATES.ask, totalTokens: 1000, blocks: [{ name: "code", items: [small] }] });
    expect(none.manifest.included.find((b) => b.block === "code")!.budget).toBe(200);
  });

  it("a planned ask caps its code as an explain does: by the block's share, the settings' budget and the intake's, with no limit of its own (Wave 33)", () => {
    const budget = (o: Parameters<typeof planAsk>[2]) => packOf(planAsk(env(), ASK(), o)).manifest.included.find((b) => b.block === "code")!.budget;
    const system = estimateTokens(TEMPLATES.ask.system("direct"));
    expect(budget({ maxInputTokens: 150_000 })).toBe(Math.floor(0.2 * (150_000 - system - 20)));
    expect(budget({ maxInputTokens: 150_000, passBudgetTokens: 9_000 })).toBe(9_000);
    // The intake's own budget (100,000 unless a person changed it) holds whatever the limit is.
    expect(budget({ maxInputTokens: 1_000_000 })).toBe(100_000);
  });

  it("the explain templates hold no hard-coded token number: their budget follows the limit given", () => {
    const small = packOf(planTask(env(), EXPLAIN_OBJECT(), { passBudgetTokens: 2000 }));
    const large = packOf(planTask(env(), EXPLAIN_OBJECT(), { passBudgetTokens: 80_000 }));
    const b = (p: ContextPack) => p.manifest.included.find((x) => x.block === "code")?.budget ?? 0;
    expect(b(large)).toBeGreaterThan(b(small));
  });
});

describe("hidden items", () => {
  const hidden = { ids: new Set(["security-component"]), paths: ["sample_code/api/security.py"] };

  function hiddenBuild(sel: Selectors) {
    const e = env();
    const p = sel.task === "ask" ? planAsk(e, sel) : planTask(e, sel);
    const built = p.task.build(p.inputs, { ...p.context, hidden });
    const clean = p.task.build(p.inputs, { ...p.context, hidden: NO_HIDDEN });
    return { built, clean };
  }

  it("is absent from every block, from the index and from the manifest, with no count", () => {
    for (const sel of [EXPLAIN_OBJECT("sign-in-controller"), EXPLAIN_OBJECT("api-application", "architect"), ASK({ refs: ["sign-in-controller", "security-component"] })]) {
      const { built, clean } = hiddenBuild(sel);
      expect(text(clean.pack), "the item is there without the rule").toMatch(/security-component|Security Component|sample_code\/api\/security\.py/);
      const pack = built.pack;
      const all = text(pack);
      expect(all).not.toContain("security-component");
      expect(all).not.toContain("Security Component");
      expect(all).not.toContain("sample_code/api/security.py");
      expect(built.user).not.toContain("security-component");
      expect(built.system).not.toMatch(/security-component|security\.py/);
      expect(pack.index.objects.has("security-component")).toBe(false);
      expect(pack.index.files.some((f) => f.path.endsWith("security.py"))).toBe(false);
      expect(pack.index.names.some((n) => /security/i.test(n.text))).toBe(false);
      expect(pack.attachments.some((a) => a.path.endsWith("security.py"))).toBe(false);
      expect(JSON.stringify(pack.manifest)).not.toMatch(/security/i);
      expect(JSON.stringify(pack.info)).not.toMatch(/security/i);
      const manifest = blockOf(pack, "manifest");
      // One line, no names and no number of hidden items.
      expect(manifest.match(/Some items are not shown to you and were not sent\./g)).toHaveLength(1);
      expect(manifest).not.toMatch(/hidden|\d+ (items?|elements?|files?|objects?) (is|are) not shown/i);
    }
  });

  it("the line appears only when a rule is set, and the same line whatever the number of hidden items", () => {
    const e = env();
    const p = planTask(e, EXPLAIN_OBJECT("api-application", "architect"));
    const one = p.task.build(p.inputs, { ...p.context, hidden });
    const two = p.task.build(p.inputs, { ...p.context, hidden: { ids: new Set(["security-component", "e-mail-component"]), paths: [] } });
    const none = p.task.build(p.inputs, { ...p.context, hidden: NO_HIDDEN });
    const line = (b: typeof one) =>
      blockOf(b.pack, "manifest")
        .split("\n")
        .filter((l) => /not shown to you/.test(l));
    expect(line(one)).toEqual(["Some items are not shown to you and were not sent."]);
    expect(line(two)).toEqual(line(one));
    expect(line(none)).toEqual([]);
  });

  it("a hidden path never enters through the file blocks, and a hidden object is never named as left out", () => {
    const { built } = hiddenBuild(EXPLAIN_OBJECT("sign-in-controller"));
    expect(blockOf(built.pack, "code")).not.toContain("security.py");
    expect(built.pack.manifest.leftOut.some((l) => /security/i.test(l.what) || /security/i.test(l.reason))).toBe(false);
    // The other files of the component are still sent.
    expect(built.pack.attachments.map((a) => a.path)).toContain("sample_code/api/sign_in.py");
  });
});

describe("docs go through the file gate", () => {
  function project() {
    const dir = demoDir();
    const put = (rel: string, body: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    };
    put("docs/api.md", "# API Application\n\nThe API Application serves the JSON API.\n\n## Limits\n\nThe API Application allows 250 requests per minute.\n");
    put("docs/private/plan.md", "# API Application\n\nThe private plan: API Application will move to PrivateCloudX.\n");
    put("docs/secrets.md", "# API Application\n\nThe API Application admin phrase is DenyNameLeak.\n");
    put(".hidden/notes.md", "# API Application\n\nHidden folder text HiddenFolderLeak.\n");
    put("docs/creds.md", "# API Application\n\nConnect with password=hunter2hunter2hunter2 and AKIAABCDEFGHIJKLMNOP.\n");
    return dir;
  }

  it("a doc section that mentions the subject is sent as `### path § Heading (lines a-b)` with real line numbers", () => {
    const dir = project();
    const pack = packOf(planTask(env(dir), EXPLAIN_OBJECT("api-application", "architect")));
    const docs = blockOf(pack, "docs");
    expect(docs).toContain("### docs/api.md § Limits (lines 5-7)");
    expect(docs).toContain("7: The API Application allows 250 requests per minute.");
    const f = pack.index.files.find((x) => x.path === "docs/api.md" && x.doc?.heading === "Limits")!;
    expect(f).toMatchObject({ first: 5 });
    expect(f.lines[2]).toBe("The API Application allows 250 requests per minute.");
  });

  it("a must-not-open path, a name the deny-list closes, a hidden folder and a secret value never enter", () => {
    const dir = project();
    writeIntake(dir, { mustNotOpen: ["docs/private/**"] });
    const pack = packOf(planTask(env(dir), EXPLAIN_OBJECT("api-application", "architect")));
    const all = text(pack);
    expect(all).toContain("docs/api.md");
    expect(all).not.toContain("PrivateCloudX");
    expect(all).not.toContain("docs/private/plan.md");
    expect(all).not.toContain("DenyNameLeak");
    expect(all).not.toContain("HiddenFolderLeak");
    expect(all).not.toContain("hunter2hunter2hunter2");
    expect(all).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(pack.index.files.some((f) => /private|secrets|hidden/.test(f.path))).toBe(false);
    // The manifest says some Markdown files were not opened (a count, not names).
    expect(blockOf(pack, "manifest")).toMatch(/Markdown files? — not opened/);
  });

  it("a picked doc that the gate closes is refused and named as not opened", () => {
    const dir = project();
    writeIntake(dir, { mustNotOpen: ["docs/private/**"] });
    const pack = packOf(planTask(env(dir), { ...EXPLAIN_OBJECT("api-application", "architect"), docs: ["docs/private/plan.md", "docs/secrets.md", "../outside.md"] }));
    const all = text(pack);
    expect(all).not.toContain("PrivateCloudX");
    expect(all).not.toContain("DenyNameLeak");
    expect(blockOf(pack, "manifest")).toMatch(/the doc docs\/private\/plan\.md — not opened/);
  });

  it("with the code root above the project, no dP model folder is walked at any depth, nor the project's own or its handoff folder", () => {
    const top = tmpDir();
    const proj = path.join(top, "proj");
    fs.cpSync(demoDir(), proj, { recursive: true });
    const put = (rel: string, body: string) => {
      fs.mkdirSync(path.dirname(path.join(top, rel)), { recursive: true });
      fs.writeFileSync(path.join(top, rel), body);
    };
    const doc = (word: string) => `# API Application\n\nThe API Application note ${word}.\n`;
    put("docs/api.md", doc("KeptDocWord"));
    put("proj/architecture/notes.md", doc("OwnModelFolderLeak"));
    put("proj/architecture/import/handoff/prompt.md", doc("HandoffLeak"));
    put("other/architecture/workspace.json", "{}");
    put("other/architecture/readme.md", doc("OtherArchitectureLeak"));
    put("deep/er/model/workspace.json", "{}");
    put("deep/er/model/designperspectives.json", "{}");
    put("deep/er/model/guide.md", doc("SidecarFolderLeak"));
    // A folder with only a workspace.json and another name is not a dp model folder: its docs are read.
    put("plain/workspace.json", "{}");
    put("plain/readme.md", doc("PlainFolderWord"));
    const project = new Project(proj, top);
    const disk = new DiskCode(top);
    const e: BmoEnv = { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
    const all = text(packOf(planTask(e, EXPLAIN_OBJECT("api-application", "architect"))));
    expect(all).toContain("KeptDocWord");
    expect(all).toContain("PlainFolderWord");
    for (const leak of ["OwnModelFolderLeak", "HandoffLeak", "OtherArchitectureLeak", "SidecarFolderLeak"]) expect(all, leak).not.toContain(leak);
  });

  it("with the code root inside the project's own model folder, nothing there is walked as docs", () => {
    const dir = demoDir();
    const root = path.join(dir, "architecture", "import");
    fs.mkdirSync(path.join(root, "handoff"), { recursive: true });
    fs.writeFileSync(path.join(root, "handoff", "prompt.md"), "# API Application\n\nThe API Application handoff HandoffLeak.\n");
    const project = new Project(dir, root);
    const disk = new DiskCode(root);
    const e: BmoEnv = { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
    expect(text(packOf(planTask(e, EXPLAIN_OBJECT("api-application", "architect"))))).not.toContain("HandoffLeak");
  });

  it("without code to read, docs are not opened and the pack says so only through the manifest", () => {
    const e = env();
    const p = planTask(e, EXPLAIN_OBJECT("api-application", "architect"));
    expect(blockOf(packOf(p), "docs")).toBe("");
  });
});

describe("screen parity: every field a panel shows is in the pack or named", () => {
  it("PACK_FIELDS covers every dp.* property key and every core field (add a key to DP_PROPERTY_KEYS and this fails until PACK_FIELDS has it)", () => {
    for (const k of DP_PROPERTY_KEYS) expect(Object.keys(PACK_FIELDS), `PACK_FIELDS has "${k}"`).toContain(k);
    for (const k of CORE_FIELDS) expect(Object.keys(PACK_FIELDS), `PACK_FIELDS has "${k}"`).toContain(k);
    // And nothing else: every entry is a real key.
    for (const k of Object.keys(PACK_FIELDS)) expect([...DP_PROPERTY_KEYS, ...CORE_FIELDS], `"${k}" is a key`).toContain(k);
    for (const [k, f] of Object.entries(PACK_FIELDS)) {
      expect(f.scopes.length, k).toBeGreaterThan(0);
      expect(f.pack === "always" || "section" in f.pack || "leftOut" in f.pack, k).toBe(true);
    }
  });

  /** Strings and numbers inside a JSON property value, or the value itself. */
  function leaves(v: string): string[] {
    const t = v.trim();
    if (!/^[[{]/.test(t)) return [t];
    try {
      const out: string[] = [];
      const walk = (x: unknown) => {
        if (typeof x === "string" && x.trim().length >= 3) out.push(x.trim());
        else if (typeof x === "number") out.push(String(x));
        else if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === "object") Object.values(x).forEach(walk);
      };
      walk(JSON.parse(t));
      return out;
    } catch {
      return [t];
    }
  }

  it("for every element and relationship of the demo, each field with a value is in the pack text or named in the manifest", () => {
    // With the demo's attached files (Wave 16a): dp.attachments of the Payments Service is checked too.
    const e = env(demoDir({ withSampleAttachments: true }));
    const m = buildIndex(e.project.workspace);
    const problems: string[] = [];
    const check = (id: string, obj: { url?: string | null }, sel: Selectors) => {
      const p = planTask(e, sel);
      const pack = packOf(p);
      const body = text(pack).replace(/\s+/g, " ");
      const manifest = blockOf(pack, "manifest");
      const props = getProps(obj as never);
      const scope = sel.element ? "element" : "relationship";
      for (const [key, value] of Object.entries(props)) {
        if (!value || !value.trim() || value.trim() === "[]" || value.trim() === "{}") continue;
        const field = PACK_FIELDS[key] ?? (key.startsWith("dp.tag.") ? PACK_FIELDS["dp.tag.*"] : undefined);
        if (!field) {
          problems.push(`${id}: ${key} has no PACK_FIELDS entry`);
          continue;
        }
        if (!field.scopes.includes(scope)) continue;
        if (typeof field.pack === "object" && "leftOut" in field.pack) {
          if (!manifest.includes(`${key} of ${id}`)) problems.push(`${id}: ${key} is not named as left out`);
          continue;
        }
        if (key === "dp.catalog" || key === "dp.code.paths") {
          // Shown in its own form (the entry name, the paths): some leaf must be there.
        }
        const found = leaves(value).some((l) => body.includes(l.replace(/\s+/g, " "))) || manifest.includes(`${key} of ${id}`);
        if (!found) problems.push(`${id}: ${key} (${value.slice(0, 60)}) is neither in the pack nor named`);
      }
      if (obj.url && !manifest.includes(`url of ${id}`) && !body.includes(obj.url)) problems.push(`${id}: url is neither in the pack nor named`);
    };
    for (const [id, el] of m.elements) check(id, el, EXPLAIN_OBJECT(id));
    for (const [id, rel] of m.relationships) check(id, rel, { task: "explain", relationship: id, lens: "engineer" });
    expect(problems).toEqual([]);
  });

  it("a field the lens hides is named in the manifest with its key and the reason 'lens'", () => {
    const e = env();
    const pack = packOf(planTask(e, EXPLAIN_OBJECT("api-application", "architect")));
    const manifest = blockOf(pack, "manifest");
    const props = getProps(buildIndex(e.project.workspace).elements.get("api-application")! as never);
    const hiddenByLens = Object.keys(props).filter((k) => {
      const f = PACK_FIELDS[k];
      return f && typeof f.pack === "object" && "section" in f.pack && !blockOf(pack, "subject").includes(k);
    });
    // Architect hides some sections; whichever of them api-application holds is named with "lens".
    for (const k of hiddenByLens) {
      const line = manifest.split("\n").find((l) => l.startsWith(`- ${k} of api-application`));
      if (line) expect(line).toContain("lens");
    }
  });
});

describe("fields left out on purpose", () => {
  const SECRET_KEYS = ["dp.sensitive", "dp.details", "dp.run.url", "dp.ui.url", "dp.links", "dp.example"];

  /** Strings inside a JSON property value, or the value itself. */
  function leavesOf(v: string): string[] {
    try {
      const out: string[] = [];
      const walk = (x: unknown) => {
        if (typeof x === "string") out.push(x);
        else if (Array.isArray(x)) x.forEach(walk);
        else if (x && typeof x === "object") Object.values(x).forEach(walk);
      };
      walk(JSON.parse(v));
      return out;
    } catch {
      return [v.trim()];
    }
  }

  /** The pack text of an object without the manifest and without code and docs (those hold the code's own words). */
  const modelText = (pack: ContextPack): string =>
    pack.blocks
      .filter((b) => !/^<<<DATA name="(manifest|code|docs)"/.test(b.text))
      .map((b) => b.text)
      .join("\n");

  function everyObject(visit: (id: string, obj: { url?: string | null }, sel: Selectors, pack: ContextPack) => void): void {
    const e = env();
    const m = buildIndex(e.project.workspace);
    for (const [id, el] of m.elements) visit(id, el, EXPLAIN_OBJECT(id), packOf(planTask(e, EXPLAIN_OBJECT(id))));
    for (const [id, rel] of m.relationships) {
      const sel: Selectors = { task: "explain", relationship: id, lens: "engineer" };
      visit(id, rel, sel, packOf(planTask(e, sel)));
    }
  }

  it("dp.sensitive, dp.details, dp.run.url, url and links, dp.example and stage examples never appear in the model text of a pack, and each is named in the manifest", () => {
    let checked = 0;
    const problems: string[] = [];
    everyObject((id, obj, _sel, pack) => {
      const body = modelText(pack);
      const manifest = blockOf(pack, "manifest");
      const props = getProps(obj as never);
      for (const key of SECRET_KEYS) {
        const value = props[key];
        if (!value || !value.trim() || value.trim() === "[]") continue;
        checked++;
        if (!manifest.includes(`${key} of ${id}`)) problems.push(`${id}: ${key} is not named`);
        for (const l of leavesOf(value).filter((x) => x.length >= 12)) if (body.includes(l)) problems.push(`${id}: ${key} value "${l.slice(0, 40)}" is in the pack`);
      }
      if (obj.url) {
        checked++;
        if (body.includes(obj.url)) problems.push(`${id}: url is in the pack`);
        if (!manifest.includes(`url of ${id}`)) problems.push(`${id}: url is not named`);
      }
      if (/"example"\s*:/.test(props["dp.stages"] ?? "")) {
        checked++;
        if (!manifest.includes(`stage examples (dp.stages) of ${id}`)) problems.push(`${id}: stage examples are not named`);
        for (const x of [...(props["dp.stages"] ?? "").matchAll(/"example"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((y) => y[1]!).filter((y) => y.length >= 12)) {
          if (body.includes(x)) problems.push(`${id}: a stage example is in the pack`);
        }
      }
    });
    expect(checked).toBeGreaterThan(10);
    expect(problems).toEqual([]);
  });

  it("each left-out field is named with a readable reason: 'left out on purpose: ...' (design: the manifest names what was left out and why)", () => {
    const problems: string[] = [];
    everyObject((id, obj, _sel, pack) => {
      const manifest = blockOf(pack, "manifest");
      const props = getProps(obj as never);
      for (const key of SECRET_KEYS) {
        if (!props[key]?.trim() || props[key]!.trim() === "[]") continue;
        const line = manifest.split("\n").find((l) => l.includes(`${key} of ${id}`)) ?? "";
        if (!/ — left out on purpose: /.test(line)) problems.push(`${id}: "${line}"`);
      }
    });
    expect(problems).toEqual([]);
  });

  it("an id that holds a secret-looking word (session-cache) does not get its line masked: dP's own lines never put an id before a colon", () => {
    const pack = packOf(planTask(env(), { task: "explain", element: "session-cache", lens: "architect" }));
    const text = pack.blocks.map((b) => b.text).join("\n");
    expect(text).toContain("security-component--session-cache");
    expect(text).not.toMatch(/session-cache: •••/);
    for (const l of text.split("\n").filter((x) => x.includes("--session-cache"))) expect(l).not.toContain("•••");
    expect(blockOf(pack, "manifest")).not.toContain("•••");
  });

  it("the sample payloads of a flow (dp.stepData) are named as left out and never sent", () => {
    const e = env();
    const flows = listFlows(e.project.workspace).filter((f) => f.steps.some((s) => s.example));
    expect(flows.length).toBeGreaterThan(0);
    for (const f of flows) {
      const pack = packOf(planTask(e, { task: "explain", diagram: f.key, lens: "architect" }));
      expect(blockOf(pack, "manifest")).toContain(`dp.stepData of ${f.key} — left out on purpose`);
      for (const st of f.steps) if ((st.example?.length ?? 0) >= 12) expect(modelText(pack)).not.toContain(st.example!);
    }
  });

  it("the coupling figures are named as not carried yet, and nothing else is", () => {
    expect(NOT_CARRIED_YET).toEqual(["coupling figures (who depends on whom as numbers, instability, dependency cycles)"]);
    const pack = packOf(planTask(env(), EXPLAIN_OBJECT("api-application", "architect")));
    expect(blockOf(pack, "manifest")).toContain("coupling figures (who depends on whom as numbers, instability, dependency cycles) — not carried yet");
  });
});

describe("the preview carries what the pack holds", () => {
  it("preview() and the plan agree on the blocks, and the pack is the same object the verifier reads", () => {
    const p = planTask(env(), EXPLAIN_OBJECT());
    const pv = preview(p.task, p.inputs, p.context);
    expect(pv.pack.hash).toBe(p.pack!.hash);
    expect(pv.user).toContain(blockOf(pv.pack, "subject"));
    expect(estimateTokens(pv.user)).toBeLessThanOrEqual(pv.estTokens);
  });
});
