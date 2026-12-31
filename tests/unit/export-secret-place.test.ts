/** What the report of an export says of a flagged text beside its name (Wave 38b, PRO-18): the place of the text, down to the item of a list and the line, and a mark that stays the same for as long as the text does; neither says the text, and the terminal prints neither. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ExportOptions } from "../../src/export/exportHtml.js";
import { factsOf, formatReport } from "../../src/export/exportReport.js";
import type { ExportFacts, ExportSecret } from "../../src/shared/types.js";
import { filesProject, runOneFile, smallProject } from "./exportFixture.js";
import { made, served } from "./exportPageFixture.js";
import { client, ok } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

/** A made-up key, another one for each number. In two pieces: whole, a push of this file would be refused. */
const key = (n: number): string => "sk_live_" + `000${n}aB3dE5fG7hJ2`;

const factsIn = async (dir: string, o: Partial<ExportOptions> = {}): Promise<ExportFacts> => factsOf((await runOneFile(dir, o)).report);
const byField = ({ refused }: ExportFacts): Record<string, ExportSecret> => Object.fromEntries(refused.map((r) => [r.field, r]));
const places = async (dir: string, o: Partial<ExportOptions> = {}): Promise<Record<string, unknown>> => Object.fromEntries((await factsIn(dir, o)).refused.map((r) => [r.field, r.place]));

type Json = Record<string, any>; // the file as it is
function byHand(dir: string, change: (ws: Json) => void): void {
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = JSON.parse(fs.readFileSync(file, "utf-8")) as Json;
  change(ws);
  fs.writeFileSync(file, JSON.stringify(ws, null, 2));
}
const web = (ws: Json): Json => ws.model.softwareSystems[0].containers[0];

describe("the place of a flagged text", () => {
  it("goes into a list, down to the field of the item: by its ID where it has one, else by its number", async () => {
    const { dir, ids } = await smallProject();
    byHand(dir, (ws) => {
      web(ws).properties = {
        "dp.cost": JSON.stringify([
          { item: "Hosting", monthly: 5 },
          { item: "Mail", monthly: 1, note: `The key is ${key(1)}` },
        ]),
        "dp.details": JSON.stringify([
          {
            title: "Hosts",
            columns: ["Name", "Key"],
            rows: [
              ["a", "b"],
              ["c", key(2)],
            ],
          },
        ]),
        "dp.acks": JSON.stringify([{ finding: "gap/notes:web-", rule: "gap/notes", reason: `See ${key(3)}`, by: "Dana", date: "2026-12-01" }]),
        // The value alone looks like nothing: it is one beside its name.
        "dp.links": JSON.stringify([
          { label: "Wiki", url: "https://example.org" },
          { label: "Vault", password: "correct-horse-battery" },
        ]),
      };
      ws.views.containerViews[0].properties = { "dp.stickies": JSON.stringify([{ id: "s1", text: key(4), x: 1, y: 1 }]) };
    });
    const all = await places(dir);
    const of = (name: string) => `element:${ids.web}.${name}`;
    expect(all).toMatchObject({
      [of("dp.cost")]: { kind: "element", id: ids.web, path: ["dp.cost", 1, "note"] },
      [of("dp.details")]: { kind: "element", id: ids.web, path: ["dp.details", 0, "rows", 1, 1] },
      [of("dp.acks")]: { kind: "element", id: ids.web, path: ["dp.acks", "gap/notes:web-", "reason"] },
      [of("dp.links")]: { kind: "element", id: ids.web, path: ["dp.links", 1] },
      [`view:containers-${ids.shop}.dp.stickies`]: { kind: "diagram", id: `containers-${ids.shop}`, path: ["dp.stickies", "s1", "text"] },
    });
  });

  it("says the line of a text that has several, also of one that is JSON, and none for a text of one line", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `One\nTwo\nThe key is ${key(1)}\nFour` }));
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: `The key is ${key(2)}` }));
    await ok(c.patch(`/api/relationships/${ids.r2}`, { example: `{\n  "id": 7,\n  "key": "${key(3)}"\n}` }));
    await ok(c.post("/api/decisions", { title: "Keep it", context: `Because.\n\nThe key is ${key(4)}` }));
    expect(await places(dir)).toEqual({
      [`element:${ids.web}.dp.notes`]: { kind: "element", id: ids.web, path: ["dp.notes"], line: 3 },
      [`element:${ids.api}.dp.notes`]: { kind: "element", id: ids.api, path: ["dp.notes"] },
      [`relationship:${ids.r2}.dp.example`]: { kind: "relationship", id: ids.r2, path: ["dp.example", "key"], line: 3 },
      "decision:0001-keep-it.md": { kind: "decision", id: "0001-keep-it.md", path: ["context"], line: 3 },
    });
  });

  it("of an attached file is where it hangs, and in a text where that shows it", async () => {
    const { dir, c, ids } = await filesProject();
    const held = async (text: string, name: string): Promise<string> => (await ok(c.upload(text, name))).hash;
    const [first, second] = [await held(`token = ${key(1)}`, "a.txt"), await held(`token = ${key(2)}`, "b.txt")];
    await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash: await held("Nothing here", "c.txt"), name: "c.txt" }] }));
    await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash: first, name: "a.txt" }] }));
    await ok(c.post("/api/decisions", { title: "With a file", attachments: { add: [{ hash: second, name: "b.txt" }] } }));
    const all = await places(dir, { with: ["attachments"] });
    expect(all).toEqual({
      [`attachment:${first.slice(0, 12)}`]: { kind: "element", id: ids.db, path: ["dp.attachments", 1, "hash"] },
      [`attachment:${second.slice(0, 12)}`]: { kind: "decision", id: "0002-with-a-file.md", path: ["attachments", 0, "hash"] },
    });
  });

  it("in an export for a role has no number: what the role cannot see is out of the list, so the numbers of the project are others", async () => {
    const { root } = shop();
    const c = client(root);
    const { elements } = await ok(c.get("/api/state"));
    const seen = (elements as { id: string; name: string; kind: string }[]).find((e) => e.kind === "softwareSystem" && !/vault/i.test(e.name))!;
    const cost = [
      { item: "Hosting", monthly: 5 },
      { item: `With ${key(1)}`, monthly: 1 },
    ];
    byHand(root, (ws) => {
      const el = (ws.model.softwareSystems as Json[]).find((s) => s.id === seen.id)!;
      el.properties = { ...el.properties, "dp.cost": JSON.stringify(cost) };
    });
    saveRoles(root, [...presetRoles(), GUEST], null);
    const field = `element:${seen.id}.dp.cost`;
    expect((await places(root, { as: GUEST.id }))[field]).toEqual({ kind: "element", id: seen.id, path: ["dp.cost"] });
  });

  it("never holds a text, and the terminal prints neither a place nor a mark", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { name: key(1), notes: `One\n${key(2)}`, cost: [{ item: key(3), monthly: 5 }] }));
    const { report } = await runOneFile(dir);
    const { refused, hiddenIds } = factsOf(report);
    expect(refused.length).toBeGreaterThan(2);
    expect(JSON.stringify([refused, hiddenIds])).not.toMatch(/sk[-_]live/i);
    const said = formatReport(report);
    for (const { field, mark, place } of refused) {
      expect(said).toContain(`  - ${field}: `);
      expect(said).not.toContain(mark);
      expect(said).not.toContain(JSON.stringify(place!.path));
    }
  });
});

describe("an ID that may be a secret itself", () => {
  it.each([
    ["looks like one", "xoxb-" + "123456789012-123456789012-abcdefghijklmnopqrstuvwx", /xoxb/],
    ["was made from one", "password: " + "hunter2correct", /hunter2/],
  ])("and %s is said by a part of its hash alone, everywhere: the page has it, and knows it by that", async (_how, name, tells) => {
    const { dir, c, ids } = await smallProject();
    const { id } = await ok(c.post("/api/elements", { kind: "softwareSystem", name }));
    expect(id).toMatch(tells);
    const line = await ok(c.post("/api/relationships", { sourceId: ids.ana, destinationId: id, description: "Asks" }));
    await ok(c.patch(`/api/relationships/${line.id}`, { notes: key(1) }));
    const facts = await factsIn(dir);
    expect(JSON.stringify(facts)).not.toMatch(tells);
    const standIn = (of: string) => `hidden-${crypto.createHash("sha256").update(of).digest("hex").slice(0, 12)}`;
    expect(facts.refused.map((r) => r.place)).toEqual(
      expect.arrayContaining([
        { kind: "element", id: standIn(id), path: ["name"] },
        { kind: "relationship", id: standIn(line.id), path: ["dp.notes"] },
      ]),
    );
    // Of every thing whose ID says it: also of those with no text of their own in the report, because an address can hold them.
    expect(facts.hiddenIds).toEqual(expect.arrayContaining([id, line.id, `context-${id}`].map(standIn)));
    expect((await factsIn((await smallProject()).dir)).hiddenIds).toEqual([]);
  });
});

describe("the mark of a flagged text", () => {
  it("is the same for as long as the text is, in each export that this dP makes, and another one once the text is changed", async () => {
    const { dir, ids } = await smallProject();
    const c = served(dir);
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `Uses ${key(1)}` }));
    await ok(c.patch(`/api/elements/${ids.api}`, { notes: `Uses ${key(1)}` }));
    const [webNotes, apiNotes] = [`element:${ids.web}.dp.notes`, `element:${ids.api}.dp.notes`];
    const first = byField((await made(c)).report);
    // Two texts that read the same are two texts: a tick on one is none on the other.
    expect(first[webNotes]!.mark).not.toBe(first[apiNotes]!.mark);
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `Uses ${key(1)}, still` }));
    // Of another app in the same process, as after a look at another project.
    const second = byField((await made(served(dir), { without: ["links"] })).report);
    expect(second[apiNotes]!.mark).toBe(first[apiNotes]!.mark);
    expect(second[webNotes]!.mark).not.toBe(first[webNotes]!.mark);
  });

  it("says nothing about the text: with another key it is another one, and without a key each export has its own", async () => {
    const { dir, c, ids } = await smallProject();
    const text = `Uses ${key(1)}`;
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: text }));
    const field = `element:${ids.web}.dp.notes`;
    const mark = async (markKey?: string) => byField(await factsIn(dir, { markKey }))[field]!.mark;
    const [one, again, other, none, noneAgain] = [await mark("a"), await mark("a"), await mark("b"), await mark(), await mark()];
    expect(one).toMatch(/^[0-9a-f]{32}$/);
    expect(again).toBe(one);
    expect(new Set([one, other, none, noneAgain]).size).toBe(4);
    const plain = [text, `${field}\0${text}`].map((t) => crypto.createHash("sha256").update(t).digest("hex").slice(0, 32));
    expect(plain).not.toContain(one);
  });
});
