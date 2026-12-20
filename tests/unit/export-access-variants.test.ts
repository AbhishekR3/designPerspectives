/** A static export (Wave 4) carries the data access letters, a condition on a line and a variant pair of flows in its /state, and the condition and the steps in the diagram data of a line diagram and a flow. */
import { describe, expect, it } from "vitest";
import { readAnswers } from "../../src/export/exportReport.js";
import type { AppState, Diagram } from "../../src/shared/types.js";
import { client, ok } from "./helpers.js";
import { shop } from "./accessFixture.js";
import { writeOut } from "./exportFixture.js";

describe("the export of a project with letters, a condition and a variant pair", () => {
  it("has them in /state and in the diagrams' data", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "CU" },
          { asset: "users", mode: "read" },
        ],
      }),
    );
    await ok(c.patch(`/api/relationships/${s.rel.webApi}`, { condition: { flag: "checkout-v2", value: "on" } }));
    const { key } = await ok(c.post("/api/flows", { title: "Checkout" }));
    await ok(
      c.put(`/api/flows/${key}`, {
        steps: [
          { relationshipId: s.rel.webApi, description: "Places the order" },
          { relationshipId: s.rel.apiDb, description: "Stores it" },
        ],
      }),
    );
    const b = await ok(c.post(`/api/flows/${key}/variants`, { label: "B" }));

    const { result } = await writeOut(s.dir);
    const { answers } = readAnswers(result.files);
    const state = answers.get("/state") as AppState;
    const line = (id: string) => state.relationships.find((r) => r.id === id)!;
    expect(line(s.rel.apiDb).dataAccess).toEqual([
      { asset: "orders", mode: "write", ops: "CU" },
      { asset: "users", mode: "read", ops: "R" },
    ]);
    expect(line(s.rel.webApi).condition).toEqual({ flag: "checkout-v2", value: "on" });
    const flows = state.flows;
    expect(flows.find((f) => f.key === key)).toMatchObject({ variant: "A", variantOf: "Checkout" });
    expect(flows.find((f) => f.key === b.key)).toMatchObject({ variant: "B", variantOf: "Checkout", title: "Checkout, variant B" });

    const containers = answers.get("/diagrams/containers-shop") as Diagram;
    expect(containers.edges.find((e) => e.id === s.rel.webApi)!.conditions).toEqual({ chips: ["checkout-v2 = on"], flags: ["checkout-v2"], plain: false });
    const flow = answers.get(`/diagrams/${b.key}`) as Diagram;
    expect(flow.edges.find((e) => e.id === s.rel.webApi)).toMatchObject({ steps: [1], conditions: { chips: ["checkout-v2 = on"], plain: false } });
    expect(flow.flow).toMatchObject({ key: b.key, variant: "B", variantOf: "Checkout" });
  });
});
