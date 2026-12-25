/** BMO's review of what a draft changes, and the scope of a diagram: exactly the changed or drawn boxes and lines, and nothing of the fields that no prompt has (addresses, links, details tables, sample payloads). */

import { describe, expect, it } from "vitest";
import type { ReviewInput } from "../../src/assistant/tasks.js";
import { API, CONTAINERS, SYSTEM, blocks, demo, env, shown } from "./bmoReviewFixture.js";
import { client, ok } from "./helpers.js";

const LINE = "single-page-application--sign-in-controller";
const ask = { task: "antipattern-review", changes: true, entries: ["list:loop"] };

/** Every field a prompt leaves out, with a word that tells it was sent. */
const leftOutFields = {
  url: "https://example.com/ZEBRA-url",
  runUrl: "http://ZEBRA-runurl:8080",
  links: [{ name: "ZEBRA-linkname", url: "https://example.com/?token=ZEBRA-linktoken" }],
  details: [{ title: "T", columns: ["c"], rows: [["ZEBRA-details"]] }],
};

async function draft(change: (on: ReturnType<typeof client>) => Promise<unknown>, dir = demo()) {
  const c = client(dir);
  const { id } = await ok(c.post("/api/drafts", { title: "A change" }));
  await change(c.at(`draft:${id}`));
  return { dir, id };
}

describe("what a draft changes", () => {
  it("is told without addresses, links, details and samples, whether the object is changed, added or removed", async () => {
    const dir = demo();
    await ok(client(dir).patch(`/api/elements/session-cache`, leftOutFields));
    await ok(client(dir).patch(`/api/relationships/${LINE}`, { example: "ZEBRA-removed-sample" }));
    const { id } = await draft(async (on) => {
      await ok(on.patch(`/api/elements/${API}`, { ...leftOutFields, description: "changed" }));
      await ok(on.patch(`/api/relationships/mobile-app--sign-in-controller`, { description: "changed", example: "ZEBRA-sample", stages: [{ name: "one", example: "ZEBRA-stage" }] }));
      await ok(on.delete(`/api/elements/session-cache`));
      await ok(on.delete(`/api/relationships/${LINE}`));
    }, dir);
    const { pv } = shown(env(dir, id), ask);
    expect(pv.user).toContain("Removed by the draft. This is how it was.");
    expect(pv.user).toContain("changed");
    expect(pv.user).not.toContain("ZEBRA");
  });

  it("is the changed objects and lines only, and decisions about them count", async () => {
    const { dir, id } = await draft((on) => ok(on.patch(`/api/elements/${API}`, { description: "changed" })));
    const { plan } = shown(env(dir, id), ask);
    const input = plan.inputs as ReviewInput;
    expect(input.scope).toEqual({ type: "changes", name: 'What the draft "A change" changes' });
    expect(input.objects.map((x) => x.key)).toEqual([`object:${API}`]);
    const decisions = shown(env(dir, id), { task: "check-decisions", changes: true }).plan.inputs as ReviewInput;
    expect(decisions.asked.map((a) => a.from.id)).toEqual(expect.arrayContaining(["0005", "0007"]));
    expect(decisions.asked.map((a) => a.from.id)).not.toContain("0006");
  });

  it("asks about the decisions on what a removed component was in", async () => {
    const { dir, id } = await draft((on) => ok(on.delete("/api/elements/payment-validator")));
    const input = shown(env(dir, id), { task: "check-decisions", changes: true }).plan.inputs as ReviewInput;
    // 0002 and 0005 are about the Payments Service.
    expect(input.asked.map((a) => a.from.id)).toEqual(expect.arrayContaining(["0002", "0005"]));
    expect(blocks(shown(env(dir, id), ask).pv.user).decisions).toContain("### Decision 0005");
  });

  it("does not count a change of a field that is never sent, and says that there is one", async () => {
    const only = await draft((on) => ok(on.patch(`/api/elements/${API}`, { url: "https://example.com/x" })));
    expect(() => shown(env(only.dir, only.id), ask)).toThrow(/fields that are never sent/);
    const { dir, id } = await draft((on) => ok(on.patch(`/api/elements/${API}`, { url: "https://example.com/x", description: "changed" })));
    expect(blocks(shown(env(dir, id), ask).pv.user).manifest).toContain("fields that 1 changed object has and no prompt gets");
  });

  it("does not count moved boxes", async () => {
    const { dir, id } = await draft((on) => ok(on.put(`/api/diagrams/${CONTAINERS}/positions`, { positions: { [API]: { x: 5, y: 5 } } })));
    expect(() => shown(env(dir, id), ask)).toThrow(/changes no box and no line/);
  });
});

describe("a diagram", () => {
  const ids = (body: Record<string, unknown>) => {
    const { plan } = shown(env(), body);
    return (plan.inputs as ReviewInput).objects.map((x) => x.key.replace("object:", ""));
  };

  it("is its boxes and lines: nothing inside a box it draws", () => {
    const landscape = shown(env(), { task: "antipattern-review", diagram: "landscape", entries: ["list:loop"] }).pv;
    const text = blocks(landscape.user).objects ?? "";
    expect(text).toContain(SYSTEM);
    expect(text).not.toContain("sign-in-controller");
    expect(text).not.toContain(`Object: container ${API}`);
  });

  it("of code is its element, of a connector its line", () => {
    expect(ids({ task: "antipattern-review", diagram: "code-sign-in-controller", entries: ["list:loop"] })).not.toContain("accounts-summary-controller");
    const element = shown(env(), { task: "antipattern-review", element: API, entries: ["list:loop"] }).plan.inputs as ReviewInput;
    const code = shown(env(), { task: "antipattern-review", diagram: `code-${API}`, entries: ["list:loop"] }).plan.inputs as ReviewInput;
    expect(code.objects.map((x) => x.key)).toEqual(element.objects.map((x) => x.key));
    expect(code.asked.map((a) => a.dp)).toEqual(element.asked.map((a) => a.dp));
    expect(code.scope).toMatchObject({ type: "diagram", id: `code-${API}` });
  });
});
