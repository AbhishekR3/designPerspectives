/** BMO's reviews, what is never sent: the names of sensitive items, who acknowledged a finding and why, who set the stars and when, a person's verdicts and notes of a review, and the tasks taken from BMO. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AuthorLookup } from "../../src/assistant/packComments.js";
import type { CommentThread } from "../../src/shared/types.js";
import { API, SYSTEM, blocks, demo, env, shown } from "./bmoReviewFixture.js";
import { box, boxes, line, store } from "./detectorFixture.js";
import { client, ok } from "./helpers.js";
import { projectOf } from "./reviewFixture.js";

/** A line that does not encrypt, with sensitive items on it and on a box with a tag for "not encrypted". */
const secrets = () =>
  projectOf({
    containers: [box("a", { sensitive: [{ item: "ZEBRA-on-box", level: "restricted" }] }, { tags: "Element,Container,unencrypted" }), ...boxes("b")],
    lines: [line("a", "b", {}, { technology: "HTTP" }, { sensitive: [{ item: "ZEBRA-on-line", level: "restricted" }] })],
  });

const TITLE = 'found by the check "Sensitive data is encrypted"';

describe("names of sensitive items", () => {
  it("are in no prompt, although dp found the problem that names them", () => {
    const dir = secrets();
    for (const body of [
      { task: "antipattern-review", element: "shop", entries: ["list:unencrypted"] },
      { task: "antipattern-review", refs: ["a", "b", "a--b"], entries: ["list:unencrypted"] },
      { task: "antipattern-review", diagram: "containers-shop", entries: ["list:unencrypted"] },
      { task: "propose-ratings", element: "a" },
    ]) {
      const { pv } = shown(env(dir), body);
      expect(pv.user).not.toContain("ZEBRA");
      expect(pv.system).not.toContain("ZEBRA");
      if (body.task === "antipattern-review") expect(blocks(pv.user).findings).toContain(TITLE);
    }
  });

  it("a finding about who can read or delete sensitive data is told by its check and the boxes, not by the name of the data", () => {
    const dir = projectOf(
      {
        people: boxes("ana"),
        containers: [...boxes("app"), store("db", "database", [{ name: "ZEBRA-cards", kind: "table", sensitive: true }])],
        lines: [line("ana", "app", {}, { technology: "HTTPS" }), line("app", "db", { "ZEBRA-cards": "CRUD" })],
      },
      { presets: { data: true } },
    );
    const { pv } = shown(env(dir), { task: "antipattern-review", element: "shop", entries: ["list:loop"] });
    const { findings } = blocks(pv.user);
    expect(findings).toContain('- found by the check "People who can delete sensitive data", about db, ana, app');
    expect(findings).toContain('- found by the check "Who can read sensitive data", about db, ana, app');
    expect(findings).not.toContain("ZEBRA");
  });

  it("are in no prompt about what a draft changes, adds or removes", async () => {
    const dir = secrets();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Change" }));
    const on = c.at(`draft:${id}`);
    await ok(on.patch("/api/elements/a", { description: "changed", sensitive: [{ item: "ZEBRA-changed", level: "restricted" }] }));
    await ok(on.delete("/api/elements/b"));
    const { pv } = shown(env(dir, id), { task: "antipattern-review", changes: true, entries: ["list:unencrypted"] });
    expect(pv.user).not.toContain("ZEBRA");
  });
});

describe("who and when", () => {
  it("an acknowledged finding is not told, nor who acknowledged it or why", async () => {
    const dir = demo();
    const c = client(dir);
    const { findings } = await ok(c.get("/api/findings"));
    const of = (rule: string) => findings.filter((f: { rule: string }) => f.rule === rule);
    const one = of("structure/no-decision").find((f: { target: { id: string } }) => f.target.id === "mobile-app");
    await ok(c.post("/api/findings/acknowledge", { finding: one.id, reason: "ZEBRA reason" }));
    const { pv } = shown(env(dir), { task: "antipattern-review", element: SYSTEM, entries: ["list:loop"] });
    expect(pv.user).not.toContain("ZEBRA");
    expect(blocks(pv.user).findings).not.toContain("about mobile-app");
    expect(blocks(pv.user).findings).toContain("about single-page-application");
  });

  it("who set the stars, and when, is not sent: by an element, by the lines about it, and by what a draft changes", async () => {
    const dir = demo();
    const c = client(dir);
    env(dir).project.edit((ws) => {
      const el = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((x) => x.id === API)!;
      el.properties = { ...el.properties, "dp.characteristics": JSON.stringify([{ name: "Scalability", rating: 2, by: "Quentin Rater", date: "1999-01-01" }]) };
    });
    expect(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8")).toContain("Quentin Rater");
    for (const body of [
      { task: "antipattern-review", element: API, entries: ["list:loop"] },
      { task: "antipattern-review", element: SYSTEM, entries: ["list:loop"] },
      { task: "antipattern-review", diagram: `containers-${SYSTEM}`, entries: ["list:loop"] },
      { task: "antipattern-review", refs: [API], entries: ["list:loop"] },
      { task: "propose-ratings", element: API },
    ]) {
      const { pv } = shown(env(dir), body);
      expect(pv.user).toContain("Scalability");
      expect(pv.user).not.toContain("Quentin");
      expect(pv.user).not.toContain("1999-01-01");
    }
    const { id } = await ok(c.post("/api/drafts", { title: "Stars" }));
    const on = c.at(`draft:${id}`);
    await ok(on.patch(`/api/elements/${API}`, { characteristic: { name: "Scalability", rating: 4 } }));
    await ok(on.patch(`/api/elements/${API}`, { description: "changed too" }));
    const { pv } = shown(env(dir, id), { task: "antipattern-review", changes: true, entries: ["list:loop"] });
    expect(pv.user).toContain("Characteristics:");
    expect(pv.user).not.toContain("Quentin");
    expect(pv.user).not.toContain("1999-01-01");
  });

  it("a person's verdicts, notes and reasons of a review, and the tasks taken from BMO, are not sent", async () => {
    const dir = demo();
    const c = client(dir);
    await ok(c.post("/api/checklist", { text: "ZEBRA task from BMO", source: "bmo" }));
    const made = await ok(c.post("/api/reviews", { scope: { type: "element", id: SYSTEM }, list: true, notes: ["entity-trap"], findings: [], rules: [], decisions: ["0002"] }));
    const [first, second] = made.rows;
    await ok(c.patch(`/api/checklist/${first.item.id}`, { verdict: "present", answer: "ZEBRA verdict note" }));
    await ok(c.patch(`/api/checklist/${second.item.id}`, { status: "skipped", answer: "ZEBRA skip" }));
    for (const body of [
      { task: "antipattern-review", element: SYSTEM, entries: ["list:loop", "note:entity-trap"] },
      { task: "check-decisions", element: SYSTEM },
      { task: "propose-ratings", element: API },
    ])
      expect(shown(env(dir), body).pv.user).not.toContain("ZEBRA");
  });
});

describe("comments", () => {
  it("of a person who may not edit the model are left out, and the manifest says how many", () => {
    const authors: AuthorLookup = { signIn: true, permissionsOf: (a) => (a === "Ed" ? ["open", "comment", "edit"] : ["open", "comment"]) };
    const thread = (id: string, author: string, text: string): CommentThread => ({
      id,
      kind: "comment",
      target: { type: "element", id: API },
      diagram: null,
      author,
      at: "2026-01-01T10:00:00.000Z",
      text,
      status: "open",
      replies: [],
    });
    const e = { ...env(), authors, comments: [thread("c-1", "Ed", "Words of an editor"), thread("c-2", "Vi", "ZEBRA"), thread("c-3", "Vi", "ZEBRA")] };
    for (const body of [
      { task: "antipattern-review", element: API, entries: ["list:loop"] },
      { task: "check-decisions", element: API },
      { task: "propose-ratings", element: API },
    ]) {
      const { user } = shown(e, body).pv;
      expect(user).toContain("Words of an editor");
      expect(user).not.toContain("ZEBRA");
      expect(blocks(user).manifest).toContain("2 comment threads by people who may not edit the model");
    }
  });
});
