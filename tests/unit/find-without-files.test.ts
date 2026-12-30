/** The search of the page asked for in two halves (Wave 38b, CAN-14): `GET /api/find?files=0` answers from the model alone, at once and with the same hits, and reads no file; every other value but `all` (find-all-of-a-kind.test.ts) searches the files as before. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as inFiles from "../../src/assistant/retrieval/inFiles.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import type { FindResponse } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, type Res } from "./helpers.js";
import { everything } from "./retrievalFixture.js";
import { shop } from "./visibleFixture.js";

afterEach(() => vi.restoreAllMocks());

const ZEBRA = "sample_code/api/zebra.py";
/** The demo with a code file about payments and zebras. */
function project(): string {
  const dir = demoDir({ withSampleRecords: true });
  fs.writeFileSync(path.join(dir, ZEBRA), "# Counts payments.\ndef zebra_marker():\n    return 1\n");
  return dir;
}
const find = (c: Client, q: string, more: Record<string, string> = {}): Promise<Res> => c.get("/api/find", { q, ...more });
const QUESTIONS = ["payments", "payment order validate", "zebraMarker", "internet banking", "of the", "", "nothing like it anywhere"];

describe("GET /api/find?files=0", () => {
  it("has the same query and hits as the whole search, and null in place of the files", async () => {
    const c = client(project());
    let hits = 0;
    for (const q of QUESTIONS) {
      const [whole, model] = [(await ok(find(c, q))) as FindResponse, await ok(find(c, q, { files: "0" }))];
      expect(whole.files, q).not.toBeNull();
      expect(model, q).toEqual({ ...whole, files: null });
      expect(Object.keys(model)).toEqual(Object.keys(whole));
      hits += model.hits.length;
    }
    expect(hits).toBeGreaterThan(5);
  });

  it("goes by `limit` and `kinds` too", async () => {
    const c = client(project());
    for (const more of [{ limit: "2" }, { kinds: "decision" }, { limit: "1", kinds: "element" }] as Record<string, string>[]) {
      const [whole, model] = [await ok(find(c, "payments", more)), await ok(find(c, "payments", { ...more, files: "0" }))];
      expect(model, JSON.stringify(more)).toEqual({ ...whole, files: null });
    }
    expect((await ok(find(c, "payments", { limit: "2", files: "0" }))).hits).toHaveLength(2);
  });

  it("looks at no file of the code folder, and does not even list it", async () => {
    const dir = project();
    const c = client(dir);
    const search = vi.spyOn(inFiles, "findInFiles");
    const looks = (["files", "read", "readMany", "list"] as const).map((name) => vi.spyOn(DiskCode.prototype, name as "read"));
    const count = (): number => looks.reduce((n, spy) => n + spy.mock.calls.length, 0);
    for (const q of QUESTIONS) await ok(find(c, q, { files: "0" }));
    expect([count(), search.mock.calls.length]).toEqual([0, 0]);
    await ok(find(c, "zebraMarker"));
    expect([count() > 0, search.mock.calls.length]).toEqual([true, 1]);
  });

  it("writes nothing, and makes no index", async () => {
    const dir = project();
    const c = client(dir);
    await ok(c.get("/api/state"));
    const before = everything(dir);
    for (const q of QUESTIONS) await ok(find(c, q, { files: "0" }));
    expect(everything(dir)).toEqual(before);
  });

  it("says nothing of a code folder that is gone or an intake that cannot be read, which the whole search tells", async () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, "architecture/import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture/import/intake.json"), "{ not json");
    for (const c of [client(dir), client(dir, { codeRoot: path.join(dir, "not-there") })]) {
      expect((await ok(find(c, "payments"))).files.problem).toMatch(/^The code was not searched: /);
      const { hits, files } = await ok(find(c, "payments", { files: "0" }));
      expect([hits.length > 0, files]).toEqual([true, null]);
    }
  });

  it("only 0 leaves the files out: another value, and none, searches them", async () => {
    const c = client(project());
    const whole = (await find(c, "zebraMarker")).text;
    expect(JSON.parse(whole).files.files).toHaveLength(1);
    for (const files of ["1", "", "no", "false", "00", "0 ", "null"]) expect((await find(c, "zebraMarker", { files })).text, JSON.stringify(files)).toBe(whole);
  });

  it("checks the query as the whole search does", async () => {
    const c = client(project());
    for (const url of ["/api/find?files=0", `/api/find?files=0&q=${"a".repeat(501)}`]) {
      const [model, whole] = [await c.get(url), await c.get(url.replace("files=0", "files=1"))];
      expect([model.status, model.text], url).toEqual([422, whole.text]);
    }
  });

  it("needs a sign-in where the whole search does", async () => {
    const dir = project();
    const c = client(dir, { users: true });
    expect((await find(c, "payments", { files: "0" })).status).toBe(401);
    expect((await ok(find(await c.as("viewer"), "payments", { files: "0" }))).hits.length).toBeGreaterThan(0);
  });

  it("finds for a draft what is in the draft", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const at = c.at(`draft:${id}`);
    await ok(at.post("/api/elements", { kind: "softwareSystem", name: "Zebra ledger" }));
    const titles = async (who: Client): Promise<string[]> => (await ok(find(who, "zebra ledger", { files: "0", kinds: "element" }))).hits.map((h: { title: string }) => h.title);
    expect([await titles(at), await titles(c)]).toEqual([["Zebra ledger"], []]);
  });

  it('for a person whose role has a "Cannot see" list it finds no hidden part, as the whole search', async () => {
    const { root } = shop();
    saveRoles(root, [...presetRoles(), { id: "part", name: "The part", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] }], null);
    const c = client(root, {
      users: [
        { name: "ada", role: "architect" },
        { name: "gina", role: "part" },
      ],
    });
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    expect((await find(ada, "vault", { files: "0" })).json().hits.length).toBeGreaterThan(0);
    const [model, whole] = [(await find(gina, "vault", { files: "0" })).json(), (await find(gina, "vault")).json()];
    expect(model).toEqual({ ...whole, files: null });
    expect(JSON.stringify(model.hits)).not.toMatch(/vault/i);
  });
});
