/** Links a repository can bring into architecture/import/ (Wave 15b, COD-02, SEC-02): the .gitignore, the folder and the files of the Import page's handoff. Nothing outside the project is read, written or removed through one; an architecture/ folder that is itself a link stays usable. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ensureImportGitignore, IMPORT_GITIGNORE } from "../../src/import/intake.js";
import { openPaths } from "../../src/import/openOnly.js";
import { client, demoDir, ok, tmpDir, type Client, type Res } from "./helpers.js";
import { sampleImport } from "./importFixture.js";

const importDir = (dir: string): string => path.join(dir, "architecture", "import");
const handoff = (dir: string): string => path.join(importDir(dir), "handoff");
/** Every file below `dir` with its bytes, and where each link leads. */
const tree = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => !e.isDirectory())
      .map((e) => path.join(e.parentPath, e.name))
      .sort()
      .map((p) => [path.relative(dir, p), fs.lstatSync(p).isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : fs.readFileSync(p, "utf-8")]),
  );
/** A folder outside the project whose files have the names of a handoff, as another project of a hub has them. */
const elsewhere = (files: Record<string, string> = {}): string => {
  const dir = path.join(tmpDir(), "elsewhere");
  fs.mkdirSync(dir);
  const all = { "prompt.md": "another prompt\n", "intake.json": "{}\n", "feedback.json": "[]\n", "result.json": JSON.stringify({ ...sampleImport(), level: "c2" }), "notes.txt": "mine\n", ...files };
  for (const [name, text] of Object.entries(all)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
};
const link = (target: string, at: string): void => {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.rmSync(at, { recursive: true, force: true });
  fs.symlinkSync(target, at);
};
const C2 = { task: "import-level", level: "c2" };
const DESCRIBE = { task: "describe-to-model", text: "A ledger service keeps the books." };
const scanned = async (): Promise<{ dir: string; c: Client }> => {
  const dir = demoDir();
  const c = client(dir);
  await ok(c.post("/api/import/scan"));
  return { dir, c };
};
const said = (r: Res): [number, string] => [r.status, r.json().detail];

describe("architecture/import/.gitignore", () => {
  const LINES = ["# Written by dp: excerpts of the code and what people typed. Do not commit.", ...IMPORT_GITIGNORE, ""];

  it("as a link is replaced by a file with dp's own lines: the file it leads to is neither shown in the project nor written", async () => {
    const { dir, c } = await scanned();
    const outside = elsewhere({ secrets: "token-of-someone=1\n" });
    const own = path.join(dir, "own.txt");
    fs.writeFileSync(own, "token-of-someone=2\n");
    const before = tree(outside);
    const file = path.join(importDir(dir), ".gitignore");
    // Out of the project, inside it, and to nothing.
    for (const target of [path.join(outside, "secrets"), "../../own.txt", path.join(outside, "not-there")]) {
      link(target, file);
      await ok(c.post("/api/import/handoff", C2));
      expect(fs.lstatSync(file).isFile(), target).toBe(true);
      expect(fs.readFileSync(file, "utf-8").split("\n"), target).toEqual(LINES);
    }
    expect(tree(outside)).toEqual(before);
    expect(fs.readFileSync(own, "utf-8")).toBe("token-of-someone=2\n");
  });

  it("as a plain file keeps the lines a person wrote", () => {
    const dir = tmpDir();
    const file = path.join(importDir(dir), ".gitignore");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "mine.txt\nhandoff/\n");
    ensureImportGitignore(importDir(dir));
    const lines = fs.readFileSync(file, "utf-8").split("\n");
    expect(lines.slice(0, 2)).toEqual(["mine.txt", "handoff/"]);
    expect([...lines].sort()).toEqual(["", "mine.txt", ...IMPORT_GITIGNORE].sort());
    ensureImportGitignore(importDir(dir));
    expect(fs.readFileSync(file, "utf-8").split("\n")).toEqual(lines);
  });

  it("is not written where architecture/import itself leads out of the project: an import is refused, and leaves no draft and no file there", async () => {
    const dir = demoDir();
    const c = client(dir);
    const outside = elsewhere();
    const before = tree(outside);
    const missing = path.join(tmpDir(), "not-there");
    for (const target of [missing, outside]) {
      link(target, importDir(dir));
      expect(() => ensureImportGitignore(importDir(dir)), target).toThrow("architecture/import leads out of the project through a link, so dp writes nothing there.");
    }
    expect((await c.post("/api/import/file", { text: JSON.stringify(sampleImport()) })).status).toBe(422);
    expect(tree(outside)).toEqual(before);
    expect(fs.existsSync(missing)).toBe(false);
    expect((await ok(c.get("/api/state"))).drafts).toEqual([]);
  });
});

describe("the folder of the Import page's handoff", () => {
  const sentence = (at: string): string =>
    `${at} is a link or a file, not a plain folder of this project, so dp writes no prompt there and reads no answer from it. Make it a plain folder, then create the prompt again.`;

  it("as a link: nothing is written, read or removed there, and each request says what is in the way", async () => {
    const { dir, c } = await scanned();
    // A whole handoff, so that what is there answers the prompt dp asked last: only the folder tells the two apart.
    await ok(c.post("/api/import/handoff", C2));
    const outside = elsewhere(Object.fromEntries(["handoff.json", "prompt.md"].map((f) => [f, fs.readFileSync(path.join(handoff(dir), f), "utf-8")])));
    const inside = path.join(dir, "kept");
    fs.cpSync(outside, inside, { recursive: true });
    const before = [tree(outside), tree(inside)];
    for (const target of [outside, inside, path.join(outside, "not-there")]) {
      link(target, handoff(dir));
      const drafts = (await ok(c.get("/api/state"))).drafts;
      expect((await ok(c.get("/api/import"))).handoff, target).toBeNull();
      const refused = [422, sentence("architecture/import/handoff")];
      expect(said(await c.post("/api/import/handoff", C2)), target).toEqual(refused);
      expect(said(await c.post("/api/import/handoff", DESCRIBE)), target).toEqual(refused);
      expect(said(await c.post("/api/import/handoff/result", {})), target).toEqual(refused);
      expect(said(await c.post("/api/import/handoff/result", { text: JSON.stringify({ ...sampleImport(), level: "c2" }) })), target).toEqual(refused);
      expect((await ok(c.get("/api/state"))).drafts, target).toEqual(drafts);
    }
    expect([tree(outside), tree(inside)]).toEqual(before);
    // With the link gone it works again.
    fs.rmSync(handoff(dir));
    await ok(c.post("/api/import/handoff", C2));
    expect((await ok(c.get("/api/import"))).handoff).toMatchObject({ task: "import-level" });
  });

  it("as a file, or below an architecture/import that is a link: refused in the same words", async () => {
    const { dir, c } = await scanned();
    fs.writeFileSync(handoff(dir), "a file\n");
    expect(said(await c.post("/api/import/handoff", C2))).toEqual([422, sentence("architecture/import/handoff")]);
    expect(fs.readFileSync(handoff(dir), "utf-8")).toBe("a file\n");
    fs.rmSync(handoff(dir));
    // The scan and the answers follow a link that stays in the project; a prompt with what people wrote does not.
    fs.renameSync(importDir(dir), path.join(dir, "kept"));
    link(path.join(dir, "kept"), importDir(dir));
    const before = tree(path.join(dir, "kept"));
    expect(said(await c.post("/api/import/handoff", C2))).toEqual([422, sentence("architecture/import")]);
    expect(tree(path.join(dir, "kept"))).toEqual(before);
  });

  it("the stored request and the description: a link out of the project is not read, and nothing is written in its place", async () => {
    for (const [name, body, task] of [
      ["handoff-request.json", C2, "import-level"],
      ["handoff-description.txt", DESCRIBE, "describe-to-model"],
    ] as const) {
      const { dir, c } = await scanned();
      await ok(c.post("/api/import/handoff", body));
      const file = path.join(importDir(dir), name);
      const outside = elsewhere({ [name]: fs.readFileSync(file, "utf-8") });
      const before = tree(outside);
      link(path.join(outside, name), file);
      const written = tree(handoff(dir));
      const refused = [422, `architecture/import/${name} leads out of the project through a link, so dp neither reads nor writes it. Remove it, then create the prompt again.`];
      const answer = { text: JSON.stringify(task === "import-level" ? { ...sampleImport(), level: "c2" } : { schemaVersion: 1, level: "all", objects: [], relationships: [] }) };
      expect(said(await c.post("/api/import/handoff/result", answer)), name).toEqual(refused);
      expect(said(await c.post("/api/import/handoff", body)), name).toEqual(refused);
      expect(tree(handoff(dir)), name).toEqual(written);
      expect(fs.readlinkSync(file)).toBe(path.join(outside, name));
      expect(tree(outside), name).toEqual(before);
    }
  });

  it("works where the whole architecture/ folder is kept elsewhere through a link", async () => {
    const dir = demoDir();
    const kept = path.join(tmpDir(), "models", "one");
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.renameSync(path.join(dir, "architecture"), kept);
    fs.symlinkSync(kept, path.join(dir, "architecture"));
    const c = client(dir);
    await ok(c.post("/api/import/scan"));
    const offer = await ok(c.post("/api/import/handoff", C2));
    expect(fs.readFileSync(path.join(kept, "import", "handoff", "prompt.md"), "utf-8")).toBe(offer.prompt);
    expect(fs.readFileSync(path.join(kept, "import", ".gitignore"), "utf-8")).toContain("handoff/\n");
    expect((await ok(c.get("/api/import"))).handoff.hash).toBe(offer.hash);
    fs.writeFileSync(path.join(kept, "import", "handoff", "result.json"), JSON.stringify({ ...sampleImport(), level: "c2" }));
    expect((await ok(c.post("/api/import/handoff/result", {}))).draftId).toBe("import-c2");
    // A link further down is refused there too.
    const outside = elsewhere();
    const before = tree(outside);
    link(outside, path.join(kept, "import", "handoff"));
    expect(said(await c.post("/api/import/handoff", C2))).toEqual([422, sentence("architecture/import/handoff")]);
    expect(tree(outside)).toEqual(before);
  });
});

describe("the files of an import draft", () => {
  /** What another project of the hub keeps under the same names: the state of its own draft import-c2. */
  const theirs = (): string => elsewhere({ "import-c2.json": '{"theirs":true}\n', "gone.json": '{"theirs":true}\n', "import-c2.source.txt": "theirs\n", "ledger.json": '{"theirs":true}\n' });
  const FILE = { ...sampleImport(), level: "c2" };

  it("through a link out of the project no draft is made, and nothing there is written or removed", async () => {
    for (const name of ["pending", "reviews", "files", "ledger.json"]) {
      const { dir, c } = await scanned();
      const outside = theirs();
      const before = tree(outside);
      link(name === "ledger.json" ? path.join(outside, name) : outside, path.join(importDir(dir), name));
      const refused = [422, `architecture/import/${name} leads out of the project through a link, so dp writes nothing there. Remove the link, then try again.`];
      expect(said(await c.post("/api/import/file", { text: JSON.stringify(FILE) })), name).toEqual(refused);
      expect(fs.existsSync(path.join(dir, "architecture", "drafts", "import-c2")), name).toBe(false);
      expect(tree(outside), name).toEqual(before);
    }
  });

  it("a link that comes later: the review is not read, nothing is applied, and discarding the draft leaves the files there alone", async () => {
    for (const name of ["pending", "reviews", "files"]) {
      const { dir, c } = await scanned();
      const { draftId } = await ok(c.post("/api/import/file", { text: JSON.stringify(FILE) }));
      expect(draftId).toBe("import-c2");
      const draft = c.at("draft:import-c2");
      await ok(draft.post("/api/import/review/accept-all"));
      const outside = theirs();
      // The draft's own file is there too: what is refused is the link, not a file that is missing.
      const own = name === "files" ? ["import-c2.json"] : fs.readdirSync(path.join(importDir(dir), name));
      for (const f of own) fs.copyFileSync(path.join(importDir(dir), name, f), path.join(outside, f));
      const before = tree(outside);
      link(outside, path.join(importDir(dir), name));
      const main = fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8");
      expect((await draft.post("/api/import/review/accept-all")).status, name).toBe(422);
      expect((await draft.post("/api/import/review/verify")).status, name).toBe(422);
      expect((await c.post("/api/drafts/import-c2/apply", {})).status, name).toBe(422);
      expect(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8"), name).toBe(main);
      expect(tree(outside), name).toEqual(before);
      await ok(c.delete("/api/drafts/import-c2"));
      expect(tree(outside), name).toEqual(before);
    }
  });
});

describe("openPaths", () => {
  it("is the rule of openOnly for one path: closed globs, the scope, and folders on the way to it", () => {
    const { file, folder } = openPaths({ mustNotOpen: ["secret/**", "**/*.pem"], scope: { include: ["src/**"], exclude: ["src/old/**"] } } as never);
    expect(["src/a.ts", "src/old/a.ts", "secret/a.ts", "src/key.pem", "other/a.ts"].map(file)).toEqual([true, false, false, false, false]);
    expect(["", ".", "src", "src/web", "src/old/x", "other", "secret/x"].map(folder)).toEqual([true, true, true, true, false, false, false]);
    expect(file(`src/${"a".repeat(5000)}`)).toBe(false);
    const all = openPaths({ mustNotOpen: [], scope: { include: [], exclude: [] } } as never);
    expect([all.file("x/y.ts"), all.folder("x")]).toEqual([true, true]);
  });
});
