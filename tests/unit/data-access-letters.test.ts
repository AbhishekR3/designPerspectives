/** The C, R, U, D letters of dp.data.access (Wave 4): an untouched 0.8.0 model keeps its bytes, old reads and writes read as R and CUD, letters are cleaned and refused as the plan says, sibling rows keep their stored form, an asset stored in two rows keeps both while it means the same, bad stored values are dp check errors that block no other edit, and the limits (200 entries on a relationship, 200 characters a data name) refuse an edit that adds past them while a stored value past them is reported and still read. */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { cleanAccess } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { inlineJson } from "../../src/core/util.js";
import { DATA_ACCESS_MAX, DATA_NAME_MAX } from "../../src/shared/types.js";
import { client, ok } from "./helpers.js";
import { accessRaw, readFile, setRaw, shop } from "./accessFixture.js";

/** How 0.8.0 wrote a data access value: inlineJson of [{asset, mode}]. */
const OLD = `[{"asset": "orders", "mode": "write"}, {"asset": "users", "mode": "read"}]`;
const KEY = "dp.data.access";

const accessOfRel = async (c: ReturnType<typeof client>, id: string) => (await ok(c.get("/api/state"))).relationships.find((r: any) => r.id === id).dataAccess;
const errorsOf = (dir: string) => checkProject(new Project(dir)).errors;

describe("an untouched 0.8.0-form model", () => {
  it("is byte for byte the same after a load and a save", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, OLD);
    const before = readFile(s.dir);
    const p = new Project(s.dir);
    p.write(p.workspace, p.sidecar);
    expect(readFile(s.dir)).toBe(before);
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(OLD);
  });

  it("keeps its bytes after an edit of another relationship and after an edit of the same relationship's description", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, OLD);
    const c = client(s.dir);
    await ok(c.patch(`/api/relationships/${s.rel.webApi}`, { description: "Calls over HTTPS" }));
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(OLD);
    await ok(c.patch(`/api/relationships/${s.rel.apiDb}`, { description: "Reads and writes rows" }));
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(OLD);
    expect(readFile(s.dir)).toContain("Reads and writes rows");
  });

  it("reads an old write as C, U and D marked legacy, and an old read as R", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, OLD);
    const list = await accessOfRel(client(s.dir), s.rel.apiDb);
    expect(list).toEqual([
      { asset: "orders", mode: "write", ops: "CUD", legacy: true },
      { asset: "users", mode: "read", ops: "R" },
    ]);
    expect(list[1]).not.toHaveProperty("legacy");
  });

  it("is unchanged when the same list is sent back in the old form, or as letters that mean the same", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, OLD);
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", mode: "write" },
          { asset: "users", mode: "read" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(OLD);
    // An old write sent back as its untouched mode, and an old read as the letter R.
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", mode: "write" },
          { asset: "users", ops: "R" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(OLD);
  });
});

describe("writing letters", () => {
  it("refuses a letter other than C, R, U, D with 422 and the exact words", async () => {
    const s = shop();
    const r = await client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: [{ asset: "orders", ops: "W" }] });
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe('Data access to "orders": "W" is not one of C, R, U, D.');
    expect(accessRaw(s.dir, s.rel.apiDb)).toBeUndefined();
    expect((await client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: [{ asset: "orders", ops: "CX" }] })).status).toBe(422);
  });

  it("cleans letters: case, repeats and order; keys are written asset, mode, ops; mode follows the letters", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "dUdc" },
          { asset: "users", ops: "r" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(`[{"asset": "orders", "mode": "write", "ops": "CUD"}, {"asset": "users", "mode": "read", "ops": "R"}]`);
    const list = await accessOfRel(c, s.rel.apiDb);
    expect(list).toEqual([
      { asset: "orders", mode: "write", ops: "CUD" },
      { asset: "users", mode: "read", ops: "R" },
    ]);
  });

  it("joins the letters of an asset named twice", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "R" },
          { asset: "orders", ops: "uc" },
        ],
      }),
    );
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([{ asset: "orders", mode: "write", ops: "CRU" }]);
  });

  it("removes an entry whose letters are empty", async () => {
    const s = shop();
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "CU" },
          { asset: "users", ops: "R" },
        ],
      }),
    );
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "" },
          { asset: "users", ops: "R" },
        ],
      }),
    );
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([{ asset: "users", mode: "read", ops: "R" }]);
    await ok(c.patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: [{ asset: "users", ops: "" }] }));
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([]);
  });

  it("still takes the old form: {asset, mode} writes {asset, mode} with no letters", async () => {
    const s = shop();
    await ok(client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: [{ asset: "orders", mode: "write" }] }));
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(`[{"asset": "orders", "mode": "write"}]`);
    expect((await client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: [{ asset: "orders", mode: "execute" }] })).status).toBe(422);
  });

  it("writes nothing when nothing changed: a hand-formatted value keeps its bytes", async () => {
    const s = shop();
    const hand = `[ {"asset":"orders","mode":"write"} ,\n  {"asset" : "users", "mode":"read"} ]`;
    setRaw(s.dir, s.rel.apiDb, KEY, hand);
    const before = readFile(s.dir);
    await ok(
      client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", mode: "write" },
          { asset: "users", ops: "R" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(hand);
    expect(readFile(s.dir)).toBe(before);
  });

  it('"Keep C, U and D" turns an old write into explicit CUD and adds only the ops key', async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, OLD);
    const c = client(s.dir);
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "orders", ops: "CUD" },
          { asset: "users", mode: "read" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(`[{"asset": "orders", "mode": "write", "ops": "CUD"}, {"asset": "users", "mode": "read"}]`);
    expect((await accessOfRel(c, s.rel.apiDb))[0]).toEqual({ asset: "orders", mode: "write", ops: "CUD" });
  });
});

describe("a sibling row changes", () => {
  const ROW_OLD_WRITE = `{"asset": "orders", "mode": "write"}`;
  const ROW_OLD_READ = `{"asset": "logs", "mode": "read"}`;
  const ROW_USERS = `{"asset": "users", "mode": "read"}`;
  const ROW_BAD = `{"asset": "audit", "mode": "read", "ops": "W"}`;
  const ROW_NO_ASSET = `{"mode": "write"}`;
  const ROW_ODD_MODE = `{"asset": "odd", "mode": "execute"}`;
  const STORED = `[${[ROW_OLD_WRITE, ROW_OLD_READ, ROW_USERS, ROW_BAD, ROW_NO_ASSET, ROW_ODD_MODE].join(", ")}]`;

  it("keeps an old write's marker, an old read's form, a bad-letters row, and rows the view cannot read; the changed row keeps its place", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, STORED);
    const c = client(s.dir);
    const view = await accessOfRel(c, s.rel.apiDb);
    // The view: a bad-letters row reads from its mode (R); the rows with no asset or an unknown mode are left out.
    expect(view.map((a: any) => [a.asset, a.ops, !!a.legacy])).toEqual([
      ["orders", "CUD", true],
      ["logs", "R", false],
      ["users", "R", false],
      ["audit", "R", false],
    ]);
    const request = [
      { asset: "orders", mode: "write" },
      { asset: "logs", ops: "R" },
      { asset: "users", ops: "RU" },
      { asset: "audit", ops: "R" },
    ];
    await ok(c.patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: request }));
    const rows = JSON.parse(accessRaw(s.dir, s.rel.apiDb)!);
    expect(rows.slice(0, 4)).toEqual([JSON.parse(ROW_OLD_WRITE), JSON.parse(ROW_OLD_READ), { asset: "users", mode: "write", ops: "RU" }, JSON.parse(ROW_BAD)]);
    expect(rows.slice(4)).toEqual(expect.arrayContaining([JSON.parse(ROW_NO_ASSET), JSON.parse(ROW_ODD_MODE)]));
    expect(rows).toHaveLength(6);
    // Unchanged rows are byte for byte as they were (the text of the file has them verbatim).
    const raw = accessRaw(s.dir, s.rel.apiDb)!;
    for (const row of [ROW_OLD_WRITE, ROW_OLD_READ, ROW_BAD, ROW_NO_ASSET, ROW_ODD_MODE]) expect(raw).toContain(row);
    // The bad row is still reported.
    expect(errorsOf(s.dir).join("\n")).toContain('data access to "audit" uses "W"');
  });
});

describe("an asset stored in two rows (a hand edit or a merge)", () => {
  const USERS_WRITE = `{"asset": "users", "mode": "write"}`;
  const USERS_R = `{"asset": "users", "mode": "read", "ops": "R"}`;
  const LOG = `{"asset": "log", "mode": "read"}`;
  const TWO = `[${USERS_WRITE}, ${USERS_R}, ${LOG}]`;

  it("keeps both rows byte for byte when the page changes another asset, and still reads as C, R, U, D marked legacy", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, TWO);
    const c = client(s.dir);
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([
      { asset: "users", mode: "write", ops: "CRUD", legacy: true },
      { asset: "log", mode: "read", ops: "R" },
    ]);
    // What the page sends when the person ticks U for log: the untouched old write as {asset, mode: "write"}.
    await ok(
      c.patch(`/api/relationships/${s.rel.apiDb}`, {
        dataAccess: [
          { asset: "users", mode: "write" },
          { asset: "log", ops: "RU" },
        ],
      }),
    );
    expect(accessRaw(s.dir, s.rel.apiDb)).toBe(`[${USERS_WRITE}, ${USERS_R}, {"asset": "log", "mode": "write", "ops": "RU"}]`);
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([
      { asset: "users", mode: "write", ops: "CRUD", legacy: true },
      { asset: "log", mode: "write", ops: "RU" },
    ]);
  });

  it("cleanAccess keeps the stored objects themselves, in their places, and adds a new asset after them", () => {
    const stored = JSON.parse(TWO) as unknown[];
    const next = cleanAccess(
      [
        { asset: "users", mode: "write" },
        { asset: "log", ops: "R" },
        { asset: "audit", ops: "c" },
      ],
      stored,
    )!;
    expect(next).toHaveLength(4);
    for (const i of [0, 1, 2]) expect(next[i]).toBe(stored[i]);
    expect(next[3]).toEqual({ asset: "audit", mode: "write", ops: "C" });
    // Letters chosen in both rows mean the same too: stored C and R, sent back as the joined CR.
    const letters = JSON.parse(`[{"asset": "users", "mode": "write", "ops": "C"}, ${LOG}, {"asset": "users", "mode": "read", "ops": "R"}]`) as unknown[];
    expect(
      cleanAccess(
        [
          { asset: "users", ops: "CR" },
          { asset: "log", ops: "R" },
        ],
        letters,
      ),
    ).toBeNull();
  });

  it("writes nothing when nothing changed, whatever the rows' places and formatting", async () => {
    const s = shop();
    const hand = `[ {"asset":"users","mode":"write"},\n  {"asset":"log","mode":"read"} , {"asset":"users","mode":"read","ops":"R"} ]`;
    setRaw(s.dir, s.rel.apiDb, KEY, hand);
    const before = readFile(s.dir);
    const c = client(s.dir);
    const view = await accessOfRel(c, s.rel.apiDb);
    expect(view.map((a: any) => [a.asset, a.ops, !!a.legacy])).toEqual([
      ["users", "CRUD", true],
      ["log", "R", false],
    ]);
    const echo = [
      { asset: "users", mode: "write" },
      { asset: "log", ops: "R" },
    ];
    expect(cleanAccess(echo, JSON.parse(hand))).toBeNull();
    await ok(c.patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess: echo }));
    expect(readFile(s.dir)).toBe(before);
  });

  it("a change to that asset writes it again as one row: new letters in the new form, a mode in the old form", async () => {
    const s = shop();
    /** Store the two rows again, send `dataAccess` from a fresh client, and return what is stored then. */
    const send = async (dataAccess: unknown[]) => {
      setRaw(s.dir, s.rel.apiDb, KEY, TWO);
      await ok(client(s.dir).patch(`/api/relationships/${s.rel.apiDb}`, { dataAccess }));
      return accessRaw(s.dir, s.rel.apiDb);
    };
    // The person unticks D: the page sends the joined letters without it.
    expect(
      await send([
        { asset: "users", ops: "CRU" },
        { asset: "log", ops: "R" },
      ]),
    ).toBe(`[{"asset": "users", "mode": "write", "ops": "CRU"}, ${LOG}]`);
    expect(await accessOfRel(client(s.dir), s.rel.apiDb)).toEqual([
      { asset: "users", mode: "write", ops: "CRU" },
      { asset: "log", mode: "read", ops: "R" },
    ]);
    // An older client's {asset, mode} that changes the meaning: one row in the old form.
    expect(
      await send([
        { asset: "users", mode: "read" },
        { asset: "log", mode: "read" },
      ]),
    ).toBe(`[{"asset": "users", "mode": "read"}, ${LOG}]`);
    // "Keep C, U and D" on the joined rows chooses the letters: one row with all four.
    expect(
      await send([
        { asset: "users", ops: "CRUD" },
        { asset: "log", ops: "R" },
      ]),
    ).toBe(`[{"asset": "users", "mode": "write", "ops": "CRUD"}, ${LOG}]`);
  });

  it("joins an asset named twice in the request before comparing it with the stored rows", () => {
    const stored = JSON.parse(`[{"asset": "users", "mode": "write", "ops": "C"}, {"asset": "users", "mode": "read", "ops": "R"}]`) as unknown[];
    expect(
      cleanAccess(
        [
          { asset: "users", ops: "C" },
          { asset: "users", ops: "r" },
        ],
        stored,
      ),
    ).toBeNull();
    expect(
      cleanAccess(
        [
          { asset: "users", ops: "C" },
          { asset: "users", ops: "U" },
        ],
        stored,
      ),
    ).toEqual([{ asset: "users", mode: "write", ops: "CU" }]);
  });

  it("rows keep their places when another asset changes; a request in another order is written in that order, the asset's rows together", () => {
    const apart = JSON.parse(`[${USERS_WRITE}, ${LOG}, ${USERS_R}]`) as unknown[];
    const inPlace = cleanAccess(
      [
        { asset: "users", mode: "write" },
        { asset: "log", ops: "RU" },
      ],
      apart,
    )!;
    expect(inPlace).toHaveLength(3);
    expect(inPlace[0]).toBe(apart[0]);
    expect(inPlace[1]).toEqual({ asset: "log", mode: "write", ops: "RU" });
    expect(inPlace[2]).toBe(apart[2]);
    const reordered = cleanAccess(
      [
        { asset: "log", ops: "R" },
        { asset: "users", mode: "write" },
      ],
      apart,
    )!;
    expect(reordered).toHaveLength(3);
    expect(reordered[0]).toBe(apart[1]);
    expect(reordered[1]).toBe(apart[0]);
    expect(reordered[2]).toBe(apart[2]);
  });

  it("keeps a row the view cannot read beside the two rows, and the keys dp does not know when the asset is written as one", () => {
    const odd = `{"asset": "users", "mode": "admin"}`;
    const stored = JSON.parse(`[{"asset": "users", "mode": "write", "since": "2025"}, ${odd}, {"asset": "users", "mode": "read", "ops": "R", "since": "2024", "by": "ops"}, ${LOG}]`) as unknown[];
    const kept = cleanAccess(
      [
        { asset: "users", mode: "write" },
        { asset: "log", ops: "RU" },
      ],
      stored,
    )!;
    expect(kept).toHaveLength(4);
    expect(kept[0]).toBe(stored[0]);
    expect(kept[1]).toBe(stored[2]);
    expect(kept[2]).toEqual({ asset: "log", mode: "write", ops: "RU" });
    expect(kept[3]).toBe(stored[1]);
    // Unticking D writes users as one row with each unknown key once (the first row's value); the odd row is still kept.
    const changed = cleanAccess(
      [
        { asset: "users", ops: "CRU" },
        { asset: "log", ops: "R" },
      ],
      stored,
    )!;
    expect(inlineJson(changed)).toBe(`[{"asset": "users", "mode": "write", "ops": "CRU", "since": "2025", "by": "ops"}, ${LOG}, ${odd}]`);
  });
});

describe("bad letters in a file", () => {
  it("are a dp check error that blocks no other edit", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"asset": "orders", "mode": "write", "ops": "W"}]`);
    expect(errorsOf(s.dir)).toContain(`Relationship "Api → Database": data access to "orders" uses "W"; the letters are C, R, U and D.`);
    const c = client(s.dir);
    await ok(c.patch(`/api/relationships/${s.rel.webApi}`, { description: "Calls often" }));
    await ok(c.patch(`/api/elements/web`, { description: "Still editable" }));
    expect(errorsOf(s.dir).join("\n")).toContain('uses "W"');
  });

  it("report a row with no asset, another mode, and a value that is not a list", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"mode": "write"}, {"asset": "odd", "mode": "execute"}]`);
    const text = errorsOf(s.dir).join("\n");
    expect(text).toContain('a data access entry has no "asset"');
    expect(text).toContain('data access to "odd" has the mode "execute"');
    setRaw(s.dir, s.rel.apiDb, KEY, `{"asset": "orders"}`);
    expect(errorsOf(s.dir).join("\n")).toContain("not a list");
  });

  it("are an error when the letters and the mode disagree, and not when they agree", () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"asset": "orders", "mode": "read", "ops": "CU"}]`);
    expect(errorsOf(s.dir)).toContain(`Relationship "Api → Database": data access to "orders" has the letters CU but the mode "read", which an older dp reads as read-only. Set "mode" to "write".`);
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"asset": "orders", "ops": "CU"}]`);
    expect(errorsOf(s.dir).join("\n")).toContain(`has the letters CU but no "mode"`);
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"asset": "orders", "mode": "write", "ops": "CU"}, {"asset": "users", "mode": "read", "ops": "R"}]`);
    expect(errorsOf(s.dir)).toEqual([]);
  });

  it("reads letters as the letters, whatever the mode says", async () => {
    const s = shop();
    setRaw(s.dir, s.rel.apiDb, KEY, `[{"asset": "orders", "mode": "read", "ops": "CU"}]`);
    expect(await accessOfRel(client(s.dir), s.rel.apiDb)).toEqual([{ asset: "orders", mode: "write", ops: "CU" }]);
  });
});

describe("the limits of data access (security review)", () => {
  /** n entries a000, a001, … in the letters form. */
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ asset: `a${String(i).padStart(3, "0")}`, ops: "R" }));
  const LONG = "x".repeat(DATA_NAME_MAX + 1);
  const patchAccess = (c: ReturnType<typeof client>, id: string, dataAccess: unknown[]) => c.patch(`/api/relationships/${id}`, { dataAccess });

  it("refuses more than 200 entries on one relationship with 422 and the exact words, and takes 200", async () => {
    const s = shop();
    const c = client(s.dir);
    expect(DATA_ACCESS_MAX).toBe(200);
    const r = await patchAccess(c, s.rel.apiDb, many(201));
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("A relationship can hold at most 200 data access entries; this change would give it 201.");
    expect(accessRaw(s.dir, s.rel.apiDb)).toBeUndefined();
    await ok(patchAccess(c, s.rel.apiDb, many(200)));
    expect(await accessOfRel(c, s.rel.apiDb)).toHaveLength(200);
    // The same asset named twice is one entry, and an entry with no letters is none.
    await ok(patchAccess(c, s.rel.apiDb, [...many(200), { asset: "a000", ops: "U" }, { asset: "extra", ops: "" }]));
    expect(await accessOfRel(c, s.rel.apiDb)).toHaveLength(200);
    expect((await patchAccess(c, s.rel.apiDb, [...many(200), { asset: "extra", ops: "R" }])).status).toBe(422);
  });

  it("refuses a data name over 200 characters with 422 and a shortened name, and takes 200, the length an element's data name is cut to", async () => {
    const s = shop();
    const c = client(s.dir);
    expect(DATA_NAME_MAX).toBe(200);
    const r = await patchAccess(c, s.rel.apiDb, [{ asset: LONG, ops: "R" }]);
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe(`Data access to "${"x".repeat(60)}…": a data name is at most 200 characters.`);
    expect(accessRaw(s.dir, s.rel.apiDb)).toBeUndefined();
    await ok(c.patch("/api/elements/db", { data: [{ name: "y".repeat(250), kind: "table" }] }));
    expect((await ok(c.get("/api/state"))).elements.find((e: any) => e.id === "db").data.map((d: any) => d.name)).toEqual(["y".repeat(200)]);
    await ok(patchAccess(c, s.rel.apiDb, [{ asset: "y".repeat(200), ops: "R" }]));
    expect(await accessOfRel(c, s.rel.apiDb)).toEqual([{ asset: "y".repeat(200), mode: "read", ops: "R" }]);
    expect(errorsOf(s.dir)).toEqual([]);
  });

  it("a stored value past the limits (a hand edit) is a dp check error and is read all the same; an edit that adds nothing is taken, one that adds an entry is refused", async () => {
    const s = shop();
    const stored = [...many(250).map((x) => ({ ...x, mode: "read" })), { asset: LONG, mode: "read", ops: "R" }];
    setRaw(s.dir, s.rel.apiDb, KEY, JSON.stringify(stored));
    const COUNT = (n: number) => `Relationship "Api → Database": its data access has more entries than the limit of 200. There are ${n} of them.`;
    const NAME = `Relationship "Api → Database": data access to "${"x".repeat(60)}…" names data of 201 characters; the limit is 200.`;
    expect(errorsOf(s.dir)).toEqual([COUNT(251), NAME]);
    const c = client(s.dir);
    expect(await accessOfRel(c, s.rel.apiDb)).toHaveLength(251);
    // Other edits, the same relationship's included.
    await ok(c.patch(`/api/relationships/${s.rel.webApi}`, { description: "Calls often" }));
    await ok(c.patch(`/api/relationships/${s.rel.apiDb}`, { description: "Reads and writes rows" }));
    // New letters on a stored entry, the long name sent back as it is: no entry added.
    const back = (await accessOfRel(c, s.rel.apiDb)).map((x: { asset: string; ops: string }) => ({ asset: x.asset, ops: x.asset === "a000" ? "RU" : x.ops }));
    await ok(patchAccess(c, s.rel.apiDb, back));
    expect((await accessOfRel(c, s.rel.apiDb))[0]).toEqual({ asset: "a000", mode: "write", ops: "RU" });
    const more = await patchAccess(c, s.rel.apiDb, [...back, { asset: "extra", ops: "R" }]);
    expect(more.status).toBe(422);
    expect(more.json().detail).toBe("A relationship can hold at most 200 data access entries; this change would give it 252.");
    // Removing entries one at a time is taken, and the error counts down; without the long name its error goes.
    await ok(patchAccess(c, s.rel.apiDb, back.slice(0, -1)));
    expect(errorsOf(s.dir)).toEqual([COUNT(250)]);
    await ok(patchAccess(c, s.rel.apiDb, back.slice(0, 249)));
    expect(errorsOf(s.dir)).toEqual([COUNT(249)]);
  });
});
