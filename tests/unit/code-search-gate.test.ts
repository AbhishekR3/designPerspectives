/** Code search's gate (Wave 5a): hidden, closed, deny-listed, ignored and outside paths, links to them included, are never returned or counted; a hit is shown masked and a secret's value finds nothing; search opens the files BMO's gate opens; an intake or ignore list that cannot be read refuses every file; the project's own folders are never searched, through links neither, nor through a link named like an open file once cleaned. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fileGate, ownFolderTest, searchGate, type GateEnv } from "../../src/assistant/fileGate.js";
import { DiskCode, filesOf, inFolders, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { searchCode } from "../../src/core/codeSearch.js";
import { hideFolders } from "../../src/core/codeView.js";
import { checkKeyCode, keyCodeHints } from "../../src/core/keyCode.js";
import { HANDOFF_FOLDER, ownFolders } from "../../src/core/project.js";
import { HANDOFF_FOLDER as PROMPTS_HANDOFF_FOLDER } from "../../src/assistant/prompts.js";
import { OWN_FOLDER_REASON } from "../../src/assistant/redact.js";
import { writeState } from "../../src/import/analysis.js";
import { importDir, intakePath, writeIntake } from "../../src/import/intake.js";
import { MASK } from "../../src/shared/secretFields.js";
import { tmpDir } from "./helpers.js";

const PASSWORD = "Sup3rS3cretPw!";
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

/** Every file holds `findMe`, so a search for it shows what the gate lets through. */
const FILES: Record<string, string> = {
  "src/app.ts": "export const findMe = 1;\n",
  "src/config.ts": `export const findMe = 2;\nconst dbPassword = "${PASSWORD}";\nconst k = 1; const token = "${TOKEN}"; findMe();\n`,
  "docs/guide.md": "Call findMe first.\n",
  ".env": `findMe=1\nDB_PASSWORD=${PASSWORD}\n`,
  ".hidden/a.ts": "findMe\n",
  "src/.local.ts": "findMe\n",
  "private/plan.ts": "findMe\n", // the intake's must-not-open list
  "src/vendor/lib.ts": "findMe\n", // the intake's scope.exclude
  "legacy/old.ts": "findMe\n", // the import ignore list
  "keys/server.pem": "findMe\n", // DENY_NAMES
  "config/credentials.json": '{"findMe": 1}\n',
  "src/my-secret-notes.txt": "findMe\n",
  "deploy/prod.env": "findMe=1\n", // an environment file
  "node_modules/pkg/index.js": "findMe\n", // a skipped folder
  "architecture/workspace.json": '{"findMe": 1}\n', // the project's own folders
  "architecture/decisions/0001-x.md": "findMe\n",
  "architecture/import/handoff/prompt.md": "findMe\n",
};

/** Links: from the link's path to where it leads (relative to the code root, or absolute). */
const LINKS = (outside: string): Record<string, string> => ({
  "out-file.ts": path.join(outside, "leak.ts"),
  "out-dir": outside,
  "env-link.ts": ".env",
  "pem-link.ts": "keys/server.pem",
  "private-link.ts": "private/plan.ts",
  "legacy-link.ts": "legacy/old.ts",
  "model-link": "architecture",
  "notes.md": "architecture/decisions/0001-x.md",
  "handoff.md": "architecture/import/handoff/prompt.md",
  "app-link.ts": "src/app.ts", // a link to a file that may be opened: it may be opened too
});

/** The only files code search may open in the fixture. */
const ALLOWED = ["app-link.ts", "docs/guide.md", "src/app.ts", "src/config.ts"];

function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

/** A project whose code folder is the project folder, with an intake and an ignore list. */
function project(): { root: string; env: GateEnv; code: DiskCode } {
  const root = tmpDir();
  const outside = tmpDir();
  write(root, FILES);
  write(outside, { "leak.ts": "findMe\n" });
  for (const [link, to] of Object.entries(LINKS(outside))) fs.symlinkSync(path.isAbsolute(to) ? to : path.join(root, to), path.join(root, link));
  writeIntake(root, { mustNotOpen: ["private/**"], scope: { exclude: ["src/vendor/**"] } });
  writeState(root, { ignore: ["legacy/**"], levels: { c1: false, c2: false, c3: false, c4: false } });
  const code = new DiskCode(root);
  return { root, env: { project: { root, codeRoot: root }, view: { code } }, code };
}

function gateOf(env: GateEnv): CodeGate {
  const g = searchGate(env);
  if ("problem" in g) throw new Error(g.problem);
  return g;
}

/** The code with a listing that names every path, hidden and outside ones too: then only the gate keeps them out. */
function leaky(code: DiskCode, paths: readonly string[]): CodeSource {
  return {
    hasRoot: true,
    label: code.label,
    kind: (rel) => code.kind(rel),
    list: (rel) => code.list(rel),
    read: (rel) => code.read(rel),
    resolved: (rel) => code.resolved(rel),
    files: () => [...paths].sort(),
  };
}

/** Paths a listing could name that the gate must refuse (beyond what the code folder's own listing gives). */
const EXTRA = [
  ".env",
  ".hidden/a.ts",
  "src/.local.ts",
  "out-file.ts",
  "out-dir/leak.ts",
  "env-link.ts",
  "model-link/workspace.json",
  "model-link/decisions/0001-x.md",
  "model-link/import/handoff/prompt.md",
  "Architecture/workspace.json", // the model folder in other letters: on a disk that ignores case, the real path says it is the model folder
  "../leak.ts",
  "/etc/hosts",
];

const sorted = (r: ReturnType<typeof searchCode>): string[] => r.files.map((f) => f.path).sort();

describe("what the gate lets through", () => {
  it("only the files BMO may open, outside the project's own folders, are returned or counted", () => {
    const { env, code } = project();
    const gate = gateOf(env);
    const r = searchCode(code, gate, "findMe");
    expect(sorted(r)).toEqual(ALLOWED);
    expect(r).toMatchObject({ searched: ALLOWED.length, total: ALLOWED.length, cut: null });
    // A skipped folder is not a closed one: the listing leaves it out (code-search.test.ts), the gate has no rule for it.
    expect(filesOf(code).filter((p) => p.startsWith("node_modules/"))).toEqual([]);
    // A listing that names everything changes nothing: the gate refuses the rest before anything is counted or read.
    const all = leaky(code, [...filesOf(code), ...EXTRA]);
    const r2 = searchCode(all, gate, "findMe");
    expect(sorted(r2)).toEqual(ALLOWED);
    expect(r2).toMatchObject({ searched: ALLOWED.length, total: ALLOWED.length, cut: null });
  });

  it("refuses each kind of closed path, and a link to one", () => {
    const { env } = project();
    const gate = gateOf(env);
    const closed = [
      ...[".env", ".hidden/a.ts", "src/.local.ts"], // hidden
      "private/plan.ts", // must not open
      "src/vendor/lib.ts", // outside the intake's scope
      "legacy/old.ts", // ignored
      ...["keys/server.pem", "config/credentials.json", "src/my-secret-notes.txt", "deploy/prod.env"], // denied by name
      ...["out-file.ts", "out-dir/leak.ts", "../leak.ts", "/etc/hosts"], // outside the code folder
      ...["env-link.ts", "pem-link.ts", "private-link.ts", "legacy-link.ts"], // links to closed files
      ...["architecture/workspace.json", "architecture/decisions/0001-x.md", "architecture/import/handoff/prompt.md", "architecture/import/intake.json"], // the project's own
      ...["model-link/workspace.json", "notes.md", "handoff.md", "Architecture/workspace.json"], // the project's own, through a link or in other letters
    ];
    for (const p of closed) expect(gate.allows(p), p).toBe(false);
    for (const p of ALLOWED) expect(gate.allows(p), p).toBe(true);
  });

  it("search opens exactly the files BMO's gate opens, and neither opens the project's own folders", () => {
    const { env, code } = project();
    const gate = gateOf(env);
    const bmo = fileGate(env);
    if ("problem" in bmo) throw new Error(bmo.problem);
    const own = new Set(["notes.md", "handoff.md"]);
    for (const p of [...filesOf(code), ...EXTRA]) {
      expect(gate.allows(p), p).toBe(bmo.gate.refused(p) === null);
      if (own.has(p) || /^(architecture|Architecture|model-link)\//.test(p)) expect(bmo.gate.refused(p), p).not.toBeNull();
    }
    // One rule for every reader of code: BMO's gate refuses the model's files and the handoff too (a picked doc, a link).
    expect(bmo.gate.refused("architecture/workspace.json")).toBe(OWN_FOLDER_REASON);
    expect(bmo.gate.read("architecture/import/handoff/prompt.md")).toEqual({ refused: OWN_FOLDER_REASON });
    expect(gate.allows("architecture/workspace.json")).toBe(false);
  });
});

describe("masking", () => {
  it("a hit is shown masked, with the match found again in the masked line", () => {
    const { env, code } = project();
    const gate = gateOf(env);
    const pw = searchCode(code, gate, "dbPassword");
    expect(pw.files.map((f) => f.path)).toEqual(["src/config.ts"]);
    const line = pw.files[0]!.lines[0]!;
    expect(line.line).toBe(2);
    expect(line.text).toContain(MASK);
    expect(line.text.slice(...line.at)).toBe("dbPassword");
    // The token's line still holds the name after masking (the value is in the middle of the line), at its place in the masked line, not the raw one.
    const found = searchCode(code, gate, "findMe").files.find((f) => f.path === "src/config.ts")!;
    expect(found.hits).toBe(2);
    const third = found.lines.find((l) => l.line === 3)!;
    expect(third.text).toContain(MASK);
    expect(third.text.slice(...third.at)).toBe("findMe");
    expect(third.at[0]).toBeLessThan(FILES["src/config.ts"]!.split("\n")[2]!.indexOf("findMe"));
    for (const r of [pw, searchCode(code, gate, "findMe"), searchCode(code, gate, "token")]) {
      const json = JSON.stringify(r);
      expect(json).not.toContain(PASSWORD);
      expect(json).not.toContain(TOKEN);
    }
  });

  it("a search for a secret's value finds nothing", () => {
    const { env, code } = project();
    const gate = gateOf(env);
    for (const q of [PASSWORD, "Sup3rS3cretPw", TOKEN, "abcdefghijklmnopqrstuvwxyz0123456789"]) {
      const r = searchCode(code, gate, q);
      expect(r.files, q).toEqual([]);
      expect(r).toMatchObject({ searched: ALLOWED.length, total: ALLOWED.length });
    }
  });
});

describe("when the intake or ignore list cannot be read", () => {
  const refusesAll = (root: string) => {
    const g = searchGate({ project: { root, codeRoot: root }, view: { code: new DiskCode(root) } });
    expect(g).toEqual({ problem: expect.stringContaining("dp cannot tell which files are closed") });
  };

  it("an intake that is not valid JSON, or fails its checks, refuses every file (BMO's gate too)", () => {
    for (const text of ["{ not json", '{"depth": "c9"}', "[]"]) {
      const { root, env } = project();
      fs.writeFileSync(intakePath(root), text);
      refusesAll(root);
      expect("problem" in fileGate(env), text).toBe(true);
    }
  });

  it("an ignore list that is not valid refuses every file", () => {
    for (const text of ["{ not json", '{"ignore": 5}', '{"ignore": ["/abs"]}']) {
      const { root } = project();
      fs.writeFileSync(path.join(importDir(root), "ignore.json"), text);
      refusesAll(root);
    }
  });

  it("an intake or ignore list that is there but cannot be opened refuses every file", () => {
    const folderIntake = project().root;
    fs.rmSync(intakePath(folderIntake));
    fs.mkdirSync(intakePath(folderIntake));
    refusesAll(folderIntake);
    const folderIgnore = project().root;
    const ignore = path.join(importDir(folderIgnore), "ignore.json");
    fs.rmSync(ignore);
    fs.mkdirSync(ignore);
    refusesAll(folderIgnore);
    // No read permission (only where permissions hold: not for the superuser).
    if (process.getuid?.() !== 0) {
      const locked = project().root;
      fs.chmodSync(intakePath(locked), 0o000);
      refusesAll(locked);
    }
  });

  it("a broken levels.json does not close the gate: it says which levels are done, not which files are closed", () => {
    const { root, env, code } = project();
    fs.writeFileSync(path.join(importDir(root), "levels.json"), "{ not json");
    expect(
      searchCode(code, gateOf(env), "findMe")
        .files.map((f) => f.path)
        .sort(),
    ).toEqual(ALLOWED);
  });

  it("no intake and no ignore list at all: the defaults hold", () => {
    const root = tmpDir();
    write(root, { "src/a.ts": "findMe\n", ".env": "findMe\n" });
    const gate = gateOf({ project: { root, codeRoot: root }, view: { code: new DiskCode(root) } });
    expect(searchCode(new DiskCode(root), gate, "findMe").files.map((f) => f.path)).toEqual(["src/a.ts"]);
  });
});

describe("links are judged by where they point, whether or not that file is there", () => {
  const CLOSED = 'it is a link, and the file it points to is closed: it is in the intake\'s must-not-open list ("private/**")';

  it("a link into a closed folder is closed the same way before and after its file is made, and the reason names no path", () => {
    const { root, env } = project();
    fs.symlinkSync(path.join(root, "private", "later.ts"), path.join(root, "later-link.ts"));
    const before = gateOf(env).closed("later-link.ts");
    fs.writeFileSync(path.join(root, "private", "later.ts"), "findMe\n");
    expect(before).toBe(CLOSED);
    expect(gateOf(env).closed("later-link.ts")).toBe(CLOSED);
    // The link to a file that was there all along reads the same.
    expect(gateOf(env).closed("private-link.ts")).toBe(CLOSED);
  });

  it("the key-code checks say the same of such a link either way; a link to a missing file that may be opened is a missing file", () => {
    const { root, env, code } = project();
    fs.symlinkSync(path.join(root, "private", "later.ts"), path.join(root, "later-link.ts"));
    fs.symlinkSync(path.join(root, "src", "gone.ts"), path.join(root, "gone-link.ts"));
    const el = { codePaths: ["."], keyCode: [{ path: "later-link.ts" }, { path: "gone-link.ts" }] };
    const before = checkKeyCode(code, gateOf(env), el);
    fs.writeFileSync(path.join(root, "private", "later.ts"), "findMe\n");
    const after = checkKeyCode(code, gateOf(env), el);
    expect(before.map((c) => [c.status, c.text])).toEqual([
      ["not-checked", `Not checked: ${CLOSED}.`],
      ["file-missing", "The file is not there any more."],
    ]);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain("later.ts");
  });
});

describe("the project's own folders", () => {
  it("a link named like an open file once cleaned (a space at the end, a backslash) is neither read nor counted, by search or by the hints", () => {
    const { root, env, code } = project();
    // The gate judges a path as cleanRel reads it: these two names read as docs/guide.md (open), but lead into the model folder.
    fs.writeFileSync(path.join(root, "architecture/decisions/0001-x.md"), "findMe ownSecretWord\n");
    for (const name of ["docs/guide.md ", "docs\\guide.md"]) fs.symlinkSync(path.join(root, "architecture/decisions/0001-x.md"), path.join(root, name));
    const shown = hideFolders(code, ownFolderTest(env.project, code));
    for (const source of [code, shown]) {
      const gate = gateOf({ project: env.project, view: { code: source } });
      expect(searchCode(source, gate, "ownSecretWord").files).toEqual([]);
      const r = searchCode(source, gate, "findMe");
      expect(sorted(r)).toEqual(ALLOWED);
      expect(r).toMatchObject({ searched: ALLOWED.length, total: ALLOWED.length, cut: null });
      const { hints } = keyCodeHints(source, gate, { name: "Guide", codePaths: ["docs"], keyCode: [] });
      expect(hints.map((h) => h.path)).toEqual(["docs/guide.md"]);
    }
  });

  it("a link into them reads the same through the code the routes show (which hides them) as through the code folder (dp check)", () => {
    const { env, code } = project();
    const shown = hideFolders(code, ownFolderTest(env.project, code));
    const routes = gateOf({ project: env.project, view: { code: shown } });
    const check = gateOf(env);
    for (const link of ["notes.md", "handoff.md", "model-link/workspace.json"]) {
      expect(routes.closed(link), link).toBe(OWN_FOLDER_REASON);
      expect(check.closed(link), link).toBe(OWN_FOLDER_REASON);
    }
  });

  it("are paths relative to the code root, worked out from the folders alone", () => {
    expect(HANDOFF_FOLDER).toBe("architecture/import/handoff");
    expect(PROMPTS_HANDOFF_FOLDER).toBe(HANDOFF_FOLDER);
    expect(ownFolders("/p", "/p")).toEqual(["architecture", "architecture/import/handoff", ".dp"]);
    expect(ownFolders("/w/p", "/w")).toEqual(["p/architecture", "p/architecture/import/handoff", "p/.dp"]);
    expect(ownFolders("/p", "/p/src")).toEqual([]);
    expect(ownFolders("/p", "/q")).toEqual([]);
    expect(ownFolders("/p", "/p/architecture")).toEqual(["", "import/handoff"]);
    expect(ownFolders("/p", "/p/architecture/import/handoff/deep")).toEqual([""]);
  });

  it("a path is in them as given or once its links are resolved; a folder that is a link counts by its real path too", () => {
    const plain = inFolders({}, ["architecture"]);
    expect(["architecture", "architecture/x.json", "./architecture/y"].map((p) => plain(p))).toEqual([true, true, true]);
    expect(["architectures/x", "src/architecture/x", "x"].map((p) => plain(p))).toEqual([false, false, false]);
    // A path that leaves the code root or is absolute is never code: no other spelling gets past the test.
    expect(["../architecture/x", "/abs/architecture/x", "c:architecture/x"].map((p) => plain(p))).toEqual([true, true, true]);
    expect(inFolders({}, [""])("anything")).toBe(true);
    expect(inFolders({}, ["../elsewhere"])("x")).toBe(false);
    const links = { resolved: (rel: string) => (rel === "model" ? "store/model" : rel.startsWith("alias/") ? `architecture/${rel.slice(6)}` : rel) };
    const viaLinks = inFolders(links, ["architecture", "model"]);
    expect(["alias/workspace.json", "store/model/workspace.json", "model/x", "src/a.ts"].map((p) => viaLinks(p))).toEqual([true, true, true, false]);
    // A folder whose real path is the code root itself holds everything.
    expect(inFolders({ resolved: () => "" }, ["link-to-root"])("src/a.ts")).toBe(true);
  });

  it("a code folder above the project: only the project's model folder is left out", () => {
    const top = tmpDir();
    write(top, { "proj/src/a.ts": "findMe\n", "other/b.ts": "findMe\n", "proj/architecture/workspace.json": '{"findMe": 1}\n', "proj/architecture/import/handoff/p.md": "findMe\n" });
    const code = new DiskCode(top);
    const r = searchCode(code, gateOf({ project: { root: path.join(top, "proj"), codeRoot: top }, view: { code } }), "findMe");
    expect(sorted(r)).toEqual(["other/b.ts", "proj/src/a.ts"]);
    expect(r.total).toBe(2);
  });

  it("a code folder inside the model folder or the handoff folder: nothing is searched", () => {
    for (const inner of ["architecture", HANDOFF_FOLDER]) {
      const root = tmpDir();
      write(root, { "architecture/workspace.json": '{"findMe": 1}\n', [`${HANDOFF_FOLDER}/p.md`]: "findMe\n", "src/a.ts": "findMe\n" });
      const codeRoot = path.join(root, inner);
      const code = new DiskCode(codeRoot);
      const r = searchCode(code, gateOf({ project: { root, codeRoot }, view: { code } }), "findMe");
      expect(r, inner).toMatchObject({ files: [], searched: 0, total: 0 });
    }
  });

  it("a model folder that is a link: the folder it leads to is left out too", () => {
    const root = tmpDir();
    write(root, { "store/model/workspace.json": '{"findMe": 1}\n', "src/a.ts": "findMe\n" });
    fs.symlinkSync(path.join(root, "store/model"), path.join(root, "architecture"));
    const code = new DiskCode(root);
    const gate = gateOf({ project: { root, codeRoot: root }, view: { code } });
    expect(sorted(searchCode(code, gate, "findMe"))).toEqual(["src/a.ts"]);
    expect(gate.allows("store/model/workspace.json")).toBe(false);
  });

  it("a project and a code folder named through different links: the model folder is still found", () => {
    const top = tmpDir();
    write(top, { "proj/src/a.ts": "findMe\n", "proj/architecture/workspace.json": '{"findMe": 1}\n' });
    fs.symlinkSync(path.join(top, "proj"), path.join(top, "alias"));
    const codeRoot = path.join(top, "alias");
    const code = new DiskCode(codeRoot);
    const r = searchCode(code, gateOf({ project: { root: path.join(top, "proj"), codeRoot }, view: { code } }), "findMe");
    expect(sorted(r)).toEqual(["src/a.ts"]);
    expect(r.total).toBe(1);
  });
});
