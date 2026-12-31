/** The plan of "Talk it through" (Wave 20): which parts get a round and in which order, how many questions each may ask, what is tangled, what a person adds, and what somebody who cannot see a part gets. No LLM. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BmoEnv } from "../../src/assistant/runTask.js";
import { envSeenBy } from "../../src/assistant/sight.js";
import { capOf, nextCap, planTalk, talkFacts, UNREAD_MAX, type TalkFacts, type TalkPart } from "../../src/assistant/talkPlan.js";
import { updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { sightOf } from "../../src/core/visibleModel.js";
import type { Workspace } from "../../src/core/workspace.js";
import { defaultIntake, writeIntake } from "../../src/import/intake.js";
import { intakePath } from "../../src/import/intake.js";
import { scanRepo, writeEvidence } from "../../src/import/scan.js";
import { TALK_ONLY_MAIN, tangleSentences } from "../../src/shared/talkWords.js";
import { BMO_TALK_LIMITS, type BmoTalkTangle } from "../../src/shared/types.js";
import { demo, env, SYSTEM } from "./bmoReviewFixture.js";
import { SECRET, shop } from "./visibleFixture.js";

const part = (id: string, kind: TalkPart["kind"], parent?: string, more: Partial<TalkPart> = {}): TalkPart => ({
  ...{ id, name: `The ${id}`, kind, children: 0, lines: 1, files: null, code: 0, loop: 0, unlabelled: 0, tangles: [] },
  ...(parent ? { parent } : {}),
  ...more,
});
const factsOf = (...parts: TalkPart[]): TalkFacts => ({ parts, unread: null, scan: "none" });
const ids = (list: readonly { id: string }[]): string[] => list.map((x) => x.id);
const cycle = { tangles: ["cycle"] as BmoTalkTangle[], loop: 1 };

describe("which parts get a round", () => {
  it("goes from the outside in: a system, each of its containers with the components that matter in it, then the next system", () => {
    const plan = planTalk(
      factsOf(
        part("shop", "system", undefined, { children: 2 }),
        part("web", "container", "shop", { code: 1 }),
        part("api", "container", "shop", { children: 3 }),
        part("busy", "component", "api", { lines: 5 }),
        part("quiet", "component", "api", { lines: 4 }),
        part("large", "component", "api", { files: 40 }),
        part("ledger", "system", undefined, { children: 1 }),
        part("book", "container", "ledger", { code: 1 }),
      ),
    );
    expect(ids(plan.rounds)).toEqual(["shop", "web", "api", "busy", "large", "ledger", "book"]);
    expect(plan.rounds.every((r) => r.by === "plan" && !r.skipped)).toBe(true);
    expect(plan.listed).toEqual([]);
    expect(plan.rounds[2]!.deeper).toEqual([{ id: "quiet", name: "The quiet", kind: "component" }]);
    expect(plan.rounds.map((r) => r.parent?.id)).toEqual([undefined, "shop", "shop", "api", "api", undefined, "ledger"]);
  });

  it("leaves out a container of which the model says nothing but its name, unless it is in a loop; and a system with no containers, unless no system has any", () => {
    const shopParts = [part("shop", "system", undefined, { children: 3 }), part("a", "container", "shop"), part("b", "container", "shop", cycle), part("c", "container", "shop", { code: 1 })];
    expect(ids(planTalk(factsOf(...shopParts, part("alone", "system"))).rounds)).toEqual(["shop", "b", "c"]);
    expect(ids(planTalk(factsOf(part("alone", "system"), part("other", "system"))).rounds)).toEqual(["alone", "other"]);
    expect(planTalk(factsOf())).toEqual({ rounds: [], listed: [] });
  });

  it("takes three components of a container, those with the most reasons first, and lists the others", () => {
    const comps = [
      part("lines-9", "component", "api", { lines: 9 }),
      part("both", "component", "api", { lines: 5, ...cycle }),
      part("lines-7", "component", "api", { lines: 7 }),
      part("lines-8", "component", "api", { lines: 8 }),
    ];
    const plan = planTalk(factsOf(part("shop", "system", undefined, { children: 1 }), part("api", "container", "shop", { children: 4 }), ...comps));
    expect(ids(plan.rounds)).toEqual(["shop", "api", "lines-9", "both", "lines-8"]);
    expect(ids(plan.listed)).toEqual(["lines-7"]);
  });

  it("makes 40 rounds at most: the systems first, then the containers, then the components, and what is over is listed", () => {
    const containers = Array.from({ length: 39 }, (_, i) => part(`c${String(i).padStart(2, "0")}`, "container", "shop", { children: 1 }));
    const parts = [
      part("shop", "system", undefined, { children: 39 }),
      ...containers.flatMap((c, i) => (i ? [c] : [c, part("busy", "component", c.id, { lines: 9 })])),
      part("last", "system", undefined, { children: 1 }),
    ];
    const plan = planTalk(factsOf(...parts));
    expect(plan.rounds).toHaveLength(BMO_TALK_LIMITS.rounds);
    expect(ids(plan.rounds)).toContain("last");
    expect(ids(plan.listed)).toEqual(["busy", "c38"]);
    // A person can still add one of them, and the plan loses none for it.
    const added = planTalk(factsOf(...parts), { added: ["busy"] });
    expect(added.rounds).toHaveLength(BMO_TALK_LIMITS.rounds + 1);
    expect(ids(added.rounds).slice(0, 3)).toEqual(["shop", "c00", "busy"]);
  });
});

describe("what a person does to the plan", () => {
  const parts = [
    part("shop", "system", undefined, { children: 2 }),
    part("api", "container", "shop", { children: 2 }),
    part("one", "component", "api"),
    part("two", "component", "api"),
    part("mail", "container", "shop"),
    part("alone", "system"),
  ];

  it("puts an added part after the round of the part it is in, or at the end when that has none, and says who added it", () => {
    const plan = planTalk(factsOf(...parts), { added: ["alone", "two", "mail"] });
    expect(ids(plan.rounds)).toEqual(["shop", "api", "two", "mail", "alone"]);
    expect(plan.rounds.map((r) => r.by)).toEqual(["plan", "plan", "person", "person", "person"]);
    expect(plan.rounds[2]!.why).toBe("You added it.");
  });

  it("keeps a part that was asked about, takes no ID the model does not have, and gives back what was skipped", () => {
    const plan = planTalk(factsOf(...parts), { added: ["gone", "api"], asked: ["one", "gone"], skipped: ["api"] });
    expect(ids(plan.rounds)).toEqual(["shop", "api", "one"]);
    expect(plan.rounds.map((r) => [r.by, r.skipped])).toEqual([
      ["plan", false],
      ["plan", true],
      ["plan", false],
    ]);
  });
});

describe("how many questions", () => {
  const of = (children: number, files: number | null, n = 0) => ({ children, files, tangles: (["cycle", "unmapped-code", "unlabelled-lines", "no-key-code"] as BmoTalkTangle[]).slice(0, n) });

  it("is 3, one more for a large part and one for a very large one, one more for each thing that is tangled, and 8 at most", () => {
    expect([of(0, null), of(5, 49), of(6, null), of(0, 50), of(6, 50), of(15, null), of(0, 200)].map(capOf)).toEqual([3, 3, 4, 4, 4, 5, 5]);
    expect([of(0, 0, 1), of(0, 0, 4), of(15, 200, 4)].map(capOf)).toEqual([4, 7, 8]);
  });

  it("is 4 for more questions, and a round has 16 in all", () => {
    expect(nextCap(of(0, null), [])).toBe(3);
    expect(nextCap(of(0, null), [3])).toBe(4);
    expect(nextCap(of(0, null), [8, 4])).toBe(4);
    expect(nextCap(of(0, null), [8, 4, 1])).toBe(3);
    expect(nextCap(of(0, null), [8, 4, 4])).toBe(0);
  });
});

describe("the facts, from a project", () => {
  const factOf = (facts: TalkFacts, id: string): TalkPart => facts.parts.find((p) => p.id === id)!;

  it("plans the demo: the same rounds each time, a reason for each, and nothing about an outside system", () => {
    const dir = demo();
    const e = env(dir);
    const facts = talkFacts(e);
    const plan = planTalk(facts);
    expect(ids(plan.rounds)).toEqual([
      SYSTEM,
      "api-application",
      "payments-service",
      "payment-orchestrator",
      "notification-service",
      "channel-router",
      "statement-job",
      "analytics-platform",
      "pipeline-worker",
    ]);
    expect(planTalk(talkFacts(env(dir)))).toEqual(plan);
    // No scan yet: dp knows no number of files, which is not the same as none.
    expect([facts.scan, facts.unread]).toEqual(["none", null]);
    for (const r of plan.rounds) expect([r.counts.files, r.why.endsWith("."), r.cap >= 3 && r.cap <= 8]).toEqual([null, true, true]);
    expect(ids(facts.parts as TalkPart[])).not.toContain("monitoring-platform");
  });

  it("counts a line between others for a part that does a step of it, once, and for nobody who has both ends or one of them", () => {
    const lines = (e: BmoEnv): Record<string, number> => Object.fromEntries(talkFacts(e).parts.map((p) => [p.id, p.lines]));
    // Ten components of the Statement Job do the steps of the line from the mainframe to the store, three of the Pipeline Worker those of the line into the warehouse.
    expect(lines(env())).toMatchObject({
      "statement-job": 1,
      "batch-fetcher": 1,
      "store-uploader": 1,
      "statement-store": 2,
      "pipeline-worker": 1,
      "pii-masker": 1,
      "data-warehouse": 1,
      "analytics-platform": 1,
    });
    expect(planTalk(talkFacts(env())).rounds.find((r) => r.id === "statement-job")!.counts.lines).toBe(1);

    const step =
      (id: string, ...by: string[]) =>
      (ws: Workspace) =>
        updateRelationship(ws, id, { description: "Uses", stages: by.map((elementId, i) => ({ name: `Step ${i}`, elementId })) });
    const [without, one] = [lines(env(shop().root)), talkFacts(env(shop(step("page--orders", "payments", "payments")).root))];
    expect([without.payments, factOf(one, "payments").lines]).toEqual([3, 4]);
    expect(["web", "api", "shop"].map((id) => factOf(one, id).lines)).toEqual(["web", "api", "shop"].map((id) => without[id]));
    // Its round looks at the line, so a line that says nothing is one of its riddles too.
    expect([factOf(one, "payments").unlabelled, factOf(one, "payments").tangles.includes("unlabelled-lines")]).toEqual([1, true]);

    // A line to a part that this person cannot see is not there for them, and a step of it says nothing.
    const hidden = env(shop(step("orders--vault", "page")).root);
    expect(factOf(talkFacts(hidden), "page").lines).toBe(3);
    expect(factOf(talkFacts(envSeenBy(hidden, sightOf(hidden.project, SECRET))), "page").lines).toBe(2);
  });

  it("is about the main model only", () => {
    const e = env();
    expect(() => talkFacts({ ...e, view: { ...e.view, ref: "ref:HEAD" } })).toThrow(TALK_ONLY_MAIN);
  });

  const withCode = () => {
    const project = shop((ws, sc) => {
      updateRelationship(ws, "orders--payments", { description: "Uses" });
      updateElement(ws, sc, "orders", { keyCode: [{ path: "src/orders/a.ts", name: "a" }] });
    });
    const write = (rel: string) => {
      fs.mkdirSync(path.dirname(path.join(project.root, rel)), { recursive: true });
      fs.writeFileSync(path.join(project.root, rel), "export const a = 1;\n");
    };
    ["src/orders/a.ts", "src/orders/b.ts", "src/loose.ts", "src/web/page.ts", "src/vault/keys.ts", "tools/one.ts", "tools/two.ts", "private/x.ts"].forEach(write);
    const e = env(project.root);
    writeEvidence(project.root, scanRepo(e.disk, defaultIntake()));
    return env(project.root);
  };
  it("counts the source files of a part with those of what is in it, says what no part has, and what is tangled", () => {
    const facts = talkFacts(withCode());
    expect(facts.scan).toBe("used");
    expect(facts.unread).toEqual(["tools", "private"]);
    expect(Object.fromEntries(facts.parts.map((p) => [p.id, p.files]))).toMatchObject({ web: 1, api: 3, orders: 2, payments: 0, vault: 1 });
    expect(factOf(facts, "api")).toMatchObject({ children: 2, unlabelled: 1, code: 1 });
    expect(factOf(facts, "api").tangles).toContain("unlabelled-lines");
    // It has key code in a component, so it is not said to have none; the page has a code path and none.
    expect(factOf(facts, "api").tangles).not.toContain("no-key-code");
    expect(factOf(facts, "web").tangles).toContain("no-key-code");
    for (const p of facts.parts) expect(tangleSentences(p)).toHaveLength(p.tangles.length);
  });

  it("names no folder that is closed now, though the scan has it, and says nothing of the scan when dP cannot tell what is closed", () => {
    const e = withCode();
    writeIntake(e.project.root, { ...defaultIntake(), mustNotOpen: ["private/**"] });
    expect(talkFacts(e).unread).toEqual(["tools"]);
    fs.writeFileSync(intakePath(e.project.root), "not JSON");
    const facts = talkFacts(e);
    expect([facts.scan, facts.unread, facts.parts.every((p) => p.files === null)]).toEqual(["none", null, true]);
  });

  it("names a file by itself when some part has other files of its folder", () => {
    const e = withCode();
    e.project.edit((ws, sc) => updateElement(ws, sc, "api", { codePaths: ["src/orders"] }));
    expect(talkFacts(env(e.project.root)).unread).toEqual(["tools", "private", "src/loose.ts"]);
  });

  it("names at most a few folders that no part has", () => {
    const e = withCode();
    for (let i = 0; i < UNREAD_MAX + 5; i++) {
      fs.mkdirSync(path.join(e.project.root, `more${i}`));
      fs.writeFileSync(path.join(e.project.root, `more${i}/a.ts`), "export {};\n");
    }
    writeEvidence(e.project.root, scanRepo(e.disk, defaultIntake()));
    expect(talkFacts(e).unread).toHaveLength(UNREAD_MAX);
  });

  it("gives somebody who cannot see a part a plan of what they see: no word of the part, no number of files, and nothing of the scan", () => {
    const whole = withCode();
    const facts = talkFacts(envSeenBy(whole, sightOf(whole.project, SECRET)));
    expect([facts.scan, facts.unread]).toEqual(["not-shown", null]);
    expect(facts.parts.every((p) => p.files === null)).toBe(true);
    expect(JSON.stringify([facts, planTalk(facts, { added: ["vault", "keys"], asked: ["vault"] })])).not.toMatch(/vault|keys"/);
    expect(factOf(facts, "shop").children).toBe(2);
    expect(factOf(talkFacts(whole), "shop").children).toBe(3);
  });
});
