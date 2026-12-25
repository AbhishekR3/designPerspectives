/** Expected impact in decisions (`impacts:`, Wave 9): the file format and its round trip, what the decision routes accept and refuse, how a change of it is named, and who may set it. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDecision, serializeDecision } from "../../src/core/decisions.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import type { ProjectPermission, RoleDef } from "../../src/shared/permissions.js";
import { dp, gitCommit } from "./exportFixture.js";
import { client, demoDir, ok, type Client, type TestUser } from "./helpers.js";

const decDir = (dir: string) => path.join(dir, "architecture", "decisions");
const decFile = (dir: string, id: string) =>
  path.join(
    decDir(dir),
    fs.readdirSync(decDir(dir)).find((f) => f.startsWith(`${id}-`))!,
  );
const read = (dir: string, id: string) => fs.readFileSync(decFile(dir, id), "utf-8");
/** Put lines into the front matter of a decision, as a person would by hand. */
function byHand(dir: string, id: string, lines: string): void {
  const file = decFile(dir, id);
  fs.writeFileSync(
    file,
    fs
      .readFileSync(file, "utf-8")
      .replace(/^impacts:.*\n/m, "")
      .replace("\n---\n", `\n${lines}\n---\n`),
  );
}

const text = (front: string) => `---\nstatus: proposed\nkind: choice\ndate: 2026-01-02\n${front}---\n\n# Title\n\n## Context\n\nText.\n\n## Decision\n`;
const parse = (front: string) => parseDecision("0001-title.md", text(front));

describe("`impacts:` in a decision file", () => {
  it.each([
    ["a list", "impacts: [Scalability:+1, Simplicity:-0.5]\n", ["Scalability:+1", "Simplicity:-0.5"]],
    ["items in quotes, one with a comma", 'impacts: ["Speed, under load:+1", Cost: total:-2]\n', ["Speed, under load:+1", "Cost: total:-2"]],
    ["items dp cannot read", "impacts: [Scalability:+9, nonsense]\n", ["Scalability:+9", "nonsense"]],
    ["comments and blank lines beside it", "# why\n\nimpacts: [Scalability:+1]\n# after it\n\n", ["Scalability:+1"]],
    ["unknown keys after it", "tags: [data]\nimpacts: [Scalability:+1]\nowner-team: payments\nzz: [a, b]\n", ["Scalability:+1"]],
  ])("reads %s and writes it back byte for byte", (_what, front, impacts) => {
    const d = parse(front);
    expect(d.error).toBeUndefined();
    expect(d.impacts).toEqual(impacts);
    expect(d.impactsRaw).toBeUndefined();
    expect(serializeDecision(d)).toBe(text(front));
  });

  it.each(["impacts: Scalability:+1\n", "impacts: [Scalability:+1\n", "impacts: lots\n", 'impacts: ["a]\n', "# why\nimpacts: {a: 1}\n"])(
    "keeps a value that is no list, as written, and can still read the file: %j",
    (front) => {
      const d = parse(front);
      expect(d.error).toBeUndefined();
      expect(d.impacts).toEqual([]);
      expect(d.impactsRaw).toBe(front.slice(front.indexOf("impacts: ") + "impacts: ".length).trimEnd());
      expect(serializeDecision(d)).toBe(text(front));
    },
  );

  it("reads a block list and writes it as a list", () => {
    const d = parse('impacts:\n  - Scalability:+1\n  - "Simplicity:-1"\n');
    expect(d.impacts).toEqual(["Scalability:+1", "Simplicity:-1"]);
    expect(serializeDecision(d)).toBe(text("impacts: [Scalability:+1, Simplicity:-1]\n"));
  });

  it("reads an empty one as no impacts, and writes it as dp writes any empty list", () => {
    for (const front of ["impacts: []\n", "impacts:\n"]) {
      const d = parse(front);
      expect([d.error, d.impacts, d.impactsRaw]).toEqual([undefined, [], undefined]);
      expect(serializeDecision(d)).toBe(text(""));
    }
  });

  it("is not added to a file that has none", () => {
    const d = parse("tags: [data]\n");
    expect(d.impacts).toEqual([]);
    expect(serializeDecision(d)).toBe(text("tags: [data]\n"));
  });

  it("never puts a decision among the unreadable ones", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Hand written" }));
    for (const value of ["impacts: whatever", "impacts: [x]", "impacts: []", "impacts: [Gone:+1]", "impacts: [a, b"]) {
      byHand(dir, id, value);
      const state = await ok(c.get("/api/state"));
      expect(state.decisions.find((d: any) => d.id === id).error, value).toBeFalsy();
      expect(state.loadErrors, value).toEqual([]);
      expect(new Project(dir).decisions.find((d) => d.id === id)!.error, value).toBeUndefined();
    }
  });
});

const impactsOf = async (c: Client, id: string): Promise<string[]> => (await ok(c.get(`/api/decisions/${id}`))).impacts;

describe("`impacts` through the decision routes", () => {
  it("are stored with the name as the list spells it and the number with its sign", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Queue", impacts: ["scalability:1.50", " SIMPLICITY : \u22120.5 "] }));
    expect(await impactsOf(c, id)).toEqual(["Scalability:+1.5", "Simplicity:-0.5"]);
    expect(read(dir, id)).toContain("\nimpacts: [Scalability:+1.5, Simplicity:-0.5]\n");
    await ok(c.put(`/api/decisions/${id}`, { impacts: ["security:-4"] }));
    expect(await impactsOf(c, id)).toEqual(["Security:-4"]);
    await ok(c.put(`/api/decisions/${id}`, { impacts: [] }));
    expect(read(dir, id)).not.toContain("impacts");
  });

  it.each<[string, unknown, RegExp]>([
    ["an unknown name", ["Speed:+1"], /not in the list of characteristics/],
    ["0", ["Security:0"], /from -4 to \+4/],
    ["5", ["Security:5"], /from -4 to \+4/],
    ["0.3", ["Security:0.3"], /steps of 0\.25/],
    ["no number", ["Security"], /not an expected impact/],
    ["the same one twice", ["Security:+1", "security:-1"], /Two expected impacts are on Security/],
    ["too many", Array.from({ length: 41 }, () => "Security:+1"), /at most 40/],
    ["too long", [`${"x".repeat(200)}:+1`], /longer than 200/],
    ["two lines", ["Security\n:+1"], /one line/],
    ["not a list", "Security:+1", /must be a list/],
    ["not text", [1], /must be text/],
  ])("refuses %s, on a new decision and on a stored one, and changes nothing", async (_what, impacts, why) => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Kept", impacts: ["Modularity:+1"] }));
    const before = read(dir, id);
    const files = fs.readdirSync(decDir(dir));
    for (const res of [await c.post("/api/decisions", { title: "New", impacts }), await c.put(`/api/decisions/${id}`, { title: "Changed", impacts })]) {
      expect(res.status, res.text).toBe(422);
      expect(res.text).toMatch(why);
    }
    expect(read(dir, id)).toBe(before);
    expect(fs.readdirSync(decDir(dir))).toEqual(files);
  });

  it("keep a stored item whose name is gone, so the decision can still be saved", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Old" }));
    byHand(dir, id, "impacts: [Gone:+1, junk]");
    await ok(c.put(`/api/decisions/${id}`, { impacts: ["Gone:+1", "junk", "security:+1"] }));
    expect(await impactsOf(c, id)).toEqual(["Gone:+1", "junk", "Security:+1"]);
    await ok(c.put(`/api/decisions/${id}`, { title: "Renamed", impacts: ["Gone:+1", "junk", "Security:+1"] }));
    // An item that is not stored is still checked.
    const refused = await c.put(`/api/decisions/${id}`, { impacts: ["Gone:+2"] });
    expect(refused.status).toBe(422);
    // Two equal items of a file written by hand stay two, and a list longer than an edit may make can be saved again.
    const many = [...Array.from({ length: 41 }, (_x, i) => `Gone ${i}:+1`), "Security:+1", "Security:+1"];
    byHand(dir, id, `impacts: [${many.join(", ")}]`);
    await ok(c.put(`/api/decisions/${id}`, { title: "Again", impacts: many }));
    expect(await impactsOf(c, id)).toEqual(many);
    byHand(dir, id, "impacts: [Security:+1]");
    // And a second impact on a characteristic that a kept item is about.
    expect((await c.put(`/api/decisions/${id}`, { impacts: ["Security:+1", "security:+2"] })).status).toBe(422);
  });

  it("keep a value that is no list through an edit without them, and replace it through one with them", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Raw" }));
    byHand(dir, id, "impacts: lots of it");
    await ok(c.put(`/api/decisions/${id}`, { context: "Edited." }));
    await ok(c.patch(`/api/decisions/${id}/status`, { status: "accepted" }));
    expect(read(dir, id)).toContain("\nimpacts: lots of it\n");
    await ok(c.put(`/api/decisions/${id}`, { impacts: ["Security:+1"] }));
    expect(read(dir, id)).toContain("\nimpacts: [Security:+1]\n");
    expect(read(dir, id)).not.toContain("lots of it");
    expect((await ok(c.get(`/api/decisions/${id}`))).impactsRaw).toBeUndefined();
    await ok(c.post("/api/undo"));
    expect(read(dir, id)).toContain("\nimpacts: lots of it\n");
    await ok(c.post("/api/redo"));
    expect(read(dir, id)).toContain("\nimpacts: [Security:+1]\n");
  });

  it("cannot be set as raw text by a request", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Sneaky", impactsRaw: "anything" }));
    expect(read(dir, id)).not.toContain("impacts");
  });

  it("in a draft name a characteristic of the draft's own list", async () => {
    const c = client();
    const { id: draft } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const d = c.at(`draft:${draft}`);
    const list = (await ok(d.get("/api/state"))).characteristics;
    await ok(d.put("/api/characteristics", [...list, { name: "Portability", description: "" }]));
    await ok(d.post("/api/decisions", { title: "In the draft", impacts: ["Portability:+1"] }));
    expect((await c.post("/api/decisions", { title: "On main", impacts: ["Portability:+1"] })).status).toBe(422);
  });
});

describe("a text with a carriage return in the front matter", () => {
  it("is written in quotes, so that it adds no line of its own", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Queue", tags: ["one\rproposed-by: Somebody Else\rtwo"] }));
    const read = await ok(client(dir).get(`/api/decisions/${id}`));
    expect(read.tags).toEqual(["one\rproposed-by: Somebody Else\rtwo"]);
    expect(read).not.toHaveProperty("proposedBy", "Somebody Else");
  });
});

describe("a change of the expected impact", () => {
  const changed = async (edit: (c: Client, dir: string, id: string) => Promise<void>) => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Queue" }));
    const { id: draft } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const inDraft = path.join(dir, "architecture", "drafts", draft);
    await edit(c.at(`draft:${draft}`), inDraft, id);
    return (await ok(c.at(`draft:${draft}`, "base").get("/api/changes"))).decisions;
  };

  it("is in the change list as 'Expected impact'", async () => {
    const decisions = await changed(async (d, _dir, id) => void (await ok(d.put(`/api/decisions/${id}`, { impacts: ["Security:+1"] }))));
    expect(decisions).toMatchObject([{ change: "changed", fields: [{ field: "impacts", label: "Expected impact", after: ["Security:+1"] }] }]);
  });

  it("is named too when only a value that is no list changed", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Queue" }));
    byHand(dir, id, "impacts: before");
    const { id: draft } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const file = path.join(dir, "architecture", "drafts", draft, "decisions", path.basename(decFile(dir, id)));
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("impacts: before", "impacts: after"));
    const changes = await ok(c.at(`draft:${draft}`, "base").get("/api/changes"));
    expect(changes.decisions).toMatchObject([{ change: "changed", fields: [{ label: "Expected impact", before: "before", after: "after" }] }]);
  });

  it("is in `dp diff` under 'Expected impact', also for a value that is no list", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/decisions", { title: "Queue" }));
    const { id: other } = await ok(c.post("/api/decisions", { title: "Cache" }));
    byHand(dir, other, "impacts: before");
    gitCommit(dir, "first", "2026-01-01T00:00:00Z");
    await ok(c.put(`/api/decisions/${id}`, { impacts: ["Security:+1"] }));
    byHand(dir, other, "impacts: afterwards");
    const run = dp("diff", dir, "--base", "main");
    const out = run.stdout + run.stderr;
    expect(out.match(/Expected impact/g), out).toHaveLength(2);
    expect(out).toMatch(/Changed \| \d{4} Queue \| Expected impact/);
    expect(out).toMatch(/Changed \| \d{4} Cache \| Expected impact/);
  });
});

const role = (id: string, perms: ProjectPermission[]): RoleDef => ({ id, name: id, permissions: perms, defaultLens: "architect", cannotSee: [] });

describe("who may set the expected impact", () => {
  it("is a person with `decision.propose` on their own proposal, and on no other decision", async () => {
    const dir = demoDir();
    saveRoles(dir, [...presetRoles(), role("proposer", ["open", "decision.propose"]), role("onlyopen", ["open"])], null);
    const users = [
      { name: "admin", role: "architect" },
      { name: "pat", role: "proposer" },
      { name: "sam", role: "proposer" },
      { name: "none", role: "onlyopen" },
    ] as unknown as TestUser[];
    const c = client(dir, { users });
    const [admin, pat, sam, none] = [await c.as("admin"), await c.as("pat"), await c.as("sam"), await c.as("none")];

    const { id } = await ok(pat.post("/api/decisions", { title: "Mine", impacts: ["security:+1"] }));
    await ok(pat.put(`/api/decisions/${id}`, { impacts: ["Security:+2"] }));
    expect(await impactsOf(pat, id)).toEqual(["Security:+2"]);

    const { id: theirs } = await ok(sam.post("/api/decisions", { title: "Sam's" }));
    const { id: settled } = await ok(admin.post("/api/decisions", { title: "Settled", status: "accepted" }));
    const before = [read(dir, id), read(dir, theirs), read(dir, settled)];
    for (const other of [theirs, settled]) expect((await pat.put(`/api/decisions/${other}`, { impacts: ["Security:+1"] })).status).toBe(403);
    expect((await none.put(`/api/decisions/${id}`, { impacts: ["Security:+1"] })).status).toBe(403);
    expect((await none.post("/api/decisions", { title: "No", impacts: ["Security:+1"] })).status).toBe(403);
    expect([read(dir, id), read(dir, theirs), read(dir, settled)]).toEqual(before);
  });
});
