/** One file per comment thread and checklist item (REC-01, REC-05): the single file of an earlier dp, read-only stores, and files dp cannot read. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ChecklistStore, checklistPath, MAX_ITEMS, STARTERS } from "../../src/core/checklist.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { stableJson } from "../../src/core/util.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";

const target = { type: "element", id: "api-application" };

/** What differs between the two stores, so each test runs on both. */
interface Kind {
  name: "comments" | "checklist";
  /** The list's key, in the API answer and in the old single file. */
  key: "threads" | "items";
  prefix: "c" | "k";
  unit: "thread" | "item";
  folder(root: string): string;
  /** A valid record with this ID, as an earlier dp or a hand edit wrote it. */
  record(id: string, text: string): object;
  /** A POST body that adds a record. */
  body(text: string): object;
  /** The writes the API makes to one record, each to be refused for record `id`. */
  writes(c: Client, id: string): Promise<{ status: number; json: () => any }>[];
  store(folder: string, opts?: { readOnly?: boolean; now?: () => number }): { list(): { id: string; text: string }[]; add(text: string): unknown; problems(): unknown[] };
}

const KINDS: Kind[] = [
  {
    name: "comments",
    key: "threads",
    prefix: "c",
    unit: "thread",
    folder: commentsPath,
    record: (id, text) => ({ id, kind: "idea", target, author: "A", at: "2026-01-01T00:00:00.000Z", text, status: "open" }),
    body: (text) => ({ kind: "comment", target, text }),
    writes: (c, id) => [
      c.post(`/api/comments/${id}/replies`, { text: "hi" }),
      c.patch(`/api/comments/${id}`, { status: "resolved" }),
      c.patch(`/api/comments/${id}`, { text: "new words" }),
      c.delete(`/api/comments/${id}`),
    ],
    store: (folder, opts) => {
      const s = new CommentStore(folder, opts);
      return { list: () => s.list(), add: (text) => s.add({ kind: "comment", target, text, author: "A" }), problems: () => s.problems() };
    },
  },
  {
    name: "checklist",
    key: "items",
    prefix: "k",
    unit: "item",
    folder: checklistPath,
    record: (id, text) => ({ id, kind: "task", section: "My items", text, status: "open", source: "person", author: "A", at: "2026-01-01T00:00:00.000Z" }),
    body: (text) => ({ text }),
    writes: (c, id) => [c.patch(`/api/checklist/${id}`, { status: "done" }), c.patch(`/api/checklist/${id}`, { text: "new words" }), c.delete(`/api/checklist/${id}`)],
    store: (folder, opts) => {
      const s = new ChecklistStore(folder, opts);
      return { list: () => s.list(), add: (text) => s.add({ text, author: "A" }), problems: () => s.problems() };
    },
  },
];

const api = (k: Kind) => `/api/${k.name}`;
const legacyOf = (root: string, k: Kind) => `${k.folder(root)}.json`;
const oldText = (k: Kind) => JSON.stringify({ [k.key]: [k.record(`${k.prefix}-0000000001`, "old")] });
const ignored = (k: Kind) => ({
  file: `architecture/${k.name}.json`,
  reason: `${k.name}.json from an earlier dp is beside ${k.name}/ and is ignored; copy any ${k.unit}s you need by hand, then delete it.`,
});

/** Every file under `architecture/` with its bytes, to show that nothing on disk changed. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(root, p)] = fs.readFileSync(p).toString("base64");
    }
  };
  walk(path.join(root, "architecture"));
  return out;
}

describe.each(KINDS)("the single $name.json of an earlier dp", (k) => {
  it("a GET while it is not split yet changes nothing on disk", async () => {
    const dir = demoDir();
    fs.writeFileSync(legacyOf(dir, k), oldText(k));
    const before = snapshot(dir);
    const c = client(dir);
    const list = await ok(c.get(api(k)));
    expect(list[k.key].map((r: any) => r.text)).toEqual(["old"]);
    expect(list.unreadable).toBeUndefined();
    await ok(c.get(api(k)));
    expect(snapshot(dir)).toEqual(before);
    expect(fs.existsSync(k.folder(dir))).toBe(false);
  });

  it("a write refused before any file is written does not split it", async () => {
    const dir = demoDir();
    fs.writeFileSync(legacyOf(dir, k), oldText(k));
    const before = snapshot(dir);
    const c = client(dir);
    expect((await c.post(api(k), { ...k.body("   ") })).status).toBe(422);
    expect((await c.patch(`${api(k)}/${k.prefix}-0000000001`, {})).status).toBe(422);
    expect((await c.patch(`${api(k)}/${k.prefix}-00000000ff`, { text: "gone" })).status).toBe(404);
    expect(snapshot(dir)).toEqual(before);
  });

  it("beside a folder that has records it is ignored and listed, writes go to the folder, and it is never touched", async () => {
    const dir = demoDir();
    const c = client(dir);
    const made = await ok(c.post(api(k), k.body("in the folder")));
    const legacy = legacyOf(dir, k);
    fs.writeFileSync(legacy, oldText(k));
    const list = await ok(c.get(api(k)));
    expect(list[k.key].map((r: any) => r.text)).toEqual(["in the folder"]);
    expect(list.unreadable).toEqual([ignored(k)]);
    const added = await ok(c.post(api(k), k.body("added after")));
    await ok(c.patch(`${api(k)}/${made.id}`, { text: "changed" }));
    expect(fs.readdirSync(k.folder(dir)).sort()).toEqual([`${made.id}.json`, `${added.id}.json`].sort());
    expect(fs.readFileSync(legacy, "utf-8")).toBe(oldText(k));
    expect(fs.existsSync(`${legacy}.migrated`)).toBe(false);
  });

  it("the split never writes over an earlier .migrated file: it takes the next free name", () => {
    const dir = tmpDir();
    const folder = k.folder(dir);
    const legacy = legacyOf(dir, k);
    fs.mkdirSync(path.dirname(legacy));
    fs.writeFileSync(legacy, oldText(k));
    fs.writeFileSync(`${legacy}.migrated`, "from an earlier split");
    k.store(folder).add("new");
    expect(fs.existsSync(legacy)).toBe(false);
    expect(fs.readFileSync(`${legacy}.migrated`, "utf-8")).toBe("from an earlier split");
    expect(fs.readFileSync(`${legacy}.migrated-2`, "utf-8")).toBe(oldText(k));
    expect(
      k
        .store(folder)
        .list()
        .map((r) => r.text),
    ).toEqual(["old", "new"]);
  });

  it("a record with an empty ID is left out, and the split still works; the record stays in the .migrated file", () => {
    const dir = tmpDir();
    const folder = k.folder(dir);
    const legacy = legacyOf(dir, k);
    fs.mkdirSync(path.dirname(legacy));
    const text = JSON.stringify({ [k.key]: [k.record("", "no id"), k.record(`${k.prefix}-0000000001`, "old")] });
    fs.writeFileSync(legacy, text);
    expect(
      k
        .store(folder)
        .list()
        .map((r) => r.text),
    ).toEqual(["old"]);
    k.store(folder).add("new");
    expect(fs.readFileSync(`${legacy}.migrated`, "utf-8")).toBe(text);
    expect(
      k
        .store(folder)
        .list()
        .map((r) => r.text),
    ).toEqual(["old", "new"]);
  });

  it("a --read-only server reads it as it is, refuses writes and changes nothing", async () => {
    const dir = demoDir();
    fs.writeFileSync(legacyOf(dir, k), oldText(k));
    const before = snapshot(dir);
    const ro = client(dir, { readOnly: true });
    expect((await ok(ro.get(api(k))))[k.key].map((r: any) => r.text)).toEqual(["old"]);
    expect((await ro.post(api(k), k.body("new"))).status).toBe(403);
    for (const r of await Promise.all(k.writes(ro, `${k.prefix}-0000000001`))) expect(r.status).toBe(403);
    expect(snapshot(dir)).toEqual(before);
  });

  it("a read-only store refuses a write with a message and does not split it", () => {
    const dir = tmpDir();
    const legacy = legacyOf(dir, k);
    fs.mkdirSync(path.dirname(legacy));
    fs.writeFileSync(legacy, oldText(k));
    const store = k.store(k.folder(dir), { readOnly: true });
    expect(store.list().map((r) => r.text)).toEqual(["old"]);
    expect(() => store.add("new")).toThrow(`This server is read-only: the ${k.name === "comments" ? "comments" : "checklist items"} cannot be changed.`);
    expect(fs.readFileSync(legacy, "utf-8")).toBe(oldText(k));
    expect(fs.existsSync(k.folder(dir))).toBe(false);
    expect(store.problems()).toEqual([]);
  });
});

describe("an old comments.json with many threads", () => {
  it("a read-only store lists 150,000 of them, more than one call takes as arguments", () => {
    // Its records were once spread into one push, which throws past about 120,000 (security review of Wave 34, finding B).
    const k = KINDS[0]!;
    const dir = tmpDir();
    const legacy = legacyOf(dir, k);
    fs.mkdirSync(path.dirname(legacy));
    const n = 150_000;
    fs.writeFileSync(legacy, JSON.stringify({ [k.key]: Array.from({ length: n }, (_, i) => k.record(`${k.prefix}-${i.toString(16).padStart(10, "0")}`, "x")) }));
    expect(k.store(k.folder(dir), { readOnly: true }).list()).toHaveLength(n);
  });
});

describe.each(KINDS)("a $name record file dp cannot read", (k) => {
  const id = `${k.prefix}-00000000aa`;
  const cases: [string, () => string, string][] = [
    ["is not valid JSON", () => '{"id": ', "it is not valid JSON"],
    ["has the wrong shape", () => JSON.stringify({ id, note: "no text, no time" }), `it is not a valid ${k.unit}`],
    ["holds another ID", () => stableJson(k.record(`${k.prefix}-00000000bb`, "moved by hand") as Record<string, unknown>), "the id in it is not its file name"],
  ];
  for (const [what, content, reason] of cases) {
    it(`${what}: it is listed, the others keep working, and writes to it are refused`, async () => {
      const dir = demoDir();
      const c = client(dir);
      const good = await ok(c.post(api(k), k.body("fine")));
      const file = path.join(k.folder(dir), `${id}.json`);
      const text = content();
      fs.writeFileSync(file, text);
      const list = await ok(c.get(api(k)));
      expect(list[k.key].map((r: any) => r.id)).toEqual([good.id]);
      expect(list.unreadable).toEqual([{ file: `architecture/${k.name}/${id}.json`, reason }]);
      const message = `architecture/${k.name}/${id}.json could not be read, so dp will not write over it. Fix or remove the file.`;
      for (const r of await Promise.all(k.writes(c, id))) {
        expect(r.status).toBe(422);
        expect(r.json().detail).toBe(message);
      }
      expect(fs.readFileSync(file, "utf-8")).toBe(text);
      await ok(c.patch(`${api(k)}/${good.id}`, { text: "still works" }));
      await ok(c.post(api(k), k.body("a new one still works")));
      expect((await ok(c.get(api(k))))[k.key].map((r: any) => r.text)).toEqual(["still works", "a new one still works"]);
    });
  }
});

describe("the checklist's own cases", () => {
  // Root ignores folder permissions, so this needs an ordinary user.
  it.skipIf(process.getuid?.() === 0)("a split of checklist.json that fails renames nothing, keeps no item file and is tried again", () => {
    const dir = tmpDir();
    const folder = checklistPath(dir);
    fs.mkdirSync(folder, { recursive: true });
    const legacy = `${folder}.json`;
    const text = JSON.stringify({ items: [KINDS[1]!.record("k-0000000001", "old")] });
    fs.writeFileSync(legacy, text);
    fs.chmodSync(path.dirname(folder), 0o500);
    try {
      const store = new ChecklistStore(folder);
      expect(() => store.add({ text: "new", author: "A" })).toThrow(
        "architecture/checklist.json (from an earlier dp) could not be split into one file per item: a file could not be written or renamed (EACCES). Nothing was changed; dp tries again on the next change.",
      );
      expect(fs.readFileSync(legacy, "utf-8")).toBe(text);
      expect(fs.readdirSync(folder)).toEqual([]);
      expect(store.list().map((i) => i.text)).toEqual(["old"]);
      expect(store.problems()).toEqual([]);
      fs.chmodSync(path.dirname(folder), 0o700);
      store.add({ text: "new", author: "A" });
      expect(store.list().map((i) => i.text)).toEqual(["old", "new"]);
      expect(fs.existsSync(`${legacy}.migrated`)).toBe(true);
    } finally {
      fs.chmodSync(path.dirname(folder), 0o700);
    }
  });

  it("refusals for the cap and an import with nothing new do not split checklist.json", () => {
    const dir = tmpDir();
    const store = new ChecklistStore(checklistPath(dir));
    fs.mkdirSync(path.join(dir, "architecture"));
    const legacy = `${store.dir}.json`;
    const full = JSON.stringify({ items: Array.from({ length: MAX_ITEMS }, (_, n) => ({ id: `k-${n}`, text: `Item ${n}`, at: "2026-11-16T00:00:00.000Z" })) });
    fs.writeFileSync(legacy, full);
    expect(() => store.add({ text: "one more", author: "Sam" })).toThrow(/at most/);
    expect(() => store.addStarter("start", "Sam")).toThrow(/at most/);
    expect(store.addFromImport("d", ["Item 3"], ["Item 4."])).toBe(0);
    expect(fs.readFileSync(legacy, "utf-8")).toBe(full);
    expect(fs.existsSync(store.dir)).toBe(false);
  });

  it("the items of a starter list added together are listed in the list's order, also beside another list added in the same moment", async () => {
    const c = client();
    const fresh = await ok(c.post("/api/checklist/starters/import", {}));
    expect(fresh.items.map((i: any) => i.starter)).toEqual(STARTERS[1]!.items.map((x) => x.key));

    const at = Date.parse("2026-11-16T00:00:00.000Z");
    const store = new ChecklistStore(path.join(tmpDir(), "checklist"), { now: () => at });
    store.addStarter("start", "A");
    store.addStarter("import", "A");
    const startKeys = STARTERS[0]!.items.map((x) => x.key);
    const importOnly = STARTERS[1]!.items.map((x) => x.key).filter((key) => !startKeys.includes(key));
    const listed = store.list().map((i) => i.starter!);
    expect(listed).toHaveLength(startKeys.length + importOnly.length);
    // Each list's items keep that list's order (items of the same moment are not told apart by time).
    expect(listed.filter((key) => startKeys.includes(key))).toEqual(startKeys);
    expect(listed.filter((key) => importOnly.includes(key))).toEqual(importOnly);
  });
});
