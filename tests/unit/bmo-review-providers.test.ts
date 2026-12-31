/** BMO's reviews and the answer's shape on the way out: what each provider's structured output takes of it, an answer written against that shape, and the narrowed shape in the handoff's schema.json. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { providerSchema, restoreAnswer, toProviderValue } from "../../src/assistant/providerBackend.js";
import { handoffPrompt, writeHandoffAt } from "../../src/assistant/handoffBackend.js";
import { reviewAnswer, ratingsAnswer } from "../../src/assistant/fakeBackend.js";
import type { ApiProvider } from "../../src/assistant/settings.js";
import { preview } from "../../src/assistant/tasks.js";
import { API, CONTAINERS, SYSTEM, because, demo, env, shown } from "./bmoReviewFixture.js";
import { tmpDir } from "./helpers.js";

type S = Record<string, any>;
const BODIES = [
  { task: "antipattern-review", diagram: CONTAINERS, entries: ["list:loop", "note:entity-trap"] },
  { task: "check-decisions", element: SYSTEM, decisions: ["0002"] },
  { task: "propose-ratings", element: API },
] as const;
const ANSWERS: Record<string, string> = {
  "antipattern-review": reviewAnswer([
    { entry: "list:loop", verdict: "present", statements: [because("It loops.", API)], remedy: { text: "Cut it." } },
    { entry: "note-1", verdict: "cannot-tell" },
  ]),
  "check-decisions": reviewAnswer([{ entry: "0002", verdict: "holds", statements: [{ text: "Yes.", cites: [{ kind: "model", ref: API, lines: "1-2", quote: "q" }] }] }]),
  "propose-ratings": ratingsAnswer([{ name: "Scalability", current: 3, needed: null, statements: [because("Stateless.", API)] }]),
};

const built = (body: Record<string, unknown>) => {
  const { plan } = shown(env(demo()), body);
  return { plan, built: preview(plan.task, plan.inputs, plan.context) };
};

/** Every node of a schema. */
function nodes(node: unknown): S[] {
  if (!node || typeof node !== "object") return [];
  const n = node as S;
  return [n, ...Object.values(n.properties ?? {}).flatMap(nodes), ...nodes(n.items), ...(n.anyOf ?? []).flatMap(nodes)];
}

describe.each(BODIES)("$task", (body) => {
  const schema = () => built(body).built.schema as S;

  it("names what was asked and how many, never a text of the project", () => {
    const s = schema();
    expect(s.additionalProperties).toBe(false);
    if (body.task === "propose-ratings") return;
    const list = s.properties.results;
    expect(list.minItems).toBe(list.maxItems);
    expect(list.items.properties.entry.enum).toEqual(body.task === "check-decisions" ? ["0002"] : ["list:loop", "note-1"]);
  });

  it.each<ApiProvider>(["anthropic", "openai", "ollama", "openai-compatible"])("is one that %s takes, and its answer comes back in dP's shape", (provider) => {
    const s = schema();
    const sent = providerSchema(provider, s);
    for (const n of nodes(sent)) {
      if (provider === "anthropic") for (const k of ["minItems", "maxItems", "minLength", "maxLength", "pattern", "minimum", "maximum"]) expect(n).not.toHaveProperty(k);
      if (provider === "openai") for (const k of ["minLength", "maxLength", "const"]) expect(n).not.toHaveProperty(k);
      if ((provider === "anthropic" || provider === "openai") && n.properties) {
        expect(n.additionalProperties).toBe(false);
        if (provider === "openai") expect([...n.required].sort()).toEqual(Object.keys(n.properties).sort());
      }
    }
    const answer = JSON.parse(ANSWERS[body.task]!);
    const wire = JSON.stringify(toProviderValue(provider, s, answer));
    const back = JSON.parse(restoreAnswer(provider, s, wire));
    expect(back).toEqual(answer);
  });

  it("is the schema.json of the handoff, and the shape its prompt asks for", () => {
    const { plan, built: b } = built(body);
    const dir = path.join(tmpDir(), "handoff");
    writeHandoffAt(dir, plan.task, b);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "schema.json"), "utf-8"))).toEqual(b.schema);
    const prompt = handoffPrompt(plan.task, b);
    expect(prompt).toContain(body.task === "propose-ratings" ? '{"ratings": [{"name", "current", "needed"' : '{"results": [{"entry", "verdict"');
    expect(prompt).not.toContain("a list of statements");
  });
});

describe("the cite kinds", () => {
  it("of a review are those its prompt has: no scan facts, documents or attached files", () => {
    for (const body of BODIES) {
      const kinds = (built(body).built.schema as S).properties[body.task === "propose-ratings" ? "ratings" : "results"].items.properties.statements.items.properties.cites.items.properties.kind.enum;
      expect(kinds).toEqual(["model", "file", "decision", "note", "sticky", "comment"]);
    }
  });
});
