/** BMO's reviews, the bytes of a prompt: the same request gives the same prompt and hash for every scope, the hash follows what the prompt holds, and not the clock, a checklist, a person's review or who acknowledged a finding. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildIndex, getJson, STAGES_KEY } from "../../src/core/modelEdits.js";
import { API, CONTAINERS, SYSTEM, accepted, demo, env, shown } from "./bmoReviewFixture.js";
import { client, ok, type Client } from "./helpers.js";

afterEach(() => vi.useRealTimers());

const entries = ["list:loop", "note:entity-trap"];
const shapes = (body: Record<string, unknown>) => [
  { task: "antipattern-review", ...body, entries },
  { task: "check-decisions", ...body, decisions: ["0002", "0005"] },
];

const prompt = (dir: string, body: Record<string, unknown>, draft?: string) => {
  const { pv } = shown(env(dir, draft), body);
  return { system: pv.system, user: pv.user, hash: pv.hash };
};

describe("the same request gives the same bytes", () => {
  const { workspace: ws } = env(demo()).project;
  const connector = [...buildIndex(ws).relationships.values()].find((r) => getJson<unknown>(r, STAGES_KEY).length)?.id;
  const flow = (ws.views.dynamicViews ?? [])[0]?.key;

  const scopes: [string, Record<string, unknown>][] = [
    ["a software system", { element: SYSTEM }],
    ["a container", { element: API }],
    ["a component", { element: "sign-in-controller" }],
    ["the landscape", { diagram: "landscape" }],
    ["a context diagram", { diagram: `context-${SYSTEM}` }],
    ["a container diagram", { diagram: CONTAINERS }],
    ["a component diagram", { diagram: `components-${API}` }],
    ["a code diagram", { diagram: `code-${API}` }],
    ["a connector diagram", { diagram: `connector-${connector}` }],
    ["a flow", { diagram: flow }],
    ["selected boxes and lines", { refs: [API, "database", "single-page-application--sign-in-controller"] }],
  ];

  it.each(scopes)("of %s", (_name, scope) => {
    const dir = demo();
    for (const body of shapes(scope)) {
      const a = prompt(dir, body);
      expect(a.user).toContain('name="to-check"');
      expect(prompt(dir, body)).toEqual(a);
    }
  });

  it("has a connector and a flow to try in the demo", () => {
    expect(connector).toBeDefined();
    expect(flow).toBeDefined();
  });

  it("of an element, for the ratings", () => {
    const dir = demo();
    for (const element of [SYSTEM, API, "sign-in-controller"]) {
      const body = { task: "propose-ratings", element };
      expect(prompt(dir, body)).toEqual(prompt(dir, body));
    }
  });

  it("of what a draft changes", async () => {
    const d = demo();
    const c = client(d);
    const { id } = await ok(c.post("/api/drafts", { title: "Ledger" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "container", parentId: SYSTEM, name: "Ledger" }));
    for (const body of shapes({ changes: true })) expect(prompt(d, body, id)).toEqual(prompt(d, body, id));
  });
});

describe("the hash", () => {
  const body = { task: "antipattern-review", element: SYSTEM, entries };
  const decide = { task: "check-decisions", element: SYSTEM };

  async function changed(change: (c: Client) => Promise<unknown>, asked: Record<string, unknown> = body): Promise<boolean> {
    const dir = demo();
    const c = client(dir);
    const before = prompt(dir, asked).hash;
    await change(c);
    return prompt(dir, asked).hash !== before;
  }

  it("changes with the model", async () => {
    expect(await changed((c) => ok(c.patch(`/api/elements/${API}`, { description: "Something else." })))).toBe(true);
  });
  it("changes with the note on an object", async () => {
    expect(await changed((c) => ok(c.patch(`/api/elements/${API}`, { notes: "Ask the team first." })))).toBe(true);
  });
  it("changes with the text of a reference note that is asked about", async () => {
    expect(await changed((c) => ok(c.put("/api/reference/entity-trap", { signs: "- Another sign." })))).toBe(true);
  });
  it("changes with a decision that is asked about", async () => {
    expect(await changed((c) => ok(c.put("/api/decisions/0002", { consequences: "Another consequence." })), decide)).toBe(true);
  });
  it("changes when a decision is added that the part has to follow", async () => {
    expect(await changed((c) => accepted(c, { title: "One more" }), decide)).toBe(true);
  });
  it("changes with a rule setting", async () => {
    expect(await changed((c) => ok(c.patch("/api/rules-settings", { overrides: { "structure/no-decision": { off: true } } })))).toBe(true);
  });
  it("changes with the order of the entries", () => {
    const dir = demo();
    expect(prompt(dir, { ...body, entries: [...entries].reverse() }).hash).not.toBe(prompt(dir, body).hash);
  });

  it("does not change with a checklist item, a person's review of the same part, or the clock", async () => {
    const dir = demo();
    const c = client(dir);
    const before = [prompt(dir, body), prompt(dir, decide), prompt(dir, { task: "propose-ratings", element: API })];
    const item = await ok(c.post("/api/checklist", { text: "ZEBRA task from BMO", source: "bmo" }));
    await ok(c.patch(`/api/checklist/${item.id}`, { answer: "ZEBRA answer" }));
    const made = await ok(c.post("/api/reviews", { scope: { type: "element", id: SYSTEM }, list: true, notes: ["entity-trap"], findings: [], rules: [], decisions: ["0002"] }));
    const [row, other] = made.rows;
    await ok(c.patch(`/api/checklist/${row.item.id}`, { verdict: "present", answer: "ZEBRA verdict note" }));
    await ok(c.patch(`/api/checklist/${other.item.id}`, { status: "skipped", answer: "ZEBRA skip reason" }));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2028-03-01T12:00:00Z"));
    const after = [prompt(dir, body), prompt(dir, decide), prompt(dir, { task: "propose-ratings", element: API })];
    expect(after).toEqual(before);
    for (const p of after) expect(p.user).not.toContain("ZEBRA");
  });

  it("does not change with the reason, the author or the date of an acknowledgement", async () => {
    const dir = demo();
    const c = client(dir);
    const { findings } = await ok(c.get("/api/findings"));
    const one = findings.find((f: { rule: string }) => f.rule === "structure/no-decision") ?? findings[0];
    await ok(c.post("/api/findings/acknowledge", { finding: one.id, reason: "ZEBRA first reason" }));
    const before = prompt(dir, body);
    const file = path.join(dir, "architecture", "workspace.json");
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("ZEBRA first reason");
    const edited = text
      .replace("ZEBRA first reason", "Quentin says so")
      .replace(/(\\?"date\\?":\s*\\?")\d{4}-\d{2}-\d{2}/g, "$11999-01-01")
      .replace(/(\\?"by\\?":\s*\\?")[^"\\]*/g, "$1Quentin Acker");
    expect(edited).toContain("1999-01-01");
    fs.writeFileSync(file, edited);
    const after = prompt(dir, body);
    expect(after).toEqual(before);
    expect(after.user).not.toContain("Quentin");
  });
});
