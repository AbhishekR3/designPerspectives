/** What the button "Show all" of the page's search asks for (Wave 38b, CAN-14): `GET /api/find` says how many hits of each kind there are, gives up to 1,000 of one kind, and with `files=all` each matching file once with its places, the best 200, and how many there are of what is left out; without them it answers as before. */

import { describe, expect, it } from "vitest";
import { createElement } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { FIND_FILES_MAX, FIND_KIND_MAX, FIND_KINDS, FIND_MAX, type FindFile, type FindFiles, type FindResponse } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir, type Client } from "./helpers.js";
import { diskSearch, findOnDisk, memoryCode, openGate, projectDir, write } from "./retrievalFixture.js";

const find = async (c: Client, q: string, more: Record<string, string> = {}): Promise<FindResponse> => ok(c.get("/api/find", { q, files: "0", ...more }));

describe("how many hits there are of each kind", () => {
  it("is said whatever the limit is, and is what asking for each kind by itself gives", async () => {
    const c = client(demoDir({ withSampleRecords: true, withSampleNotes: true }));
    let cut = 0;
    for (const q of ["payments", "draft", "internet banking", "nothing like it anywhere"]) {
      const { hits, counts } = await find(c, q, { limit: String(FIND_MAX) });
      for (const limit of ["1", "20"]) expect((await find(c, q, { limit })).counts, `${q} ${limit}`).toEqual(counts);
      let all = 0;
      for (const kind of FIND_KINDS) {
        const one = await find(c, q, { kinds: kind, limit: String(FIND_KIND_MAX) });
        expect(one.hits.length, `${q} ${kind}`).toBe(counts[kind] ?? 0);
        // Only what was looked for is counted, and a kind with none is not named.
        expect(one.counts, `${q} ${kind}`).toEqual(one.hits.length ? { [kind]: one.hits.length } : {});
        all += one.hits.length;
      }
      expect(hits.length, q).toBe(Math.min(FIND_MAX, all));
      if (all > FIND_MAX) cut++;
    }
    expect(cut).toBeGreaterThan(0);
  });

  it("goes by the docs that were asked for", async () => {
    const c = client();
    const [all, use] = [await find(c, "draft", { kinds: "doc" }), await find(c, "draft", { kinds: "doc", docs: "use" })];
    expect(use.counts.doc).toBeGreaterThan(FIND_MAX);
    expect(all.counts.doc).toBeGreaterThan(use.counts.doc!);
  });
});

describe("the limit", () => {
  /** A model of `n` systems with one word in all of their names. */
  function zebras(n: number): Client {
    const root = tmpDir();
    initProject(root, { name: "Zoo" });
    new Project(root).edit((ws) => {
      for (let i = 0; i < n; i++) createElement(ws, { kind: "softwareSystem", name: `Zebra ${i}` });
    });
    return client(root);
  }

  it("is 1,000 for one kind, and the answer says how many there are beyond it", async () => {
    const c = zebras(1_005);
    const most = await find(c, "zebra", { kinds: "element", limit: "1000" });
    expect([most.hits.length, most.counts]).toEqual([1_000, { element: 1_005 }]);
    // The same ones first as with a smaller limit.
    const some = await find(c, "zebra", { kinds: "element", limit: "50" });
    expect([some.hits.length, some.counts]).toEqual([50, { element: 1_005 }]);
    expect(most.hits.slice(0, 50)).toEqual(some.hits);
  });

  it("stays 50 for several kinds or all of them, and a refusal says both numbers", async () => {
    const c = client();
    const status = async (more: Record<string, string>): Promise<number> => (await c.get("/api/find", { q: "pay", files: "0", ...more })).status;
    expect(await status({ kinds: "element", limit: "51" })).toBe(200);
    // One kind that is named twice is one.
    expect(await status({ kinds: "element,element", limit: "1000" })).toBe(200);
    for (const more of [{ limit: "51" }, { kinds: "element,sticky", limit: "51" }, { kinds: "element,sticky", limit: "1000" }] as Record<string, string>[]) {
      const r = await c.get("/api/find", { q: "pay", ...more });
      expect([r.status, r.json().detail], JSON.stringify(more)).toEqual([422, '"limit" must be a whole number from 1 to 50, or to 1000 with exactly one of "kinds".']);
    }
    for (const limit of ["1001", "0", "9999", "10000", "1e3", "-5", "", "100.5"]) {
      const r = await c.get("/api/find", { q: "pay", kinds: "element", limit });
      expect([r.status, r.json().detail], limit).toEqual([422, '"limit" must be a whole number from 1 to 1000.']);
    }
  });
});

// ------------------------------------------------------------------ files

/** A file with `word` in `n` places that are far apart. The later ones have it more often, so they are the better ones. */
const inPlaces = (n: number, word = "zebra"): string =>
  Array.from({ length: n }, (_, i) => `function part${i}() {\n  return ${`${word} + `.repeat(i)}${word};\n}\n${`// line ${i}\n`.repeat(60)}`).join("\n");
const filesOf = (r: FindFiles): string[] => [...new Set(r.files.map((f) => f.name))];
const placesOf = (r: FindFiles, name: string): FindFile[] => r.files.filter((f) => f.name === name);

describe("GET /api/find?files=all", () => {
  /** A project with 30 files that have the word, of which one has it in 8 places and one only in its name, and one file without it. */
  function project(): string {
    const dir = demoDir();
    const files: Record<string, string> = { "zoo/many.ts": inPlaces(8), "zoo/zebra.ts": inPlaces(4, "animal"), "zoo/other.ts": "export const lion = 1;\n" };
    for (let i = 0; i < 28; i++) files[`zoo/f${String(i).padStart(2, "0")}.ts`] = `// file ${i}\nconst zebra = ${i};\n`;
    write(dir, files);
    return dir;
  }

  it("has every file that matches, each once, where the search for all kinds has the best few pieces", async () => {
    const c = client(project());
    const few = (await find(c, "zebra", { files: "1" })).files;
    const all = (await find(c, "zebra", { files: "all" })).files;
    expect(few.files).toHaveLength(10);
    // It says that there are more, so that the page can offer them.
    expect(few.total).toBe(30);
    expect(filesOf(all)).toHaveLength(30);
    expect(filesOf(all)).toEqual(expect.arrayContaining(filesOf(few)));
    expect(filesOf(all)).not.toContain("zoo/other.ts");
    // All of them are there, so there is no other number.
    expect(all).not.toHaveProperty("total");
    expect(all.cut).toBeNull();
    // The file with the best piece is first in both.
    expect(all.files[0]!.name).toBe(few.files[0]!.name);
  });

  it("has the places of a file together, in the order of the file, at most five, and says how many there are", async () => {
    const all = (await find(client(project()), "zebra", { files: "all" })).files;
    const at = all.files.findIndex((f) => f.name === "zoo/many.ts");
    const places = placesOf(all, "zoo/many.ts");
    expect(places).toHaveLength(5);
    expect(all.files.slice(at, at + 5)).toEqual(places);
    expect(places.every((f) => f.places === 8)).toBe(true);
    // The best five of the eight, which are the last ones.
    expect(places.map((f) => f.text.split("zebra").length - 1)).toEqual([4, 5, 6, 7, 8]);
    const lines = places.map((f) => f.line!);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(new Set(lines).size).toBe(5);
    // One with a single place says nothing of places.
    expect(placesOf(all, "zoo/f03.ts")).toEqual([expect.not.objectContaining({ places: expect.anything() })]);
  });

  it("a file that has the word in its name alone is there once", async () => {
    const all = (await find(client(project()), "zebra", { files: "all" })).files;
    expect(placesOf(all, "zoo/zebra.ts")).toHaveLength(1);
    expect(placesOf(all, "zoo/zebra.ts")[0]).not.toHaveProperty("places");
  });

  it("has the attached files too, behind the code", async () => {
    const c = client(project());
    const one = (await ok(c.upload(`${"Nothing here.\n".repeat(80)}The zebra eats at noon.\n`, "feeding.txt"))).hash as string;
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ hash: one, name: "feeding.txt" }] }));
    const { files } = (await find(c, "zebra", { files: "all" })).files;
    expect(files.at(-1)).toMatchObject({ kind: "attachment", hash: one, name: "feeding.txt", line: 81, text: "The zebra eats at noon." });
    expect(files.filter((f) => f.kind === "attachment")).toHaveLength(1);
  });

  it("the hits beside it are the same", async () => {
    const c = client(project());
    const [all, none] = [await find(c, "payments", { files: "all" }), await find(c, "payments")];
    expect({ ...all, files: null }).toEqual(none);
    expect(none.hits.length).toBeGreaterThan(0);
  });
});

describe("more files than `files=all` lists", () => {
  /** `n` files in memory with the word. */
  const many = (n: number) => memoryCode(new Map(Array.from({ length: n }, (_, i) => [`src/f${String(i).padStart(4, "0")}.ts`, `const zebra = word${i};\n`])));

  it("gives the best 200, and says how many there are", async () => {
    const root = projectDir();
    const r = await findOnDisk(root, "zebra", { ...diskSearch(root), source: many(230), gate: () => openGate(), all: true });
    expect(filesOf(r)).toHaveLength(FIND_FILES_MAX);
    expect([r.total, r.cut]).toEqual([230, null]);
  });

  it("asks the gate again for each few files that it reads, so one that is closed meanwhile is not shown", async () => {
    const root = projectDir();
    const source = many(40);
    let asked = 0;
    // Everything is open while the words are looked up; after the first files were read again, the rest is closed.
    const gate = () => {
      const batch = ++asked;
      return openGate({ allows: () => batch < 3 });
    };
    const r = await findOnDisk(root, "zebra", { ...diskSearch(root), source, gate, all: true });
    expect(asked).toBe(5);
    expect(filesOf(r)).toHaveLength(10);
  });

  it("ends when nobody waits for the answer any more", async () => {
    const root = projectDir();
    const gone = new AbortController();
    let asked = 0;
    const gate = () => {
      if (++asked === 2) gone.abort();
      return openGate();
    };
    await findOnDisk(root, "zebra", { ...diskSearch(root), source: many(60), gate, all: true, signal: gone.signal }).catch(() => null);
    expect(asked).toBe(2);
  });

  it("a word in a hundred places of one file takes the room of five", async () => {
    const root = projectDir();
    write(root, { "src/long.ts": inPlaces(100) });
    const { files } = await findOnDisk(root, "zebra", { all: true });
    expect(files.map((f) => [f.name, f.places])).toEqual(Array(5).fill(["src/long.ts", 100]));
  });
});
