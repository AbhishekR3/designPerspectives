/** Who does not see what (Wave 19, SEC-08), as the server says it: the audience of the state, the tags for the "Cannot see" lists, and who can read each block of a BMO preview. No LLM and no network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { Drafts } from "../../src/core/drafts.js";
import { updateElement } from "../../src/core/modelEdits.js";
import type { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { addSticky } from "../../src/core/stickies.js";
import { hiddenIn, matchesNothing } from "../../src/core/visibility.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { envSeenBy } from "../../src/assistant/sight.js";
import type { ContextPack } from "../../src/assistant/contextPack.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { asTag } from "../../src/shared/text.js";
import type { Audience, BmoPreview, RolesInfo } from "../../src/shared/types.js";
import { git, initRepo, ownGitWorld } from "./commitFixture.js";
import { Client, client, ok, tmpDir, type TestUser } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";
import { SECRET, shop } from "./visibleFixture.js";

ownGitWorld();

/** A role with every permission: what it lacks comes from its list alone. */
const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id[0]!.toUpperCase() + id.slice(1), permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
const GUEST = role("guest", "Access: Secret");
/** Does not see the page. */
const BUYER = role("buyer", "Front");
/** Has a list, and does not open the project. */
const GONE: RoleDef = { ...role("gone", "Access: Open"), permissions: ["comment"] };
const USERS: TestUser[] = [
  { name: "ada", role: "architect" },
  { name: "vera", role: "viewer" },
  { name: "gina", role: "guest" },
  { name: "bob", role: "buyer" },
];

type Place = { dir: string; project: Project; as: (name: string) => Promise<Client> };

/** The shop of visibleFixture.ts with sign-in on: gina does not see the vault, bob not the page, ada and vera see everything. */
function place(roles: RoleDef[] = [GUEST, BUYER, GONE]): Place {
  const project = shop((ws, sc) => {
    updateElement(ws, sc, "orders", { notes: "Asks for a signature." });
    addSticky(ws, "containers-shop", { text: "Is it big enough?", x: 10, y: 10, on: "vault" }, { id: "st-hidden" });
  });
  const dir = project.root;
  tagByHand(dir, "page", "Element,Component, Front  end ,front");
  tagByHand(dir, "bank", "Element,Software System,Outside");
  saveRoles(dir, [...presetRoles(), ...roles], null);
  writeSettings(dir, { enabled: true, backend: "direct", provider: "ollama", model: "m" });
  const c = client(dir, { users: USERS.filter((u) => u.role === "architect" || u.role === "viewer" || roles.some((r) => r.id === u.role)) });
  return { dir, project, as: (name) => c.as(name) };
}

/** Plain tags, as another tool writes them: dp has no edit for them. */
function tagByHand(dir: string, id: string, tags: string): void {
  const file = path.join(dir, "architecture", "workspace.json");
  const ws = JSON.parse(fs.readFileSync(file, "utf-8"));
  const walk = (x: any): void => {
    if (x && typeof x === "object") {
      if (x.id === id && x.name) x.tags = tags;
      Object.values(x).forEach(walk);
    }
  };
  walk(ws.model);
  fs.writeFileSync(file, JSON.stringify(ws, null, 2) + "\n");
}

const stateOf = async (c: Client): Promise<any> => ok(c.get("/api/state"));

describe("the audience of the state", () => {
  it("says to a person who sees everything which roles do not see what: the element, and all inside it", async () => {
    const { as } = place();
    const expected: Audience = {
      roles: [...presetRoles(), GUEST, BUYER].map(({ id, name }) => ({ id, name })),
      hidden: { page: ["buyer"], vault: ["guest"], keys: ["guest"] },
    };
    for (const name of ["ada", "vera"]) expect((await stateOf(await as(name))).audience, name).toEqual(expected);
  });

  it("agrees with what a person of that role gets, in main and in a draft", async () => {
    const { as } = place();
    const [ada, gina, bob] = [await as("ada"), await as("gina"), await as("bob")];
    const { id } = await ok(ada.post("/api/drafts", { title: "Move things" }));
    await ok(ada.at(`draft:${id}`).post("/api/elements", { kind: "component", parentId: "web", name: "Basket" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/bank", { tags: { Access: "Secret" } }));
    const refOf = async (c: Client): Promise<string> => (await stateOf(c)).drafts[0].id as string;
    for (const draft of [false, true]) {
      const at = async (c: Client): Promise<any> => stateOf(draft ? c.at(`draft:${await refOf(c)}`) : c);
      const all = await at(ada);
      const missing = async (c: Client): Promise<string[]> => {
        const seen = new Set((await at(c)).elements.map((e: { id: string }) => e.id));
        return all.elements.map((e: { id: string }) => e.id).filter((e: string) => !seen.has(e));
      };
      const said = (role: string): string[] => all.elements.map((e: { id: string }) => e.id).filter((e: string) => all.audience.hidden[e]?.includes(role));
      expect(said("guest")).toEqual(await missing(gina));
      expect(said("buyer")).toEqual(await missing(bob));
      expect(said("guest")).toHaveLength(draft ? 3 : 2);
    }
  });

  it("what a draft's copy of main hides is hidden in the draft, also when main and the draft have it open now", async () => {
    const { as } = place();
    const ada = await as("ada");
    const { id } = await ok(ada.post("/api/drafts", { title: "Open it" }));
    for (const c of [ada, ada.at(`draft:${id}`)]) await ok(c.patch("/api/elements/vault", { tags: { Access: "Open" } }));
    expect((await stateOf(ada)).audience.hidden).toEqual({ page: ["buyer"] });
    expect((await stateOf(ada.at(`draft:${id}`))).audience.hidden).toEqual({ page: ["buyer"], vault: ["guest"], keys: ["guest"] });
  });

  it("a line that a draft moved away from what main hides is named by itself, and one whose end is hidden is not", async () => {
    const { as, dir } = place();
    const ada = await as("ada");
    const { id } = await ok(ada.post("/api/drafts", { title: "Another way" }));
    const draft = ada.at(`draft:${id}`);
    // By hand: dp has no edit that gives a line other ends.
    const file = path.join(dir, "architecture", "drafts", id, "workspace.json");
    const [text, line] = [fs.readFileSync(file, "utf-8"), /("id": "orders--vault",\s*"sourceId": "orders",\s*"destinationId": )"vault"/];
    expect(text).toMatch(line);
    fs.writeFileSync(file, text.replace(line, '$1"bank"'));
    const { audience, relationships } = await stateOf(draft);
    expect(relationships.find((r: { id: string }) => r.id === "orders--vault")).toMatchObject({ sourceId: "orders", destinationId: "bank" });
    expect(audience.hidden).toEqual({ page: ["buyer"], vault: ["guest"], keys: ["guest"], "orders--vault": ["guest"] });
    const [ref] = (await stateOf(await as("gina"))).drafts.map((d: { id: string }) => d.id);
    expect((await stateOf((await as("gina")).at(`draft:${ref}`))).relationships.map((r: { id: string }) => r.id)).not.toContain("orders--vault");
  });

  it.each(["main", "the draft's copy of main"])("a person who sees everything still opens a draft while %s cannot be read, and is told that no role with a list sees it", async (what) => {
    const { as, dir } = place();
    const ada = await as("ada");
    const { id } = await ok(ada.post("/api/drafts", { title: "Go on" }));
    fs.writeFileSync(path.join(dir, "architecture", ...(what === "main" ? [] : ["drafts", id, "base"]), "workspace.json"), "<<<<<<< HEAD\n");
    const { elements, audience } = await stateOf(ada.at(`draft:${id}`));
    expect(elements.length).toBeGreaterThan(5);
    expect(Object.keys(audience.hidden).sort()).toEqual(elements.map((e: { id: string }) => e.id).sort());
    expect(new Set(Object.values(audience.hidden).map(String))).toEqual(new Set(["guest,buyer"]));
    const { pack } = (await ok(ada.at(`draft:${id}`).post("/api/bmo/preview", { task: "explain", element: "customer", lens: "architect" }))) as BmoPreview;
    expect(new Set(pack.blocks.map((b) => b.seenBy))).toEqual(new Set([undefined, "some"]));
  });

  it("a person whose own role has a list is not told that another one has", async () => {
    const { as } = place();
    for (const name of ["gina", "bob"]) {
      const s = await stateOf(await as(name));
      expect(s.partial, name).toBeDefined();
      expect(s, name).not.toHaveProperty("audience");
    }
  });

  it("is not there while no role that opens the project has a list, nor with sign-in off", async () => {
    const { as, dir } = place([GONE]);
    expect(await stateOf(await as("ada"))).not.toHaveProperty("audience");
    fs.rmSync(path.join(dir, ".dp", "users.json"));
    saveRoles(dir, [...presetRoles(), GUEST], null);
    expect(await stateOf(client(dir))).not.toHaveProperty("audience");
  });

  it("is there while a list hides nothing now", async () => {
    const { as } = place([role("guest", "Access: Nothing has this")]);
    expect((await stateOf(await as("ada"))).audience).toMatchObject({ hidden: {} });
  });
});

describe("the tags a list can name", () => {
  const roles = async (c: Client): Promise<RolesInfo> => ok(c.get("/api/roles"));

  it("are offered once each, the values of the tag groups first, without the tags that every element of a kind has", async () => {
    const { tags } = await roles(await place().as("ada"));
    expect(tags).toEqual({
      offered: ["Access: Open", "Access: Secret", "Front  end", "Outside", "front"],
      carried: ["access:open", "access:secret", "front", "front end", "open", "outside", "secret"],
    });
  });

  it("an entry whose tag is not carried is one that matches nothing, and each that is carried hides something", async () => {
    const { as, project } = place();
    const { tags } = await roles(await as("ada"));
    project.reloadIfChanged();
    for (const entry of [...tags!.offered, " ACCESS :  secret", "Element", "Nothing"]) {
      const hides = hiddenIn(project, { ...SECRET, cannotSee: [entry] }, { main: project }).elements.size > 0;
      expect(tags!.carried.includes(asTag(entry)), entry).toBe(hides);
      expect(matchesNothing(project.workspace, [entry]), entry).toEqual(hides ? [] : [entry]);
    }
  });

  it("are of main, whatever version is shown", async () => {
    const ada = await place().as("ada");
    const { id } = await ok(ada.post("/api/drafts", { title: "Open it" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { tags: { Access: "Open" } }));
    expect(await roles(ada.at(`draft:${id}`))).toEqual(await roles(ada));
  });

  it("go only to who may manage people: not to a role without it, nor to one whose list keeps it back", async () => {
    const { as } = place();
    expect(GUEST.permissions).toContain("people.manage");
    for (const name of ["vera", "gina", "bob"]) expect(await roles(await as(name)), name).not.toHaveProperty("tags");
  });
});

describe("who can read what is in a block of a BMO preview", () => {
  const FILES: Record<string, string> = {
    "src/README.md": "# The API\n\nThe orders come in here.\n",
    "src/orders/order.py": "from common.masking import mask\n",
    "src/web/page.py": "def page():\n    return 'page'\n",
    "src/vault/keys.ts": "export const openVault = 1;\n",
    "src/vault/common/masking.py": "def mask(x):\n    return 'vault'\n",
    "a/common/masking.py": "def mask(x):\n    return x\n",
  };
  /** With code, and comments on both sides. Only gina has a list. */
  function withCode(): Place {
    const p = place([GUEST]);
    for (const [rel, text] of Object.entries(FILES)) {
      fs.mkdirSync(path.dirname(path.join(p.dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(p.dir, rel), text);
    }
    const comments = new CommentStore(commentsPath(p.dir));
    for (const id of ["orders", "keys"]) comments.add({ kind: "question", target: { type: "element", id }, text: `Who answers for ${id}?`, author: "ada" });
    return p;
  }

  /** The texts of the pack's blocks by name; the ones that stand in several data blocks (comments, help) are not in it. */
  const textsOf = (p: BmoPreview): Map<string, string> => new Map([...p.user.matchAll(/<<<DATA name="([^"]*)"([\s\S]*?)<<<END/g)].map((m) => [m[1]!, m[2]!]));
  const byBlock = (p: BmoPreview): Record<string, string | undefined> => Object.fromEntries(p.pack.blocks.map((b) => [b.name, b.seenBy]));
  /** Every word of the vault, and the numbers of the two decisions about it (0002 replaces one that all can read). */
  const HIDDEN = /\b000[25]\b|vault|The keys|--keys|keys--|"keys"|lib\/keys|src\/sign|Unlock|Lose the|big enough|st-hidden/i;
  /** What only the person has. */
  const OWN = ["question", "description"];

  const ASKED: [object, boolean?][] = [
    [{ task: "explain", element: "api", lens: "architect" }],
    [{ task: "explain", element: "shop", lens: "architect" }],
    [{ task: "explain", element: "web", lens: "architect" }],
    [{ task: "explain", element: "bank", lens: "architect" }],
    [{ task: "explain", relationship: "page--orders", lens: "architect" }],
    [{ task: "explain", diagram: "containers-shop", lens: "architect" }],
    [{ task: "explain", diagram: "flow-buy", lens: "architect" }],
    [{ task: "challenge", diagram: "containers-shop" }],
    [{ task: "draft-summary" }, true],
    [{ task: "decision-from-draft" }, true],
    [{ task: "ask", text: "What is the vault?", refs: ["api", "orders"], lens: "architect" }],
    [{ task: "ask", text: "What is this system for?" }],
    [{ task: "help", text: "How do I make a draft?" }],
    [{ task: "propose-key-code", element: "api" }],
    [{ task: "resolve-imports", element: "orders" }],
    [{ task: "antipattern-review", element: "shop", entries: ["list:loop"] }],
    [{ task: "antipattern-review", changes: true, entries: ["list:loop"] }, true],
    [{ task: "check-decisions", element: "shop" }],
    [{ task: "propose-ratings", element: "shop" }],
    [{ task: "describe-to-model", text: "A shop with a vault." }],
  ];

  it.each(ASKED)("%o: some when it tells of the vault, anyone when it does not", async (body, inDraft) => {
    const { as } = withCode();
    let ada = await as("ada");
    if (inDraft) {
      const { id } = await ok(ada.post("/api/drafts", { title: "Rework the vault" }));
      ada = ada.at(`draft:${id}`);
      await ok(ada.patch("/api/elements/vault", { description: "A bigger vault." }));
      await ok(ada.delete("/api/elements/keys"));
      await ok(ada.patch("/api/elements/payments", { description: "Takes money." }));
    }
    const p = (await ok(ada.post("/api/bmo/preview", body))) as BmoPreview;
    const texts = textsOf(p);
    for (const { name, seenBy } of p.pack.blocks) {
      if (["manifest", "lens", "help"].includes(name)) expect(seenBy, name).toBeUndefined();
      else if (OWN.includes(name)) expect(seenBy, name).toBe("you");
      else if (texts.has(name)) expect(seenBy, name).toBe(HIDDEN.test(texts.get(name)!) ? "some" : "anyone");
      else expect(["some", "anyone"], name).toContain(seenBy);
    }
  });

  /** The data blocks of a prompt, each as it is sent; several can have one name. */
  const blocksOf = (p: BmoPreview): Set<string> => new Set([...p.user.matchAll(/<<<DATA name="[^"]*"[\s\S]*?<<<END/g)].map((m) => m[0]));

  it.each(ASKED)("%o: for anyone only where gina gets the same block", async (body, inDraft) => {
    const { as } = withCode();
    let [ada, gina] = [await as("ada"), await as("gina")];
    if (inDraft) {
      const { id } = await ok(ada.post("/api/drafts", { title: "Rework it" }));
      ada = ada.at(`draft:${id}`);
      await ok(ada.patch("/api/elements/vault", { description: "A bigger one." }));
      await ok(ada.patch("/api/elements/orders", { description: "Takes orders." }));
      gina = gina.at(`draft:${(await stateOf(gina)).drafts[0].id}`);
    }
    const all = (await ok(ada.post("/api/bmo/preview", body))) as BmoPreview;
    const hers = await gina.post("/api/bmo/preview", body);
    const same = hers.status === 200 ? blocksOf(hers.json() as BmoPreview) : new Set<string>();
    for (const [name, text] of textsOf(all)) {
      const seenBy = all.pack.blocks.find((b) => b.name === name)?.seenBy;
      if (seenBy !== "some" && seenBy !== "anyone") continue;
      expect(seenBy, name).toBe([...same].some((b) => b.startsWith(`<<<DATA name="${name}"`) && b.includes(text)) ? "anyone" : "some");
    }
  });

  it("what belongs to a hidden part by its diagram, by a file or by a figure is for some, though its words name nothing", async () => {
    const { as, dir } = withCode();
    const ada = await as("ada");
    const at = async (body: object, c = ada) => byBlock(await ok(c.post("/api/bmo/preview", body)));
    await ok(ada.post("/api/diagrams/components-vault/stickies", { text: "Too many parts?", x: 5, y: 5 }));
    await ok(ada.post("/api/comments", { kind: "question", target: { type: "diagram", id: "components-vault" }, text: "Is this right?" }));
    expect(await at({ task: "explain", diagram: "components-vault", lens: "architect" })).toMatchObject({ stickies: "some", comments: "some", subject: "some" });
    // The bank is on that diagram and open to all; that the person looks at that diagram is not.
    expect(await at({ task: "ask", text: "What is it?", refs: ["bank"], diagram: "components-vault", lens: "architect" })).toMatchObject({ objects: "some", question: "you" });
    // A draft that touches the vault has no title for her.
    const { id } = await ok(ada.post("/api/drafts", { title: "Another provider" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/vault", { description: "Bigger." }));
    expect(await at({ task: "draft-summary" }, ada.at(`draft:${id}`))).toMatchObject({ draft: "some", changes: "some" });
    // What the import knows is for people who see the whole project, whatever it says.
    await ok(ada.delete("/api/elements/vault"));
    saveRoles(dir, [...presetRoles(), role("guest", "Nothing has this")], null);
    const told = await at({ task: "describe-to-model", text: "A shop." });
    expect(told).toMatchObject({ description: "you", model: "some" });
  });

  it("counts what main hides now, also when the server has not read main since, and an old commit is shown", async () => {
    const { as, dir } = withCode();
    const ada = await as("ada");
    const earlier = fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8");
    await ok(ada.patch("/api/elements/vault", { tags: { Access: "Open" } }));
    initRepo(dir);
    git(dir, "add", "-A", "--", "architecture");
    git(dir, "commit", "-q", "-m", "All of it");
    git(dir, "tag", "earlier");
    const then = async () => byBlock(await ok(ada.at("ref:earlier").post("/api/bmo/preview", { task: "explain", element: "vault", lens: "architect" }))).subject;
    expect(await then()).toBe("anyone");
    fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), earlier);
    expect(await then()).toBe("some");
  });

  it("a decision and a summary made from a draft that touches nothing hidden are for anyone, whatever list a role has", async () => {
    const { as } = withCode();
    const ada = await as("ada");
    const { id } = await ok(ada.post("/api/drafts", { title: "Rework the orders" }));
    const draft = ada.at(`draft:${id}`);
    await ok(draft.patch("/api/elements/orders", { description: "Takes orders." }));
    for (const task of ["decision-from-draft", "draft-summary"]) expect(byBlock(await ok(draft.post("/api/bmo/preview", { task }))), task).toMatchObject({ draft: "anyone", changes: "anyone" });
  });

  it("a comment counts by what it is about", async () => {
    const ada = await withCode().as("ada");
    const comments = async (body: object) => byBlock(await ok(ada.post("/api/bmo/preview", body))).comments;
    expect(await comments({ task: "explain", element: "orders", lens: "architect" })).toBe("anyone");
    expect(await comments({ task: "explain", element: "keys", lens: "architect" })).toBe("some");
  });

  it("a file that a part everybody sees holds too is for anyone", async () => {
    const { as } = withCode();
    const ada = await as("ada");
    const explain = { task: "explain", element: "web", lens: "architect" };
    const code = async (): Promise<string | undefined> => byBlock(await ok(ada.post("/api/bmo/preview", explain))).code;
    await ok(ada.patch("/api/elements/keys", { codePaths: ["src/web"] }));
    expect(await code()).toBe("anyone");
  });

  it("a person with a list is told only what is theirs alone", async () => {
    const p = (await ok((await withCode().as("gina")).post("/api/bmo/preview", { task: "ask", text: "What does an order need?", refs: ["api"], lens: "architect" }))) as BmoPreview;
    const own = p.pack.blocks.filter((b) => "seenBy" in b);
    expect(own.map((b) => [b.name, b.seenBy])).toEqual([["question", "you"]]);
    expect(p.pack.blocks.length).toBeGreaterThan(4);
  });

  it("nothing is said with sign-in off, and all of it is for anyone while no role has a list", async () => {
    const { dir, as } = withCode();
    const body = { task: "explain", element: "shop", lens: "architect" };
    saveRoles(dir, presetRoles(), null);
    const on = byBlock(await ok((await as("ada")).post("/api/bmo/preview", body)));
    expect(new Set(Object.values(on))).toEqual(new Set([undefined, "anyone"]));
    fs.rmSync(path.join(dir, ".dp", "users.json"));
    const off = (await ok(client(dir).post("/api/bmo/preview", body))) as BmoPreview;
    expect(off.pack.blocks.some((b) => "seenBy" in b)).toBe(false);
  });

  it("it is beside the prompt: the prompt, its hash and the rest of the preview are the same bytes", () => {
    const { project, dir } = withCode();
    project.reloadIfChanged();
    const code = new DiskCode(dir);
    const env: BmoEnv = { project, drafts: new Drafts(project, null), disk: code, view: { src: project, ref: "main", code } };
    const hers = envSeenBy(env, sightOf(project, SECRET));
    const asked: Selectors[] = [
      { task: "explain", element: "shop", lens: "architect" },
      { task: "ask", text: "What?", refs: ["api"], lens: "architect" },
    ];
    for (const sel of asked) {
      const preview = (others?: (ContextPack | null)[] | null): BmoPreview => previewOf(planTask(env, sel), defaultSettings(), { provider: "fake", model: null, host: null }, others);
      const [plain, all, part] = [preview(), preview([planTask(hers, sel).pack!]), preview(null)];
      const bare = (p: BmoPreview): string => JSON.stringify({ ...p, pack: { ...p.pack, blocks: p.pack.blocks.map(({ seenBy: _said, ...b }) => b) } });
      expect(JSON.stringify(plain)).not.toContain("seenBy");
      expect(Object.values(byBlock(all))).toContain("some");
      for (const p of [all, part]) expect(bare(p)).toBe(bare(plain));
    }
  });

  it("a file the person picked on their computer, and their earlier turns, are theirs alone", async () => {
    const { dir, as } = withCode();
    const notes = put(tmpDir(), "on-call.md", "Page the lead.\n");
    await ok((await as("ada")).post("/api/elements/api/attachments", { add: [{ local: notes }] }));
    const ada = await client(dir, { opener: stubOpener() }).from("127.0.0.1").as("ada");
    const asked = { task: "ask", text: "And now?", refs: ["api"], lens: "architect" };
    const blocks = async (more: object) => byBlock(await ok(ada.post("/api/bmo/preview", { ...asked, ...more })));
    expect((await blocks({}))["attached-files"], "only its name, which the model holds").toBe("anyone");
    expect((await blocks({ localFile: notes }))["attached-files"]).toBe("you");
    expect((await blocks({ history: [{ role: "you", text: "What?" }] }))["earlier-conversation"]).toBe("you");
  });

  it("the tasks that need the whole project stay refused to a person with a list", async () => {
    const r = await (await withCode().as("gina")).post("/api/bmo/preview", { task: "describe-to-model", text: "A shop." });
    expect([r.status, r.json().detail]).toEqual([403, NEEDS_WHOLE]);
  });
});
