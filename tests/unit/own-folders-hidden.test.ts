/** The project's own folders (architecture/ and the handoff folder) are not code: the tree, the file and files routes, the code diagram and code search skip them on disk, in a draft and at a git ref, and through a link. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hideFolders } from "../../src/core/codeView.js";
import { ownFolderTest } from "../../src/assistant/fileGate.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { Client, client, demoDir, ok } from "./helpers.js";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const CODE = "sample_code/api/zebra.py";
const HANDOFF = "architecture/import/handoff/prompt.md";

/** The demo (code root = project folder) with the same name in a code file, in the handoff prompt and in a note inside architecture/. */
function project(): string {
  const dir = demoDir();
  fs.writeFileSync(path.join(dir, CODE), "def zebra_marker():\n    return 1\n");
  fs.mkdirSync(path.join(dir, "architecture/import/handoff"), { recursive: true });
  fs.writeFileSync(path.join(dir, HANDOFF), "Please read zebraMarker in the code.\n");
  fs.writeFileSync(path.join(dir, "architecture/zebra-notes.txt"), "zebraMarker lives here\n");
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  const api = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === "api-application")!;
  api.properties = { ...(api.properties ?? {}), "dp.code.paths": JSON.stringify(["architecture", CODE]) };
  atomicWrite(file, dumpWorkspace(ws));
  return dir;
}

/** Everything the code readers answer for the version `c` shows. */
async function check(c: Client, link: string | null): Promise<void> {
  const root = await ok(c.get("/api/code/tree"));
  expect(root.entries.map((e: { name: string }) => e.name)).not.toContain("architecture");
  expect(root.entries.map((e: { name: string }) => e.name)).toContain("sample_code");
  expect((await c.get("/api/code/tree", { path: "architecture" })).status).toBe(404);
  expect((await c.get("/api/code/tree", { path: "architecture/import/handoff" })).status).toBe(404);
  for (const p of [HANDOFF, "architecture/workspace.json", "architecture/zebra-notes.txt"]) {
    const r = await c.get("/api/code/file", { path: p });
    expect([p, r.status]).toEqual([p, 404]);
  }
  expect((await c.get("/api/code/file", { path: CODE })).status).toBe(200);
  // The files behind the element's code paths: the folder "architecture" expands to nothing.
  const files = await ok(c.get("/api/code/files", { owner: "api-application" }));
  expect(files.files).toEqual([CODE]);
  // The code diagram draws the code file and none of architecture/.
  const diagram = await ok(c.get("/api/diagrams/code-api-application"));
  const ids = diagram.nodes.map((n: { id: string }) => n.id);
  expect(ids).toContain(`file:${CODE}`);
  expect(ids.filter((i: string) => i.includes("architecture"))).toEqual([]);
  // Search finds the name in the code file only.
  const found = await ok(c.get("/api/code/search", { q: "zebraMarker" }));
  expect(found.files.map((f: { path: string }) => f.path)).toEqual([CODE]);
  // Another spelling of a path in architecture/ is refused, never read: an absolute path, and a drive-letter name (a link could hold one).
  const { codeRoot } = await ok(c.get("/api/state"));
  for (const p of [path.join(codeRoot, HANDOFF), path.join(codeRoot, "architecture", "workspace.json"), `c:${HANDOFF}`]) {
    const r = await c.get("/api/code/file", { path: p });
    expect([p, r.status, r.text.includes("zebraMarker")]).toEqual([p, 422, false]);
  }
  expect((await c.get("/api/code/tree", { path: path.join(codeRoot, "architecture") })).status).toBe(404);
  if (link) {
    expect((await c.get("/api/code/file", { path: `${link}/workspace.json` })).status).toBe(404);
    expect((await c.get("/api/code/tree", { path: link })).status).toBe(404);
    expect(root.entries.map((e: { name: string }) => e.name)).not.toContain(link);
  }
}

describe("on disk", () => {
  it("the tree, files, file, code diagram and search skip architecture/ and the handoff folder", async () => {
    await check(client(project()), null);
  });

  it("a link to architecture/ is hidden too, whatever its name", async () => {
    const dir = project();
    fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "notes_link"));
    await check(client(dir), "notes_link");
    // The code folder's other files are all still there.
    const root = await ok(client(dir).get("/api/code/tree"));
    expect(root.entries.map((e: { name: string }) => e.name)).toContain("sample_code");
  });

  it("with the code root inside the project, its files are shown and nothing of architecture/ is in it", async () => {
    // With the code root inside the project, only architecture/ (which holds the handoff folder) is the project's own; the rest is code.
    const dir = project();
    const c = client(dir, { codeRoot: path.join(dir, "sample_code") });
    const tree = await ok(c.get("/api/code/tree"));
    expect(tree.entries.map((e: { name: string }) => e.name)).toContain("api");
  });
});

describe("in a draft", () => {
  it("the draft's code reads skip the own folders too, and a planned file still shows", async () => {
    const dir = project();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Own" }));
    const d = c.at(`draft:${id}`);
    await ok(d.post("/api/code/file", { path: "sample_code/api/planned.py", content: "def zebra_marker_two():\n    pass\n" }));
    await check(d, null);
    const found = await ok(d.get("/api/code/search", { q: "zebraMarker" }));
    expect(found.files.map((f: { path: string }) => f.path)).toEqual([CODE]);
    // A write into the own folders is still refused, and the draft's own folder is not readable as code.
    expect((await d.post("/api/code/file", { path: "architecture/x.txt", content: "x" })).status).toBe(422);
    expect((await d.get("/api/code/file", { path: `architecture/drafts/${id}/draft.json` })).status).toBe(404);
  });
});

describe.skipIf(!hasGit)("at a git ref", () => {
  it("the version's code reads skip the own folders", async () => {
    const dir = project();
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "first");
    const sha = git(dir, "rev-parse", "HEAD");
    expect(git(dir, "ls-files", HANDOFF)).toBe(HANDOFF);
    await check(client(dir).at(`ref:${sha}`), null);
  });
});

describe("dp check", () => {
  const WHY = "which is in one of the project's own folders (architecture/ or .dp/): dp never reads code there";
  /** The demo with these code paths on the API Application. */
  const withPaths = (paths: string[], dir = project()): string => {
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = readWorkspace(file);
    const api = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === "api-application")!;
    api.properties = { ...(api.properties ?? {}), "dp.code.paths": JSON.stringify(paths) };
    atomicWrite(file, dumpWorkspace(ws));
    return dir;
  };
  const warningsOf = (dir: string, codeRoot?: string) => checkProject(new Project(dir, codeRoot)).warnings.filter((w) => w.startsWith('"API Application" points to'));

  it("warns about a code path in the project's own folders, there or not, folder or file, and says why", () => {
    const paths = ["architecture", HANDOFF, "architecture/not-there.md", CODE, ".", "nowhere"];
    const dir = withPaths(paths);
    expect(warningsOf(dir)).toEqual([
      ...paths.slice(0, 3).map((p) => `"API Application" points to "${p}", ${WHY}, so it maps nothing.`),
      `"API Application" points to "nowhere", which does not exist in ${new Project(dir).codeRoot}.`,
    ]);
  });

  it("warns when a link leads there, and not about a path that only leaves the code folder", () => {
    const dir = withPaths(["notes_link/zebra-notes.txt", "../elsewhere"]);
    fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "notes_link"));
    const [link, out] = warningsOf(dir);
    expect(link).toBe(`"API Application" points to "notes_link/zebra-notes.txt", ${WHY}, so it maps nothing.`);
    expect(out).toContain('"../elsewhere", which does not exist in');
  });

  it("does not take a folder of the same name in another code root for the project's own", () => {
    const dir = project();
    const src = path.join(dir, "sample_code");
    fs.mkdirSync(path.join(src, "architecture"));
    fs.writeFileSync(path.join(src, "architecture", "a.ts"), "export const a = 1;\n");
    expect(warningsOf(withPaths(["architecture/a.ts", "architecture"], dir), src)).toEqual([]);
  });

  it("warns about a decision's code: link there too: the link opens nothing", async () => {
    const dir = project();
    const { id } = await ok(client(dir).post("/api/decisions", { title: "Linked", links: [{ title: "Prompt", kind: "code", target: HANDOFF }] }));
    expect(checkProject(new Project(dir)).warnings).toContain(`Decision ${id} links to "${HANDOFF}", ${WHY}, so the link opens nothing.`);
  });
});

describe("a drive-letter name", () => {
  it("a link named like a drive letter to architecture/ is refused as outside the code folder", async () => {
    const dir = project();
    fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "c:x"));
    const c = client(dir);
    const r = await c.get("/api/code/file", { path: "c:x/import/handoff/prompt.md" });
    expect([r.status, r.text.includes("zebraMarker")]).toEqual([422, false]);
  });
});

describe("hideFolders", () => {
  it("a path that leaves the code root, or is absolute, is hidden when the project has own folders in the code root", () => {
    const dir = project();
    const disk = new DiskCode(dir);
    const shown = hideFolders(disk, ownFolderTest({ root: dir, codeRoot: dir }, disk));
    expect(shown.read(path.join(dir, HANDOFF))).toBeNull();
    expect(shown.read(path.join(dir, CODE))).toBeNull();
    expect(shown.read(CODE)).toContain("zebra_marker");
  });

  it("takes a hidden path and everything below it out of every reader, and leaves the rest", () => {
    const dir = project();
    const shown = hideFolders(new DiskCode(dir), (rel) => rel === "architecture" || rel.startsWith("architecture/"));
    expect(shown.kind("architecture")).toBeNull();
    expect(shown.kind("architecture/workspace.json")).toBeNull();
    expect(shown.read(HANDOFF)).toBeNull();
    expect(shown.sizeOf?.("architecture/workspace.json")).toBeNull();
    expect(shown.resolved?.("architecture")).toBeNull();
    expect(shown.list("").map((e) => e.name)).not.toContain("architecture");
    expect(shown.list("architecture")).toEqual([]);
    expect(shown.files?.().some((f) => f.startsWith("architecture/"))).toBe(false);
    expect(shown.files?.({ under: "architecture" })).toEqual([]);
    expect(shown.files?.({ max: 3 })).toHaveLength(3);
    expect([...(shown.readMany?.([CODE, HANDOFF, "architecture/workspace.json"]) ?? [])]).toEqual([
      [CODE, "def zebra_marker():\n    return 1\n"],
      [HANDOFF, null],
      ["architecture/workspace.json", null],
    ]);
    expect(shown.read(CODE)).toContain("zebra_marker");
  });
});
