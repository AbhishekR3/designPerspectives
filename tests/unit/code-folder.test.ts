/** The code folder of a project in a hub (Wave 17b, HUB-04), without a server: which folders dp refuses under any name, that one outside the hub counts only when it was confirmed on this computer, what a person may choose, and which projects share code. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptCodeFolders,
  chooseCodeFolder,
  codeAnswer,
  codeFolderProblem,
  codeFoldersOfOthers,
  LeadsTo,
  lookOnce,
  NOT_CONFIRMED,
  OnlyInsideHub,
  OWN_FOLDER,
  sharedWith,
  shownFolder,
  takenAsCode,
  type CodeProject,
  type HubPlaces,
} from "../../src/core/codeFolder.js";
import { ONLY_INSIDE_HUB } from "../../src/shared/codeFolderWords.js";
import { confirmedFolder, confirmFolder, forgetFolder, namedFolder } from "../../src/core/codeFolderRecord.js";
import { keyDir } from "../../src/core/credentials.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { PACKAGE_ROOT } from "../../src/core/project.js";
import { caseInsensitiveDisk } from "../../src/core/util.js";
import { tmpDir } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const real = (p: string): string => fs.realpathSync.native(p);
const folder = (...parts: string[]): string => {
  const p = path.join(...parts);
  fs.mkdirSync(p, { recursive: true });
  return p;
};

/** A hub with the projects "shop" and "bank", a catalog and a folder of code; `shop` as its entry has it. */
function hubOf(shop: Partial<CodeProject> = {}, bank: Partial<CodeProject> = {}): HubPlaces {
  const dir = folder(tmpDir(), "hub");
  for (const p of ["shop/architecture", "shop/src", "bank/architecture", "catalog/architecture", "code/web"]) folder(dir, p);
  return {
    dir,
    usersFile: path.join(dir, ".dp", "users.json"),
    file: {
      projects: [
        { id: "shop", path: "shop", name: "The shop", ...shop },
        { id: "bank", path: "bank", ...bank },
      ],
      catalog: "catalog",
    },
  };
}
/** `shop` with another code folder in the same hub. */
const named = (hub: HubPlaces, codeRoot: string, id = "shop"): HubPlaces => ({ ...hub, file: { ...hub.file, projects: [{ id, path: id, codeRoot }] } });
/** Record `to` as the folder of the path `codeRoot`, as a person who confirms it does. */
const confirm = (hub: HubPlaces, codeRoot: string, to = codeRoot): void => confirmFolder(hub.dir, "shop", { folder: real(to), named: namedFolder(hub.dir, codeRoot) });
const why = (hub: HubPlaces, p: string): string | null => codeFolderProblem(hub, "shop", p);

/** Every path that the disk is asked about while `work` runs. */
function asked(work: () => void): string[] {
  const seen: string[] = [];
  const note = (p: unknown): void => void seen.push(String(p));
  for (const name of ["statSync", "lstatSync", "existsSync", "readdirSync", "openSync", "readFileSync", "accessSync", "realpathSync"] as const) {
    const was = fs[name] as (...a: unknown[]) => unknown;
    const native = name === "realpathSync" ? fs.realpathSync.native : undefined;
    const spy = vi.spyOn(fs, name).mockImplementation(((...a: unknown[]) => (note(a[0]), was(...a))) as never);
    if (native) Object.assign(fs.realpathSync, { native: (...a: unknown[]) => (note(a[0]), (native as (...b: unknown[]) => unknown)(...a)) });
    void spy;
  }
  try {
    work();
  } finally {
    vi.restoreAllMocks();
  }
  return seen;
}

describe("which folders dP refuses", () => {
  it("takes a folder of code in the hub or outside it, one in the project and one that holds it", () => {
    const hub = hubOf();
    const repo = folder(tmpDir(), "repo");
    for (const p of [path.join(hub.dir, "code"), path.join(hub.dir, "shop", "src"), path.join(hub.dir, "shop"), repo]) expect(why(hub, p), p).toBeNull();
    // Above the project, but not above another one or the hub.
    const apart = { ...hub, file: { projects: [{ id: "shop", path: path.join(repo, "docs", "model") }], catalog: null } };
    folder(repo, "docs", "model");
    expect(why(apart, repo)).toBeNull();
  });

  it("refuses what is not there, is no folder, or cannot be read", () => {
    const hub = hubOf();
    expect(why(hub, path.join(hub.dir, "gone"))).toBe(`The folder ${path.join(real(hub.dir), "gone")} does not exist.`);
    const file = path.join(hub.dir, "notes.txt");
    fs.writeFileSync(file, "x");
    expect(why(hub, file)).toMatch(/is not a folder\.$/);
    if (process.getuid?.() === 0) return;
    const shut = folder(hub.dir, "shut");
    fs.chmodSync(shut, 0o000);
    try {
      expect(why(hub, shut)).toMatch(/^dP cannot read the folder /);
    } finally {
      fs.chmodSync(shut, 0o755);
    }
  });

  it("says of a hidden or private folder, and of one that belongs to others, the same whether it is there or not", () => {
    const hub = hubOf();
    fs.mkdirSync(path.join(hub.dir, ".dp"));
    for (const [at, said] of [
      [".dp", /is in a \.git or \.dp folder/],
      ["shop/.git", /is in a \.git or \.dp folder/],
      [".private", /hidden/],
      ["code/.env.d", /hidden/],
      ["bank/src", /in the folder of the project "bank"/],
      ["catalog/x", /the folder of the shared catalog/],
      ["reference/x", /the hub's reference notes/],
    ] as const) {
      const p = path.join(hub.dir, at, "secret");
      expect(why(hub, p), p).toMatch(said);
      const before = why(hub, p);
      folder(p);
      expect(why(hub, p), p).toBe(before);
    }
  });

  it("refuses the hub, what holds it, its catalog, its notes, another project and the project's own model", () => {
    const hub = hubOf();
    folder(hub.dir, "reference", "x");
    folder(hub.dir, "bank", "src");
    for (const [p, said] of [
      [hub.dir, /is or holds the hub folder/],
      [path.dirname(hub.dir), /is or holds the hub folder/],
      [path.join(hub.dir, "catalog"), /the folder of the shared catalog/],
      [path.join(hub.dir, "catalog", "architecture"), /the folder of the shared catalog/],
      [path.join(hub.dir, "reference"), /the hub's reference notes/],
      [path.join(hub.dir, "reference", "x"), /the hub's reference notes/],
      [path.join(hub.dir, "bank"), /in the folder of the project "bank"/],
      [path.join(hub.dir, "bank", "src"), /in the folder of the project "bank"/],
      [path.join(hub.dir, "shop", "architecture"), /the project's architecture\/ folder/],
    ] as const)
      expect(why(hub, p), p).toMatch(said);
  });

  it("refuses whole disks, the home folder, dP's key and package, private and hidden folders", () => {
    const hub = hubOf();
    expect(why(hub, "/")).toMatch(/cannot be the whole disk/);
    expect(why(hub, os.homedir())).toMatch(/home folder/);
    expect(why(hub, path.dirname(real(os.homedir())))).toMatch(/home folder|whole disk/);
    for (const p of [folder(keyDir()), folder(keyDir(), "deeper"), path.dirname(keyDir())]) expect(why(hub, p), p).toMatch(/where dP keeps its key|hidden/);
    expect(why(hub, path.join(PACKAGE_ROOT, "src"))).toMatch(/is a folder of dP itself/);
    expect(why(hub, folder(tmpDir(), "repo", ".git", "x"))).toMatch(/\.git or \.dp folder/);
    expect(why(hub, folder(tmpDir(), ".private", "x"))).toMatch(/hidden/);
    if (process.platform === "darwin") for (const p of ["/Volumes", "/System/Volumes", "/System/Volumes/Data"]) expect(why(hub, p), p).toMatch(/whole disk/);
  });

  it("refuses a folder from which the users file could be read", () => {
    const users = path.join(folder(tmpDir(), "team"), "people.json");
    fs.writeFileSync(users, "{}");
    expect(why({ ...hubOf(), usersFile: users }, path.dirname(users))).toMatch(/^The users file \(accounts and password hashes\) is in /);
  });

  it("follows links: a harmless name for a refused folder is refused", () => {
    const hub = hubOf();
    const link = (to: string): string => {
      const at = path.join(tmpDir(), "code");
      fs.symlinkSync(to, at);
      return at;
    };
    expect(why(hub, link(path.join(hub.dir, "bank")))).toMatch(/project "bank"/);
    expect(why(hub, link(hub.dir))).toMatch(/holds the hub folder/);
    expect(why(hub, link(os.homedir()))).toMatch(/home folder/);
    expect(why(hub, link(folder(tmpDir(), "x", ".dp")))).toMatch(/\.git or \.dp folder/);
  });

  it("knows a folder in other letters, on a disk that ignores letter case", () => {
    const hub = hubOf();
    if (!caseInsensitiveDisk(hub.dir)) return;
    expect(why(hub, path.join(hub.dir, "BANK"))).toMatch(/project "bank"/);
    expect(why(hub, path.join(path.dirname(hub.dir), "HUB"))).toMatch(/holds the hub folder/);
  });

  it("with one look at many folders, asks the disk once about each and answers the same", () => {
    const hub = hubOf();
    const projects = [...hub.file.projects, ...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, path: `p${i}`, codeRoot: `repos/r${i}` }))];
    for (let i = 0; i < 30; i++) for (const p of [`p${i}`, `repos/r${i}`]) folder(hub.dir, p);
    const big = { ...hub, file: { ...hub.file, projects } };
    const ask = (h: HubPlaces) => projects.map((p) => codeAnswer(h, p.id));
    const each = asked(() => ask(big)).length;
    const once = asked(() => ask(lookOnce(big))).length;
    expect(once).toBeLessThan(each / 5);
    expect(ask(lookOnce(big))).toEqual(ask(big));
    // What is judged is asked each time, also with a look that was kept.
    const kept = lookOnce(big);
    expect(codeAnswer(kept, "p3")).toMatchObject({ kind: "folder" });
    fs.rmdirSync(path.join(hub.dir, "repos", "r3"));
    expect(codeAnswer(kept, "p3")).toMatchObject({ kind: "off" });
  });

  it("knows a folder by its second name on the disk (macOS: /System/Volumes/Data)", () => {
    const hub = hubOf();
    const again = (p: string): string => path.join("/System/Volumes/Data", real(p));
    if (process.platform !== "darwin" || !fs.existsSync(again(hub.dir))) return;
    expect(why(hub, again(path.join(hub.dir, "bank")))).toMatch(/project "bank"/);
    expect(why(hub, again(folder(hub.dir, "bank", "src")))).toMatch(/project "bank"/);
    expect(why(hub, again(path.dirname(hub.dir)))).toMatch(/holds the hub folder/);
    expect(why(hub, again(os.homedir()))).toMatch(/home folder/);
  });
});

describe("the code folder that hub.json names", () => {
  it("is the project's own folder when none is named, or when it is named, and then nothing is asked of a record", () => {
    expect(codeAnswer(hubOf(), "shop")).toEqual({ kind: "own" });
    expect(codeAnswer(hubOf({ codeRoot: "shop" }), "shop")).toEqual({ kind: "own" });
    expect(codeAnswer(hubOf(), "catalog")).toEqual({ kind: "own" });
  });

  it("is a folder in the hub, relative or absolute", () => {
    const hub = hubOf({ codeRoot: "code/web" });
    expect(codeAnswer(hub, "shop")).toEqual({ kind: "folder", real: real(path.join(hub.dir, "code", "web")) });
    const abs = { ...hub, file: { ...hub.file, projects: [{ id: "shop", path: "shop", codeRoot: path.join(hub.dir, "code") }] } };
    expect(codeAnswer(abs, "shop")).toEqual({ kind: "folder", real: real(path.join(hub.dir, "code")) });
  });

  it("outside the hub it counts only when it was confirmed here, and the disk is not asked about it before", () => {
    const repo = folder(tmpDir(), "repo");
    const hub = hubOf({ codeRoot: repo });
    const seen = asked(() => expect(codeAnswer(hub, "shop")).toMatchObject({ kind: "off", problem: { text: NOT_CONFIRMED, toConfirm: repo } }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((p) => p.includes(path.basename(path.dirname(repo))))).toEqual([]);
    // One that is not there is answered in the same words.
    expect(codeAnswer(hubOf({ codeRoot: path.join(repo, "gone") }), "shop")).toMatchObject({ problem: { text: NOT_CONFIRMED } });

    confirm(hub, repo);
    const then = asked(() => expect(codeAnswer(hub, "shop")).toEqual({ kind: "folder", real: real(repo) }));
    expect(then.filter((p) => p.includes(path.basename(path.dirname(repo))))).not.toEqual([]);
    // For that project of that hub, and that folder.
    expect(codeAnswer(named(hub, repo, "bank"), "bank")).toMatchObject({ kind: "off" });
    expect(codeAnswer(hubOf({ codeRoot: repo }), "shop")).toMatchObject({ kind: "off" });
    // Another path in a changed hub.json is not the one that was confirmed: the disk is not asked about it, wherever it leads.
    const [mark, away] = ["changed-since", folder(tmpDir(), "changed-since")];
    fs.symlinkSync(repo, path.join(away, "link"));
    for (const p of [path.join(repo, "deeper"), path.join(away, "gone"), path.join(away, "link"), path.relative(hub.dir, path.join(away, "link"))]) {
      const looked = asked(() => expect(codeAnswer(named(hub, p), "shop"), p).toMatchObject({ problem: { text: NOT_CONFIRMED } }));
      expect(
        looked.filter((x) => x.includes(mark) || x.endsWith("deeper")),
        p,
      ).toEqual([]);
      expect(asked(() => sharedWith(named(hub, p), "bank", path.join(hub.dir, "code"))).filter((x) => x.includes(mark))).toEqual([]);
    }
  });

  it("a hub opened by another path is the same hub: what was confirmed counts, for a folder written relative to it too", () => {
    const hub = hubOf();
    const repo = folder(path.dirname(hub.dir), "repo");
    const over = path.join(tmpDir(), "over");
    fs.symlinkSync(path.dirname(hub.dir), over);
    const names = [hub.dir, real(hub.dir), path.join(over, "hub"), ...(caseInsensitiveDisk(hub.dir) ? [path.join(path.dirname(hub.dir), "HUB")] : [])];
    for (const dir of names) {
      forgetFolder(hub.dir, "shop");
      const choice = chooseCodeFolder({ ...hub, dir }, "shop", "../repo", true, real(repo));
      confirmFolder(dir, "shop", { folder: real(repo), named: namedFolder(dir, choice.codeRoot ?? "") });
      for (const again of names) expect(codeAnswer({ ...named(hub, "../repo"), dir: again }, "shop"), `${dir} ${again}`).toEqual({ kind: "folder", real: real(repo) });
    }
  });

  it("a link in the hub that leads out needs the same record, and a link that leads elsewhere since is not followed", () => {
    const [repo, other] = [folder(tmpDir(), "repo"), folder(tmpDir(), "other")];
    const hub = hubOf({ codeRoot: "way-out" });
    const link = path.join(hub.dir, "way-out");
    fs.symlinkSync(repo, link);
    expect(codeAnswer(hub, "shop")).toMatchObject({ kind: "off", problem: { text: NOT_CONFIRMED } });
    confirm(hub, "way-out", repo);
    expect(codeAnswer(hub, "shop")).toEqual({ kind: "folder", real: real(repo) });
    fs.rmSync(link);
    fs.symlinkSync(other, link);
    expect(codeAnswer(hub, "shop")).toMatchObject({ kind: "off", problem: { text: NOT_CONFIRMED } });
  });

  it("a confirmed folder that is refused, or gone, is no code: the reason names it, and the words for everyone do not", () => {
    const repo = folder(tmpDir(), "repo");
    const hub = hubOf({ codeRoot: repo });
    confirm(hub, repo);
    fs.rmSync(repo, { recursive: true });
    const gone = codeAnswer(hub, "shop");
    if (gone.kind !== "off") expect.fail("it is used");
    expect(gone.problem.text).toMatch(/repo does not exist\.$/);
    expect(gone.problem.toConfirm).toBeUndefined();
    expect(gone.problem.plain).not.toContain(path.basename(path.dirname(repo)));
    expect(codeAnswer(hubOf({ codeRoot: "bank" }), "shop")).toMatchObject({ kind: "off", problem: { text: expect.stringContaining('project "bank"') } });
  });

  it("a record that cannot be used confirms nothing, and says so", () => {
    const repo = folder(tmpDir(), "repo");
    const hub = hubOf({ codeRoot: repo });
    confirm(hub, repo);
    const file = path.join(keyDir(), "code-folders-accepted.json");
    fs.writeFileSync(file, "{ not json");
    expect(codeAnswer(hub, "shop")).toMatchObject({ kind: "off", problem: { text: expect.stringMatching(/^dP cannot tell whether somebody confirmed the folder /) } });
    expect(() => confirm(hub, repo)).toThrow(ModelError);
    expect(fs.readFileSync(file, "utf-8")).toBe("{ not json");
    expect(() => forgetFolder(hub.dir, "shop")).not.toThrow();
    // A folder in the hub needs no record.
    expect(codeAnswer(hubOf({ codeRoot: "code" }), "shop")).toMatchObject({ kind: "folder" });
    fs.rmSync(file);
  });
});

describe("the record of this computer", () => {
  it("holds the folder by hub and project, for the account alone, and loses what is taken out", () => {
    const hub = hubOf();
    const at = new Date("2026-12-25T10:00:00Z");
    confirmFolder(hub.dir, "shop", { folder: "/srv/shop", named: "/data/shop" }, () => at);
    confirmFolder(hub.dir, "bank", { folder: "/srv/bank", named: "/srv/bank" }, () => at);
    const file = path.join(keyDir(), "code-folders-accepted.json");
    const all = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(all.accepted[real(hub.dir)]).toEqual({
      bank: { folder: "/srv/bank", named: "/srv/bank", at: at.toISOString() },
      shop: { folder: "/srv/shop", named: "/data/shop", at: at.toISOString() },
    });
    expect(fs.statSync(file).mode & 0o077).toBe(0);
    forgetFolder(hub.dir, "shop");
    expect([confirmedFolder(hub.dir, "shop"), confirmedFolder(hub.dir, "bank")]).toEqual([null, "/srv/bank"]);
    // The same hub under another name, or in other letters; another hub.
    const link = path.join(tmpDir(), "link");
    fs.symlinkSync(hub.dir, link);
    expect(confirmedFolder(link, "bank")).toBe("/srv/bank");
    if (caseInsensitiveDisk(hub.dir)) {
      expect(confirmedFolder(path.join(path.dirname(hub.dir), "HUB"), "bank")).toBe("/srv/bank");
      forgetFolder(path.join(path.dirname(hub.dir), "Hub"), "bank");
      expect(confirmedFolder(hub.dir, "bank")).toBeNull();
    }
    expect(confirmedFolder(hubOf().dir, "bank")).toBeNull();
    for (const id of ["constructor", "__proto__"]) expect(confirmedFolder(hub.dir, id), id).toBeNull();
  });
});

describe("choosing a folder", () => {
  it("stores one in the hub relative to it, one outside as it was typed, and the project's own as nothing", () => {
    const hub = hubOf();
    const repo = folder(real(tmpDir()), "repo");
    expect(chooseCodeFolder(hub, "shop", " code/web ", false)).toEqual({ codeRoot: "code/web", real: real(path.join(hub.dir, "code", "web")), outside: false });
    expect(chooseCodeFolder(hub, "shop", path.join(hub.dir, "code"), false)).toMatchObject({ codeRoot: "code", outside: false });
    expect(chooseCodeFolder(hub, "shop", repo, true)).toEqual({ codeRoot: repo, real: real(repo), outside: true });
    expect(chooseCodeFolder(hub, "shop", "../hub/shop", false)).toBe(OWN_FOLDER);
  });

  it("from another computer a path outside the hub is refused before the disk is asked, in the same words whether it is there or not", () => {
    const hub = hubOf();
    const repo = folder(tmpDir(), "repo");
    const mark = path.basename(path.dirname(repo));
    const said = new Set<string>();
    for (const p of [repo, path.join(repo, "gone"), path.relative(hub.dir, repo), "~/code"]) {
      const seen = asked(() => {
        try {
          chooseCodeFolder(hub, "shop", p, false);
          expect.fail(`${p} was taken`);
        } catch (e) {
          if (p !== "~/code") expect(e, p).toBeInstanceOf(OnlyInsideHub);
          if (e instanceof OnlyInsideHub) said.add(e.message);
        }
      });
      expect(
        seen.filter((x) => x.includes(mark)),
        p,
      ).toEqual([]);
    }
    expect([...said]).toEqual([ONLY_INSIDE_HUB]);
    // A link in the hub that leads out is outside too.
    fs.symlinkSync(repo, path.join(hub.dir, "way-out"));
    expect(() => chooseCodeFolder(hub, "shop", "way-out", false)).toThrow(OnlyInsideHub);
    expect(chooseCodeFolder(hub, "shop", "way-out", true, real(repo))).toEqual({ codeRoot: "way-out", real: real(repo), outside: true });
  });

  it("outside the hub, says where a link leads and takes it only from someone who says that folder", () => {
    const hub = hubOf();
    const top = real(tmpDir());
    const [repo, other] = [folder(top, "repo", "app"), folder(top, "other")];
    fs.symlinkSync(repo, path.join(top, "link"));
    fs.symlinkSync(path.join(top, "repo"), path.join(top, "above"));
    fs.symlinkSync(repo, path.join(hub.dir, "way-out"));
    for (const typed of [path.join(top, "link"), path.join(top, "above", "app"), "way-out"]) {
      for (const leadsTo of [undefined, "", other, `${repo}/`, path.join(top, "link")]) {
        try {
          chooseCodeFolder(hub, "shop", typed, true, leadsTo);
          expect.fail(`${typed} was taken`);
        } catch (e) {
          if (!(e instanceof LeadsTo)) throw e;
          expect(e.folder).toBe(repo);
          expect(e.message).toContain(repo);
        }
      }
      expect(chooseCodeFolder(hub, "shop", typed, true, repo), typed).toMatchObject({ codeRoot: typed, real: repo, outside: true });
    }
    // One that dp refuses is refused, not asked about; no link is one that leads to the same folder in other letters, or one in the hub.
    fs.symlinkSync(hub.dir, path.join(top, "to-hub"));
    expect(() => chooseCodeFolder(hub, "shop", path.join(top, "to-hub"), true)).toThrow(/holds the hub folder/);
    expect(chooseCodeFolder(hub, "shop", `${repo}/../app/`, true)).toMatchObject({ real: repo });
    if (caseInsensitiveDisk(top)) expect(chooseCodeFolder(hub, "shop", path.join(top, "REPO", "app"), true)).toMatchObject({ real: repo });
    fs.symlinkSync(path.join(hub.dir, "code"), path.join(hub.dir, "inner"));
    expect(chooseCodeFolder(hub, "shop", "inner", false)).toMatchObject({ codeRoot: "code", outside: false });
  });

  it("refuses with a sentence what no person means", () => {
    const hub = hubOf();
    for (const [typed, said] of [
      ["  ", /^Name the code folder/],
      ["~", /what "~" stands for/],
      ["~/code", /what "~" stands for/],
      ["code\nweb", /a character in its name/],
      ["gone", /does not exist/],
      ["bank", /project "bank"/],
    ] as const)
      expect(() => chooseCodeFolder(hub, "shop", typed, true), typed).toThrow(said);
  });

  it("names the other projects that read the same code, a part of it, or more; a new project cannot be made in it", () => {
    const hub = hubOf({ codeRoot: "code/web" }, {});
    for (const p of ["code", "code/web", "code/web/deeper"]) expect(sharedWith(hub, "bank", folder(hub.dir, p)), p).toEqual(["The shop"]);
    expect(sharedWith(hub, "bank", folder(hub.dir, "code", "api"))).toEqual([]);
    expect(sharedWith(hub, "shop", path.join(hub.dir, "code"))).toEqual([]);
    expect(takenAsCode(hub, path.join(hub.dir, "code"))).toMatch(/^is in, or holds, the code folder of the project "The shop"/);
    expect(takenAsCode(hub, path.join(hub.dir, "free"))).toBeNull();
    expect(codeFoldersOfOthers(hub, "bank")).toEqual([real(path.join(hub.dir, "code", "web"))]);
    expect(codeFoldersOfOthers(hub, "shop")).toEqual([]);
  });

  it("a folder of another project that nobody confirmed is compared by its name alone", () => {
    const repo = folder(tmpDir(), "repo");
    const hub = hubOf({}, { codeRoot: repo });
    const seen = asked(() => expect(codeFoldersOfOthers(hub, "shop")).toEqual([]));
    expect(seen.filter((p) => p.includes(path.basename(path.dirname(repo))))).toEqual([]);
  });

  it("shows a folder relative to the hub when it is in it", () => {
    const hub = hubOf();
    expect(shownFolder(hub.dir, path.join(hub.dir, "code", "web"))).toBe("code/web");
    expect(shownFolder(hub.dir, real(path.join(hub.dir, "code")))).toBe("code");
    expect(shownFolder(hub.dir, "/srv/code")).toBe("/srv/code");
  });
});

describe("accepting what hub.json names", () => {
  it("confirms the folders outside the hub that dP may use, and says what it did with each", () => {
    const repo = folder(real(tmpDir()), "repo");
    const hub = hubOf({ codeRoot: repo }, { codeRoot: path.join(repo, "gone") });
    const gone = `bank: not accepted. The folder ${path.join(real(repo), "gone")} does not exist.`;
    expect(acceptCodeFolders(hub)).toEqual({ lines: [`shop: ${real(repo)} (new; shared with bank)`, gone], refused: true });
    expect(codeAnswer(hub, "shop")).toMatchObject({ kind: "folder" });
    expect(confirmedFolder(hub.dir, "bank")).toBeNull();
    expect(acceptCodeFolders(hub).lines).toEqual([`shop: ${real(repo)} (accepted before; shared with bank)`, gone]);
    // Another folder at the same path, or the same one at another path: new again. A link says where it leads.
    const link = path.join(real(tmpDir()), "link");
    fs.symlinkSync(repo, link);
    expect(acceptCodeFolders(named(hub, link))).toEqual({ lines: [`shop: ${real(repo)} (hub.json names ${link}, which leads there; new)`], refused: false });
    fs.rmSync(link);
    fs.symlinkSync(folder(repo, "deeper"), link);
    expect(acceptCodeFolders(named(hub, link)).lines).toEqual([`shop: ${path.join(real(repo), "deeper")} (hub.json names ${link}, which leads there; new)`]);
    expect(acceptCodeFolders(hubOf({ codeRoot: "code" }))).toEqual({ lines: ["shop: code (in the hub, so there is nothing to accept)"], refused: false });
    expect(acceptCodeFolders(hubOf())).toEqual({ lines: [], refused: false });
  });
});
