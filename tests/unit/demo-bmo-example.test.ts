/** The demo's example replies (demo/bmo-example/) still match the demo prompts and are checked as good answers: every statement cited, none held back. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REVIEW_LIST } from "../../src/core/designReview.js";
import type { BmoReviewRow } from "../../src/shared/types.js";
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

  it("its review prompt is the one dp writes for dp's list on the API Application, and its reply gives every row, two of them against dp's own check", async () => {
    const c = client(demoDir({ withSampleNotes: true }));
    const body = { task: "antipattern-review", element: "api-application", entries: REVIEW_LIST.map((p) => `list:${p.key}`) };
    const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    expect(offer.prompt).toBe(read("review-prompt.md"));
    expect(read("README.md")).toContain(offer.hash);

    const result = await ok(c.post("/api/bmo/handoff/result", { ...body, reply: read("review-reply.json") }));
    const { answer, review } = result;
    expect(answer.heldBack).toEqual([]);
    for (const s of answer.shown) expect(s.cites.every((x: { ok: boolean }) => x.ok)).toBe(true);
    expect(review.ignored).toEqual([]);
    const rows = review.rows as BmoReviewRow[];
    expect(rows).toHaveLength(REVIEW_LIST.length);
    expect(rows.filter((r) => !r.ok)).toEqual([]);
    expect(new Set(rows.map((r) => r.verdict))).toEqual(new Set(["present", "possible", "not-found", "cannot-tell"]));
    expect(rows.some((r) => r.remedy !== undefined)).toBe(true);
    expect(rows.flatMap((r) => (r.disagreement ? [r.from.id] : []))).toEqual(["loop", "outside-reach"]);
  });
});
