/** Files that git ignores never go into a BMO prompt through its search for code (Wave 14b), in real repositories: by folder and by pattern, a tracked file that a pattern matches, a repository inside the folder, links, names that mean something to git, a code folder that is no repository, a git that cannot say, and a version that git holds itself. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gitIgnored } from "../../src/core/gitIgnored.js";
import { withoutOwnFolders } from "../../src/core/codeView.js";
import { diskCodeOf } from "../../src/core/codeFiles.js";
import type { Project } from "../../src/core/project.js";
import { ask, CODE, envOf, foundPaths, git, LONG, place, QUESTION, searched, unsearched } from "./bmoSearchFixture.js";
import { tmpDir } from "./helpers.js";
import { memoryCode, write, type Files } from "./retrievalFixture.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const SAYS = "export const wombat = quokka;\n";
/** What git thinks of these files is another matter: each says the words of the question. */
const says = (...paths: string[]): Files => Object.fromEntries(paths.map((p) => [p, SAYS]));

/** The shop with these files in a repository with one commit of what git does not ignore, and then of `tracked`. */
function repository(files: Files, tracked: string[] = []): Project {
  const project = place(files);
  git(project.root, "init", "-q");
  git(project.root, "add", "-A");
  for (const p of tracked) git(project.root, "add", "-f", "--", `:(literal)${p}`);
  git(project.root, "commit", "-q", "-m", "All of it");
  return project;
}
const found = async (project: Project): Promise<string[]> => foundPaths((await searched(envOf(project), ask())).pv);
const NOT_SAID = "The code was not searched: git could not say which files it ignores.";

describe("a prompt gets no file that git ignores", () => {
  it("in an ignored folder or by a pattern, tracked or not; one that is tracked is there, whatever a pattern says", async () => {
    const project = repository(
      {
        ".gitignore": "/outcome/\n*.local.ts\n",
        "src/.gitignore": "mine.ts\n",
        ...says("src/open.ts", "outcome/out.ts", "outcome/deep/out.ts", "src/gen.local.ts", "src/kept.local.ts", "src/mine.ts", "lib/mine.ts"),
      },
      ["src/kept.local.ts"],
    );
    // Not committed yet, and not ignored.
    write(project.root, says("src/new.ts"));
    const { pv } = await searched(envOf(project), ask());
    expect(foundPaths(pv)).toEqual(["lib/mine.ts", "src/kept.local.ts", "src/new.ts", "src/open.ts"]);
    expect(JSON.stringify(pv)).not.toMatch(/outcome|gen\.local|src\/mine/);
    expect(pv.search).toEqual({ pieces: 4, words: ["wombat", "quokka"] });
  });

  it("by the rules a person has outside the repository's files", async () => {
    const project = repository(says("src/open.ts", "src/private.ts"));
    git(project.root, "rm", "-q", "--cached", "src/private.ts");
    expect(await found(project)).toEqual(["src/open.ts", "src/private.ts"]);
    fs.mkdirSync(path.join(project.root, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(project.root, ".git", "info", "exclude"), "private.ts\n");
    expect(await found(project)).toEqual(["src/open.ts"]);
  });

  it("a repository inside the folder has rules of its own", async () => {
    const project = repository({ ".gitignore": "outer.ts\n", ...says("src/open.ts", "src/outer.ts") });
    const inner = path.join(project.root, "inner");
    write(inner, { ".gitignore": "mine.ts\n", ...says("open.ts", "mine.ts", "outer.ts") });
    git(inner, "init", "-q");
    expect(await found(project)).toEqual(["inner/open.ts", "inner/outer.ts", "src/open.ts"]);
  });

  it("a link into an ignored folder, to a file or to a folder", async () => {
    const project = repository({ ".gitignore": "/outcome/\n", ...says("src/open.ts", "outcome/out.ts", "outcome/deep/x.ts", "lib/real.ts") });
    fs.symlinkSync("../outcome/out.ts", path.join(project.root, "src", "link.ts"));
    fs.symlinkSync("outcome/deep", path.join(project.root, "linked"));
    fs.symlinkSync("../lib/real.ts", path.join(project.root, "src", "good-link.ts"));
    expect(await found(project)).toEqual(["lib/real.ts", "src/good-link.ts", "src/open.ts"]);
  });

  it("the piece of an object's own file is not added either; what was sent of it before still is", async () => {
    const project = repository({ ".gitignore": "long.ts\n", ...CODE });
    const [now, before] = [await searched(envOf(project), ask(QUESTION, { refs: ["orders"] })), unsearched(envOf(project), ask(QUESTION, { refs: ["orders"] }))];
    expect(now.pv).toEqual(before.pv);
    expect(before.pv.files.map((f) => f.path)).toContain(LONG);
  });

  it("a file that a draft plans in an ignored folder", async () => {
    const project = repository({ ".gitignore": "/outcome/\n", ...says("src/open.ts") });
    const code = memoryCode(says("src/open.ts", "outcome/planned.ts", "src/planned.ts"));
    const { pv } = await searched(envOf(project, { ref: "draft:d", code }), ask());
    expect(foundPaths(pv)).toEqual(["src/open.ts", "src/planned.ts"]);
  });

  it("a code folder all of whose files are ignored says so", async () => {
    const outer = tmpDir();
    write(outer, { ".gitignore": "*.ts\n" });
    git(outer, "init", "-q");
    const project = place(says("src/open.ts"));
    const at = path.join(outer, "work");
    fs.cpSync(project.root, at, { recursive: true });
    const { pv } = await searched(envOf(new (project.constructor as typeof Project)(at)), ask());
    expect(pv.search).toEqual({ pieces: 0, words: [], note: "The code was not searched: git ignores all of its files." });
    expect(pv.files).toEqual([]);
  });
});

describe("names that mean something to git, or to a shell", () => {
  const ODD = [":(glob)x.ts", ":!y.ts", "[a].ts", "star*.ts", "what?.ts", "with space.ts", "-n.ts", "#hash.ts", "!not.ts", "ünï.ts", "line\nbreak.ts", 'quo"te.ts'];

  it("each is asked for as it is written: one that is ignored is, and the others are not taken for it", () => {
    const root = tmpDir();
    write(root, { ".gitignore": "/closed/\na.ts\nstarry.ts\nwhatx.ts\nx.ts\n", ...says(...ODD.flatMap((n) => [`open/${n}`, `closed/${n}`]), ...ODD, "a.ts", "starry.ts", "whatx.ts", "x.ts") });
    git(root, "init", "-q");
    const all = [...ODD.flatMap((n) => [`open/${n}`, `closed/${n}`]), ...ODD, "a.ts", "starry.ts", "whatx.ts", "x.ts"];
    expect([...gitIgnored(root, all)].sort()).toEqual([...ODD.map((n) => `closed/${n}`), "a.ts", "starry.ts", "whatx.ts", "x.ts"].sort());
  });

  it("they are in a prompt under their own names", async () => {
    // A name with a line break, or with a space at its end, is no path that dp opens.
    const names = ODD.filter((n) => !n.includes("\n"));
    const project = repository({ ".gitignore": "/closed/\n", ...says(...names.slice(0, 6).flatMap((n) => [`src/${n}`, `closed/${n}`])) });
    expect(await found(project)).toEqual(
      names
        .slice(0, 6)
        .map((n) => `src/${n}`)
        .sort(),
    );
  });
});

describe("where git has nothing to say", () => {
  it("a code folder that is no repository is searched, a .gitignore in it or not", async () => {
    expect(await found(place({ ".gitignore": "open.ts\n", ...says("src/open.ts") }))).toEqual(["src/open.ts"]);
  });

  it("a file in no repository, and no file at all: git is not started", () => {
    const root = tmpDir();
    write(root, says("a.ts"));
    const repo = tmpDir();
    git(repo, "init", "-q");
    vi.stubEnv("PATH", tmpDir());
    expect([...gitIgnored(root, ["a.ts", "gone/b.ts"])]).toEqual([]);
    expect([...gitIgnored(repo, [])]).toEqual([]);
    expect(() => gitIgnored(repo, ["a.ts"])).toThrow();
  });
});

describe("git that cannot say which files it ignores", () => {
  const broken = (): Project => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const project = place();
    fs.writeFileSync(path.join(project.root, ".git"), "gitdir: /nowhere/at/all\n");
    return project;
  };

  it("nothing is searched, and the preview says so: a repository that is broken, one inside the folder, and no git on this computer", async () => {
    const env = envOf(broken());
    const { pv } = await searched(env, ask());
    expect([pv.files, pv.search]).toEqual([[], { pieces: 0, words: [], note: NOT_SAID }]);
    // Somebody who runs dp can read why.
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("Git could not say which files it ignores");

    const outer = repository(CODE);
    write(outer.root, { "inner/a.ts": SAYS, "inner/.git": "gitdir: /nowhere/at/all\n" });
    expect((await searched(envOf(outer), ask())).pv.search).toEqual({ pieces: 0, words: [], note: NOT_SAID });

    const good = repository(CODE);
    expect((await searched(envOf(good), ask())).pv.search!.pieces).toBe(2);
    vi.stubEnv("PATH", tmpDir());
    expect((await searched(envOf(good), ask())).pv.search).toEqual({ pieces: 0, words: [], note: NOT_SAID });
  });

  it("the prompt of a question about an object is then the one without a search, and the preview says why", async () => {
    const env = envOf(broken());
    const body = ask(QUESTION, { refs: ["orders"] });
    const { search, ...pv } = (await searched(env, body)).pv;
    expect(pv).toEqual(unsearched(env, body).pv);
    expect(search).toEqual({ pieces: 0, words: [], note: NOT_SAID });
  });

  it("a repository in a folder that the one around it ignores is ignored with it; one that is the code folder itself is not", async () => {
    const outer = repository(CODE);
    write(outer.root, { ".gitignore": "/vendor/\n", ...says("vendor/lib/in.ts", "beside/in.ts") });
    for (const inner of ["vendor/lib", "beside"]) git(path.join(outer.root, inner), "init", "-q");
    const { pv } = await searched(envOf(outer), ask());
    expect(foundPaths(pv)).toContain("beside/in.ts");
    expect(foundPaths(pv)).not.toContain("vendor/lib/in.ts");
    expect([...gitIgnored(path.join(outer.root, "vendor/lib"), ["in.ts"])]).toEqual([]);
  });

  it("for a version in git nothing is asked: what git holds it does not ignore", async () => {
    const project = broken();
    const { pv } = await searched(envOf(project, { ref: "ref:HEAD", code: memoryCode(CODE) }), ask());
    expect(foundPaths(pv)).toEqual(["lib/other.ts", LONG]);
    expect(pv.search).not.toHaveProperty("note");
  });

  it("the code folder of a project in another folder is asked about there", async () => {
    const code = tmpDir();
    write(code, { ".gitignore": "/outcome/\n", ...says("src/open.ts", "outcome/out.ts") });
    git(code, "init", "-q");
    const shop = place({});
    const project = new (shop.constructor as typeof Project)(shop.root, code);
    const { pv } = await searched(envOf(project, { code: withoutOwnFolders(project, diskCodeOf(project)) }), ask());
    expect(foundPaths(pv)).toEqual(["src/open.ts"]);
  });
});
