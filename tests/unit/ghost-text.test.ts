/** What a box of the compared version is called when the model shown still has its element (ui/src/drafts/ghostText.ts): it left the diagram, it was not removed. */

import { expect, test } from "vitest";
import { onlyOffDiagram, removedLabel } from "../../ui/src/drafts/ghostText.js";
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
