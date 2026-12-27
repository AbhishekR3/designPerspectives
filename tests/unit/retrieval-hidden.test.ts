/** `find` in files for a person whose role has a "Cannot see" list (Wave 14b, Wave 19): the answer, its order and every number are those of a project that never had the hidden files, whoever searched before and also when the time runs out; attached files only when something they see refers to them, under the name it gives them. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dropIndexOf } from "../../src/assistant/retrieval/store.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { FindResponse } from "../../src/shared/types.js";
import { client, ok, type Client } from "./helpers.js";
import { everything, write, type Files } from "./retrievalFixture.js";
import { shop } from "./visibleFixture.js";

afterEach(() => vi.restoreAllMocks());

const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const USERS = [
  { name: "ada", role: "architect" },
  { name: "gina", role: "guest" },
];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf-8" });

/** Words of the visible files, which the hidden ones say far more often: were they counted, every figure would be another. */
const OPEN: Files = {
  "src/a.ts": "export function zebraOrder() {\n  return lion;\n}\n",
  "src/orders/o.ts": "// The zebra of an order.\nexport const order = 1;\n",
  "src/web/page.ts": "export const page = zebra + lion;\n",
  "README.md": "# The shop\n\nA lion and an order.\n",
  ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/many/f${i}.ts`, `export const word${i} = ${i % 3 ? "lion" : "zebra"} + order${i % 5 ? "" : " + order"};\n`])),
};
const HIDDEN: Files = {
  "src/vault/keys.ts": `export const zqx = 1;\n${"zebra zebra zebra\n".repeat(30)}`,
  "src/vault/zebra/order.ts": `${"export const zebraOrder = lion;\n".repeat(100)}`,
  "src/sign.ts": "export function zqxSign() { return zebra; }\n",
  "lib/keys/k.md": "# Zebra zqx\n\nzebra order lion\n",
  ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`lib/keys/many/f${i}.ts`, `export const zqx${i} = zebra;\n`])),
};

interface Place {
  root: string;
  ada: Client;
  gina: Client;
  draft: string;
}

/** The shop with its files and one commit, or (`without`) the same model with a folder and a history that never had the hidden files. */
async function place(o: { without?: boolean } = {}): Promise<Place> {
  const { root } = shop((ws, sc) => updateElement(ws, sc, "vault", { codePaths: ["src/vault"] }));
  write(root, o.without ? OPEN : { ...OPEN, ...HIDDEN });
  saveRoles(root, [...presetRoles(), role("guest", "Access: Secret")], null);
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "All of it");
  const base = client(root, { users: USERS });
  const [ada, gina] = [await base.as("ada"), await base.as("gina")];
  const { id } = await ok(ada.post("/api/drafts", { title: "D" }));
  await ok(ada.at(`draft:${id}`).post("/api/code/file", { path: "src/orders/planned.ts", content: "export const zebraPlanned = order;\n" }));
  return { root, ada, gina, draft: id };
}

const QUERIES = ["zebra", "order", "lion order", "zebraOrder", "zebra order lion", "zqx", "zqx sign", "vault keys", "word7 export"];
const find = async (c: Client, q: string): Promise<FindResponse> => ok(c.get("/api/find", { q }));

describe("a person who does not see the vault", () => {
  it("gets the answers of a project that never had its files: main, a draft and an old version, in the page and in the chat, after someone who sees all", async () => {
    const [all, bare] = [await place(), await place({ without: true })];
    // Everything of the hidden files is in the index of the first project by now.
    for (const q of ["zebra", "zqx"]) for (const v of ["main", `draft:${all.draft}`, "ref:HEAD"]) await ok(all.ada.at(v).get("/api/find", { q }));
    expect((await find(all.ada, "zqx")).files.files.length).toBeGreaterThan(0);
    for (const version of ["main", "draft", "ref:HEAD"]) {
      const at = (p: Place): Client => p.gina.at(version === "draft" ? `draft:${p.draft}` : version);
      for (const q of QUERIES) {
        const [a, b] = [await find(at(all), q), await find(at(bare), q)];
        expect(a.files, `${version}: ${q}`).toEqual(b.files);
        expect(a.hits, `${version}: ${q}`).toEqual(b.hits);
        expect(JSON.stringify(a.files), `${version}: ${q}`).not.toMatch(/zqx|src\/vault|lib\/keys|sign\.ts/);
        const chat = async (p: Place): Promise<unknown> => (await ok(at(p).get("/api/bmo/command", { line: `find ${q}` }))).lines;
        expect(await chat(all), `${version}: ${q}`).toEqual(await chat(bare));
      }
    }
    expect((await find(all.gina, "zebra")).files.files.length).toBeGreaterThan(5);
    // The hidden files do change what someone finds who sees them, so the comparison can tell.
    expect((await find(all.ada, "zebra")).files).not.toEqual((await find(bare.ada, "zebra")).files);
  }, 60_000);

  it("the same when the time runs out: how many files were searched, of how many", async () => {
    const [all, bare] = [await place(), await place({ without: true })];
    /** A search that starts with nothing in memory, by a clock that goes on by `tick` milliseconds each time it is asked. */
    const timed = async (p: Place, who: Client, tick: number): Promise<FindResponse> => {
      dropIndexOf(p.root);
      let t = 0;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => (t += tick));
      try {
        return await find(who, "zebra order");
      } finally {
        clock.mockRestore();
      }
    };
    const cuts: (string | null)[] = [];
    for (const tick of [1, 20, 30, 50, 100, 400]) {
      const [a, b] = [await timed(all, all.gina, tick), await timed(bare, bare.gina, tick)];
      expect(a.files, `${tick}`).toEqual(b.files);
      cuts.push(a.files.cut);
    }
    expect(cuts[0]).toBeNull();
    expect(cuts.filter((c) => c !== null).length).toBeGreaterThan(2);
    expect((await timed(all, all.ada, 50)).files.cut).not.toBe((await timed(bare, bare.ada, 50)).files.cut);
  }, 60_000);

  it("their search leaves the index of the project as it is, and writes nothing", async () => {
    const p = await place();
    const was = everything(p.root);
    await find(p.gina, "zebra");
    expect(everything(p.root)).toEqual(was);
  });

  it("a file they may see until a hidden part holds it is gone from the next search", async () => {
    const p = await place();
    expect((await find(p.gina, "zebraOrder")).files.files[0]).toMatchObject({ path: "src/a.ts" });
    await ok(p.ada.patch("/api/elements/api", { codePaths: ["src/orders"] }));
    await ok(p.ada.patch("/api/elements/vault", { codePaths: ["src/vault", "src/a.ts"] }));
    expect((await find(p.gina, "zebraOrder")).files.files.map((f) => f.path)).not.toContain("src/a.ts");
    expect((await find(p.ada, "zebraOrder")).files.files.map((f) => f.path)).toContain("src/a.ts");
  });
});

describe("attached files", () => {
  const upload = async (p: Place, text: string, name: string): Promise<string> => (await ok(p.ada.upload(text, name))).hash;
  const attach = (p: Place, to: string, hash: string, name: string): Promise<unknown> => ok(p.ada.post(`/api/elements/${to}/attachments`, { add: [{ hash, name }] }));

  it("one that only something hidden refers to is not found, and changes no other: the answer of a project without it", async () => {
    const [all, bare] = [await place(), await place({ without: true })];
    for (const p of [all, bare]) {
      await attach(p, "api", await upload(p, "The wombat and the quokka.\n", "open.txt"), "open.txt");
      await attach(p, "api", await upload(p, "A quokka alone.\n", "second.txt"), "second.txt");
    }
    for (let i = 0; i < 6; i++) await attach(all, "vault", await upload(all, `wombat wombat quokka zqx ${i}\n`, `zqx-${i}.txt`), `zqx-${i}.txt`);
    for (const q of ["wombat", "quokka", "wombat quokka", "zqx", "txt"]) {
      const [a, b] = [await find(all.gina, q), await find(bare.gina, q)];
      expect(a.files, q).toEqual(b.files);
    }
    expect((await find(all.gina, "wombat")).files.files.map((f) => f.name)).toEqual(["open.txt"]);
    expect((await find(all.ada, "wombat")).files.files).toHaveLength(5);
  });

  it("one that both refer to has the name that they see, and is not found by the other", async () => {
    const p = await place();
    const hash = await upload(p, "The wombat.\n", "plan.txt");
    await attach(p, "vault", hash, "zqx-plan.txt");
    await attach(p, "api", hash, "plan.txt");
    expect((await find(p.gina, "wombat")).files.files).toEqual([expect.objectContaining({ hash, name: "plan.txt" })]);
    expect((await find(p.gina, "zqx")).files.files).toEqual([]);
  });

  it("the files of a comment are found by everyone who can open the project, since no comment is hidden (REC-01), and do not say what it is about", async () => {
    const p = await place();
    const hash = await upload(p, "The wombat.\n", "talk.txt");
    await ok(p.ada.post("/api/comments", { kind: "comment", target: { type: "element", id: "vault" }, text: "See the file.", attachments: { add: [{ hash, name: "talk.txt" }] } }));
    const [gina, ada] = [await find(p.gina, "wombat"), await find(p.ada, "wombat")];
    expect(gina.files).toEqual(ada.files);
    expect(gina.files.files).toEqual([expect.objectContaining({ hash, name: "talk.txt" })]);
    expect(JSON.stringify(gina.files)).not.toMatch(/vault/i);
  });

  it("one they uploaded themselves, which nothing refers to yet, is not found either", async () => {
    const p = await place();
    await ok(p.gina.upload("The wombat.\n", "mine.txt"));
    expect((await find(p.gina, "wombat")).files.files).toEqual([]);
  });

  it("nothing of it is in what they are sent, wherever the index is", async () => {
    const p = await place();
    await attach(p, "vault", await upload(p, "The wombat zqx.\n", "zqx-plan.txt"), "zqx-plan.txt");
    await find(p.ada, "wombat");
    const r = await p.gina.get("/api/bmo/command", { line: "find wombat" });
    expect(r.text).not.toMatch(/zqx|plan\.txt/);
    expect(fs.existsSync(path.join(p.root, ".dp", "index"))).toBe(false);
  });
});
