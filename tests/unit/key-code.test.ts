/** Key code (Wave 5a, COD-15, `dp.code.key`): cleaning through PATCH /api/elements, stored format, the diff label, a draft's edit, apply and undo, a three-way merge, and `--without keycode` in the export. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { Project } from "../../src/core/project.js";
import { KEY_CODE_KEY } from "../../src/core/modelEdits.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { atomicWrite } from "../../src/core/util.js";
import { checkProject } from "../../src/core/cliReports.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { KEY_CODE_MAX } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";
import { runExport, stateOf } from "./exportFixture.js";

const PAYMENTS = "payments-service";
const mainFile = (dir: string) => path.join(dir, "architecture", "workspace.json");
const storedKey = (dir: string, id: string): string | undefined => {
  const ws = readWorkspace(mainFile(dir));
  const el = ws.model.softwareSystems.flatMap((s) => [s, ...(s.containers ?? []).flatMap((c) => [c, ...(c.components ?? [])])]).find((e) => e.id === id);
  return el?.properties?.[KEY_CODE_KEY];
};
const keyCodeOf = async (c: ReturnType<typeof client>, id: string) => (await ok(c.get("/api/state"))).elements.find((e: { id: string }) => e.id === id).keyCode;
const VALID = [{ path: "payments/controller.ts" }, { path: "payments/convert.ts", name: "Converter.convert", line: 42, note: "where the currency is chosen" }];

async function withPaths() {
  const dir = demoDir();
  const c = client(dir);
  await ok(c.patch(`/api/elements/${PAYMENTS}`, { codePaths: ["payments"] }));
  return { dir, c };
}

describe("cleaning", () => {
  it("saves a valid list and reads it back in the element summary", async () => {
    const { c } = await withPaths();
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(VALID);
  });

  it("refuses each bad entry with 422 and a message", async () => {
    const { c } = await withPaths();
    const refuse = async (keyCode: unknown, message: RegExp) => {
      const r = await c.patch(`/api/elements/${PAYMENTS}`, { keyCode });
      expect(r.status, r.text).toBe(422);
      expect(r.text).toMatch(message);
    };
    await refuse([{ path: "../secret.ts" }], /inside the code folder/);
    await refuse([{ path: "/etc/passwd" }], /inside the code folder/);
    await refuse([{ path: "" }], /needs a path/);
    await refuse([{ path: "payments/.env" }], /hidden path/);
    await refuse([{ path: "payments/a.ts" }, { path: "payments/a.ts" }], /listed twice/);
    await refuse(
      [
        { path: "payments/a.ts", name: "f" },
        { path: "payments/a.ts", name: "f" },
      ],
      /listed twice/,
    );
    await refuse(
      Array.from({ length: KEY_CODE_MAX + 1 }, (_, i) => ({ path: `payments/f${i}.ts` })),
      new RegExp(`at most ${KEY_CODE_MAX} key code entries`),
    );
    await refuse([{ path: "payments/a.ts", name: "not a name!" }], /not a name dp can find/);
    await refuse([{ path: "payments/a.ts", name: "a".repeat(121) }], /at most 120/);
    await refuse([{ path: "payments/a.ts", line: 0 }], /whole number from 1/);
    await refuse([{ path: "payments/a.ts", line: 1.5 }], /whole number from 1/);
    await refuse([{ path: "payments/a.ts", extra: 1 }], /has no field/);
    await refuse([{ path: "billing/a.ts" }], /not inside this element's code paths/);
    await refuse("payments/a.ts", /must be a list/);
    // A line break in a path would make fake lines in dp check's output, and a terminal acts on other control characters.
    for (const bad of ["payments/a.ts\nOK", "payments/a\u0000.ts", "payments/a\u007f.ts", "payments/a\t.ts", "payments/a\u009b.ts", "payments/a\u2028.ts", "payments/a\u202e.ts"]) {
      await refuse([{ path: bad }], /cannot hold a line break, another control character or a character that changes the direction of text/);
    }
    // The note too: it is one line, shown in dp diff's table.
    for (const bad of ["first\nsecond", "a \u001b[31mred", "rtl\u202eoverride"]) await refuse([{ path: "payments/a.ts", note: bad }], /A key code note is one line/);
    expect(await keyCodeOf(c, PAYMENTS)).toEqual([]);
  });

  it("a name of only spaces is no name, and a long note is cut without cutting a character in two", async () => {
    const { c } = await withPaths();
    const emoji = "\u{1F600}"; // two UTF-16 units
    // 199 units, then an emoji over the 200th and 201st: the cut keeps 199 rather than half the emoji.
    const note = `${"n".repeat(199)}${emoji}${"m".repeat(10)}`;
    await ok(
      c.patch(`/api/elements/${PAYMENTS}`, {
        keyCode: [
          { path: "payments/a.ts", name: "   " },
          { path: "payments/b.ts", note },
        ],
      }),
    );
    const stored = await keyCodeOf(c, PAYMENTS);
    expect(stored[0]).toEqual({ path: "payments/a.ts" });
    expect(stored[1].note).toBe("n".repeat(199));
    // A note that ends on a whole emoji at the cap keeps it.
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ path: "payments/b.ts", note: `${"n".repeat(198)}${emoji}${"m".repeat(10)}` }] }));
    expect((await keyCodeOf(c, PAYMENTS))[0].note).toBe(`${"n".repeat(198)}${emoji}`);
  });

  it('a code path "." covers every file of the code folder, and only that', async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { codePaths: ["."] }));
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ path: "payments/controller.ts" }, { path: "README.md" }] }));
    expect((await keyCodeOf(c, PAYMENTS)).map((e: { path: string }) => e.path)).toEqual(["payments/controller.ts", "README.md"]);
    const outside = await c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ path: "../elsewhere.ts" }] });
    expect([outside.status, outside.text]).toEqual([422, expect.stringMatching(/inside the code folder/)]);
  });

  it("accepts the limit, and the paths of the same request count", async () => {
    const dir = demoDir();
    const c = client(dir);
    const full = Array.from({ length: KEY_CODE_MAX }, (_, i) => ({ path: `src/f${i}.ts` }));
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { codePaths: ["src"], keyCode: full }));
    expect(await keyCodeOf(c, PAYMENTS)).toHaveLength(KEY_CODE_MAX);
  });

  it("keeps a stored row that the paths no longer cover, and an empty list removes the property", async () => {
    const { dir, c } = await withPaths();
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { codePaths: ["elsewhere"] }));
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID })); // the same rows sent back
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(VALID);
    expect((await c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ path: "payments/new.ts" }] })).status).toBe(422);
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [] }));
    expect(storedKey(dir, PAYMENTS)).toBeUndefined();
  });

  it("a duplicate does not take the key code", async () => {
    const { c } = await withPaths();
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const { id } = await ok(c.post(`/api/elements/${PAYMENTS}/duplicate`));
    expect(await keyCodeOf(c, id)).toEqual([]);
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(VALID);
  });
});

describe("stored format", () => {
  it("is a JSON list in a fixed key order and stays byte for byte after a second save", async () => {
    const { dir, c } = await withPaths();
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ note: "n", line: 3, name: "f", path: "payments/a.ts" }] }));
    expect(storedKey(dir, PAYMENTS)).toBe('[{"path": "payments/a.ts", "name": "f", "line": 3, "note": "n"}]');
    const first = fs.readFileSync(mainFile(dir), "utf-8");
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: await keyCodeOf(c, PAYMENTS) }));
    expect(fs.readFileSync(mainFile(dir), "utf-8")).toBe(first);
  });
});

describe("a hand-edited key code", () => {
  it("breaks no reader: entries with no text path are left out, and a name, line or note of the wrong kind is dropped", async () => {
    const { dir, c } = await withPaths();
    const file = mainFile(dir);
    const ws = readWorkspace(file);
    const el = ws.model.softwareSystems.flatMap((s) => [s, ...(s.containers ?? [])]).find((e) => e.id === PAYMENTS)!;
    const stored = [null, "payments/a.ts", 7, { path: 3 }, { path: "payments/controller.ts", name: 42, line: "3", note: {} }, { path: "payments/convert.ts", name: "convert", line: 2.5, note: "n" }];
    el.properties = { ...(el.properties ?? {}), [KEY_CODE_KEY]: JSON.stringify(stored) };
    atomicWrite(file, dumpWorkspace(ws));
    const want = [{ path: "payments/controller.ts" }, { path: "payments/convert.ts", name: "convert", note: "n" }];
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(want);
    const key = await ok(c.get("/api/code/key", { owner: PAYMENTS }));
    expect(key.entries.map((e: { entry: unknown }) => e.entry)).toEqual(want);
    // dp check reads it through the same reader.
    const project = new Project(dir);
    const gate = projectCodeGate(project);
    expect(() => checkProject(project, { keyCode: gate })).not.toThrow();
    // An edit of the element is checked as usual (422 for a bad row, never a 500), and the stored rows it sends back are kept.
    expect((await c.patch(`/api/elements/${PAYMENTS}`, { keyCode: [{ path: "payments/a.ts", name: 42 }] })).status).toBe(422);
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: want }));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(want);
  });

  it("holds up no reader: nothing past the first KEY_CODE_MAX entries is read, and a name that is not a key code name is dropped", async () => {
    const { dir, c } = await withPaths();
    const file = mainFile(dir);
    const ws = readWorkspace(file);
    const el = ws.model.softwareSystems.flatMap((s) => [s, ...(s.containers ?? [])]).find((e) => e.id === PAYMENTS)!;
    // Thousands of entries, each naming something else in one file, would make a check scan that file once per entry.
    const bad = [
      { path: "payments/convert.ts", name: "two words" },
      { path: "payments/convert.ts", name: "line\nbreak" },
      { path: "payments/convert.ts", name: "x".repeat(121) },
    ];
    const many = Array.from({ length: 5000 }, (_, i) => ({ path: "payments/convert.ts", name: `name${i}` }));
    el.properties = { ...(el.properties ?? {}), [KEY_CODE_KEY]: JSON.stringify([...bad, ...many]) };
    atomicWrite(file, dumpWorkspace(ws));
    const want = [...bad.map(({ path }) => ({ path })), ...many.slice(0, KEY_CODE_MAX - bad.length)];
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(want);
    const key = await ok(c.get("/api/code/key", { owner: PAYMENTS }));
    expect(key.entries.map((e: { entry: unknown }) => e.entry)).toEqual(want);
  });
});

describe("changes", () => {
  it("names the field Key code in the change list, and prints one line per entry in dp diff", async () => {
    const { c } = await withPaths();
    const { id } = await ok(c.post("/api/drafts", { title: "Pin" }));
    await ok(c.at(`draft:${id}`).patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const changes = await ok(c.at(`draft:${id}`, "base").get("/api/changes"));
    const el = changes.elements.find((e: { id: string }) => e.id === PAYMENTS);
    expect(el.fields.map((f: { label: string }) => f.label)).toContain("Key code");
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.changes.elements.find((e: { id: string }) => e.id === PAYMENTS).fields.map((f: { label: string }) => f.label)).toContain("Key code");

    const dir2 = demoDir();
    const snap = (): Snapshot => {
      const p = new Project(dir2);
      return { workspace: structuredClone(p.workspace), sidecar: structuredClone(p.sidecar), decisions: structuredClone(p.decisions) };
    };
    const c2 = client(dir2);
    await ok(c2.patch(`/api/elements/${PAYMENTS}`, { codePaths: ["payments"] }));
    const before = snap();
    await ok(c2.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const after = snap();
    const md = diffMarkdown(diffModels(before, after, "main"), before, after, "before", "after");
    expect(md).toContain("Key code");
    expect(md).toContain("payments/controller.ts");
    expect(md).toContain("payments/convert.ts: Converter.convert (line 42)");
  });

  it("the coding plan names key code in words, as dp diff does, never as JSON", async () => {
    const { c } = await withPaths();
    const { id } = await ok(c.post("/api/drafts", { title: "Pin" }));
    await ok(c.at(`draft:${id}`).patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const plan = await ok(c.get(`/api/drafts/${id}/plan`));
    const details: string[] = plan.items.flatMap((i: { details: string[] }) => i.details);
    const line = details.find((d) => d.startsWith("Key code:"));
    expect(line).toBe('Key code: — → payments/controller.ts; payments/convert.ts: Converter.convert (line 42) "where the currency is chosen"');
  });

  it("a draft edits it, applies it with a main edit elsewhere merged, and undo takes it back", async () => {
    const { c } = await withPaths();
    const { id } = await ok(c.post("/api/drafts", { title: "Pin" }));
    await ok(c.at(`draft:${id}`).patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual([]);
    await ok(c.patch("/api/elements/e-mail-system", { description: "Main edit" }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(VALID);
    const st = await ok(c.get("/api/state"));
    expect(st.elements.find((e: { id: string }) => e.id === "e-mail-system").description).toBe("Main edit");
    await ok(c.post("/api/undo"));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual([]);
  });

  it("main changed the key code and the draft changed something else on the element: both are kept or the conflict is named", async () => {
    const { c } = await withPaths();
    const { id } = await ok(c.post("/api/drafts", { title: "Rename" }));
    await ok(c.at(`draft:${id}`).patch("/api/elements/atm", { name: "Cash Machine" }));
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const preview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(preview.conflicts).toEqual([]);
    await ok(c.post(`/api/drafts/${id}/apply`));
    expect(await keyCodeOf(c, PAYMENTS)).toEqual(VALID);
  });
});

describe("static export", () => {
  it("keeps key code by default and leaves it out with --without keycode", async () => {
    const { dir, c } = await withPaths();
    await ok(c.patch(`/api/elements/${PAYMENTS}`, { keyCode: VALID }));
    const kept = await runExport(dir);
    expect(stateOf(kept.files).elements.find((e) => e.id === PAYMENTS)?.keyCode).toEqual(VALID);
    const left = await runExport(dir, { without: ["keycode"] });
    expect(stateOf(left.files).elements.find((e) => e.id === PAYMENTS)?.keyCode).toEqual([]);
    expect(JSON.stringify(left.report)).not.toContain("exists yet");
    expect(fs.readFileSync(mainFile(dir), "utf-8")).toContain("dp.code.key");
  });
});
