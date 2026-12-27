/** What a box of the compared version is called when the model shown still has its element (ui/src/drafts/ghostText.ts): it left the diagram, it was not removed. */

import { expect, test } from "vitest";
import { lineOffDiagram, onlyOffDiagram, removedLabel } from "../../ui/src/drafts/ghostText.js";
import type { AppState } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

test("deleting a component takes the box of the system it called off the diagram, but not out of the model", async () => {
  const c = client(demoDir());
  const id = (await ok(c.post("/api/drafts", { title: "No mails" }))).id;
  const draft = c.header("X-DP-Model", `draft:${id}`).header("X-DP-Compare", "base");
  await ok(draft.delete("/api/elements/e-mail-component"));
  const state: AppState = await ok(draft.get("/api/state"));
  const { nodes } = await ok(draft.get("/api/diagrams/components-api-application"));
  const box = (x: string) => nodes.find((n: { id: string }) => n.id === x);
  expect([box("e-mail-component").ghost, box("e-mail-system").ghost]).toEqual([true, true]);
  expect(onlyOffDiagram(box("e-mail-component"), state)).toBe(false);
  expect(onlyOffDiagram(box("e-mail-system"), state)).toBe(true);
  expect(onlyOffDiagram(box("payments-service") ?? { id: "payments-service" }, state)).toBe(false);
  expect(removedLabel(nodes, state)).toBe("Removed or not on this diagram");
  expect(removedLabel([box("e-mail-component")], state)).toBe("Removed");
});

test("a deleted line, a stage, a file and a derived line with nothing left under it are gone; a line that only left the diagram is not", async () => {
  const c = client(demoDir());
  const state: AppState = await ok(c.get("/api/state"));
  const line = state.relationships[0]!.id;
  const off = (id: string, relationshipIds: string[], derived = false) => lineOffDiagram({ id, relationshipIds, derived }, state);
  expect(off(line, [line])).toBe(true);
  expect(off("gone", ["gone"])).toBe(false);
  expect(off("derived", ["gone", line], true)).toBe(true);
  expect(off("derived", ["gone"], true)).toBe(false);
  expect(off("import", [])).toBe(false);
  // Between two stages of a connector, or a step of a flow: not the relationship itself.
  expect(off(`${line}:stage-2`, [line])).toBe(false);
  expect(onlyOffDiagram({ id: "file:sample_code/api/email_sender.py", ghost: true }, state)).toBe(false);
});
