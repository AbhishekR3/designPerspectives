/** Dot paths (Wave 5b, SEC-02): the rule, its entries and its never-list; every source and every route that shows code agrees on it, on main, in a draft and at a git version; what is read there is masked; no link leads into or out of one; and nothing writes, plans or opens one. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { docItems } from "../../src/assistant/contextPack.js";
import { objectExcerpts } from "../../src/assistant/codeExcerpts.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { PICK_HIDDEN, readPickedFile } from "../../src/assistant/packAttachments.js";
import { protectedPath, redactText, selectFiles } from "../../src/assistant/redact.js";
import { checkProject } from "../../src/core/cliReports.js";
import { CodePlan, DiskCode, filesOf, GitCode, HIDDEN_MESSAGE, MAX_BYTES, OverlayCode, readFiles, readPath, safePath, tooLargeMessage, type CodeSource } from "../../src/core/codeFiles.js";
import { expandPaths } from "../../src/core/codeMap.js";
import { hideFolders } from "../../src/core/codeView.js";
import { linkProblem } from "../../src/core/decisions.js";
import { ADDED_DOTS_MAX, BUILT_IN_DOTS, BUILT_IN_ENTRIES, DOT_ENTRY_CHARS_MAX, dotRule, entryProblem, NEVER_DOTS, neverDot, NO_DOTS, usefulEntries, type DotRule } from "../../src/core/dotPaths.js";
import { findRepo, GitCodes, recordFilesAt } from "../../src/core/git.js";
import { cleanKeyCode, cleanPaths, KEY_CODE_KEY } from "../../src/core/modelEdits.js";
import { NOT_REFERENCED } from "../../src/server/routes/attachments.js";
import { Project } from "../../src/core/project.js";
import { atomicWrite, caseInsensitiveDisk, withRealpathMemo } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { checkImport } from "../../src/import/checks.js";
import { defaultIntake, writeIntake } from "../../src/import/intake.js";
import { reviewLevel } from "../../src/import/review.js";
import { scanRepo } from "../../src/import/scan.js";
import { createApp } from "../../src/server/app.js";
import { readableAsCode } from "../../src/server/auth.js";
import { createHubApp, DEMO_PROJECT_ID, folderProblem, initHub } from "../../src/server/hub.js";
import { MASK } from "../../src/shared/secretFields.js";
import { Client, client, demoDir, ok, type Res, tmpDir, writeTestUsers } from "./helpers.js";
import { sampleImport } from "./importFixture.js";
import { stubOpener } from "./openerFixture.js";

// Every git process the code starts goes through execFileSync: keep what each was asked.
const spawned = vi.hoisted(() => ({ git: [] as string[][] }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFileSync: (file: string, ...rest: any[]) => {
      if (file === "git" && Array.isArray(rest[0])) spawned.git.push(rest[0]);
      return (real.execFileSync as any)(file, ...rest);
    },
  };
});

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
/** Commits everything in `dir` (a new repository the first time) and gives the commit. */
function commit(dir: string): string {
  if (!fs.existsSync(path.join(dir, ".git"))) git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A", "-f");
  git(dir, "commit", "-q", "--allow-empty", "-m", "fixture");
  return git(dir, "rev-parse", "HEAD");
}

function put(dir: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
/** A folder with the given files. */
function folder(files: Record<string, string>, dir = tmpDir()): string {
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  return dir;
}

/** A secret in files dp reads: it must be masked wherever the file is shown. */
const SECRET = "sk_live_4eC39HqLyjWDarjtT1zdp7dc";
/** Text of files dp never reads: it must show up nowhere. */
const CLOSED = "ClosedFileText";

const CI = `name: CI\nenv:\n  API_KEY: ${SECRET}\njobs:\n  zebra_build:\n    run: make\n`;
const OPEN_FILES: Record<string, string> = {
  ".env.example": `API_KEY=${SECRET}\nPORT=8080\n`,
  ".github/.editorconfig": "root = true\n",
  ".github/CODEOWNERS": "* @acme/platform\n",
  ".github/workflows/ci.yml": CI,
  ".github/workflows/release.yml": "name: Release\n",
  ".gitlab-ci.yml": "zebra_build:\n  script: make\n",
  "services/api/.env.example": `DB_PASSWORD=${SECRET}\n`,
};
const CLOSED_FILES: Record<string, string> = {
  ".circleci/config.yml": `zebra_build: ${CLOSED}\n`,
  ".env": `API_KEY=${CLOSED}\n`,
  ".env.local": `API_KEY=${CLOSED}\n`,
  ".github/.envrc": `export ZEBRA_BUILD=${CLOSED}\n`,
  ".github/.hidden/x.yml": `zebra_build: ${CLOSED}\n`,
  ".hidden/.env.example": `ZEBRA_BUILD=${CLOSED}\n`,
  "vendor/x/.github/y.yml": `zebra_build: ${CLOSED}\n`,
};
const DOT_FILES = { ...OPEN_FILES, ...CLOSED_FILES };
const sorted = (names: string[]) => [...names].sort();
const ORDINARY = { "src/a.ts": "export const a = 1;\n" };

const refused = async (r: Promise<Res>, status: number, detail: string | RegExp) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};

// ------------------------------------------------------------------ the rule

describe("the rule", () => {
  const files = (rule: DotRule, open: string[], closed: string[]) => {
    for (const p of open) expect([p, rule.file(p)]).toEqual([p, true]);
    for (const p of closed) expect([p, rule.file(p)]).toEqual([p, false]);
  };
  const folders = (rule: DotRule, open: string[], closed: string[]) => {
    for (const p of open) expect([p, rule.folder(p)]).toEqual([p, true]);
    for (const p of closed) expect([p, rule.folder(p)]).toEqual([p, false]);
  };

  it("built in: .github/ at the code root and five file names anywhere, each dot name covered by its own entry", () => {
    expect(BUILT_IN_ENTRIES).toEqual([".github/", ".gitlab-ci.yml", ".env.example", ".env.sample", ".dockerignore", ".editorconfig"]);
    files(
      BUILT_IN_DOTS,
      [...Object.keys(OPEN_FILES), ".env.sample", ".dockerignore", "a/b/.gitlab-ci.yml", ".github/a/b/.env.example"],
      [...Object.keys(CLOSED_FILES), ".github", ".editorconfig/x", ".git/config", ".github/.git/config", ".dp/users.json", ".github/.github/x"],
    );
    folders(BUILT_IN_DOTS, [".github", ".github/workflows", ".github/a/b"], [".gitlab-ci.yml", ".env.example", ".github/.hidden", "vendor/x/.github", ".circleci", ".git", ".dp", ".github/node/.x"]);
  });

  it("an ordinary path is untouched by every rule", () => {
    for (const rule of [NO_DOTS, BUILT_IN_DOTS, dotRule([".vscode/"])]) {
      files(rule, ["", "src/a.ts", "a.b/c.d", "bash_history", "src/../src/a.ts", "./src/a.ts"], []);
      folders(rule, ["", "src", "a.b", "./src"], []);
    }
    files(NO_DOTS, [], [...Object.keys(DOT_FILES), ".github", ".editorconfig"]);
    folders(NO_DOTS, [], [".github", ".github/workflows", "a/.x"]);
  });

  it("another spelling of a path is not the path: letter case, a backslash, an empty, . or .. part", () => {
    files(BUILT_IN_DOTS, [], [".GitHub/workflows/ci.yml", ".Env.Example", ".github\\workflows\\ci.yml", ".github//x", ".github/./x", ".github/../.env", ".github/x/", "/.github/x"]);
    folders(BUILT_IN_DOTS, [], [".GITHUB", ".github/", ".github/../.git", ".github\\workflows"]);
  });

  it("an added folder opens the ordinary names below it; an added file opens itself; a folder on the way to one is only listed", () => {
    const rule = dotRule([".circleci/", ".vscode/settings.json", ".x/y/.z/"]);
    files(
      rule,
      [...Object.keys(OPEN_FILES), ".circleci/config.yml", ".circleci/a/b", ".circleci/.env.example", ".vscode/settings.json", ".x/y/.z/a"],
      [".circleci/.hidden", ".circleci/.env", "a/.circleci/config.yml", ".vscode/launch.json", ".vscode/settings.json/x", "a/.vscode/settings.json", ".x/a", ".x/y/b", ".x/y/.w/a"],
    );
    folders(rule, [".circleci", ".circleci/a", ".vscode", ".x", ".x/y", ".x/y/.z", ".x/y/.z/a"], [".circleci/.hidden", ".vscode/settings.json", ".vscode/other", ".x/q", ".x/y/.w", "a/.vscode"]);
    // A folder named without its "/" is a file: it opens no folder.
    files(dotRule([".vscode"]), [".vscode"], [".vscode/settings.json"]);
    folders(dotRule([".vscode"]), [], [".vscode"]);
  });

  it("two rules with the same entries have the same key, whatever the order; a list that adds nothing is the built-in rule", () => {
    expect(dotRule([".b", ".a/"]).key).toBe(dotRule([".a/", ".b", ".a/", ".github/", ".env.example"]).key);
    expect(new Set([NO_DOTS, BUILT_IN_DOTS, dotRule([".a/"]), dotRule([".a"]), dotRule([".a/", ".b"])].map((r) => r.key)).size).toBe(5);
    // An entry that is not one opens nothing, even if it gets this far.
    for (const added of [[], [".github/", ".env.sample"], [".git/", "../.x/", ".x/*", "src/", ""]]) expect(dotRule(added)).toBe(BUILT_IN_DOTS);
  });
});

describe("the never-list", () => {
  const NAMES = [
    ...[".git", ".GIT", ".dp", ".Dp", ".env", ".ENV", ".env.local", ".env.production", ".Env.Example", ".envrc", ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".npmrc", ".pypirc", ".netrc"],
    ...[
      ...[".azure", ".local", ".password-store", ".s3cfg", ".boto", ".viminfo", ".htpasswd", ".dockercfg", ".terraformrc", ".vault_pass", ".vault_pass.txt", ".hg", ".svn"],
      ".git-credentials",
      ".gitconfig",
      ".pgpass",
      ".my.cnf",
      ".vault-token",
      ".yarnrc",
      ".yarnrc.yml",
      ".config",
      ".terraform.d",
      ".m2",
      ".gradle",
      ".cargo",
      ".idea",
      ".bash_history",
      ".ZSH_History",
    ],
  ];

  it("no entry opens one of its names, in any letter case, at any depth; none can be added", () => {
    const rule = dotRule([".x/"]);
    for (const n of [...NAMES, "bash_history"]) {
      expect([n, neverDot(n)]).toEqual([n, expect.stringMatching(/^dP never reads .+: .+\.$/)]);
      for (const p of [`.x/${n}`, `.x/${n}/a`, `.x/a/${n}`, `.github/${n}`, `.github/a/${n}/b`]) expect([p, rule.file(p), rule.folder(p)]).toEqual([p, false, false]);
      expect(entryProblem(`.x/${n}`)).toBe(neverDot(n));
      expect(entryProblem(`.x/${n}/`)).toBe(neverDot(n));
    }
    for (const n of NAMES) for (const e of [n, `${n}/`, `${n}/a`]) expect([e, entryProblem(e)]).toEqual([e, neverDot(n)]);
    for (const n of [".env.example", ".env.sample", ".github", ".vscode", "history", ".gitignore"]) expect([n, neverDot(n)]).toEqual([n, null]);
  });

  it("is given in words, without a name twice", () => {
    expect(NEVER_DOTS).toContain(".env.* (but .env.example and .env.sample)");
    expect(NEVER_DOTS).toContain("any name that ends in _history");
    expect(NEVER_DOTS).toEqual(expect.arrayContaining([".git", ".dp", ".env", ".ssh", ".npmrc", ".idea"]));
    expect(new Set(NEVER_DOTS).size).toBe(NEVER_DOTS.length);
  });
});

describe("an entry", () => {
  it("is a plain relative dot path of at most 200 printable ASCII characters; every other text is refused with the reason", () => {
    for (const e of [".vscode/", ".circleci/config.yml", ".a b/c", ".x/y/.z/", ".tool-versions", `.${"a".repeat(DOT_ENTRY_CHARS_MAX - 1)}`]) expect([e, entryProblem(e)]).toEqual([e, null]);
    const bad: [string, RegExp][] = [
      ["", /cannot be empty/],
      [`.${"a".repeat(DOT_ENTRY_CHARS_MAX)}`, /at most 200 characters/],
      [".g\u200cit/", /printable ASCII/],
      [".g\u200cithub/", /printable ASCII/],
      [".caf\u00e9/", /printable ASCII/],
      [".x\n", /printable ASCII/],
      [".x\u0000", /printable ASCII/],
      [".x\\y", /put "\/" between/],
      ...[".x/*", ".x/?", ".x/[a]", ".x/{a,b}"].map((e): [string, RegExp] => [e, /wildcard/]),
      ...["src/.x/", "/etc/.x", "~/.x", "./.x", "../.x", " .x", "C:/.x", "/"].map((e): [string, RegExp] => [e, /is not a dot path/]),
      ...[".x//y", ".x/../y", ".x/./y", ".x//", ".x/.."].map((e): [string, RegExp] => [e, /has an empty name, "\." or "\.\." in it/]),
      ...[".x./", ".x /", ".x/ y", ".x/y."].map((e): [string, RegExp] => [e, /starts with a space, or ends with a space or a dot/]),
    ];
    for (const [e, why] of bad) expect([e, entryProblem(e)]).toEqual([e, expect.stringMatching(why)]);
  });

  it("what the built-in list covers and repeats are dropped; the rest is sorted", () => {
    expect(usefulEntries([".x/", ".github/", ".github/workflows/", ".github/CODEOWNERS", ".env.example", ".a", ".x/", ".github/.vscode/"])).toEqual([".a", ".github/.vscode/", ".x/"]);
    expect(ADDED_DOTS_MAX).toBe(50);
  });
});

// ------------------------------------------------------------------ the sources

/** Every kind of source over the same tree, under `rule`: each must answer the same. */
function sources(dir: string, rule: DotRule, sha: string | null): [string, CodeSource][] {
  const disk = new DiskCode(dir, rule);
  const all: [string, CodeSource][] = [
    ["disk", disk],
    ["a draft", new OverlayCode(disk, new CodePlan(tmpDir()))],
    ["behind hideFolders", hideFolders(disk, () => false)],
    // A source with no listing or batch read of its own: dp walks and reads it by the same rules.
    ["walked", { hasRoot: true, label: "walked", dots: rule, kind: (r) => disk.kind(r), list: (r) => disk.list(r), read: (r) => disk.read(r), sizeOf: (r) => disk.sizeOf(r) }],
  ];
  if (sha !== null) all.push(["a commit", new GitCodes(dir).at(sha, rule)]);
  return all;
}

describe("every source reads and lists what its rule covers", () => {
  const RULES: [string, DotRule, string[]][] = [
    ["no rule", NO_DOTS, []],
    ["the built-in list", BUILT_IN_DOTS, Object.keys(OPEN_FILES)],
    ["with an added folder", dotRule([".circleci/"]), [...Object.keys(OPEN_FILES), ".circleci/config.yml"]],
  ];

  it("says of a name with a dot at the root only whether it is there, also of one the rule closes, and of no other name", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    const sha = hasGit ? commit(dir) : null;
    for (const [kind, s] of sources(dir, NO_DOTS, sha).filter(([kind]) => kind !== "walked")) {
      expect(
        [".circleci", ".github"].map((n) => s.dotName!(n)),
        kind,
      ).toEqual([true, true]);
      expect(
        [".circle", ".NET", ".", "..", "src", ".circleci/config.yml", "../x"].filter((n) => s.dotName!(n)),
        kind,
      ).toEqual([]);
    }
    expect(hideFolders(new DiskCode(dir), (rel) => rel === ".circleci").dotName!(".circleci")).toBe(false);
  });

  it("files, kinds, texts and sizes are the same on disk, in a draft, in a commit and behind hideFolders", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    const sha = hasGit ? commit(dir) : null;
    const everything: Record<string, string> = { ...DOT_FILES, ...ORDINARY };
    for (const [name, rule, dots] of RULES) {
      const open = [...dots, ...Object.keys(ORDINARY)].sort();
      for (const [kind, s] of sources(dir, rule, sha)) {
        const at = `${name}, ${kind}`;
        expect(filesOf(s), at).toEqual(open);
        expect(filesOf(s, { under: ".github" }), at).toEqual(open.filter((p) => p.startsWith(".github/")));
        expect(filesOf(s, { under: ".circleci" }), at).toEqual(open.filter((p) => p.startsWith(".circleci/")));
        const all = Object.keys(everything);
        for (const p of all) {
          const text = open.includes(p) ? everything[p]! : null;
          expect([at, p, s.kind(p), s.read(p), s.sizeOf?.(p) ?? null]).toEqual([at, p, text === null ? null : "file", text, text === null ? null : text.length]);
        }
        expect(Object.fromEntries(readFiles(s, all)), at).toEqual(Object.fromEntries(all.map((p) => [p, open.includes(p) ? everything[p]! : null])));
        const names = (d: string) => sorted(s.list(d).map((e) => `${e.name}:${e.type}`));
        const top = [...(dots.length ? [".env.example:file", ".github:dir", ".gitlab-ci.yml:file"] : []), ...(dots.includes(".circleci/config.yml") ? [".circleci:dir"] : [])];
        expect(
          names("").filter((n) => n.startsWith(".")),
          at,
        ).toEqual(sorted(top));
        expect(names(".github"), at).toEqual(dots.length ? [".editorconfig:file", "CODEOWNERS:file", "workflows:dir"] : []);
        expect([names("src"), names("vendor/x")], at).toEqual([["a.ts:file"], []]);
      }
    }
  });

  it("a source that says nothing about dot paths has none, even when it lists them", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    const disk = new DiskCode(dir);
    const silent: CodeSource = { hasRoot: true, label: "silent", kind: (r) => disk.kind(r), list: (r) => disk.list(r), read: (r) => disk.read(r) };
    expect(filesOf(silent)).toEqual(["src/a.ts"]);
    for (const under of [".github", ".env.example"]) expect([under, filesOf(silent, { under })]).toEqual([under, []]);
    const plan = new OverlayCode(silent, new CodePlan(tmpDir()));
    expect([plan.dots, plan.kind(".github"), plan.list(".github"), plan.read(".env.example"), plan.files()]).toEqual([NO_DOTS, null, [], null, ["src/a.ts"]]);
    expect(selectFiles(silent, defaultIntake()).refused(".env.example")).toMatch(/hidden path/);
  });

  it("a folder on the way to an added file lists only what leads there", () => {
    const dir = folder({ ".vscode/settings.json": "{}\n", ".vscode/launch.json": "{}\n", ".x/y/.z/a.txt": "a\n", ".x/y/b.txt": "b\n", ".x/c.txt": "c\n" });
    const sha = hasGit ? commit(dir) : null;
    for (const [kind, s] of sources(dir, dotRule([".vscode/settings.json", ".x/y/.z/"]), sha)) {
      expect([kind, s.list(".vscode")]).toEqual([kind, [{ name: "settings.json", type: "file" }]]);
      expect([kind, s.list(".x"), s.list(".x/y"), s.list(".x/y/.z")]).toEqual([kind, [{ name: "y", type: "dir" }], [{ name: ".z", type: "dir" }], [{ name: "a.txt", type: "file" }]]);
      expect([kind, filesOf(s)]).toEqual([kind, [".vscode/settings.json", ".x/y/.z/a.txt"]]);
      expect([kind, s.read(".vscode/launch.json"), s.read(".x/c.txt")]).toEqual([kind, null, null]);
    }
  });

  it("two rules asked in one request share no answer, whichever is asked first", () => {
    const dir = folder({ ...DOT_FILES });
    const [wide, narrow] = [new DiskCode(dir, dotRule([".circleci/"])), new DiskCode(dir)];
    const p = ".circleci/config.yml";
    for (const order of [
      [wide, narrow],
      [narrow, wide],
    ])
      withRealpathMemo(() => {
        for (const s of order) expect([s.dots.key, s.kind(p), s.resolved(p), s.read(p)]).toEqual([s.dots.key, ...(s === wide ? ["file", p, CLOSED_FILES[p]] : [null, null, null])]);
      });
  });

  it("an entry for a file opens no folder of that name, and an entry for a folder no file", () => {
    const dir = folder({ ".gitlab-ci.yml/x": "x\n", ".github": "not a folder\n", ".tools": "a file\n" });
    const code = new DiskCode(dir, dotRule([".tools/"]));
    for (const p of [".gitlab-ci.yml", ".gitlab-ci.yml/x", ".github", ".tools"]) expect([p, code.kind(p), code.read(p)]).toEqual([p, null, null]);
    expect(code.list("")).toEqual([]);
    expect(code.files()).toEqual([]);
  });
});

describe("a dot path is read under its own name only", () => {
  const link = (dir: string, name: string, to: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.symlinkSync(to, path.join(dir, name));
  };
  const shut = (code: DiskCode, paths: string[]) => {
    for (const p of paths) expect([p, code.kind(p), code.read(p), code.sizeOf(p), code.resolved(p), code.list(p)]).toEqual([p, null, null, null, null, []]);
  };

  it("no link leads into one, out of one, or from one to another", () => {
    const dir = folder({ ".github/workflows/ci.yml": CI, "ci/x.yml": "x: 1\n", ".env": `A=${CLOSED}\n`, ".gitlab-ci.yml": "a: 1\n", "services/api/.env.example": "A=1\n", ".git/config": CLOSED });
    link(dir, "to-github", ".github"); // an ordinary name for a dot folder
    link(dir, "to-ci.yml", ".github/workflows/ci.yml");
    link(dir, ".dockerignore", "ci/x.yml"); // a dot name for an ordinary file
    link(dir, ".env.example", ".env"); // a covered name for a closed file
    link(dir, ".editorconfig", ".gitlab-ci.yml"); // a covered name for another covered file
    link(dir, "svc", "services"); // a covered file reached through a linked folder
    link(dir, ".github/out", "../ci");
    link(dir, ".github/in", "workflows");
    link(dir, ".github/git", "../.git");
    const code = new DiskCode(dir);
    shut(code, ["to-github", "to-github/workflows/ci.yml", "to-ci.yml", ".dockerignore", ".env.example", ".editorconfig", "svc/api/.env.example"]);
    shut(code, [".github/out", ".github/out/x.yml", ".github/in", ".github/in/ci.yml", ".github/git", ".github/git/config"]);
    expect(code.files()).toEqual([".github/workflows/ci.yml", ".gitlab-ci.yml", "ci/x.yml", "services/api/.env.example"]);
    expect(code.list(".github")).toEqual([{ name: "workflows", type: "dir" }]);
    expect(sorted(code.list("").map((e) => e.name)).filter((n) => n.startsWith("."))).toEqual([".github", ".gitlab-ci.yml"]);
  });

  it("a covered folder that is itself a link opens nothing, wherever it leads", () => {
    for (const to of ["ci", ".git", ".hub"]) {
      const dir = folder({ "ci/workflows/ci.yml": "a: 1\n", ".git/workflows/ci.yml": CLOSED, ".hub/workflows/ci.yml": CLOSED });
      link(dir, ".github", to);
      const code = new DiskCode(dir);
      shut(code, [".github", ".github/workflows", ".github/workflows/ci.yml"]);
      expect([to, code.files(), code.list("").map((e) => e.name)]).toEqual([to, ["ci/workflows/ci.yml"], ["ci"]]);
    }
    const outside = folder({ "workflows/ci.yml": CLOSED });
    const dir = tmpDir();
    link(dir, ".github", outside);
    shut(new DiskCode(dir), [".github", ".github/workflows/ci.yml"]);
  });

  it("on a disk that ignores letter case, another letter case of a dot path opens nothing", (t) => {
    const dir = folder({ ...DOT_FILES });
    if (!caseInsensitiveDisk(dir)) return t.skip();
    fs.mkdirSync(path.join(dir, ".git"));
    put(dir, ".git/config", CLOSED);
    shut(new DiskCode(dir, dotRule([".circleci/"])), [".GitHub", ".GitHub/workflows/ci.yml", ".GITLAB-CI.YML", ".Env.Example", ".ENV", ".CircleCI/config.yml", ".GIT/config"]);
  });

  it.skipIf(!hasGit)("in a commit a link at a dot path is closed, and an ordinary link to one gives only where it points", () => {
    const dir = folder({ ".github/workflows/ci.yml": CI, ".env": CLOSED });
    link(dir, ".env.example", ".env");
    link(dir, ".github/dependabot.yml", "../.env");
    link(dir, "to-github", ".github");
    const code = new GitCodes(dir).at(commit(dir));
    for (const p of [".env.example", ".github/dependabot.yml", "to-github/workflows/ci.yml"]) expect([p, code.kind(p), code.read(p), code.sizeOf?.(p)]).toEqual([p, null, null, null]);
    expect(filesOf(code)).toEqual([".github/workflows/ci.yml"]);
    expect(code.list(".github")).toEqual([{ name: "workflows", type: "dir" }]);
    expect(code.read("to-github")).toBe(".github");
  });

  it("what writes or opens a file takes no dot path at all, and a link to one neither", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    link(dir, "to-ci.yml", ".github/workflows/ci.yml");
    link(dir, ".dockerignore", "src/a.ts");
    for (const p of [...Object.keys(OPEN_FILES), ".github", ".github/new.yml", ".dockerignore", "to-ci.yml"]) expect(() => safePath(dir, p), p).toThrow(HIDDEN_MESSAGE);
    expect(readPath(dir, ".github/new.yml", BUILT_IN_DOTS)).toBe(path.join(fs.realpathSync(dir), ".github/new.yml"));
    for (const p of [".circleci/config.yml", ".env", ".dockerignore", "to-ci.yml"]) expect(() => readPath(dir, p, BUILT_IN_DOTS), p).toThrow(HIDDEN_MESSAGE);
  });
});

describe.skipIf(!hasGit)("one commit under two rules", () => {
  it("gives each rule its own answers from one ls-tree, whatever the other read before", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    const sha = commit(dir);
    const codes = new GitCodes(dir);
    spawned.git.length = 0;
    const more = codes.at(sha, dotRule([".circleci/"])) as GitCode;
    const plain = codes.at(sha) as GitCode;
    const none = codes.at(sha, NO_DOTS) as GitCode;
    const p = ".circleci/config.yml";
    // The wider rule reads the text, the size and the batch first; the narrower ones never see them.
    expect([more.read(p), more.sizeOf(p), more.kind(p), more.kind(".circleci")]).toEqual([CLOSED_FILES[p], CLOSED_FILES[p]!.length, "file", "dir"]);
    expect([...more.readMany([p, ".github/workflows/ci.yml"])]).toEqual([
      [p, CLOSED_FILES[p]],
      [".github/workflows/ci.yml", CI],
    ]);
    for (const s of [plain, none]) {
      expect([s.read(p), s.sizeOf(p), s.kind(p), s.kind(".circleci"), s.list(".circleci")]).toEqual([null, null, null, null, []]);
      expect([...s.readMany([p])]).toEqual([[p, null]]);
    }
    expect([...none.readMany([".github/workflows/ci.yml"])]).toEqual([[".github/workflows/ci.yml", null]]);
    expect([more.files().length, plain.files().length, none.files().length]).toEqual([9, 8, 1]);
    // No rule reads a never-listed name, not even one that asks for it.
    expect([more.read(".env"), more.read(".github/.envrc")]).toEqual([null, null]);
    expect(spawned.git.filter((a) => a.includes("ls-tree"))).toHaveLength(1);
    // The same rule is the same source, so its texts are kept.
    expect(codes.at(sha, dotRule([".circleci/"]))).toBe(more);
    expect(codes.at(sha)).toBe(plain);
  });
});

// ------------------------------------------------------------------ what walks the code

describe("a walk never goes into a dot name below the path it starts from", () => {
  it("a code path takes no dot name in it, so .github/ never fills a diagram; a code path that is a dot path works", () => {
    const dir = folder({ ...DOT_FILES, ...ORDINARY });
    for (let i = 0; i < 70; i++) put(dir, `.github/actions/a${String(i).padStart(2, "0")}/action.yml`, "a: 1\n");
    const code = new DiskCode(dir);
    expect(expandPaths(code, ["."])).toEqual([["src/a.ts"], []]);
    expect(expandPaths(code, [".github/workflows", ".gitlab-ci.yml", "services", ".env.example"])).toEqual([
      [".github/workflows/ci.yml", ".github/workflows/release.yml", ".gitlab-ci.yml", ".env.example"],
      [],
    ]);
    expect(expandPaths(code, [".github"])[0].every((f) => f.startsWith(".github/actions/"))).toBe(true);
    expect(expandPaths(code, [".circleci", ".env", ".github/.hidden"])).toEqual([[], [".circleci", ".env", ".github/.hidden"]]);
  });

  it("BMO's excerpts and its search for documentation do not either; a file named by hand is read, masked", () => {
    const dir = folder({ ...DOT_FILES, ".github/README.md": `# Ledger Service\n\nThe Ledger Service. password=${SECRET}\n`, "docs/ledger.md": "# Ledger Service\n\nWhat the Ledger Service does.\n" });
    const code = new DiskCode(dir);
    const sent = (paths: string[]) => objectExcerpts(code, defaultIntake(), paths, { budgetTokens: 20_000 }).entries;
    expect(sent([".github", "services"]).map((e) => e.sent.path)).toEqual([".github/README.md", ".github/CODEOWNERS", ".github/workflows/ci.yml", ".github/workflows/release.yml"]);
    const named = sent([".env.example", ".env", ".circleci"]);
    expect(named.map((e) => [e.sent.path, e.sent.redactions])).toEqual([[".env.example", 1]]);
    expect(named[0]!.block).toContain(`API_KEY=${MASK}`);
    const gate = selectFiles(code, defaultIntake());
    const docs = (selected?: string[]) => docItems(code, gate, { terms: ["Ledger Service"], ...(selected ? { selected } : {}) }).items.map((i) => i.text);
    expect(docs().join("\n")).toContain("docs/ledger.md");
    expect(docs().join("\n")).not.toContain(".github");
    const picked = docs([".github/README.md"]).join("\n");
    expect(picked).toContain("### .github/README.md");
    expect(picked).not.toContain(SECRET);
  });
});

// ------------------------------------------------------------------ the model's own rules

describe("the model", () => {
  it("maps what the built-in list covers and refuses every other dot path, naming what can be mapped", () => {
    expect(cleanPaths([".github/workflows", ".github", "./.gitlab-ci.yml", "a/.env.example", "src"])).toEqual([".github/workflows", ".github", ".gitlab-ci.yml", "a/.env.example", "src"]);
    for (const p of [".circleci", ".env", ".git", "vendor/x/.github", ".github/.hidden", ".GitHub", "a/../.env"]) {
      expect(() => cleanPaths([p]), p).toThrow(
        `"${p}" is a hidden path (a name starting with a dot), so it cannot be mapped. These can be mapped: .github/, .gitlab-ci.yml, .env.example, .env.sample, .dockerignore, .editorconfig.`,
      );
    }
    expect(cleanPaths([".circleci", "a"], [".circleci"])).toEqual([".circleci", "a"]); // one an older model holds may stay
    expect(cleanKeyCode([{ path: ".github/workflows/ci.yml", name: "zebra_build" }], [], [])).toEqual([{ path: ".github/workflows/ci.yml", name: "zebra_build" }]);
    for (const p of [".circleci/config.yml", ".env", ".github"])
      expect(() => cleanKeyCode([{ path: p }], [], []), p).toThrow(/is a hidden path \(a name starting with a dot\), so it cannot be mapped/);
  });

  it("dp check reads a covered code path and key code, and warns about the others", () => {
    const dir = demoDir();
    folder(DOT_FILES, dir);
    map(
      dir,
      "api-application",
      [".github/workflows", ".github/gone", ".circleci", ".env"],
      [
        { path: ".github/workflows/ci.yml", name: "zebra_build" },
        { path: ".github/workflows/ci.yml", name: "not_there" },
      ],
    );
    const project = new Project(dir);
    const { warnings } = checkProject(project, { keyCode: projectCodeGate(project) });
    const text = warnings.filter((w) => w.includes("API Application")).join("\n");
    expect(text).toContain('"API Application" points to ".circleci", a hidden path (a name starting with a dot) that cannot be mapped, so it maps nothing.');
    expect(text).toContain('"API Application" points to ".env", a hidden path');
    expect(text).toContain('".github/gone", which does not exist');
    expect(text).toContain("not_there");
    expect(text).not.toMatch(/"\.github\/workflows"|zebra_build/);
  });
});

describe("the checks of an import file", () => {
  it("go by the built-in list, neither more nor less, whatever the source they are given reads", () => {
    const dir = demoDir();
    folder(DOT_FILES, dir);
    const main = new Project(dir);
    /** What is said about `codePath` and about `file` as evidence. */
    const said = (codePath: string, file: string) => {
      const f = sampleImport();
      Object.assign(f.objects[0]!, { codePaths: [codePath], evidence: [{ kind: "file", path: file }] });
      const r = checkImport(f, main, new DiskCode(dir, dotRule([".circleci/"])));
      const at = (list: { pointer: string; message: string }[], pointer: string) => list.filter((e) => e.pointer === pointer).map((e) => e.message);
      return [at(r.errors, "/objects/0/codePaths/0"), at(r.warnings, "/objects/0/evidence/0/path")];
    };
    for (const [codePath, file] of [
      [".github/workflows", ".github/workflows/ci.yml"],
      [".gitlab-ci.yml", "services/api/.env.example"],
    ] as const)
      expect([file, ...said(codePath, file)]).toEqual([file, [], []]);
    for (const [codePath, file] of [
      [".circleci", ".circleci/config.yml"],
      [".env", ".github/.envrc"],
    ] as const)
      expect([file, ...said(codePath, file)]).toEqual([
        file,
        [expect.stringMatching(/is a hidden path .* cannot be mapped/)],
        [`"${file}" is outside the code folder or hidden; it cannot be checked.`],
      ]);
  });
});

/** Sets an element's code paths and key code in the file, past the model's rules (as an older or a hand-edited model holds them). */
function map(dir: string, id: string, codePaths: string[], keyCode: object[] = []): void {
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = readWorkspace(file);
  const el = ws.model.softwareSystems.flatMap((s) => s.containers ?? []).find((c) => c.id === id)!;
  el.properties = { ...(el.properties ?? {}), "dp.code.paths": JSON.stringify(codePaths) };
  if (keyCode.length) el.properties[KEY_CODE_KEY] = JSON.stringify(keyCode);
  atomicWrite(file, dumpWorkspace(ws));
}

// ------------------------------------------------------------------ the routes, in each version

/** The demo with the dot files in its code folder; the API Application maps the workflows, the pipeline file and the sample environment file. */
function project(): string {
  const dir = demoDir();
  folder(DOT_FILES, dir);
  map(
    dir,
    "api-application",
    [".github/workflows", ".gitlab-ci.yml", ".env.example", ".circleci"],
    [
      { path: ".github/workflows/ci.yml", name: "zebra_build" },
      { path: ".env.example", name: "API_KEY" },
      { path: ".circleci/config.yml", name: "zebra_build" },
    ],
  );
  return dir;
}

/** What every reader of code answers for the version `c` shows. Each answer is searched for the secret and for the text of a closed file. */
async function check(c: Client): Promise<void> {
  const seen: string[] = [];
  const get = async (url: string, q?: Record<string, string>) => {
    const r = await c.get(url, q);
    expect(r.status, `${url} ${JSON.stringify(q)} ${r.text}`).toBe(200);
    seen.push(r.text);
    return r.json();
  };
  const names = async (p: string) => (await get("/api/code/tree", { path: p })).entries.map((e: { name: string; path: string; type: string }) => `${e.path}:${e.type}`);

  // The tree.
  const top = await names("");
  expect(top).toEqual(expect.arrayContaining([".github:dir", ".gitlab-ci.yml:file", ".env.example:file", "sample_code:dir"]));
  expect(sorted(top).filter((n) => n.startsWith("."))).toEqual([".env.example:file", ".github:dir", ".gitlab-ci.yml:file"]);
  expect(sorted(await names(".github"))).toEqual([".github/.editorconfig:file", ".github/CODEOWNERS:file", ".github/workflows:dir"]);
  expect(sorted(await names(".github/workflows"))).toEqual([".github/workflows/ci.yml:file", ".github/workflows/release.yml:file"]);
  expect(await names("services/api")).toEqual(["services/api/.env.example:file"]);
  for (const p of [".circleci", ".git", ".github/.hidden", "vendor/x/.github", ".gitlab-ci.yml/x"]) await refused(c.get("/api/code/tree", { path: p }), 422, HIDDEN_MESSAGE);
  await refused(c.get("/api/code/tree", { path: ".dp" }), 404, "No such folder."); // one of the project's own folders

  // A file: masked, read only, and nothing a save could use.
  for (const [p, text] of Object.entries(OPEN_FILES)) {
    const f = await get("/api/code/file", { path: p });
    expect(f).toEqual({ path: p, content: text.replaceAll(SECRET, MASK), mtime: 0, planned: null, readOnly: true, masked: true });
  }
  expect((await get("/api/code/file", { path: "./.github//workflows/ci.yml" })).path).toBe(".github/workflows/ci.yml");
  for (const p of [...Object.keys(CLOSED_FILES), ".git/config", ".dp/users.json", ".GitHub/workflows/ci.yml", ".github/../.env"]) {
    const r = await c.get("/api/code/file", { path: p });
    expect([p, r.status, r.json().detail]).toEqual([p, 422, HIDDEN_MESSAGE]);
  }
  for (const p of [".github/workflows", ".github/nope.yml", "a/.env.example"]) await refused(c.get("/api/code/file", { path: p }), 422, "No such file.");
  // An ordinary file is answered as before: whole, not masked.
  const ordinary = await c.get("/api/code/file", { path: "sample_code/api/accounts.py" });
  expect(ordinary.status).toBe(200);
  expect(ordinary.json()).not.toHaveProperty("masked");

  // Search and key code go through the gate: the names are found, the masked value is not.
  const found = async (q: string, scope?: string) => sorted((await get("/api/code/search", scope ? { q, scope } : { q })).files.map((f: { path: string }) => f.path));
  expect(await found("zebra_build")).toEqual([".github/workflows/ci.yml", ".gitlab-ci.yml"]);
  expect(await found("zebra_build", "api-application")).toEqual([".github/workflows/ci.yml", ".gitlab-ci.yml"]);
  expect(await found(SECRET.slice(8, 28))).toEqual([]);
  expect(await found(CLOSED.slice(2))).toEqual([]); // part of it: an answer repeats the question
  expect((await found("API_KEY")).filter((p) => p.startsWith("."))).toEqual([".env.example", ".github/workflows/ci.yml"]);
  const key = await get("/api/code/key", { owner: "api-application", hints: "1" });
  expect(key.entries.map((e: any) => [e.entry.path, e.status, e.line ?? null])).toEqual([
    [".github/workflows/ci.yml", "ok", 5],
    [".env.example", "ok", 1],
    [".circleci/config.yml", "not-checked", null],
  ]);
  expect(key.hints.map((h: { path: string }) => h.path).filter((p: string) => p in CLOSED_FILES)).toEqual([]);

  // The files behind the code paths, and the code diagram, which gives no hash of a file's own text.
  const mapped = [".github/workflows/ci.yml", ".github/workflows/release.yml", ".gitlab-ci.yml", ".env.example"];
  expect((await get("/api/code/files", { owner: "api-application" })).files).toEqual(mapped);
  const d = await get("/api/diagrams/code-api-application");
  expect(d.nodes.filter((n: any) => n.kind === "file").map((n: any) => n.filePath)).toEqual(mapped);
  expect(d.code.missing).toEqual([".circleci"]);
  expect(d.nodes.some((n: any) => "contentHash" in n)).toBe(false);

  // The pack BMO would get.
  const pack = await get("/api/context", { target: "api-application", for: "code", format: "json" });
  expect(JSON.stringify(pack)).toContain(".github/workflows/ci.yml");

  for (const text of seen) for (const s of [SECRET, CLOSED]) expect(text.includes(s), text.slice(0, 200)).toBe(false);
}

describe("what a person is shown", () => {
  it("on main", async () => {
    await check(client(project()));
  });

  it("in a draft, with and without other planned files", async () => {
    const c = client(project());
    const { id } = await ok(c.post("/api/drafts", { title: "Dots" }));
    const d = c.at(`draft:${id}`);
    await check(d);
    await ok(d.post("/api/code/file", { path: "services/api/new.py", content: "y = 2\n" }));
    expect((await ok(d.get("/api/code/tree", { path: "services/api" }))).entries.map((e: any) => e.path)).toEqual(["services/api/.env.example", "services/api/new.py"]);
    await ok(d.post("/api/code/revert", { path: "services/api/new.py" }));
    await check(d);
  });

  it.skipIf(!hasGit)("at a git version, whatever the folder holds now", async () => {
    const dir = project();
    const sha = commit(dir);
    for (const p of [".github", ".env.example", ".gitlab-ci.yml"]) fs.rmSync(path.join(dir, p), { recursive: true });
    await check(client(dir).at(`ref:${sha}`));
  });

  it("a comparison marks a changed dot file without giving a hash of it", async () => {
    const dir = project();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Compare" }));
    const nodes = async (who: Client) => (await ok(who.get("/api/diagrams/code-api-application"))).nodes.filter((n: any) => n.kind === "file");
    expect((await nodes(c.at(`draft:${id}`, "base"))).map((n: any) => n.change ?? null)).toEqual([null, null, null, null]);
    if (!hasGit) return;
    const sha = commit(dir);
    put(dir, ".github/workflows/ci.yml", CI.replace("make", "make all"));
    const changed = await nodes(c.at("main", `ref:${sha}`));
    expect(changed.map((n: any) => [n.filePath, n.change ?? null])).toEqual([
      [".github/workflows/ci.yml", "changed"],
      [".github/workflows/release.yml", null],
      [".gitlab-ci.yml", null],
      [".env.example", null],
    ]);
    expect(changed.some((n: any) => "contentHash" in n)).toBe(false);
  });

  it("a dot file the gate closes, a binary one and one over 1 MB are refused with the reason", async () => {
    const dir = project();
    put(dir, ".github/secrets.yml", `a: ${CLOSED}\n`);
    put(dir, ".github/logo.yml", "a\u0000b");
    put(dir, ".github/large.yml", "a".repeat(MAX_BYTES + 1));
    writeIntake(dir, { mustNotOpen: ["**/.env.example"], scope: { exclude: [".github/workflows/release.yml"] } });
    const sha = hasGit ? commit(dir) : null;
    const main = client(dir);
    const { id } = await ok(main.post("/api/drafts", { title: "Closed" }));
    for (const c of [main, main.at(`draft:${id}`), ...(sha ? [main.at(`ref:${sha}`)] : [])]) {
      const file = (p: string) => c.get("/api/code/file", { path: p });
      await refused(file("services/api/.env.example"), 422, /^This file is not shown: it is in the intake's must-not-open list/);
      await refused(file(".github/workflows/release.yml"), 422, /^This file is not shown: it is excluded from the scope in the intake/);
      await refused(file(".github/secrets.yml"), 422, /^This file is not shown: /);
      await refused(file(".github/logo.yml"), 422, "This looks like a binary file.");
      await refused(file(".github/large.yml"), 422, tooLargeMessage(MAX_BYTES + 1));
      expect((await ok(file(".github/workflows/ci.yml"))).masked).toBe(true);
    }
    // With an intake dp cannot read, no dot file is shown: which files are closed is not known.
    fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), "{ not json");
    await refused(main.get("/api/code/file", { path: ".github/workflows/ci.yml" }), 422, /^This file cannot be shown: .*cannot tell which files are closed/);
    expect((await main.get("/api/code/file", { path: "sample_code/api/accounts.py" })).status).toBe(200);
  });

  it("a link in the code folder opens no dot path in any route", async () => {
    const dir = project();
    fs.symlinkSync(path.join(dir, ".github"), path.join(dir, "ci"));
    fs.symlinkSync(path.join(dir, ".env"), path.join(dir, ".env.sample"));
    fs.rmSync(path.join(dir, ".gitlab-ci.yml"));
    fs.symlinkSync(path.join(dir, "sample_code/api/accounts.py"), path.join(dir, ".gitlab-ci.yml"));
    const c = client(dir);
    for (const p of ["ci/workflows/ci.yml", ".env.sample", ".gitlab-ci.yml"]) {
      const r = await c.get("/api/code/file", { path: p });
      expect([p, r.status, r.text.includes(CLOSED)]).toEqual([p, 422, false]);
    }
    expect((await c.get("/api/code/tree", { path: "ci" })).status).toBe(422);
    const top = (await ok(c.get("/api/code/tree"))).entries.map((e: any) => e.name);
    expect(top.filter((n: string) => n.startsWith("."))).toEqual([".github", ".env.example"]);
    expect((await ok(c.get("/api/code/search", { q: "zebra_build" }))).files.map((f: any) => f.path)).toEqual([".github/workflows/ci.yml"]);
  });

  it("the project's own folders stay closed through a dot path", async () => {
    // architecture/ as a link into .github/: its files are the model, not code, under either name.
    const dir = project();
    fs.renameSync(path.join(dir, "architecture"), path.join(dir, ".github", "model"));
    fs.symlinkSync(path.join(dir, ".github", "model"), path.join(dir, "architecture"));
    const c = client(dir);
    for (const p of [".github/model/workspace.json", "architecture/workspace.json"]) expect([p, (await c.get("/api/code/file", { path: p })).status]).toEqual([p, 404]);
    expect((await ok(c.get("/api/code/tree", { path: ".github" }))).entries.map((e: any) => e.name)).not.toContain("model");
    expect((await ok(c.get("/api/code/search", { q: "softwareSystems" }))).files).toEqual([]);
  });

  it.each([
    ["a dot folder", ".github/state"],
    ["an ordinary folder", "tools/state"],
  ])("a .dp that is a link to %s keeps that folder closed to every reader of code, in each version", async (_what, at) => {
    const dir = project();
    folder({ [`${at}/notes.md`]: `zebra_build ${CLOSED}\n`, [`${at}/bmo/runs/one.ts`]: `export function zebra_build() {} // ${CLOSED}\n`, "tools/open.ts": "export const zebra_build = 1;\n" }, dir);
    map(dir, "api-application", [at, ".gitlab-ci.yml"], [{ path: `${at}/bmo/runs/one.ts`, name: "zebra_build" }]);
    const sha = hasGit ? commit(dir) : null;
    const main = client(dir);
    const { id } = await ok(main.post("/api/drafts", { title: "Link" }));
    // Made while the server runs: a server does not start with one, since its users file could be read as code.
    fs.rmSync(path.join(dir, ".dp"), { recursive: true, force: true });
    fs.symlinkSync(path.join(dir, at), path.join(dir, ".dp"));
    expect(() => client(dir)).toThrow(/is inside the code folder/);
    for (const c of [main, main.at(`draft:${id}`), ...(sha ? [main.at(`ref:${sha}`)] : [])]) {
      for (const p of [`${at}/notes.md`, `${at}/bmo/runs/one.ts`]) expect([p, (await c.get("/api/code/file", { path: p })).status]).toEqual([p, 404]);
      await refused(c.get("/api/code/tree", { path: at }), 404, "No such folder.");
      expect((await ok(c.get("/api/code/tree", { path: path.posix.dirname(at) }))).entries.map((e: any) => e.name)).not.toContain("state");
      expect(sorted((await ok(c.get("/api/code/search", { q: "zebra_build" }))).files.map((f: any) => f.path))).toEqual([".github/workflows/ci.yml", ".gitlab-ci.yml", "tools/open.ts"]);
      expect((await ok(c.get("/api/code/files", { owner: "api-application" }))).files).toEqual([".gitlab-ci.yml"]);
      const key = await ok(c.get("/api/code/key", { owner: "api-application" }));
      expect(key.entries.map((e: any) => e.status)).toEqual(["not-checked"]);
      expect((await c.get("/api/context", { target: "api-application", for: "code", format: "json" })).text).not.toContain(CLOSED);
    }
    const gate = projectCodeGate({ root: dir, codeRoot: dir });
    if ("problem" in gate) throw new Error(gate.problem);
    expect([`${at}/notes.md`, "tools/open.ts"].map((p) => gate.gate.allows(p))).toEqual([false, true]);
  });
});

// ------------------------------------------------------------------ nothing writes, plans or opens one

describe("a dot path is never written, planned or opened", () => {
  const DOTS = [".github/workflows/ci.yml", ".github/workflows/x.yml", ".github/new.md", ".gitlab-ci.yml", ".env.example", "services/api/.env.example"];
  const bytes = (dir: string) => Object.fromEntries(Object.keys(DOT_FILES).map((p) => [p, fs.readFileSync(path.join(dir, p), "utf-8")]));

  it("PUT, POST and DELETE /api/code/file and /api/code/revert refuse it, on main and in a draft", async () => {
    const dir = project();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Plan" }));
    const d = c.at(`draft:${id}`);
    for (const p of DOTS) {
      await refused(d.put("/api/code/file", { path: p, content: "x\n" }), 422, HIDDEN_MESSAGE);
      await refused(d.post("/api/code/file", { path: p, content: "x\n" }), 422, HIDDEN_MESSAGE);
      await refused(d.post("/api/code/file", { path: p, content: "x\n", mapTo: "api-application" }), 422, HIDDEN_MESSAGE);
      await refused(d.delete(`/api/code/file?path=${encodeURIComponent(p)}`), 422, HIDDEN_MESSAGE);
      await refused(d.post("/api/code/revert", { path: p }), 422, HIDDEN_MESSAGE);
      expect((await c.put("/api/code/file", { path: p, content: "x\n" })).status).toBe(403);
      for (const r of [await c.post("/api/code/file", { path: p, content: "x\n" }), await c.delete(`/api/code/file?path=${encodeURIComponent(p)}`), await c.post("/api/code/revert", { path: p })])
        expect(r.status, r.text).toBe(422);
    }
    expect((await ok(c.get("/api/state"))).drafts[0].plannedFiles).toBe(0);
    expect(fs.existsSync(path.join(dir, "architecture/drafts", id, "code"))).toBe(false);
    expect(bytes(dir)).toEqual(DOT_FILES);
  });

  it("a draft whose code.json names a workflow by hand plans nothing, and applying it writes and removes nothing there", async () => {
    const dir = project();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "By hand" }));
    const at = path.join(dir, "architecture/drafts", id);
    const files = {
      ".github/workflows/x.yml": { change: "added", base: null },
      ".github/workflows/ci.yml": { change: "changed", base: null },
      ".env.example": { change: "deleted", base: null },
      "./.gitlab-ci.yml": { change: "changed", base: null },
      "sample_code/ok.py": { change: "added", base: null },
    };
    fs.writeFileSync(path.join(at, "code.json"), JSON.stringify({ files }));
    for (const p of [".github/workflows/x.yml", ".github/workflows/ci.yml", ".gitlab-ci.yml"]) put(path.join(at, "code"), p, "run: planted\n");
    put(path.join(at, "code"), "sample_code/ok.py", "x = 1\n");
    const d = c.at(`draft:${id}`);
    expect((await ok(c.get("/api/state"))).drafts[0].plannedFiles).toBe(1);
    expect((await ok(d.get("/api/code/file", { path: ".github/workflows/ci.yml" }))).content).toBe(CI.replace(SECRET, MASK));
    await refused(d.get("/api/code/file", { path: ".github/workflows/x.yml" }), 422, "No such file.");
    await ok(c.post(`/api/drafts/${id}/apply`, { code: true }));
    expect(fs.existsSync(path.join(dir, ".github/workflows/x.yml"))).toBe(false);
    expect(bytes(dir)).toEqual(DOT_FILES);
    expect(fs.readFileSync(path.join(dir, "sample_code/ok.py"), "utf-8")).toBe("x = 1\n");
  });

  it("POST /api/code/open-local and /api/open-local start nothing for it", async () => {
    const dir = project();
    const opener = stubOpener();
    const c = client(dir, { opener }).from("127.0.0.1").header("X-DP-Open", "1");
    for (const p of DOTS) await refused(c.post("/api/code/open-local", { path: p }), 422, HIDDEN_MESSAGE);
    // A file on this computer opens only when the model refers to it by its whole path, and never by a type outside the list.
    for (const p of DOTS) await refused(c.post("/api/open-local", { path: p }), 422, NOT_REFERENCED);
    await refused(c.post("/api/elements/api-application/attachments", { add: [{ local: ".github/workflows/ci.yml" }] }), 422, /./);
    const abs = [path.join(dir, ".github/workflows/ci.yml"), path.join(dir, ".env.example"), path.join(dir, ".github/CODEOWNERS")];
    await ok(c.post("/api/elements/api-application/attachments", { add: abs.map((local) => ({ local })) }));
    for (const p of abs) await refused(c.post("/api/open-local", { path: p }), 422, /^dP opens only these types of file here/);
    expect(opener.calls).toEqual([]);
  });

  it("BMO does not read one as a picked file, a decision does not link one, and a line does not end at one", async () => {
    const dir = project();
    put(dir, ".github/notes.md", "# Notes\n");
    expect(() => readPickedFile(path.join(dir, ".github/notes.md"))).toThrow(PICK_HIDDEN);
    for (const target of [".github/workflows/ci.yml", ".env.example"]) expect(linkProblem({ title: "CI", kind: "code", target, note: "" })).toMatch(/names a hidden file or folder/);
    const c = client(dir);
    await refused(c.post("/api/decisions", { title: "Use CI", links: [{ title: "CI", kind: "code", target: ".github/workflows/ci.yml", note: "" }] }), 422, /names a hidden file or folder/);
    // The API Application maps .github/workflows, so only the rule about hidden names refuses these.
    const line = async (sourceId: string, destinationId: string) => (await ok(c.post("/api/relationships", { sourceId, destinationId, description: "Starts a build of" }))).id as string;
    const from = await line("api-application", "payments-service");
    const to = await line("payments-service", "api-application");
    await refused(c.patch(`/api/relationships/${from}`, { codeFrom: ".github/workflows/ci.yml" }), 422, /is not a file inside the code folder/);
    await refused(c.patch(`/api/relationships/${to}`, { codeTo: ".github/workflows/ci.yml" }), 422, /is not a file inside the code folder/);
  });

  it("a hub takes no project in one, and a record file with a dot name in a commit is not read", (t) => {
    const hub = folder({ ".github/p/architecture/workspace.json": "{}", "p/x": "" });
    fs.symlinkSync(path.join(hub, ".github"), path.join(hub, "linked"));
    for (const strict of [true, false]) {
      expect(folderProblem(hub, ".github/p", strict)).toMatch(/is a hidden folder/);
      expect(folderProblem(hub, "linked/p", strict)).toMatch(/leads into a hidden folder/);
    }
    if (!hasGit) return t.skip();
    const dir = folder({ "architecture/comments/a.json": "{}\n", "architecture/comments/.github.json": "{}\n", "architecture/comments/.github/x.json": "{}\n" });
    const sha = commit(dir);
    expect(recordFilesAt(findRepo(path.join(dir, "architecture"))!, sha, "comments").map((f) => f.name)).toEqual(["a.json"]);
  });

  it("a users file in .github/ counts as readable: the server does not start, and a hub does not open that project", async () => {
    const dir = project();
    const empty = tmpDir(); // a real path has the disk's own letter case where the folder is there
    for (const rel of [".github/users.json", ".GitHub/team/users.json", ".gitlab-ci.yml"])
      for (const root of [dir, empty]) expect([rel, readableAsCode(root, path.join(root, rel))]).toEqual([rel, true]);
    for (const rel of [".dp/users.json", ".github/.private/users.json", ".private/users.json"]) expect([rel, readableAsCode(dir, path.join(dir, rel))]).toEqual([rel, false]);
    const file = writeTestUsers(dir, undefined, path.join(dir, ".github/users.json"));
    expect(() => createApp(dir, { usersFile: file })).toThrow(/is inside the code folder, where the app could read it/);

    const hub = tmpDir();
    initHub(hub);
    const usersFile = writeTestUsers(hub, undefined, path.join(hub, DEMO_PROJECT_ID, ".github/users.json"));
    const { app } = createHubApp(hub, { usersFile });
    const arch = await new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).as("architect");
    const r = await arch.get("/api/code/tree");
    expect([r.status, r.json().detail]).toEqual([500, expect.stringMatching(/^This project cannot be opened: the hub's users file is inside its folder/)]);
    expect(r.text).not.toContain(hub);
  });
});

// ------------------------------------------------------------------ masking that nothing lifts

describe("a value in a dot path stays masked", () => {
  const KEY = "Zx9-quartz-pepper-41";
  const body = { task: "explain", element: "api-application", lens: "architect" };
  const answer = citedAnswer([{ text: "It takes calls.", cites: [{ kind: "model", ref: "api-application" }] }]);
  function planted(line = `API_KEY=${KEY}`) {
    const dir = demoDir();
    put(dir, ".env.example", `${line}\n`);
    put(dir, "conf/app.properties.md", `API_KEY=${KEY}\n`); // an ordinary file with the same value
    map(dir, "api-application", ["conf/app.properties.md", ".env.example"]);
    const c = client(dir, { bmoBackend: fakeBackend({ explain: answer }) });
    return { dir, c, preview: (more: object = {}) => c.post("/api/bmo/preview", { ...body, ...more }) };
  }
  /** The prompt's lines of the sample environment file. */
  const ofDot = (user: string) => /### \.env\.example[^\n]*\n```\n([\s\S]*?)\n```/.exec(user)?.[1];

  it("whatever is sent as it is: one item of it is refused in words, and 'all' passes it by", async () => {
    const s = planted();
    const pv = await ok(s.preview());
    expect(ofDot(pv.user)).toBe(`1: API_KEY=${MASK}`);
    const item = pv.masked.find((m: any) => m.file === ".env.example");
    expect(item).toMatchObject({ line: 1, key: "API_KEY" });
    await refused(s.preview({ sendAsIs: [{ file: item.file, line: item.line, key: item.key }] }), 422, /^\.env\.example is a hidden path \(a name starting with a dot\): its values are always masked/);
    // The same value goes out of the ordinary file; the dot file's stays masked, in every later pass over the text too.
    for (const sendAsIs of ["all", [{ file: "conf/app.properties.md", line: 1, key: "API_KEY" }]]) {
      const sent = await ok(s.preview({ sendAsIs }));
      expect(sent.user).toContain(`1: API_KEY=${KEY}`);
      expect(ofDot(sent.user)).toBe(`1: API_KEY=${MASK}`);
      expect(sent.masked.map((m: any) => m.file)).toContain(".env.example");
      expect(sent.sentAsIs.map((m: any) => m.file)).not.toContain(".env.example");
    }
  });

  it("when only the last check of a line finds it, though an ordinary file sends the same value", async () => {
    const value = "Zx9quartz41pepper";
    const s = planted(`API_KEY={{${value}}}`); // reads as a reference to a variable, so no other rule masks it
    put(s.dir, "conf/app.properties.md", `API_KEY=${value}\n`);
    const sent = await ok(s.preview({ sendAsIs: "all" }));
    expect(sent.user).toContain(`1: API_KEY=${value}`);
    expect(ofDot(sent.user)).toBe(`1: ${MASK} (line hidden: it looked like it held a secret)`);
  });

  it("whatever the project's not-a-secret list says", async () => {
    const s = planted();
    await ok(s.c.put("/api/bmo/not-secret", { entries: [{ pattern: "API_*" }, { path: ".env.example", key: "API_KEY" }] }));
    const pv = await ok(s.preview());
    expect(pv.user).toContain(`1: API_KEY=${KEY}`); // the ordinary file's
    expect(ofDot(pv.user)).toBe(`1: API_KEY=${MASK}`);
    for (const p of [".env.example", ".github/workflows/ci.yml", ".gitlab-ci.yml"]) expect([p, protectedPath(p)]).toEqual([p, true]);
  });

  it("and a quote of an import is looked for in the masked text, so it cannot be used to guess the value", () => {
    const dir = folder({ ".env.example": `API_KEY=${SECRET}\nPORT=8080\n`, "conf.txt": `note ${SECRET}\n`, ".circleci/config.yml": "a: 1\n" });
    const level = (p: string, text: string) =>
      reviewLevel({ kind: "object", name: "Thing", evidence: [{ kind: "file", path: p, lines: [1, 2], text }], codePaths: [] }, null, new DiskCode(dir, dotRule([".circleci/"]))).checks.map((k) => [
        k.rule,
        k.ok,
      ]);
    expect(level(".env.example", "PORT=8080")).toContainEqual(["text-found", true]);
    expect(level(".env.example", `API_KEY=${SECRET}`)).toContainEqual(["text-found", false]);
    expect(level(".env.example", SECRET)).toContainEqual(["text-found", false]);
    expect(level("conf.txt", SECRET)).toContainEqual(["text-found", true]); // an ordinary file, as before
    // The review goes by the built-in list, whatever source it is given.
    expect(level(".circleci/config.yml", "a: 1")).toEqual([["file-exists", false]]);
  });

  it("the usual forms of a secret are masked in the files the built-in list opens", () => {
    for (const text of [`API_KEY=${SECRET}`, `export DB_PASSWORD="${KEY}"`, `  GITHUB_TOKEN: ${SECRET}`, `DATABASE_URL=postgres://app:${KEY}@db/app`]) {
      const r = redactText(text);
      expect([text, r.failed ?? false, r.text.includes(SECRET) || r.text.includes(KEY)]).toEqual([text, false, false]);
    }
  });
});

// ------------------------------------------------------------------ the scan

describe("the scan", () => {
  it("reads .github/CODEOWNERS and the files named on the built-in list, and nothing else of a dot folder", () => {
    const dir = folder({
      ...ORDINARY,
      ".github/CODEOWNERS": "* @acme/platform\n",
      ".github/scripts/release.py": "import requests\n",
      ".github/package.json": JSON.stringify({ dependencies: { twilio: "1" } }),
      ".github/.env.example": "NESTED_VAR=1\n",
      ".github/workflows/ci.yml": "env:\n  WORKFLOW_VAR: 1\n",
      ".env.example": `SAMPLE_VAR=${SECRET}\n`,
      "services/api/.env.sample": "INNER_VAR=1\n",
      ".gitlab-ci.yml": "build:\n  script: make\n",
      ".circleci/config.yml": CLOSED,
      ".hidden/CODEOWNERS": "* @hidden/team\n",
    });
    const ev = scanRepo(new DiskCode(dir), defaultIntake());
    const of = (kind: string) => ev.facts.filter((f) => f.kind === kind).map((f) => `${f.path}:${f.name}`);
    expect(of("codeowner")).toEqual([".github/CODEOWNERS:@acme/platform"]);
    expect(of("env-var")).toEqual([".env.example:SAMPLE_VAR", "services/api/.env.sample:INNER_VAR"]);
    expect(of("source-file")).toEqual(["src/a.ts:a.ts"]);
    const text = JSON.stringify(ev);
    for (const s of ["release.py", "twilio", "NESTED_VAR", "WORKFLOW_VAR", ".github/workflows", ".github/package.json", "hidden/team", CLOSED, SECRET])
      expect([s, text.includes(s)]).toEqual([s, false]);
    expect(ev.notParsed).toEqual([]);
    // The same evidence as a tree without the rest of .github/ gives.
    for (const p of ["scripts", "package.json", ".env.example", "workflows"]) fs.rmSync(path.join(dir, ".github", p), { recursive: true });
    expect(scanRepo(new DiskCode(dir), defaultIntake())).toEqual(ev);
  });
});
