/** Source files for a person whose role has a "Cannot see" list (Wave 19): a file that only hidden parts hold is not there, by any name, link, route, version or planned edit, and nobody opens one by mapping it. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode, GitCode, MAX_BYTES } from "../../src/core/codeFiles.js";
import { closedCode, closedIn, ownFolderTest } from "../../src/core/codeView.js";
import { createElement, createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { NO_FILE } from "../../src/core/openTypes.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { standIn } from "../../src/core/seenDrafts.js";
import { caseInsensitiveDisk } from "../../src/core/util.js";
import { ruleFor } from "../../src/core/visibility.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { HIDDEN_COMMIT, NEEDS_WHOLE, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { type Client, client, ok, tmpDir, type Res } from "./helpers.js";
import { stubOpener } from "./openerFixture.js";
import { shop } from "./visibleFixture.js";

const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const GUEST = role("guest", "Access: Secret");
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
  { name: "fred", role: "full" },
];

/** A draft as a person with a rule names it: one that plans a closed file, or maps one, has a stand-in for its ID. */
const seenDraft = (root: string, id: string): string => `draft:${standIn(path.join(root, "architecture"), id)}`;

/** A word that is only in closed files, their names and what is about them. */
const WORD = "zqx";

/** Files that the vault or the line to it holds, and what is in them. */
const CLOSED_FILES: Record<string, string> = {
  "src/vault/v.ts": "export function zqxOpen() {\n  return 1;\n}\n",
  "src/vault/keys.ts": 'import { zqxOpen } from "./v";\nexport class ZqxKeys {}\nexport const shared = zqxOpen();\n',
  "src/vault/deep/down/note.md": "zqx\n",
  "src/sign.ts": "export function zqxSign() {}\n",
  "lib/keys/k.ts": "export const zqxLib = 1;\n",
  "tools/a/b/zqx.ts": "export const zqxTool = 1;\n",
  "src/web/zqxé.ts": "export const zqxAccent = 1;\n",
  ".github/workflows/zqx.yml": "name: zqx\n",
};
const OPEN_FILES: Record<string, string> = {
  "src/a.ts": 'import { zorder } from "./orders/o";\nexport function shared() {\n  return zorder();\n}\n',
  "src/orders/o.ts": "export function zorder() {\n  return 2;\n}\n",
  "src/web/page.ts": 'import { shared } from "../a";\nexport const Page = () => shared();\n',
  "README.md": "The shop\n",
  ".github/dependabot.yml": "version: 2\n",
};
/** Links to closed files, by the names they have in the visible part, and links in the hidden part that lead out of it. */
const LINKS: Record<string, string> = {
  "src/web/link.ts": "../vault/v.ts",
  side: "src/vault",
  "src/orders/again": "../../side",
  "src/web/later.ts": "../vault/zqx-later.ts", // nothing is there yet
  "src/vault/out.ts": "../a.ts",
  "src/vault/own.json": "../../architecture/workspace.json",
  "src/vault/env": "../../.env",
  "src/vault/far": "../../../elsewhere.ts",
};

/** What the vault holds besides what the shop of visibleFixture.ts gives it: a folder deep down that nothing else is in, a file with an accent, and dot files. */
function vaultFiles(ws: any, sc: any): void {
  updateElement(ws, sc, "vault", { codePaths: ["src/vault", "tools/a/b", "src/web/zqx\u00e9.ts", ".github/workflows"] });
}

function write(root: string, files: Record<string, string>, when?: Date): void {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (when) fs.utimesSync(file, when, when);
  }
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf-8" });

interface Place {
  root: string;
  project: Project;
  ada: Client;
  fred: Client;
  gina: Client;
  /** A draft that Ada made. */
  draft: string;
}

/** The shop with its files and a git history of one commit. `from`: a copy of a place, with its history. `without`: the same without the closed files, and the links to them, and with a history that never had them. */
async function place(o: { without?: boolean; from?: string; change?: (ws: any, sc: any) => void; opts?: object } = {}): Promise<Place> {
  let root: string;
  if (o.from) {
    root = tmpDir();
    fs.cpSync(o.from, root, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  } else {
    root = shop((ws, sc) => {
      vaultFiles(ws, sc);
      o.change?.(ws, sc);
    }).root;
    write(root, { ...OPEN_FILES, ...CLOSED_FILES, ".env": "A=1\n" }, new Date("2026-01-01T00:00:00Z"));
    for (const [at, to] of Object.entries(LINKS)) fs.symlinkSync(to, path.join(root, at));
    fs.writeFileSync(path.join(path.dirname(root), "elsewhere.ts"), "x\n");
    saveRoles(root, [...presetRoles(), GUEST, role("full")], null);
  }
  if (o.without)
    for (const rel of [".git", "src/vault", "src/sign.ts", "lib", "tools", "src/web/zqx\u00e9.ts", ".github/workflows", ...Object.keys(LINKS)])
      fs.rmSync(path.join(root, rel), { recursive: true, force: true });
  if (!fs.existsSync(path.join(root, ".git"))) {
    git(root, "init", "-q");
    git(root, "add", "-A", "-f", ".");
    git(root, "commit", "-q", "-m", "All of it");
  }
  const base = client(root, { users: USERS, ...o.opts });
  const [ada, fred, gina] = [await base.as("ada"), await base.as("fred"), await base.as("gina")];
  const listed = (await ok(ada.get("/api/state"))).drafts as { id: string }[];
  const draft = listed[0]?.id ?? ((await ok(ada.post("/api/drafts", { title: "D" }))).id as string);
  return { root, project: new Project(root), ada, fred, gina, draft };
}

const answer = (r: Res): unknown => ({ status: r.status, text: r.text, headers: [...r.headers] });
const detail = (r: Res): string => r.json().detail as string;
const saysNothing = (r: Res, what: string): void => expect(r.text, what).not.toMatch(new RegExp(`${WORD}|vault|lib/keys|tools|"side`, "i"));

/** Every file and link below a folder with what it holds. */
function everything(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const at = path.join(e.parentPath, e.name);
    if (at.includes(`${path.sep}.git${path.sep}`)) continue;
    // Who changed a draft last is noted at each request that could have changed it.
    if (e.isFile()) out[path.relative(dir, at)] = fs.readFileSync(at, "latin1").replace(/,\s*"changed": \{[^}]*\}/, "");
    else if (e.isSymbolicLink()) out[path.relative(dir, at)] = `-> ${fs.readlinkSync(at)}`;
  }
  return out;
}

/** Other ways to write a path. */
const FORMS: Record<string, (p: string, root: string) => string> = {
  "as it is": (p) => p,
  "in capitals": (p) => p.toUpperCase(),
  "with one capital": (p) => p.replace(/[a-z](?=[^a-z]*$)/, (c) => c.toUpperCase()),
  "with a long s": (p) => p.replaceAll("s", "\u017f"),
  "with a Kelvin sign": (p) => p.replaceAll("k", "\u212a"),
  "with accents taken apart": (p) => p.normalize("NFD"),
  "with accents put together": (p) => p.normalize("NFC"),
  "with doubled slashes": (p) => p.replaceAll("/", "//"),
  "with a dot at the start": (p) => `./${p}`,
  "with dots inside": (p) => p.replaceAll("/", "/./"),
  "through an open folder": (p) => `src/web/../../${p}`,
  "through a folder that is not there": (p) => `none/../${p}`,
  "with backslashes": (p) => p.replaceAll("/", "\\"),
  "with a slash at the end": (p) => `${p}/`,
  "with blanks around it": (p) => `  ${p} `,
  "from the root of the disk": (p, root) => path.join(root, p),
  "out of the folder and in again": (p, root) => `../${path.basename(root)}/${p}`,
  "with a zero at the end": (p) => `${p}\u0000`,
  "with a joiner that nobody sees": (p) => p.replace("/", "\u200c/"),
};
/** Paths that lead to a closed file or folder, or lie in one. */
const CLOSED = [
  ...Object.keys(CLOSED_FILES).filter((p) => !p.startsWith(".")),
  ...Object.keys(LINKS),
  "src/vault",
  "src/vault/deep",
  "src/vault/deep/down",
  "src/vault/zqx-none.ts", // nothing is there, in a closed folder
  "side/v.ts",
  "side/deep/down/note.md",
  "src/orders/again/keys.ts",
  "lib",
  "lib/keys",
  "tools",
  "tools/a",
  "tools/a/b",
];
const INVENTED = ["src/other.ts", "other/deep/none.ts"];

/** Of each kind one, to try in every form. */
const EACH_KIND = ["src/vault/v.ts", "side/v.ts", "src/vault/out.ts", "lib", "src/vault/own.json", "src/sign.ts", "src/web/link.ts", "src/web/zqx\u00e9.ts"];

describe("a path that leads to a closed file, whatever it is written like", () => {
  it("reads, lists, changes, deletes, reverts and opens as one that never was, in every version", async () => {
    const opener = stubOpener();
    const p = await place({ opts: { opener } });
    // Ada plans things there, so that the draft holds them too.
    const adas = p.ada.at(`draft:${p.draft}`);
    await ok(adas.put("/api/code/file", { path: "src/vault/v.ts", content: "zqx planned\n" }));
    await ok(adas.put("/api/code/file", { path: "side/keys.ts", content: "zqx planned behind a link\n" }));
    await ok(adas.post("/api/code/file", { path: "src/vault/zqx-new.ts", content: "zqx new\n" }));
    await ok(adas.delete(`/api/code/file?path=${encodeURIComponent("lib/keys/k.ts")}`));
    const before = everything(p.root);
    const [main, draft, commit] = [p.gina, p.gina.at(`draft:${p.draft}`), p.gina.at("ref:HEAD")];
    const read = (who: Client) => (at: string) => who.get("/api/code/file", { path: at });
    const list = (who: Client) => (at: string) => who.get("/api/code/tree", { path: at });
    const asks: Record<string, (at: string) => Promise<Res>> = {
      "read on main": read(main),
      "read in a draft": read(draft),
      "read in a commit": read(commit),
      "list on main": list(main),
      "list in a draft": list(draft),
      "list in a commit": list(commit),
      change: (at) => draft.put("/api/code/file", { path: at, content: "mine", mtime: null }),
      "change as it was opened": (at) => draft.put("/api/code/file", { path: at, content: "mine", mtime: 1 }),
      delete: (at) => draft.delete(`/api/code/file?path=${encodeURIComponent(at)}`),
      revert: (at) => draft.post("/api/code/revert", { path: at }), // "ok", as for a path that nothing is planned at
      open: (at) => main.from("127.0.0.1").header("X-DP-Open", "1").post("/api/code/open-local", { path: at }),
    };
    for (const [ask, run] of Object.entries(asks)) {
      const writes = !/^(read|list|open)/.test(ask);
      for (const [form, as] of Object.entries(FORMS)) {
        const plain = form === "as it is";
        // In a commit a name is a name, and each request starts git.
        if (!plain && (ask === "change as it was opened" || (ask.endsWith("a commit") && form !== "in capitals"))) continue;
        const said = async (at: string) => JSON.stringify(answer(await run(as(at, p.root))));
        const never = await said(INVENTED[0]!);
        if (plain) expect(await said(INVENTED[1]!), ask).toBe(never);
        for (const at of plain ? [...CLOSED, "src/vault/zqx-new.ts", "side/zqx-new.ts"] : writes ? EACH_KIND.slice(0, 3) : EACH_KIND) expect(await said(at), `${ask}, ${form}: ${at}`).toBe(never);
      }
    }
    expect(opener.calls).toEqual([]);
    expect(everything(p.root)).toEqual(before);
    // They are all there: Ada reads them.
    for (const at of ["src/vault/v.ts", "side/v.ts", "src/web/link.ts", "src/vault/deep/down/note.md", "src/vault/out.ts"])
      expect((await p.ada.get("/api/code/file", { path: at })).status, at).toBe(200);
    expect(detail(await p.ada.get("/api/code/file", { path: "src/vault/env" }))).toContain("Hidden files");
    expect(detail(await p.ada.get("/api/code/file", { path: "src/vault/far" }))).toContain("outside");
  }, 60_000);

  it("a new file cannot be planned there, and the answer does not tell whether one is there", async () => {
    const { gina, ada, draft, root } = await place();
    const before = everything(root);
    const who = gina.at(`draft:${draft}`);
    for (const at of [...CLOSED, "side/new.ts", "SIDE/new.ts", "src/web/zqxe\u0301.ts", "src/VAULT/new.ts"].filter((at) => at !== at.toUpperCase() || caseInsensitiveDisk(root))) {
      const r = await who.post("/api/code/file", { path: at, content: "mine" });
      expect([r.status, r.json()], at).toEqual([422, { detail: PARTS_HIDDEN }]);
    }
    expect(everything(root)).toEqual(before);
    expect(detail(await ada.at(`draft:${draft}`).post("/api/code/file", { path: "src/vault/v.ts", content: "" }))).toBe("src/vault/v.ts already exists.");
    // Everywhere else it goes on as for anybody.
    await ok(who.post("/api/code/file", { path: "src/web/new.ts", content: "mine" }));
    expect(detail(await who.post("/api/code/file", { path: "src/a.ts", content: "" }))).toBe("src/a.ts already exists.");
    expect(detail(await who.post("/api/code/file", { path: "architecture/new.ts", content: "" }))).toContain("architecture/");
  });

  it("the size of a closed file, and what kind of file it is, are not told", async () => {
    const { gina, ada, root, draft } = await place();
    write(root, { "src/vault/large.ts": "x".repeat(MAX_BYTES + 1), "src/vault/binary.ts": "a\u0000b" });
    expect(detail(await ada.get("/api/code/file", { path: "src/vault/large.ts" }))).toContain("bytes");
    expect(detail(await ada.get("/api/code/file", { path: "src/vault/binary.ts" }))).toContain("binary");
    for (const who of [gina, gina.at(`draft:${draft}`)]) {
      const invented = await who.get("/api/code/file", { path: "src/none.ts" });
      for (const at of ["src/vault/large.ts", "src/vault/binary.ts"]) expect(answer(await who.get("/api/code/file", { path: at }))).toEqual(answer(invented));
    }
  });
});

describe("what is listed, searched and drawn", () => {
  /** Questions that a person can ask about the code, of every kind. */
  function questions(): [string, Record<string, string>?][] {
    const paths = ["", ".", "src", "src/web", "src/orders", "lib", "tools", ".github", ".github/workflows", ...CLOSED];
    const words = [WORD, "ZqxKeys", "shared", "zorder", "export", "1"];
    return [
      ...paths.map((at): [string, Record<string, string>] => ["/api/code/tree", { path: at }]),
      ...[...Object.keys(OPEN_FILES), ...Object.keys(CLOSED_FILES)].map((at): [string, Record<string, string>] => ["/api/code/file", { path: at }]),
      ...words.flatMap((q): [string, Record<string, string>][] => [
        ["/api/code/search", { q }],
        ["/api/code/search", { q, limit: "1" }],
        ["/api/code/search", { q, scope: "api" }],
        ["/api/code/search", { q, scope: "orders" }],
        ["/api/code/search", { q, scope: "vault" }],
      ]),
      ...["shop", "web", "api", "orders", "vault", "keys", "none"].flatMap((owner): [string, Record<string, string>?][] => [
        ["/api/code/files", { owner }],
        ["/api/code/key", { owner }],
        ["/api/code/key", { owner, hints: "1" }],
        [`/api/diagrams/code-${owner}`],
      ]),
    ];
  }

  it("every answer is the one of a code folder that never had the closed files", async () => {
    const pins = [{ path: "src/a.ts", name: "shared" }, { path: "src/web/link.ts", name: "zqxOpen" }, { path: "src/orders/none.ts" }];
    const mapped = (ws: any, sc: any) => {
      updateElement(ws, sc, "api", { codePaths: ["src", "lib"], keyCode: pins });
      updateElement(ws, sc, "web", { codePaths: ["src/web", "side"] });
    };
    const all = await place({ change: mapped });
    const less = await place({ from: all.root, without: true });
    let differs = 0;
    for (const version of ["main", `draft:${all.draft}`, "ref:HEAD"]) {
      for (const [url, query] of questions()) {
        if (version === "ref:HEAD" && (query?.limit || CLOSED.includes(query?.path ?? "."))) continue; // each request starts git
        const what = `${url} ${JSON.stringify(query ?? {})} ${version}`;
        const [seen, never] = [await all.gina.at(version).get(url, query), await less.gina.at(version).get(url, query)];
        expect(seen.status, `${what} ${seen.text}`).not.toBe(403);
        expect(answer(seen), what).toEqual(answer(never));
        if (version === "main" && seen.text !== (await all.ada.get(url, query)).text) differs++;
      }
    }
    expect(differs, "Ada sees more").toBeGreaterThan(50);
  }, 60_000);

  it("a code diagram draws, counts and misses nothing closed", async () => {
    const { gina, ada, draft } = await place({ change: (ws, sc) => updateElement(ws, sc, "web", { codePaths: ["src/web", "src/orders/link.ts", "src/none.ts"] }) });
    for (const who of [gina, gina.at(`draft:${draft}`), gina.at("ref:HEAD"), gina.at("main", `draft:${draft}`)]) {
      for (const key of ["code-api", "code-web", "code-orders", "code-payments"]) {
        const r = await who.get(`/api/diagrams/${key}`);
        expect(r.status, r.text).toBe(200);
        saysNothing(r, key);
      }
    }
    expect((await ada.get("/api/diagrams/code-api")).text).toMatch(/file:src\/vault\/v\.ts/);
    const [hidden, invented] = [await gina.get("/api/diagrams/code-vault"), await gina.get("/api/diagrams/code-other")];
    expect([hidden.status, hidden.text.replaceAll("vault", "other")]).toEqual([invented.status, invented.text]);
  });

  it("a list says nothing by a name, a number or an empty folder", async () => {
    const { gina, ada, draft } = await place();
    const names = async (who: Client, at = ""): Promise<string[]> => ((await ok(who.get("/api/code/tree", { path: at }))).entries as { name: string }[]).map((e) => e.name);
    for (const who of [gina, gina.at(`draft:${draft}`), gina.at("ref:HEAD")]) {
      expect(await names(who)).toEqual([".github", "src", "README.md"]);
      expect(await names(who, "src")).toEqual(["orders", "web", "a.ts"]);
      expect(await names(who, "src/web")).toEqual(["page.ts"]);
      expect(await names(who, ".github")).toEqual(["dependabot.yml"]);
    }
    expect(await names(ada)).toEqual(expect.arrayContaining(["lib", "side", "tools"]));
    const found = async (who: Client, q: string) => ok(who.get("/api/code/search", { q }));
    expect(JSON.stringify(await found(gina, WORD))).not.toMatch(/zqxOpen|src\/vault/);
    expect((await found(ada, "zqxOpen")).files.map((f: any) => f.path)).toContain("src/vault/v.ts");
    expect((await found(gina, "shared")).files.map((f: any) => f.path).sort()).toEqual(["src/a.ts", "src/web/page.ts"]);
  });

  it("a folder is there again as soon as there is something in it to show, and one that is really empty stays", async () => {
    const { gina, root, draft } = await place();
    fs.mkdirSync(path.join(root, "empty"));
    const list = (who: Client, at: string) => who.get("/api/code/tree", { path: at });
    expect((await ok(list(gina, "empty"))).entries).toEqual([]);
    expect((await list(gina, "tools/a")).status).toBe(422);
    const who = gina.at(`draft:${draft}`);
    await ok(who.post("/api/code/file", { path: "tools/a/mine.ts", content: "x" }));
    expect((await ok(list(who, "tools/a"))).entries.map((e: any) => e.name)).toEqual(["mine.ts"]);
    expect((await list(gina, "tools/a")).status).toBe(422);
    write(root, { "lib/open.ts": "export {};\n" });
    expect((await ok(list(gina, "lib"))).entries.map((e: any) => e.name)).toEqual(["open.ts"]);
  });

  it("when a hidden part holds the whole code folder, only what visible parts hold is there", async () => {
    const { gina, ada, project } = await place();
    project.edit((ws, sc) => updateElement(ws, sc, "vault", { codePaths: ["."] }));
    expect((await ok(gina.get("/api/code/tree"))).entries.map((e: any) => e.name)).toEqual(["src"]);
    expect((await gina.get("/api/code/file", { path: "README.md" })).status).toBe(422);
    expect((await gina.get("/api/code/file", { path: "src/a.ts" })).status).toBe(200);
    project.edit((ws, sc) => ["api", "web", "orders"].forEach((id) => updateElement(ws, sc, id, { codePaths: [] })));
    expect(await ok(gina.get("/api/code/tree"))).toEqual({ entries: [] });
    expect((await ok(ada.get("/api/code/tree"))).entries.length).toBeGreaterThan(3);
    expect((await ok(gina.get("/api/code/search", { q: "export" }))).files).toEqual([]);
  });

  it("dot files follow the same rule, and their refusals name no pattern", async () => {
    const { gina, ada } = await place();
    const read = (who: Client, at: string) => who.get("/api/code/file", { path: at });
    expect((await ok(read(ada, ".github/workflows/zqx.yml"))).content).toContain(WORD);
    expect(answer(await read(gina, ".github/workflows/zqx.yml"))).toEqual(answer(await read(gina, ".github/workflows/none.yml")));
    expect((await ok(read(gina, ".github/dependabot.yml"))).content).toContain("version");
  });

  it("the lists of dot paths are for people who see the whole project", async () => {
    const { gina, ada } = await place();
    await ok(ada.get("/api/code/dot-paths"));
    for (const r of [await gina.get("/api/code/dot-paths"), await gina.put("/api/code/dot-paths", { added: [] })]) expect([r.status, r.json()]).toEqual([403, { detail: NEEDS_WHOLE }]);
  });
});

describe("key code", () => {
  it("a pin that leads to a closed file through a link reads as one on a file that is not there", async () => {
    const { gina, ada } = await place({
      change: (ws, sc) =>
        updateElement(ws, sc, "api", {
          codePaths: ["src"],
          keyCode: [{ path: "src/web/link.ts", name: "zqxOpen", line: 1 }, { path: "src/web/none.ts", name: "zqxOpen", line: 1 }, { path: "src/orders/again" }],
        }),
    });
    const checks = async (who: Client) => (await ok(who.get("/api/code/key", { owner: "api" }))).entries as { entry: { path: string }; status: string; text: string }[];
    const [link, none, folder] = await checks(gina);
    expect([link!.status, link!.text]).toEqual([none!.status, none!.text]);
    expect([folder!.status, folder!.text]).toEqual([none!.status, none!.text]);
    expect(none!.status).toBe("file-missing");
    expect((await checks(ada))[0]!.status).toBe("ok");
  });

  it("hints and the counts for each language leave closed files out", async () => {
    const { gina, ada } = await place();
    const key = (who: Client) => ok(who.get("/api/code/key", { owner: "api", hints: "1" }));
    const [seen, all] = [await key(gina), await key(ada)];
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(WORD, "i"));
    expect(seen.languages).toEqual([{ language: "TypeScript", files: 3 }]);
    expect(all.languages[0].files).toBeGreaterThan(3);
  });
});

describe("nobody opens a closed file by mapping it (security finding 1)", () => {
  const FILE = "src/vault/v.ts";
  const read = (who: Client, at = FILE) => who.get("/api/code/file", { path: at });
  /** Every way to say that a visible part holds a file. */
  const WAYS: Record<string, (who: Client, at: string) => Promise<Res>> = {
    "code paths of an element": (who, at) => who.patch("/api/elements/api", { codePaths: [at] }),
    "code paths of many elements": (who, at) => who.post("/api/elements/update", { updates: [{ id: "web", patch: { codePaths: [at] } }] }),
    "code paths of a line": (who, at) => who.patch("/api/relationships/orders--payments", { codePaths: [at] }),
    "a key code pin": (who, at) => who.patch("/api/elements/api", { codePaths: ["src", at], keyCode: [{ path: at }] }),
    "where a line leaves": (who, at) => who.patch("/api/relationships/page--orders", { codeFrom: at }),
    "where a line arrives": (who, at) => who.patch("/api/relationships/page--orders", { codeTo: at }),
    "a new file mapped to an element": (who, at) => who.post("/api/code/file", { path: at, content: "mine", mapTo: "api" }),
    "a new file beside it, mapped to an element": (who, at) => who.post("/api/code/file", { path: `${path.posix.dirname(at)}/mine.ts`, content: "mine", mapTo: "api" }),
  };

  it("not in a draft: each way is refused or changes nothing about what is open", async () => {
    for (const [way, run] of Object.entries(WAYS)) {
      const { gina, draft, root } = await place();
      const who = gina.at(`draft:${draft}`);
      for (const at of [FILE, "side/v.ts", "src/web/link.ts", "src/vault"]) {
        const r = await run(who, at);
        expect([200, 422], `${way} ${at}: ${r.text}`).toContain(r.status);
        for (const path of [FILE, "side/v.ts", "src/web/link.ts"]) {
          expect(answer(await read(who, path)), `${way} ${at} ${path}`).toEqual(answer(await read(who, "src/none.ts")));
          expect((await read(gina, path)).status).toBe(422);
        }
        saysNothing(await who.get("/api/code/search", { q: "function" }), way);
        for (const owner of ["api", "web"]) {
          expect((await who.get("/api/code/key", { owner, hints: "1" })).text, way).not.toMatch(/zqxOpen|"status":"ok"/);
          expect((await who.get(`/api/diagrams/code-${owner}`)).text, way).not.toMatch(/zqxOpen|file:src\/vault/);
        }
      }
      const plan = path.join(root, "architecture", "drafts", draft, "code.json");
      const planned = fs.existsSync(plan) ? Object.keys(JSON.parse(fs.readFileSync(plan, "utf-8")).files) : [];
      expect(
        planned.filter((at) => !["src/mine.ts", "src/web/mine.ts"].includes(at)),
        way,
      ).toEqual([]);
    }
  }, 60_000);

  it("not on main either, by its name or through a link", async () => {
    for (const [way, run] of Object.entries(WAYS)) {
      const { gina } = await place();
      for (const at of [FILE, "side/v.ts", "SRC/Vault/v.ts", "\u017frc/vault/v.ts"]) {
        await run(gina, at);
        for (const path of [FILE, at, "side/v.ts"]) expect((await read(gina, path)).status, `${way} ${at} ${path}`).toBe(422);
      }
    }
  }, 60_000);

  it.each([
    ["a folder of a hidden part with one of a visible part inside", "src/vault", { vault: ["src/vault"], web: ["src/web", "src/vault/ui"] }],
    ["the folder in between", "src/vault/deep", { vault: ["src/vault"], web: ["src/web", "src/vault/deep/ui"] }],
    ["the whole code folder", ".", { vault: ["."], web: ["src/web"], api: ["src/orders"] }],
    ["a folder in the code folder that a hidden part holds", "src", { vault: ["."], web: ["src/web"], api: ["src/orders"] }],
  ])("not by its folder: %s", async (_what, folder, holds: Record<string, string[]>) => {
    const change = (ws: any, sc: any) => {
      for (const [id, codePaths] of Object.entries(holds)) updateElement(ws, sc, id, { codePaths });
      if (folder === "." || folder === "src") for (const id of ["keys", "orders"]) updateElement(ws, sc, id, { codePaths: [] });
    };
    const from = (await place({ change })).root;
    write(from, { "src/vault/ui/u.ts": "export const u = 1;\n", "src/vault/deep/ui/u.ts": "export const u = 1;\n" });
    const closed = folder === "src/vault/deep" ? "src/vault/deep/down/note.md" : FILE;
    const ways: Record<string, (who: Client) => Promise<Res>> = {
      "code paths of an element": (who) => who.patch("/api/elements/api", { codePaths: [folder] }),
      "code paths beside its own": (who) => who.patch("/api/elements/api", { codePaths: ["src/orders", `${folder}/`] }),
      "code paths of many elements": (who) => who.post("/api/elements/update", { updates: [{ id: "web", patch: { codePaths: [folder] } }] }),
      "code paths of a line": (who) => who.patch("/api/relationships/orders--payments", { codePaths: [folder] }),
    };
    for (const [way, run] of Object.entries(ways)) {
      const { gina, draft } = await place({ from });
      expect((await read(gina, closed)).status, way).toBe(422);
      for (const who of [gina.at(`draft:${draft}`), gina]) {
        const r = await run(who);
        expect([r.status, r.json().detail], way).toEqual([422, PARTS_HIDDEN]);
        expect((await read(who, closed)).status, way).toBe(422);
      }
      await gina.post(`/api/drafts/${draft}/apply`, {});
      expect((await read(gina, closed)).status, way).toBe(422);
    }
    // The folder is there to look through, with what is open in it.
    const { gina } = await place({ from });
    const shown = await gina.get("/api/code/tree", { path: folder });
    expect(shown.status, shown.text).toBe(200);
  });

  it("not when somebody who sees everything maps it in a draft; it opens when main has it, and closes again", async () => {
    const { gina, ada, draft, root } = await place();
    const known = seenDraft(root, draft);
    const map = (who: Client, codePaths: string[]) => ok(who.patch("/api/elements/api", { codePaths }));
    await map(ada.at(`draft:${draft}`), ["src", FILE]);
    for (const who of [gina, gina.at(known), gina.at("main", known)]) expect((await read(who)).status).toBe(422);
    await map(ada, ["src", FILE]);
    for (const who of [gina, gina.at(known), gina.at("ref:HEAD")]) expect((await ok(read(who))).content).toContain("zqxOpen");
    expect((await read(gina, "src/vault/keys.ts")).status).toBe(422);
    await map(ada, ["src"]);
    for (const who of [gina, gina.at(known), gina.at("ref:HEAD")]) expect((await read(who)).status).toBe(422);
  });

  it("a file that a line to a hidden part holds is closed, and one that got its hidden tag today is closed in every version", async () => {
    const { gina, ada, draft } = await place();
    expect((await read(gina, "src/sign.ts")).status).toBe(422);
    for (const who of [gina, gina.at(`draft:${draft}`), gina.at("ref:HEAD")]) expect((await read(who, "src/orders/o.ts")).status).toBe(200);
    await ok(ada.patch("/api/elements/orders", { tags: { Access: "Secret" } }));
    for (const who of [gina, gina.at(`draft:${draft}`), gina.at("ref:HEAD")]) expect((await read(who, "src/orders/o.ts")).status).toBe(422);
  });

  it("the path of a new file is mapped to a part that the person sees, and not to a hidden one", async () => {
    // The hidden part holds a folder that a visible one holds too, so a file in it is mapped to both already.
    const { gina, ada, draft, root } = await place({ change: (ws, sc) => updateElement(ws, sc, "vault", { codePaths: ["src/vault", "src/web"] }) });
    const who = gina.at(`draft:${draft}`);
    const plan = (at: string, mapTo: string) => who.post("/api/code/file", { path: at, content: "mine", mapTo });
    const before = everything(root);
    for (const at of ["new/a.ts", "src/web/n.ts"]) {
      const [hidden, invented] = [await plan(at, "vault"), await plan(at, "other")];
      expect([hidden.status, hidden.text.replaceAll("vault", "other")], at).toEqual([invented.status, invented.text]);
      expect(hidden.status, at).toBeGreaterThanOrEqual(400);
    }
    expect((await plan("new/a.ts", "payments--keys")).status).toBe(422);
    expect(everything(root)).toEqual(before);
    await ok(plan("new/a.ts", "web"));
    const paths = async (id: string) => ((await ok(ada.at(`draft:${draft}`).get("/api/state"))).elements as any[]).find((e) => e.id === id).codePaths;
    expect(await paths("web")).toEqual(["src/web", "new/a.ts"]);
    expect(await paths("vault")).toContain("src/vault");
  });

  it("a mapping that cannot be planned is taken back, and only that", async () => {
    const { gina, draft, root } = await place();
    const who = gina.at(`draft:${draft}`);
    // The folder of the planned files is a link out of the draft, so nothing can be written there.
    fs.symlinkSync(tmpDir(), path.join(root, "architecture", "drafts", draft, "code"));
    const file = path.join(root, "architecture", "drafts", draft, "workspace.json");
    const before = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect((await who.post("/api/code/file", { path: "new/a.ts", content: "mine", mapTo: "web" })).status).toBe(422);
    expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual(before);
  });
});

describe("the planned edits of a draft", () => {
  it("a file that is planned behind a link into a closed folder is closed, and one that is planned elsewhere is not", async () => {
    const { gina, ada, draft, root } = await place();
    const [adas, who] = [ada.at(`draft:${draft}`), gina.at(seenDraft(root, draft))];
    await ok(adas.put("/api/code/file", { path: "side/v.ts", content: "zqx planned\n" }));
    await ok(adas.post("/api/code/file", { path: "src/orders/again/zqx.ts", content: "zqx planned\n" }));
    await ok(adas.put("/api/code/file", { path: "src/a.ts", content: "export const planned = 1;\n" }));
    for (const at of ["side/v.ts", "src/orders/again/zqx.ts", "src/orders/again", "side"]) expect((await who.get("/api/code/file", { path: at })).status, at).toBe(422);
    expect((await ok(who.get("/api/code/file", { path: "src/a.ts" }))).planned).toBe("changed");
    expect((await ok(who.get("/api/code/search", { q: "planned" }))).files.map((f: any) => f.path)).toEqual(["src/a.ts"]);
    for (const at of ["", "src/orders"]) saysNothing(await who.get("/api/code/tree", { path: at }), at);
    expect((await ok(adas.get("/api/code/file", { path: "side/v.ts" }))).content).toContain(WORD);
  });

  it("without the code folder nothing tells what is closed, so nothing planned is shown, whatever the path", async () => {
    const root = shop(vaultFiles).root;
    const code = path.join(tmpDir(), "code");
    write(code, OPEN_FILES);
    saveRoles(root, [...presetRoles(), GUEST, role("full")], null);
    const c = client(root, { users: USERS, codeRoot: code });
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    const { id } = await ok(ada.post("/api/drafts", { title: "D" }));
    const [adas, who] = [ada.at(`draft:${id}`), gina.at(seenDraft(root, id))];
    for (const at of ["src/vault/zqx.ts", "src/web/new.ts"]) await ok(adas.post("/api/code/file", { path: at, content: "planned" }));
    fs.renameSync(code, `${code}-gone`);
    const plan = path.join(root, "architecture", "drafts", id, "code.json");
    const before = fs.readFileSync(plan, "utf-8");
    const answers = async (ask: (at: string) => Promise<Res>) => new Set(await Promise.all(["src/vault/zqx.ts", "src/web/new.ts", "src/none.ts"].map(async (at) => (await ask(at)).text)));
    expect((await answers((path) => who.get("/api/code/file", { path }))).size).toBe(1);
    expect((await answers((path) => who.post("/api/code/revert", { path }))).size).toBe(1);
    expect((await who.post("/api/code/revert", { path: "src/web/new.ts" })).status, "it says that nothing was reverted").toBe(422);
    expect(fs.readFileSync(plan, "utf-8")).toBe(before);
    expect((await ok(adas.get("/api/code/file", { path: "src/vault/zqx.ts" }))).content).toBe("planned");
  });
});

describe("opening in the editor of this computer", () => {
  it("opens what the person sees, and nothing closed", async () => {
    const opener = stubOpener();
    const { gina, ada, root } = await place({ opts: { opener } });
    const open = (who: Client, at: string) => who.from("127.0.0.1").header("X-DP-Open", "1").post("/api/code/open-local", { path: at });
    for (const at of CLOSED) expect(detail(await open(gina, at)), at).toBe(NO_FILE);
    expect(opener.calls).toEqual([]);
    await ok(open(gina, "src/a.ts"));
    await ok(open(ada, "src/web/link.ts"));
    expect(opener.calls.map((x) => x.args.at(-1))).toEqual([path.join(fs.realpathSync.native(root), "src/a.ts"), path.join(fs.realpathSync.native(root), "src/vault/v.ts")]);
  });
});

describe("backtracking", () => {
  const DAY = 86_400_000;
  const NOW = Date.parse("2026-12-20T12:00:00Z");

  /** The shop with a history: each step is a commit, `days` ago. */
  async function history(steps: { days: number; subject: string; files?: Record<string, string>; edit?: (ws: any, sc: any) => void }[]) {
    const project = shop(vaultFiles);
    const { root } = project;
    write(root, { ...OPEN_FILES, ...CLOSED_FILES });
    fs.symlinkSync("../vault/v.ts", path.join(root, "src/orders/link.ts"));
    saveRoles(root, [...presetRoles(), GUEST, role("full")], null);
    const commit = (days: number, subject: string) => {
      const date = new Date(NOW - days * DAY).toISOString();
      git(root, "add", "-A", "-f", ".");
      execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", subject], {
        cwd: root,
        env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      });
    };
    git(root, "init", "-q");
    commit(90, "Start");
    for (const s of steps) {
      if (s.files) write(root, s.files);
      if (s.edit) project.edit(s.edit);
      commit(s.days, s.subject);
    }
    const c = client(root, { users: USERS, now: () => NOW });
    return { root, project, ada: await c.as("ada"), gina: await c.as("gina") };
  }
  const flowOf = async (who: Client): Promise<{ flow: string }> => ({ flow: ((await ok(who.get("/api/state"))).flows as any[]).find((f) => f.title === "Buy").key });

  it("shows the steps, files, functions and changed lines that the person sees, and nothing of the others", async () => {
    const { gina, ada } = await history([
      { days: 3, subject: "Rework the orders", files: { "src/orders/o.ts": "export function zorder() {\n  return 3;\n}\n" } },
      { days: 2, subject: "zqx: turn the lock", files: { "src/vault/v.ts": "export function zqxOpen() {\n  return 9;\n}\n" } },
      { days: 1, subject: "zqx and orders", files: { "src/orders/o.ts": "export function zorder() {\n  return 4;\n}\n", "src/sign.ts": "export function zqxSign() { return 1; }\n" } },
    ]);
    const q = await flowOf(gina);
    const [seen, all] = [await gina.get("/api/backtrack", q), await ada.get("/api/backtrack", await flowOf(ada))];
    saysNothing(seen, "backtrack");
    expect(all.text).toMatch(/zqxOpen/);
    const file = (seen.json().steps as any[]).flatMap((s) => s.files).find((f: any) => f.path === "src/orders/o.ts");
    expect(file.commits.map((c: any) => c.subject)).toEqual([HIDDEN_COMMIT, "Rework the orders"]);
    expect(file.commits.map((c: any) => c.author)).toEqual(["Ada", "Ada"]);
    expect(file.functions).toEqual([{ name: "zorder", kind: "function", line: 1, changed: true }]);
    expect(file.highlights.length).toBeGreaterThan(0);
    expect(
      (all.json().steps as any[])
        .flatMap((s) => s.files)
        .find((f: any) => f.path === "src/orders/o.ts")
        .commits.map((c: any) => c.subject),
    ).toEqual(["zqx and orders", "Rework the orders"]);
  });

  it("a hidden stage, a hidden flow and a hidden line are not there, as ones that never were", async () => {
    const { gina, ada } = await history([]);
    const hidden = ((await ok(ada.get("/api/state"))).flows as any[]).find((f) => f.title === "Unlock").key as string;
    const same = async (at: Record<string, string>, word: string, never: Record<string, string>, other: string) => {
      const [a, b] = [await gina.get("/api/backtrack", at), await gina.get("/api/backtrack", never)];
      expect([a.status, a.text.replaceAll(word, other)]).toEqual([b.status, b.text]);
      expect(a.status).toBe(422);
    };
    await same({ flow: hidden }, hidden, { flow: "flow-other" }, "flow-other");
    await same({ connector: "payments--keys" }, "payments--keys", { connector: "a--b" }, "a--b");
    saysNothing(await gina.get("/api/backtrack", { connector: "page--orders" }), "stages");
    expect((await ada.get("/api/backtrack", { connector: "page--orders" })).text).toMatch(/zqx/i);
  });

  it("the model's history before a part got its hidden tag shows no more of it", async () => {
    const line = (ws: any) => createRelationship(ws, { sourceId: "orders", destinationId: "zqxstore", description: "keeps" });
    const { gina, ada } = await history([
      {
        days: 6,
        subject: "Add the zqx store",
        edit: (ws, sc) => {
          createElement(ws, { kind: "container", id: "zqxstore", name: "The zqx store", parentId: "shop" });
          line(ws);
          updateElement(ws, sc, "api", { description: "Before" });
        },
      },
      { days: 5, subject: "Send orders by zqx", edit: (ws) => updateRelationship(ws, "page--orders", { stages: [{ name: "Pack", elementId: "zqxstore" }, { name: "Send" }] }) },
      { days: 4, subject: "Describe the orders", edit: (ws, sc) => updateElement(ws, sc, "orders", { description: "Orders" }) },
      { days: 3, subject: "Hide it", edit: (ws, sc) => updateElement(ws, sc, "zqxstore", { tags: { Access: "Secret" } }) },
      { days: 2, subject: "Rename the line", edit: (ws) => updateRelationship(ws, "page--orders", { description: "places orders" }) },
    ]);
    for (const at of [gina, gina.at("ref:HEAD"), gina.at("ref:HEAD~2")]) {
      const seen = await at.get("/api/backtrack", { connector: "page--orders" });
      saysNothing(seen, "model history");
      const changes = (seen.json().steps as any[]).flatMap((s) => s.modelChanges);
      expect(changes.length).toBeGreaterThan(0);
      expect(changes.filter((c: any) => c.subject === "Describe the orders").every((c: any) => c.what.includes("description"))).toBe(true);
    }
    const now = (await ok(gina.get("/api/backtrack", { connector: "page--orders" }))).steps.flatMap((s: any) => s.modelChanges);
    expect(now.map((c: any) => c.subject)).toEqual(expect.arrayContaining(["Rename the line", HIDDEN_COMMIT]));
    expect((await ada.get("/api/backtrack", { connector: "page--orders" })).text).toMatch(/zqx/i);
  });

  it("a part that came out of hiding does not read as added or removed", async () => {
    const tag = (Access: string | null) => (ws: any, sc: any) => updateElement(ws, sc, "web", { tags: { Access } });
    const { gina, ada } = await history([
      { days: 5, subject: "Hide the page", edit: tag("Secret") },
      { days: 4, subject: "Show the page", edit: tag(null) },
    ]);
    const changes = async (who: Client) =>
      (await ok(who.get("/api/backtrack", { connector: "page--orders" }))).steps.flatMap((s: any) => s.modelChanges).filter((c: any) => Date.parse(c.date) > NOW - 10 * DAY);
    expect(await changes(gina)).toEqual([]);
    expect(await changes(ada)).toEqual([]);
  });

  it("a commit that changed nothing but the mapping of a closed file says nothing about the part that had it", async () => {
    const maps =
      (...codePaths: string[]) =>
      (ws: any, sc: any) =>
        updateElement(ws, sc, "orders", { codePaths });
    const { gina, ada } = await history([
      { days: 6, subject: "Map the orders", edit: maps("src/orders") },
      { days: 5, subject: "Map more", edit: maps("src/orders", "src/vault") },
      { days: 4, subject: "Map less", edit: maps("src/orders") },
    ]);
    const changes = async (who: Client) => (await ok(who.get("/api/backtrack", await flowOf(who)))).steps.flatMap((s: any) => s.modelChanges).filter((c: any) => Date.parse(c.date) > NOW - 5.5 * DAY);
    expect(await changes(gina)).toEqual([]);
    expect((await changes(ada)).map((c: any) => c.what)).toEqual(expect.arrayContaining([expect.stringContaining("codePaths")]));
  });

  it("a draft's planned edits behind a link are not compared", async () => {
    const { gina, ada, root } = await history([]);
    const { id } = await ok(ada.post("/api/drafts", { title: "D" }));
    await ok(ada.at(`draft:${id}`).put("/api/code/file", { path: "src/orders/link.ts", content: "export function zqxPlanned() {}\n" }));
    await ok(ada.at(`draft:${id}`).put("/api/code/file", { path: "src/orders/o.ts", content: "export function mine() {}\n" }));
    const seen = await gina.at(seenDraft(root, id)).get("/api/backtrack", await flowOf(gina));
    saysNothing(seen, "draft");
    expect(seen.text).toContain("mine");
    expect((await ada.at(`draft:${id}`).get("/api/backtrack", await flowOf(ada))).text).toContain("zqxPlanned");
  });
});

describe("the wrapper itself", () => {
  const sight = (p: Project) => sightOf(p, ruleFor(GUEST)!);

  it("a link that a commit holds is closed, since what it holds is the name of a file", async () => {
    const { root, project } = await place();
    const commit = new GitCode(root, "", git(root, "rev-parse", "HEAD").trim(), "a commit");
    expect(commit.read("src/web/link.ts")).toBe("../vault/v.ts");
    const view = sight(project).see(project);
    const code = closedCode(project, commit, () => view.hidden);
    for (const at of ["src/web/link.ts", "side", "src/vault/v.ts", "lib", "tools/a"]) expect([code.kind(at), code.read(at), code.list(at)], at).toEqual([null, null, []]);
    expect(code.read("src/a.ts")).toContain("shared");
  });

  it("is made once, says which paths are not there, and keeps the project's own folders apart", async () => {
    const { root, project } = await place();
    const view = sight(project).see(project);
    const code = closedCode(project, new DiskCode(root), () => view.hidden);
    expect(closedCode(project, code, () => view.hidden)).toBe(code);
    expect([closedIn(code)!("src/vault/v.ts"), closedIn(code)!("architecture"), closedIn(code)!("src/a.ts")]).toEqual([true, true, false]);
    expect(closedIn(new DiskCode(root))).toBeUndefined();
    // So that nobody is told "it is in the project's own folder" of a file that a hidden part holds.
    const own = ownFolderTest(project, code);
    expect([own("src/vault/v.ts"), own("architecture/workspace.json"), own("src/a.ts")]).toEqual([false, true, false]);
  });

  it("follows the model: what is hidden is asked at each look", async () => {
    const { root, project } = await place();
    const view = sight(project).see(project);
    const code = closedCode(project, new DiskCode(root), () => view.hidden);
    expect(code.read("src/orders/o.ts")).toContain("zorder");
    project.edit((ws, sc) => updateElement(ws, sc, "orders", { tags: { Access: "Secret" } }));
    view.reloadIfChanged();
    expect(code.read("src/orders/o.ts")).toBeNull();
  });
});

describe("the version shown", () => {
  it("a planned edit behind a link is no change that the person sees", async () => {
    const { gina, ada, draft, root } = await place({ change: (ws, sc) => updateElement(ws, sc, "web", { codePaths: ["src/web", "side"] }) });
    const adas = ada.at(`draft:${draft}`);
    await ok(adas.put("/api/code/file", { path: "side/v.ts", content: "export function zqxPlanned() {}\n" }));
    await ok(adas.put("/api/code/file", { path: "src/web/page.ts", content: "export function mine() {}\n" }));
    await ok(adas.post("/api/code/file", { path: "unmapped/a.ts", content: "export function mine() {}\n" }));
    await ok(adas.post("/api/code/file", { path: "src/orders/again/zqxnew.ts", content: "export function mine() {}\n" }));
    for (const cmp of ["main", "base"]) {
      const who = gina.at(seenDraft(root, draft), cmp);
      for (const url of ["/api/changes", "/api/state", "/api/diagrams/code-web", "/api/diagrams/code-orders", "/api/diagrams/code-api"]) {
        const r = await who.get(url);
        expect(r.status).toBe(200);
        expect(r.text, url).not.toMatch(/zqx|vault|side\/v|orders\/again/i);
      }
      expect((await who.get("/api/changes")).text).toMatch(/unmapped/);
      expect((await who.get("/api/diagrams/code-web")).text).toMatch(/page.ts/);
      expect((await adas.at(`draft:${draft}`, cmp).get("/api/changes")).text).toMatch(/side\/v/);
    }
  });
});

describe("a person whose role has no list", () => {
  it("gets byte for byte what a server without sign-in answers, and plans what they plan", async () => {
    const opts = { now: () => Date.parse("2026-12-20T12:00:00Z") };
    const { root, fred, ada, draft } = await place({ opts });
    await ok(ada.at(`draft:${draft}`).put("/api/code/file", { path: "side/v.ts", content: "planned\n" }));
    // A copy keeps the time of a file to the millisecond only.
    const when = new Date("2026-12-01T00:00:00Z");
    fs.utimesSync(path.join(root, "architecture", "drafts", draft, "code", "side", "v.ts"), when, when);
    const other = await place({ from: root, opts });
    fs.rmSync(path.join(other.root, ".dp"), { recursive: true, force: true });
    const plain = client(other.root, opts);
    const urls: [string, Record<string, string>?][] = [
      ...["", "src", "lib", "side", "src/vault", "architecture", "none", "../x", "src/vault/far"].map((at): [string, Record<string, string>] => ["/api/code/tree", { path: at }]),
      ...[...CLOSED, ...Object.keys(OPEN_FILES), "architecture/workspace.json", "none", ".env", "../x"].map((at): [string, Record<string, string>] => ["/api/code/file", { path: at }]),
      ...["zqx", "shared", "none"].map((q): [string, Record<string, string>] => ["/api/code/search", { q }]),
      ...["api", "vault", "none"].flatMap((owner): [string, Record<string, string>][] => [
        ["/api/code/files", { owner }],
        ["/api/code/key", { owner, hints: "1" }],
      ]),
      ["/api/backtrack", { connector: "page--orders" }],
      ["/api/backtrack", { connector: "none" }],
      ["/api/code/dot-paths"],
    ];
    const same = async (a: Res, b: Res, what: string) => expect([a.status, a.text], what).toEqual([b.status, b.text]);
    for (const version of ["main", `draft:${draft}`, "ref:HEAD"]) {
      for (const [url, query] of urls) await same(await fred.at(version).get(url, query), await plain.at(version).get(url, query), `${version} ${url} ${JSON.stringify(query)}`);
    }
    const [mine, theirs] = [fred.at(`draft:${draft}`), plain.at(`draft:${draft}`)];
    for (const at of ["src/vault/new.ts", "side/new.ts", "lib/new.ts", "src/vault/v.ts", "lib", "architecture/x.ts", ".env"]) {
      for (const run of [
        (who: Client) => who.post("/api/code/file", { path: at, content: "x", mapTo: "vault" }),
        (who: Client) => who.delete(`/api/code/file?path=${encodeURIComponent(at)}`),
        (who: Client) => who.post("/api/code/revert", { path: at }),
      ])
        await same(await run(mine), await run(theirs), at);
    }
  }, 60_000);
});
