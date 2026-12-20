/** The C, R, U, D letters of dp.data.access (Wave 4): an untouched 0.8.0 model keeps its bytes, old reads and writes read as R and CUD, letters are cleaned and refused as the plan says, sibling rows keep their stored form, and bad stored values are dp check errors that block no other edit. */
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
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
