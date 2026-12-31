/** A list of changes in one step (`POST /api/edits`, and `operations` of `POST /api/drafts`, Wave 36): what is answered, that a refused or failed one leaves everything byte for byte, the version it is asked for on, and the rules that an agent has beside a person's. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseBatch } from "../../src/core/batch.js";
import { DraftStale, editDraft, editMain } from "../../src/core/batchEdit.js";
import { AGENT_DRAFTS_MAX, Drafts, versionOf as versionNow } from "../../src/core/drafts.js";
import { DRAFT_ID_RE } from "../../src/core/draftFiles.js";
import { LOCK_FOLDER } from "../../src/core/modelLock.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { AGENT_DRAFTS_ONLY, AGENT_NOT_LISTED } from "../../src/server/agentAuth.js";
import { NEEDS_VERSION } from "../../src/server/routes/edits.js";
import { PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { change, element, failAt, filesOf, line, mainOf, newDraft, place, remove, ROLES, send, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir, type Client, type Res } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  };
});

const refusal = (r: Res): [number, string] => [r.status, r.json().detail as string];
const metaOf = (folder: string) => JSON.parse(fs.readFileSync(path.join(folder, "draft.json"), "utf-8")) as Record<string, unknown>;
const namesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const LEDGER: Ops = [element("container", "Ledger", "shop", { ref: "$ledger", description: "Keeps the books" }), line("payments", "$ledger", "Books payments in")];

describe("a list of changes in a draft", () => {
  it("is one undo step, and its answer says what was added, changed, removed, what went with it, the version and how the plan moved", async () => {
    const { dir, person, folder, copies } = place();
    const id = await newDraft(person);
    const [before, main, was] = [filesOf(folder(id)), mainOf(dir), await versionOf(person, id)];
    const r = await send(person, id, [...LEDGER, change("web", { technology: ["Go"] }), change("api", { description: "" }), remove("payments--bank")]);
    expect(r).toMatchObject({
      added: [
        { place: 1, ref: "$ledger", type: "element", id: "ledger" },
        { place: 2, type: "relationship", id: "payments--ledger" },
      ],
      changed: ["web"],
      removed: ["payments--bank"],
      unchanged: [{ place: 4, id: "api" }],
      // The ledger and the flow that is another one now; the web; the two lines.
      plan: { before: { build: 0, change: 0, connect: 0, disconnect: 0 }, after: { build: 2, change: 1, connect: 1, disconnect: 1 } },
    });
    expect(r.gone.lines.map((l) => l.line).join("\n")).toContain('"Buy"'); // the flow lost the step of that line
    expect(r.plan!.added.steps.map((s) => [s.kind, s.title])).toEqual(expect.arrayContaining([["change", expect.stringContaining("The web")]]));
    expect(r.version).not.toBe(was);
    expect(await versionOf(person, id)).toBe(r.version);

    await ok(person.at(`draft:${id}`).post("/api/undo"));
    expect(filesOf(folder(id))).toEqual(before);
    expect(await versionOf(person, id)).toBe(was);
    expect((await ok(person.at(`draft:${id}`).get("/api/state"))).canUndo).toBe(false); // it was one step
    expect([mainOf(dir), namesIn(copies(id))]).toEqual([main, []]); // a person's own list makes no copy
  });

  it("says what a second list does to the steps that the first one made", async () => {
    const { person } = place();
    const id = await newDraft(person);
    await send(person, id, LEDGER);
    const { plan } = await send(person, id, [remove("ledger")]);
    expect(plan).toMatchObject({ before: { build: 1, connect: 1 }, after: { build: 0, connect: 0 }, added: { steps: [], more: 0 } });
    expect(plan!.removed.steps).toHaveLength(2);
  });

  it("goes to the main model for a person who may change it, with no plan", async () => {
    const { dir, person } = place();
    const before = mainOf(dir);
    const r: any = await ok(person.post("/api/edits", { operations: LEDGER }));
    expect(r).toMatchObject({ changed: [], removed: [], version: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(r).not.toHaveProperty("plan");
    expect(refusal(await person.post("/api/edits", { operations: [remove("ledger")], version: "0123456789abcdef" }))).toEqual([
      409,
      "This changed since it was shown to you, so nothing was changed. Look at it again, then try again.",
    ]);
    await ok(person.post("/api/edits", { operations: [change("ledger", { owner: "Team" })], version: r.version }));
    for (let i = 0; i < 2; i++) await ok(person.post("/api/undo"));
    expect(mainOf(dir)).toEqual(before);
    expect((await person.at("ref:HEAD").post("/api/edits", { operations: LEDGER })).status).not.toBe(200);
  });

  it("that changes nothing makes no step, no copy and no mark", async () => {
    const { dir, agent, person, folder, copies } = place();
    const id = await newDraft(person);
    const before = filesOf(dir);
    const r = await send(agent(), id, [change("web", { name: "The web" }), change("vault", { tags: { Access: "Secret" } })]);
    expect(r).toMatchObject({
      added: [],
      changed: [],
      removed: [],
      unchanged: [
        { place: 1, id: "web" },
        { place: 2, id: "vault" },
      ],
      version: await versionOf(person, id),
    });
    expect([filesOf(dir), namesIn(copies(id)), metaOf(folder(id)).agent]).toEqual([before, [], undefined]);
  });

  it("takes nothing but the two fields, and a list that can be read", async () => {
    const { person } = place();
    const at = person.at(`draft:${await newDraft(person)}`);
    expect(refusal(await at.post("/api/edits", { operations: LEDGER, title: "x" }))).toEqual([422, 'The request body must be a JSON object with only "operations" and "version".']);
    for (const version of ["", 5, null, "x".repeat(65)])
      expect(refusal(await at.post("/api/edits", { operations: LEDGER, version }))).toEqual([422, '"version" must be the text of 1 to 64 characters that dP gave.']);
    expect(refusal(await at.post("/api/edits", {}))[0]).toBe(422);
    expect(refusal(await at.post("/api/edits", { operations: [{ op: "move", id: "web" }] }))[1]).toContain('"op" must be one of');
  });
});

describe("a list that is refused, or fails half way, leaves everything byte for byte", () => {
  /** The second change is fine by itself: what names something that is not there comes last. */
  const BAD: Ops = [...LEDGER, remove("web"), change("nowhere", { name: "x" })];

  it("in a draft", async () => {
    const { dir, agent, person } = place();
    const id = await newDraft(person);
    await send(agent(), id, [change("web", { description: "Nicer" })]);
    const before = filesOf(dir);
    const r = await agent()
      .at(`draft:${id}`)
      .post("/api/edits", { operations: BAD, version: await versionOf(person, id) });
    expect(refusal(r)).toEqual([422, expect.stringContaining("nowhere")]);
    expect(filesOf(dir)).toEqual(before);
  });

  it("in a new draft, which is not made then", async () => {
    const { dir, agent, person } = place();
    const before = filesOf(dir);
    for (const who of [agent(), person]) {
      expect(refusal(await who.post("/api/drafts", { title: "Payments", operations: BAD }))).toEqual([422, expect.stringContaining("nowhere")]);
      expect(refusal(await who.post("/api/drafts", { title: " ", operations: LEDGER }))[0]).toBe(422);
      expect(refusal(await who.post("/api/drafts", { title: "Payments", operations: [] }))[0]).toBe(422);
    }
    expect(filesOf(dir)).toEqual(before);
  });

  it.each(["a draft that is there", "a new draft"])(
    "when any write of it fails: %s",
    async (what) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const isNew = what === "a new draft";
      const start = async () => {
        const p = place();
        const [first, id] = [await newDraft(p.person, "First"), await newDraft(p.person, "Second")];
        await send(p.agent(), first, [change("web", { description: "Nicer" })]); // so that the folders are there, with a run of another draft
        if (!isNew) await send(p.agent(), id, [change("web", { description: "Nicer" })]);
        const [who, version] = [p.agent(), await versionOf(p.person, id)];
        const go = (): Promise<Res> => (isNew ? who.post("/api/drafts", { title: "Third", operations: LEDGER }) : who.at(`draft:${id}`).post("/api/edits", { operations: LEDGER, version }));
        return { ...p, id, go };
      };
      const whole = await start();
      const { calls } = failAt(whole.dir, 0);
      await ok(whole.go());
      vi.restoreAllMocks();
      expect(calls.length).toBeGreaterThan(8);
      let refused = 0;
      for (const [i, failed] of calls.entries()) {
        const p = await start();
        const before = filesOf(p.dir);
        vi.spyOn(console, "error").mockImplementation(() => {});
        failAt(p.dir, i + 1);
        const r = await p.go();
        vi.restoreAllMocks();
        if (r.status === 200) continue; // what cannot be tidied up stops nothing
        refused++;
        expect(filesOf(p.dir), `${failed}: ${r.text}`).toEqual(before);
        await ok(p.go()); // and nothing is in its way
      }
      expect(refused).toBeGreaterThan(5);
    },
    60_000,
  ); // a project for each write that can fail
});

describe("a new draft with a list of changes", () => {
  it("is made with them, as a change of the agent, and can be undone to a copy of main", async () => {
    const { dir, agent, person, folder, copies } = place();
    const main = mainOf(dir);
    const r: any = await ok(agent().post("/api/drafts", { title: "Payments", description: "Books", author: "somebody", operations: LEDGER }));
    expect(r).toMatchObject({
      id: "payments",
      added: [{ id: "ledger" }, { id: "payments--ledger" }],
      changed: [],
      gone: { lines: [] },
      plan: { before: { build: 0 }, after: { build: 1, connect: 1 } },
    });
    expect(await versionOf(agent(), r.id)).toBe(r.version);
    const draft = (await ok(person.get("/api/state"))).drafts[0];
    expect(draft).toMatchObject({ id: "payments", title: "Payments", description: "Books", agent: { by: "The every" } });
    expect(draft.author).not.toBe("somebody");
    expect(metaOf(folder(r.id)).agent).toEqual(draft.agent);
    expect([namesIn(copies(r.id)), mainOf(dir)]).toEqual([["1"], main]);
  });

  it("without a list has no copy, and the mark only when an agent made it", async () => {
    const { agent, person, folder, copies } = place();
    for (const [title, who, mark] of [
      ["One", agent(), { by: "The every", at: expect.any(String) }],
      ["Two", person, undefined],
    ] as const) {
      const r: any = await ok(who.post("/api/drafts", { title, description: "Books" }));
      expect(Object.keys(r)).toEqual(["id"]);
      expect([metaOf(folder(r.id)).agent, namesIn(copies(r.id))]).toEqual([mark, []]);
    }
  });
});

describe("a new draft is there whole, or not at all", () => {
  /** What another dp finds of the drafts after each call that changes something on the disk, each time that it is something else than before. */
  function whatOthersSee(dir: string): Record<string, string>[] {
    const drafts = path.join(dir, "architecture", "drafts");
    const seen: Record<string, string>[] = [];
    const look = (): void => {
      const shown = namesIn(drafts).filter((name) => DRAFT_ID_RE.test(name));
      const now = Object.fromEntries(Object.entries(filesOf(dir)).filter(([f]) => shown.some((id) => f.startsWith(path.join("architecture", "drafts", id)))));
      if (JSON.stringify(now) !== JSON.stringify(seen.at(-1))) seen.push(now);
    };
    look();
    for (const name of ["renameSync", "writeFileSync", "mkdirSync", "cpSync", "rmSync"] as const) {
      const real = fs[name] as (...args: unknown[]) => unknown;
      vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
        const out = real.apply(fs, args);
        look();
        return out;
      }) as never);
    }
    return seen;
  }

  it.each([
    ["an agent's with a list", true, { operations: LEDGER }],
    ["an agent's with a list that changes nothing", true, { operations: [change("api", { description: "" })] }],
    ["an agent's with nothing in it", true, {}],
    ["a person's with a list", false, { operations: LEDGER }],
    ["a person's with nothing in it", false, {}],
  ])("%s", async (_what, isAgents, more) => {
    const { dir, agent, person, folder } = place();
    const who = isAgents ? agent() : person;
    const seen = whatOthersSee(dir);
    await ok(who.post("/api/drafts", { title: "Payments", ...more }));
    vi.restoreAllMocks();
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual({});
    expect(seen[1]).toEqual(Object.fromEntries(Object.entries(filesOf(dir)).filter(([f]) => f.startsWith("architecture/drafts/payments"))));
    expect(namesIn(path.dirname(folder("payments")))).toEqual(["payments"]);
    expect(metaOf(folder("payments")).agent).toEqual(isAgents ? { by: "The every", at: expect.any(String) } : undefined);
  });

  it("a person's list in it is a step that can be undone and done again, down to a copy of main", async () => {
    const { person, folder } = place();
    const { id, version } = await ok(person.post("/api/drafts", { title: "Payments", operations: LEDGER }));
    const [draft, made] = [person.at(`draft:${id}`), filesOf(folder(id))];
    const model = (dir: string): string[] => ["workspace.json", "designperspectives.json"].map((f) => fs.readFileSync(path.join(folder(id), dir, f), "utf-8"));
    await ok(draft.post("/api/undo"));
    expect(model("")).toEqual(model("base"));
    expect((await ok(draft.get("/api/state"))).canUndo).toBe(false);
    await ok(draft.post("/api/redo"));
    expect([filesOf(folder(id)), await versionOf(person, id)]).toEqual([made, version]);
  });

  it("what a stopped process left of one goes with the next new draft, and nothing else does", async () => {
    const { dir, agent, person, folder } = place();
    await newDraft(person, "First");
    const [left, linked] = [".payments.0123456789ab.new", ".payments.0123456789ac.new"];
    fs.cpSync(folder("first"), folder(left), { recursive: true });
    const outside = tmpDir();
    fs.writeFileSync(path.join(outside, "kept.txt"), "mine");
    fs.symlinkSync(outside, folder(linked));
    fs.mkdirSync(folder(".payments.new"));
    expect((await ok(person.get("/api/state"))).drafts.map((d: { id: string }) => d.id)).toEqual(["first"]);
    await ok(agent().post("/api/drafts", { title: "Payments", operations: LEDGER }));
    expect(namesIn(path.join(dir, "architecture", "drafts"))).toEqual([linked, ".payments.new", "first", "payments"]);
    expect(namesIn(outside)).toEqual(["kept.txt"]);
  });
});

describe("the version that a list is for", () => {
  it("must be sent by an agent, and by nobody else", async () => {
    const { agent, person } = place();
    const id = await newDraft(person);
    expect(refusal(await agent().at(`draft:${id}`).post("/api/edits", { operations: LEDGER }))).toEqual([422, NEEDS_VERSION]);
    await ok(person.at(`draft:${id}`).post("/api/edits", { operations: LEDGER }));
  });

  it("is refused when the draft is another one by then, also one that another process changed", async () => {
    const { dir, agent, person, copies } = place();
    const [id, who] = [await newDraft(person), agent()];
    const version = await versionOf(who, id);
    const other = new Drafts(new Project(dir)); // as another process has it
    other.get(id).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Mine" }));
    const before = filesOf(dir);
    const r = await who.at(`draft:${id}`).post("/api/edits", { operations: LEDGER, version });
    expect([r.status, r.json()]).toEqual([409, { detail: "The draft changed since you read it, so nothing was changed. Read the draft again, then send what still fits.", stale: true }]);
    expect([filesOf(dir), namesIn(copies(id))]).toEqual([before, []]);
    // The one it reads now is good, and the change of the other process is still there.
    await send(who, id, LEDGER);
    const web = (await ok(person.at(`draft:${id}`).get("/api/state"))).elements.find((e: any) => e.id === "web");
    expect(web.description).toBe("Mine");
  });

  it("is looked at again in the lock, whatever this process knew of the draft before", async () => {
    const { dir, person } = place();
    const id = await newDraft(person);
    const [mine, other] = [new Drafts(new Project(dir)), new Drafts(new Project(dir))];
    const [version, mains] = [versionNow(mine.get(id)), versionNow(mine.main)];
    other.get(id).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Theirs" }));
    other.main.edit((ws, sc) => updateElement(ws, sc, "web", { description: "Theirs" }));
    const before = filesOf(dir);
    const ask = { operations: parseBatch(LEDGER), sight: null };
    expect(() => editDraft(mine, id, { ...ask, version, agent: "ann" })).toThrow(DraftStale);
    expect(() => editMain(mine.main, { ...ask, version: mains })).toThrow(DraftStale);
    expect(filesOf(dir)).toEqual(before);
    editDraft(mine, id, { ...ask, version: versionNow(other.get(id)), agent: "ann" });
  });

  it("is of what the draft says, not of where its boxes stand and how they look", async () => {
    const { person } = place();
    const id = await newDraft(person);
    const [version, at] = [await versionOf(person, id), person.at(`draft:${id}`)];
    await ok(at.put("/api/diagrams/containers-shop/positions?auto=true", { positions: { web: { x: 10, y: 20 } } }));
    await ok(at.put("/api/diagrams/containers-shop/positions", { positions: { web: { x: 30, y: 20 } } }));
    expect(await versionOf(person, id)).toBe(version);
    // Another draft that says the same has the same: it is no count of steps.
    expect(await versionOf(person, await newDraft(person, "Another"))).toBe(version);
    await ok(at.patch("/api/elements/web", { description: "Nicer" }));
    expect(await versionOf(person, id)).not.toBe(version);
  });
});

describe("who may send one", () => {
  const USERS = [
    { name: "ada", role: "architect" },
    { name: "wil", role: "writer" },
    { name: "lou", role: "looker" },
    { name: "gina", role: "guest" },
  ];

  it("goes by the role: nobody who only looks, a writer in their own drafts only, and never on main", async () => {
    const { dir, person } = place(undefined, USERS);
    const [ada, wil, lou] = [await person.as("ada"), await person.as("wil"), await person.as("lou")];
    const [mine, hers] = [await newDraft(wil, "Mine"), await newDraft(ada, "Hers")];
    const before = filesOf(dir);
    let n = 0;
    const tries = async (who: Client, id: string | null): Promise<number> =>
      (await (id === null ? who : who.at(`draft:${id}`)).post("/api/edits", { operations: [change("web", { notes: `Note ${n++}` })] })).status;
    expect([await tries(lou, mine), await tries(wil, hers), await tries(wil, null), (await lou.post("/api/drafts", { title: "x", operations: LEDGER })).status]).toEqual([403, 403, 403, 403]);
    expect(filesOf(dir)).toEqual(before);
    expect([await tries(wil, mine), await tries(ada, mine), await tries(ada, null)]).toEqual([200, 200, 200]);
  });

  it("an agent has the rights of the person it works for, whose name its mark has, and changes drafts only", async () => {
    const { dir, person, agent, folder } = place(undefined, USERS);
    const [ada, wil] = [await person.as("ada"), await person.as("wil")];
    const [mine, hers] = [await newDraft(wil, "Mine"), await newDraft(ada, "Hers")];
    const [his, looks] = [agent({ user: "wil" }), agent({ user: "lou" })];
    const version = await versionOf(his, hers);
    expect((await his.at(`draft:${hers}`).post("/api/edits", { operations: LEDGER, version })).status).toBe(403);
    expect((await looks.at(`draft:${hers}`).post("/api/edits", { operations: LEDGER, version })).status).toBe(403);
    const main = mainOf(dir);
    for (const who of [his, agent()]) expect(refusal(await who.post("/api/edits", { operations: LEDGER, version }))).toEqual([403, AGENT_DRAFTS_ONLY]);
    await send(his, mine, LEDGER);
    expect(metaOf(folder(mine))).toMatchObject({ author: "wil", agent: { by: "wil" } });
    const { id } = await ok(his.post("/api/drafts", { title: "New", operations: LEDGER }));
    expect(metaOf(folder(id))).toMatchObject({ author: "wil", agent: { by: "wil" } });
    expect(mainOf(dir)).toEqual(main);
    expect(refusal(await his.at(`draft:${mine}`).patch("/api/elements/web", { description: "x" }))).toEqual([403, AGENT_NOT_LISTED]);
  });

  it("somebody who does not see everything changes and is told only what they see", async () => {
    const { person, agent } = place(undefined, USERS);
    const [ada, gina] = [await person.as("ada"), await person.as("gina")];
    const id = await newDraft(ada);
    const secret = /vault|keys|Unlock|sign\.ts|hidden|cannot see/i;
    for (const who of [gina, agent({ user: "gina" })]) {
      const at = who.at(`draft:${id}`);
      const version = await versionOf(who, id);
      // A hidden part is as one that is not there.
      const told = async (name: string): Promise<string> => refusal(await at.post("/api/edits", { operations: [remove(name)], version }))[1].replaceAll(name, "it");
      expect(await told("vault")).toBe(await told("nowhere"));
      expect(await told("orders--vault")).toBe(await told("nowhere--here"));
      // What would take a hidden part away is refused, with one sentence for all of it: `payments` has a line to the keys.
      expect(refusal(await at.post("/api/edits", { operations: [remove("payments")], version }))).toEqual([422, PARTS_HIDDEN]);
      const r = await at.post("/api/edits", { operations: [remove("orders--payments"), change("web", { description: "Nicer" })], version });
      expect(r.status, r.text).toBe(200);
      expect(r.json()).toMatchObject({ removed: ["orders--payments"], changed: ["web"], plan: { added: { more: 0 } } });
      expect(r.text).not.toMatch(secret);
      await ok(ada.at(`draft:${id}`).post("/api/edits", { operations: [change("web", { description: "" }), line("orders", "payments", "orders to payments")] }));
    }
    // The version she has does not move with a hidden part, and nobody can tell from it that there is one.
    const [hers, all] = [await versionOf(gina, id), await versionOf(ada, id)];
    await ok(ada.at(`draft:${id}`).patch("/api/elements/keys", { description: "Changed" }));
    expect(await versionOf(ada, id)).not.toBe(all);
    const known = (await ok(gina.get("/api/state"))).drafts[0].id;
    expect(await versionOf(gina, known)).toBe(hers);
    // The draft has a step about a hidden part now: her answer has neither that nor the version of all of it.
    await ok(ada.at(`draft:${id}`).patch("/api/elements/keys", { technology: "Rust" }));
    const r = await gina.at(`draft:${known}`).post("/api/edits", { operations: [change("web", { technology: ["Go"] })], version: hers });
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toMatch(secret);
    const count = (steps: object): number => Object.values(steps).reduce((a: number, b: number) => a + b, 0);
    const { plan, version } = r.json();
    expect([count(plan.before), count(plan.after), plan.added.steps.length]).toEqual([0, 1, 1]);
    expect([version === (await versionOf(gina, known)), version === (await versionOf(ada, id))]).toEqual([true, false]);
  });
});

describe("what an agent may not do where a person may", () => {
  it("change a draft when no other process can be kept from changing it at the same time", async () => {
    const { dir, agent, person } = place();
    const id = await newDraft(person);
    fs.rmSync(path.join(dir, LOCK_FOLDER), { recursive: true });
    fs.symlinkSync(tmpDir(), path.join(dir, LOCK_FOLDER));
    const version = await versionOf(person, id);
    const before = filesOf(dir);
    const said = expect.stringMatching(/^dP cannot make sure that no other dP saves this project at the same time \(.+\), so nothing was changed\.$/);
    expect(refusal(await agent().at(`draft:${id}`).post("/api/edits", { operations: LEDGER, version }))).toEqual([422, said]);
    expect(refusal(await agent().post("/api/drafts", { title: "New", operations: LEDGER }))).toEqual([422, said]);
    expect(refusal(await agent().post("/api/drafts", { title: "New" }))).toEqual([422, said]);
    expect(filesOf(dir)).toEqual(before);
    await ok(person.at(`draft:${id}`).post("/api/edits", { operations: LEDGER, version }));
    await ok(person.post("/api/drafts", { title: "New", operations: LEDGER }));
  });

  it("take a tag off an element, or change it, that decides who sees it", async () => {
    // `safe` is in main with the tag, and its ID is what its name gives: added again, it is the same one.
    const { dir, agent, person } = place((ws, sc) => {
      const at = ws.model.softwareSystems[0]!;
      at.containers!.push({ id: "safe", name: "Safe", description: "", properties: {}, relationships: [], components: [] } as any);
      updateElement(ws, sc, "safe", { tags: { Access: "Secret" } });
    });
    const id = await newDraft(person);
    const who = agent();
    const refused = async (operations: Ops, name = "Safe"): Promise<void> => {
      const before = filesOf(dir);
      const r = await who.at(`draft:${id}`).post("/api/edits", { operations, version: await versionOf(who, id) });
      expect(refusal(r)).toEqual([
        422,
        `An agent does not take the tag "Access: Secret" off "${name}", or change it: only a person does that, in the app. It decides who can see that part. Leave that tag as it is, then send the list again.`,
      ]);
      expect(filesOf(dir)).toEqual(before);
    };
    await refused([change("safe", { tags: { Access: null } })]);
    await refused([change("safe", { tags: { Access: "Open" } })]);
    await refused([change("web", { description: "Nicer" }), change("vault", { tags: { Access: null } })], "The vault");
    await refused([remove("safe"), element("container", "Safe", "shop")]);
    // Also in two lists. The whole element may go: a person sees that when they apply the draft.
    await send(who, id, [remove("safe")]);
    await refused([element("container", "Safe", "shop")]);
    await send(who, id, [element("container", "Safe", "shop", { tags: { Access: "Secret" } }), change("api", { tags: { Access: "Secret" } }), change("web", { tags: { Access: "Open" } })]);
    await refused([change("api", { tags: { Access: "Open" } })], "The api"); // its own tag of a moment ago too
    await send(who, id, [change("web", { tags: { Access: null } })]); // no role's list names that one
    await send(person, id, [change("safe", { tags: { Access: null } })]);
  });

  it("the same, for one that does not see everything: not that it is about the tag", async () => {
    const roles = [...ROLES, { ...ROLES.at(-1)!, id: "other", name: "The other", cannotSee: ["Access: Open"] }];
    const { agent, person } = place(undefined, [], roles);
    const id = await newDraft(person);
    const guest = agent({ as: "guest" });
    const operations = [change("web", { description: "Nicer" }), change("api", { description: "Faster", tags: { Access: null } }), change("bank", { description: "Older" })];
    const r = await guest.at(`draft:${id}`).post("/api/edits", { operations, version: await versionOf(guest, id) });
    expect(refusal(r)).toEqual([422, 'Operation 2 (change "api") is not for an agent to do: only a person does that, in the app. Leave it out, then send the list again.']);
  });

  it("start a draft where the drafts are written through a link: nothing is made there first", async () => {
    const { dir, agent, person } = place();
    const outside = tmpDir();
    fs.symlinkSync(outside, path.join(dir, "architecture", "drafts"));
    const before = filesOf(dir);
    const writes = failAt(outside, 0);
    for (const more of [{}, { operations: LEDGER }]) {
      expect(refusal(await agent().post("/api/drafts", { title: "New", ...more }))).toEqual([
        422,
        "architecture/drafts is a link to a folder in another place, so no draft is made. Remove the link, make a real folder architecture/drafts and copy the drafts into it, then try again.",
      ]);
    }
    expect([writes.calls, filesOf(dir)]).toEqual([[], before]);
    // For people it is as it was before agents came: some keep their drafts in another place.
    await newDraft(person);
    expect(namesIn(outside)).toEqual(["payments"]);
  });

  it("start one draft after the other: at most as many as somebody can look through", async () => {
    const { dir, agent, person, folder } = place();
    const { id } = await ok(agent().post("/api/drafts", { title: "First", operations: LEDGER }));
    const meta = metaOf(folder(id));
    for (let n = 2; n < AGENT_DRAFTS_MAX; n++) {
      fs.cpSync(folder(id), folder(`more-${n}`), { recursive: true });
      fs.writeFileSync(path.join(folder(`more-${n}`), "draft.json"), JSON.stringify({ ...meta, title: `More ${n}` }));
    }
    await newDraft(person, "A person's"); // does not count
    await ok(agent().post("/api/drafts", { title: "Last" }));
    const before = filesOf(dir);
    for (const more of [{}, { operations: LEDGER }]) {
      expect(refusal(await agent().post("/api/drafts", { title: "One more", ...more }))).toEqual([
        422,
        "There are 50 open drafts or more that an agent made or changed, so an agent starts no other one: each holds the whole model. Ask the person to apply or discard some of them in the app, then try again.",
      ]);
    }
    expect(filesOf(dir)).toEqual(before);
    await newDraft(person, "Another of a person");
    await send(agent(), id, [change("web", { description: "Nicer" })]); // it goes on in those that are there
    await ok(person.delete("/api/drafts/more-2"));
    await ok(agent().post("/api/drafts", { title: "One more", operations: LEDGER }));
  });

  it("change a draft whose details cannot be read, or that is reached through a link", async () => {
    const { dir, agent, person, folder } = place();
    const [id, linked] = [await newDraft(person), await newDraft(person, "Linked")];
    const [version, who] = [await versionOf(person, id), agent()];
    const file = path.join(folder(id), "draft.json");
    fs.writeFileSync(file, "{ broken");
    const outside = path.join(tmpDir(), "decisions");
    fs.renameSync(path.join(folder(linked), "decisions"), outside);
    fs.symlinkSync(outside, path.join(folder(linked), "decisions"));
    const before = filesOf(dir);
    expect(refusal(await who.at(`draft:${id}`).post("/api/edits", { operations: LEDGER, version }))).toEqual([
      422,
      "The details of this draft (its draft.json) cannot be read, so dP cannot note there that an agent changed it. Nothing was changed. Fix or remove that file, then try again.",
    ]);
    expect(refusal(await who.at(`draft:${linked}`).post("/api/edits", { operations: LEDGER, version }))).toEqual([422, expect.stringContaining("the draft is not changed")]);
    expect(filesOf(dir)).toEqual(before);
  });

  it("change or put back a draft without its copy of main, and are told that this is missing", async () => {
    const { dir, agent, person, folder } = place();
    const id = await newDraft(person);
    await send(agent(), id, LEDGER);
    const { run, version } = await ok(person.get(`/api/drafts/${id}/agent-changes`));
    fs.renameSync(path.join(folder(id), "base"), path.join(tmpDir(), "base"));
    const before = filesOf(dir);
    const missing = "This draft has no copy of the main model as it was when the draft was started: the folder architecture/drafts/payments/base is missing, so ";
    expect(
      refusal(
        await agent()
          .at(`draft:${id}`)
          .post("/api/edits", { operations: [change("web", { description: "Nicer" })], version }),
      ),
    ).toEqual([422, `${missing}the draft is not changed. Put that folder back, or start a new draft.`]);
    expect(refusal(await person.post(`/api/drafts/${id}/put-back`, { run, version }))).toEqual([422, `${missing}the draft is not put back. Put that folder back, or start a new draft.`]);
    expect(filesOf(dir)).toEqual(before);
  });
});

describe("the mark of an agent's change", () => {
  it("is there for everybody who sees the draft, and stays through what people do to it", async () => {
    const { agent, person, folder } = place(undefined, [{ name: "ada", role: "architect" }]);
    const ada = await person.as("ada");
    const id = await newDraft(ada);
    await send(agent(), id, LEDGER);
    const { agent: mark } = metaOf(folder(id));
    expect(mark).toEqual({ at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), by: "ada" });
    await ok(ada.patch(`/api/drafts/${id}`, { title: "Better", branch: "feat/x" }));
    await ok(ada.at(`draft:${id}`).patch("/api/elements/web", { description: "Nicer" }));
    await ok(ada.post("/api/elements", { kind: "person", name: "New" })); // main moves on
    await ok(ada.post(`/api/drafts/${id}/rebase`));
    expect(metaOf(folder(id))).toMatchObject({ title: "Better", branch: "feat/x", agent: mark });
    expect((await ok(ada.get("/api/state"))).drafts[0].agent).toEqual(mark);
  });

  it("goes back with an undo, and comes again with a redo", async () => {
    const { dir, person, folder } = place();
    const id = await newDraft(person);
    // The app that made the change has its history, and an agent has no undo of its own (AGENT_ROUTES), so the core is asked.
    const drafts = new Drafts(new Project(dir));
    const go = (list: Ops) => editDraft(drafts, id, { operations: parseBatch(list), sight: null, agent: "ann" });
    go(LEDGER);
    const first = metaOf(folder(id)).agent;
    vi.spyOn(drafts, "now").mockReturnValue(Date.now() + 60_000);
    go([change("web", { description: "Nicer" })]);
    const second = metaOf(folder(id)).agent;
    expect(second).not.toEqual(first);
    const draft = drafts.get(id);
    const marks: unknown[] = [];
    for (const step of ["undo", "undo", "redo", "redo"] as const) {
      draft[step]();
      marks.push(metaOf(folder(id)).agent);
    }
    expect(marks).toEqual([first, undefined, first, second]);
  });
});
