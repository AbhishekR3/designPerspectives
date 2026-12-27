/** The entries of the diagram list (ui/src/common/diagramRows.ts): "(empty)" stands only at a containers diagram with nothing inside, not at the context diagram that a lens without containers shows in its place. */

import { describe, expect, test } from "vitest";
import { diagramRows } from "../../ui/src/common/diagramRows.js";
import type { AppState, DiagramInfo } from "../../ui/src/types.js";
import { client, demoDir, ok } from "./helpers.js";

const state = async () => ok(await client(demoDir()).get("/api/state")) as Promise<AppState>;

describe("diagramRows", () => {
  test("a lens with containers: a system with nothing inside is one entry, its containers diagram, marked empty", async () => {
    const s = await state();
    const { rows, hidden } = diagramRows(s, () => true);
    const mail = rows.filter((r) => r.d.scope === "e-mail-system");
    expect(mail.map((r) => [r.d.key, r.empty])).toEqual([["containers-e-mail-system", true]]);
    expect(rows.find((r) => r.d.key === "containers-internet-banking-system")?.empty).toBe(false);
    expect(hidden).toBe(0);
  });

  test("a lens without containers, such as Business: the context diagram has boxes and lines, so it is not marked empty", async () => {
    const s = await state();
    const levels = s.lenses.find((l) => l.id === "business")!.visibleLevels as string[];
    expect(levels).not.toContain("container");
    const { rows } = diagramRows(s, (d: DiagramInfo) => levels.includes(d.level));
    expect(rows.map((r) => r.d.key)).toContain("context-e-mail-system");
    expect(rows.filter((r) => r.empty)).toEqual([]);
  });
});
