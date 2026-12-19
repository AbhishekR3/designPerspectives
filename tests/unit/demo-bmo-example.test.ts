/** Wave 25a: the demo's example reply (demo/bmo-example/) still matches the demo prompt and is checked as a good answer: every statement cited, none held back. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { client, demoDir, ok } from "./helpers.js";

const EXAMPLE = path.resolve(import.meta.dirname, "../../demo/bmo-example");
const read = (f: string) => fs.readFileSync(path.join(EXAMPLE, f), "utf-8");
const BODY = { task: "explain", element: "session-cache", lens: "architect" };

describe("demo/bmo-example", () => {
  it("its prompt is the one dp writes for Explain on the Session Cache, and its reply is read back with every statement cited", async () => {
    // The demo as `dp serve --demo` copies it, sample notes included (they are part of the pack).
    const c = client(demoDir({ withSampleNotes: true }));
    const pv = await ok(c.post("/api/bmo/preview", { ...BODY, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...BODY, hash: pv.hash }));
    expect(offer.prompt).toBe(read("prompt.md"));
    expect(read("README.md")).toContain(offer.hash);

    const reply = read("reply.json");
    const result = await ok(c.post("/api/bmo/handoff/result", { ...BODY, reply }));
    expect(result.output).toBe("text");
    const a = result.answer;
    expect(a.heldBack).toEqual([]);
    expect(a.counts.heldBack).toBe(0);
    expect(a.shown.length).toBe(JSON.parse(reply).statements.length);
    for (const s of a.shown) {
      expect(s.status).toBe("cited");
      expect(s.cites.every((x: { ok: boolean }) => x.ok)).toBe(true);
    }
  });
});
