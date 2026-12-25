/** BMO's reviews and a small model: the refusal when the reply has no room, and a prompt that does not fit, which drops whole items and names them, and never a problem that was asked about. */

import { describe, expect, it } from "vitest";
import type { PackItem } from "../../src/assistant/contextPack.js";
import { preview, type ReviewInput } from "../../src/assistant/tasks.js";
import { API, SYSTEM, addNote, blocks, demo, env, shown } from "./bmoReviewFixture.js";
import { client, ok } from "./helpers.js";

const body = { task: "antipattern-review", element: SYSTEM, entries: ["list:loop", "note:entity-trap", "note:big-ball-of-mud"] };
const window = (tokens: number) => ({ passBudgetTokens: 100_000, window: { tokens, source: "typed" as const } });

describe("the reply's room", () => {
  it("refuses more answers than the reply has room for, saying how many", () => {
    const entries = ["list:loop", "list:no-owner", "list:no-clear-job"];
    expect(() => shown(env(), { ...body, entries }, window(1_600))).toThrow(/leaves room for about 2 answers, and this asks about 3/);
    expect(() => shown(env(), { ...body, entries: ["list:loop"] }, window(600))).not.toThrow(/leaves room/);
  });

  it("does not apply to the ratings", () => {
    expect(() => shown(env(), { task: "propose-ratings", element: API }, window(1_600))).not.toThrow();
  });
});

describe.each([1_600, 4_000, 8_000, 12_000, 16_000, 24_000, 32_000, 64_000])("a window of %d tokens", (tokens) => {
  it("sends each problem whole or refuses, and names what it leaves out", () => {
    const entries = tokens < 4_000 ? body.entries.slice(0, 2) : body.entries;
    const { plan, pv } = shown(env(demo()), { ...body, entries }, window(tokens));
    const { pack } = preview(plan.task, plan.inputs, plan.context);
    const sent = blocks(pv.user)["to-check"] ?? "";
    if (pv.tooLarge === null) expect(pv.estTokens).toBeLessThanOrEqual(pv.maxInputTokens ?? 0);
    else expect(pv.tooLarge).toContain("at most");
    expect(sent.split("\n").filter((l) => l.startsWith("### "))).toHaveLength(entries.length);
    const inputs = plan.inputs as ReviewInput;
    for (const item of inputs.toCheck) expect(sent).toContain(item.text.trim());
    const asked: [string, PackItem[]][] = [
      ["subject", inputs.subject],
      ["objects", inputs.objects],
      ["findings", inputs.findings],
      ["coupling", inputs.coupling],
      ["to-check", inputs.toCheck],
      ...Object.entries(inputs.extras ?? {}).flatMap(([name, items]): [string, PackItem[]][] =>
        ["decisions", "notes", "stickies", "comments", "code"].includes(name) ? [[name, items as PackItem[]]] : [],
      ),
    ];
    const placed = new Set(pack.placed);
    for (const [block, items] of asked)
      for (const item of items) {
        if (placed.has(item.key)) continue;
        expect(
          pv.pack.leftOut.some((l) => l.what === item.what || (!!item.group && l.what.includes(item.group.of))),
          `${block}: ${item.key} left out and not named`,
        ).toBe(true);
      }
  });
});

describe("text that is cut in what is asked", () => {
  const filler = "so it is. ".repeat(900);
  const leftOut = (pv: ReturnType<typeof shown>["pv"]) => pv.pack.leftOut.map((l) => `${l.what}: ${l.reason}`).join("\n");

  it("of a decision's long section is named", async () => {
    const dir = demo();
    await ok(client(dir).put("/api/decisions/0002", { consequences: `${filler}ZEBRA-END` }));
    const { pv } = shown(env(dir), { task: "check-decisions", element: SYSTEM, decisions: ["0002"] });
    expect(blocks(pv.user)["to-check"]).not.toContain("ZEBRA-END");
    expect(leftOut(pv)).toContain("decision 0002");
  });

  it("of a note's section is named", async () => {
    const dir = demo();
    await addNote(client(dir), "long", { signs: `${"- a sign\n".repeat(900)}- ZEBRA-END` });
    const { pv } = shown(env(dir), { task: "antipattern-review", element: API, entries: ["note:long"] });
    expect(pv.user).not.toContain("ZEBRA-END");
    expect(leftOut(pv)).toContain('the rest of "Signs to look for" of note-1');
  });

  it("of a decision's alternative is named too", async () => {
    const dir = demo();
    await ok(client(dir).put("/api/decisions/0002", { alternatives: [{ name: "Another way", whyNot: `${"so it is. ".repeat(200)}ZEBRA-END` }] }));
    const { pv } = shown(env(dir), { task: "check-decisions", element: SYSTEM, decisions: ["0002"] });
    expect(blocks(pv.user)["to-check"]).not.toContain("ZEBRA-END");
    expect(leftOut(pv)).toContain("decision 0002");
  });

  it("of a characteristic's meaning is named too", async () => {
    const dir = demo();
    await ok(client(dir).put("/api/characteristics", [{ name: "Scalability", description: `${"so it is. ".repeat(100)}ZEBRA-END` }]));
    const { pv } = shown(env(dir), { task: "propose-ratings", element: API });
    expect(blocks(pv.user).characteristics).not.toContain("ZEBRA-END");
    expect(leftOut(pv)).toContain("characteristic");
  });
});
