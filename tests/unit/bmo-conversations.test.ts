/** Wave 33: stored BMO conversations are private to their owner, sealed on this computer, pruned and capped; account IDs; and no value sent "as it is" reaches a stored answer. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BmoError } from "../../src/assistant/backend.js";
import {
  answerToStore,
  CONVERSATION_KEY_FILE,
  ConversationStore,
  earlierTurns,
  fullProblem,
  importToStore,
  noRoomFor,
  ownerOf,
  publicConversation,
  removeConversationsOf,
  reserveTurn,
  textToStore,
  titleOf,
  type StoredConversation,
  type StoredTurn,
} from "../../src/assistant/conversations.js";
import { bmoHandoffDir, tagOf, writeBmoHandoff } from "../../src/assistant/handoffBackend.js";
import { promptHash } from "../../src/assistant/backend.js";
import { TASKS } from "../../src/assistant/tasks.js";
import { buildWithRedaction, redactItem, RedactionScope, type SentValues } from "../../src/assistant/redact.js";
import { addUser, changeUser, initUsers, parseUsers, readUsers, removeUser, setPassword, usersPath, writeUsers, type UserEntry } from "../../src/core/users.js";
import { BMO_ASK_LIMITS, BMO_CONVERSATION_LIMITS, type BmoCheckedCite, type BmoCitedAnswer, type ImportFile } from "../../src/shared/types.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { importFile, serviceObject } from "./importPartsFixture.js";
import { Client, client, demoDir, ok, ROLE_USERS, TEST_HASH, tmpDir, writeTestUsers } from "./helpers.js";

const MASK = "•••";
const NOTHING: SentValues = { values: [], complete: true };
const A = "a".repeat(64);
const B = "b".repeat(64);

let root: string;
let keys: string;
beforeEach(() => {
  root = tmpDir();
  keys = path.join(tmpDir(), "dp");
});

const folder = (owner: string, dir = root) => path.join(dir, ".dp", "bmo", "conversations", owner);
const fileOf = (owner: string, id: string, dir = root) => path.join(folder(owner, dir), `${id}.json`);
const mode = (f: string) => fs.statSync(f).mode & 0o777;
/** A clock that goes one second on with each reading. */
const clock = (from = Date.UTC(2026, 11, 22)) => {
  let t = from;
  return () => new Date((t += 1000));
};
const store = (owner = A, more: { keyDir?: string; readOnly?: boolean; now?: () => Date; projectRoot?: string } = {}) =>
  new ConversationStore({ projectRoot: root, owner, keyDir: keys, now: clock(), ...more });

const cite = (c: Partial<BmoCheckedCite> = {}): BmoCheckedCite => ({ kind: "model", ref: "api", ok: true, target: { to: "object", id: "api", name: "API", kind: "Container" }, ...c });
const answer = (text: string, more: Partial<BmoCitedAnswer> = {}): BmoCitedAnswer => ({
  template: "ask@1",
  shown: [{ index: 0, text, status: "cited", cites: [cite()], refersTo: ["API"] }],
  heldBack: [],
  unknowns: [],
  counts: { total: 1, cited: 1, partly: 0, general: 0, heldBack: 0 },
  ...more,
});
const ask = (n: number, question: string, a?: BmoCitedAnswer): StoredTurn => ({
  n,
  kind: "ask",
  state: a ? "answered" : "waiting",
  selectors: { task: "ask", text: question, refs: ["api"] },
  ...(a ? { answer: a, at: "2026-12-22T10:00:00.000Z", hash: "0".repeat(40), template: "ask@1", provider: "ollama", model: "gemma3:1b", version: "main", limits: null } : {}),
});
const NEW = (title = "How does sign-in work?", turns: StoredTurn[] = [ask(1, title, answer("The API signs people in."))]) => ({ task: "ask" as const, title, version: "main", turns });
const refusal = (fn: () => unknown): BmoError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BmoError);
    return e as BmoError;
  }
  throw new Error("not refused");
};

describe("the store", () => {
  it("keeps a conversation as it was given, in folders and files closed to other accounts and to git", () => {
    const s = store();
    expect(s.list()).toEqual({ conversations: [], skipped: 0 });
    expect(fs.existsSync(path.join(root, ".dp"))).toBe(false); // looking writes nothing
    const made = s.create(NEW());
    expect(made.id).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(s.get(made.id)).toEqual(made);
    expect(made.turns).toEqual(NEW().turns);
    expect(s.list()).toEqual({
      conversations: [{ id: made.id, title: "How does sign-in work?", task: "ask", version: "main", created: made.created, updated: made.updated, turns: 1, waiting: 0 }],
      skipped: 0,
    });
    expect(mode(fileOf(A, made.id))).toBe(0o600);
    for (const d of [folder(A), path.dirname(folder(A)), path.join(root, ".dp", "bmo"), path.join(root, ".dp"), keys]) expect(mode(d), d).toBe(0o700);
    expect(mode(path.join(keys, CONVERSATION_KEY_FILE))).toBe(0o600);
    expect(fs.readFileSync(path.join(path.dirname(folder(A)), ".gitignore"), "utf-8")).toBe("*\n");
    expect(s.problem()).toBeNull();
    expect(s.delete(made.id)).toBe(true);
    expect(s.delete(made.id)).toBe(false);
    expect(s.get(made.id)).toBeNull();
  });

  it("adds .dp/ to the project's .gitignore, but never on a read-only server", () => {
    fs.writeFileSync(path.join(root, ".gitignore"), "dist/\n");
    store(A, { readOnly: true }).create(NEW());
    expect(fs.readFileSync(path.join(root, ".gitignore"), "utf-8")).toBe("dist/\n");
    store(B).create(NEW());
    expect(fs.readFileSync(path.join(root, ".gitignore"), "utf-8")).toBe("dist/\n.dp/\n");
  });

  it("gives an owner only their own, and takes no ID that is not one before it builds a path", () => {
    const mine = store(A).create(NEW());
    expect(store(B).get(mine.id)).toBeNull();
    expect(store(B).list()).toEqual({ conversations: [], skipped: 0 });
    expect(store(B).update(mine.id, (c) => c)).toBeNull();
    expect(store(B).delete(mine.id)).toBe(false);
    for (const id of [`../${A}/${mine.id}`, `${mine.id}.json`, "", "A", "x".repeat(41)]) expect(store(A).get(id), id).toBeNull();
    expect(() => store("../x")).toThrow();
    expect(store(A).get(mine.id)).toEqual(mine);
  });

  it("keeps chats when the project folder is renamed, and shows none without this computer's key", () => {
    const made = store().create(NEW());
    const moved = path.join(tmpDir(), "renamed");
    fs.cpSync(root, moved, { recursive: true });
    expect(store(A, { projectRoot: moved }).get(made.id)).toEqual(made);
    const elsewhere = store(A, { projectRoot: moved, keyDir: path.join(tmpDir(), "dp") });
    expect(elsewhere.list()).toEqual({ conversations: [], skipped: 1 });
    elsewhere.create(NEW()); // with a key of its own the old file is still not dp's here
    expect(elsewhere.list()).toMatchObject({ skipped: 1 });
    expect(elsewhere.get(made.id)).toBeNull();
  });

  it("skips and counts files that are forged, another owner's, linked, too large or of another shape, and never touches them", () => {
    const s = store(A);
    const good = s.create(NEW());
    const theirs = store(B).create(NEW("Their question"));
    const text = fs.readFileSync(fileOf(A, good.id), "utf-8");
    const put = (id: string, data: string) => fs.writeFileSync(fileOf(A, id), data);
    put("forged", text.replace("signs people in", "lets anyone in"));
    put("other-id", text); // the seal covers the ID
    fs.copyFileSync(fileOf(B, theirs.id), fileOf(A, theirs.id));
    fs.symlinkSync(fileOf(A, good.id), fileOf(A, "linked"));
    put("large", text + " ".repeat(BMO_CONVERSATION_LIMITS.bytes));
    put("shape", '{"seal":"x"}');
    put("proto", '{"__proto__":{"seal":"x"},"constructor":{"prototype":{"polluted":true}}}');
    fs.mkdirSync(fileOf(A, "folder"));
    fs.writeFileSync(path.join(folder(A), "notes.txt"), "hello");
    const names = fs.readdirSync(folder(A)).sort();
    const bytes = () =>
      names.map((n) => {
        const f = path.join(folder(A), n);
        return fs.lstatSync(f).isFile() ? fs.readFileSync(f, "latin1") : "-";
      });
    const before = bytes();
    expect(s.list()).toMatchObject({ conversations: [{ id: good.id }], skipped: 9 });
    for (const id of ["forged", "other-id", theirs.id, "linked", "large", "shape", "proto", "folder"]) {
      expect(s.get(id), id).toBeNull();
      expect(
        s.update(id, (c) => c),
        id,
      ).toBeNull();
      expect(s.delete(id), id).toBe(false);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(fs.readdirSync(folder(A)).sort()).toEqual(names);
    expect(bytes()).toEqual(before);
  });

  it("keeps the newest 50 of each owner; files it skips stay", () => {
    const now = clock();
    const s = store(A, { now });
    store(B).create(NEW("Theirs"));
    const ids = Array.from({ length: BMO_CONVERSATION_LIMITS.kept }, (_, i) => s.create(NEW(`Question ${i + 1}`)).id);
    fs.writeFileSync(fileOf(A, "forged"), "{}");
    s.update(ids[0]!, (c) => ({ ...c, version: "draft:x" })); // the oldest is now the newest
    const last = s.create(NEW("One more")).id;
    const left = s.list();
    expect(left.conversations.map((c) => c.id)).toEqual([last, ids[0], ...ids.slice(2).reverse()]);
    expect(left.skipped).toBe(1);
    expect(s.get(ids[1]!)).toBeNull();
    expect(store(B).list().conversations).toHaveLength(1);
    // A clock that was set back: the new one is not the one that goes.
    const early = store(A, { now: () => new Date(Date.UTC(2020, 0, 1)) }).create(NEW("From the past")).id;
    expect(s.get(early)).not.toBeNull();
    expect(s.list().conversations).toHaveLength(BMO_CONVERSATION_LIMITS.kept);
  });

  it("changes a conversation in place, and never makes a deleted one again", () => {
    const s = store();
    const made = s.create(NEW());
    const next = s.update(made.id, (c) => ({ ...c, id: "mine", created: "never", turns: [...c.turns, ask(2, "And sign-out?")] }))!;
    expect([next.id, next.created, next.turns.length]).toEqual([made.id, made.created, 2]);
    expect(next.updated > made.updated).toBe(true);
    expect(s.get(made.id)).toEqual(next);
    s.delete(made.id);
    expect(s.update(made.id, (c) => c)).toBeNull();
    expect(fs.existsSync(fileOf(A, made.id))).toBe(false);
  });

  it("refuses more turns or bytes than one conversation may have, and leaves the file as it was", () => {
    const s = store();
    const made = s.create(NEW());
    const many = refusal(() => s.update(made.id, (c) => ({ ...c, turns: Array.from({ length: BMO_CONVERSATION_LIMITS.turns + 1 }, (_, i) => ask(i + 1, "Q")) })));
    expect(many.kind).toBe("refused");
    expect(many.message).toContain("Start a new conversation");
    const long = Array.from({ length: 12 }, (_, i) => ask(i + 1, "Q", answer("word ".repeat(38_000))));
    expect(refusal(() => s.update(made.id, (c) => ({ ...c, turns: long }))).message).toContain("Start a new conversation");
    expect(s.get(made.id)).toEqual(made);
  });

  it("writes nothing it would not read back: a cite with its quote, a turn answered without an answer", () => {
    const s = store();
    expect(refusal(() => s.create(NEW("Q", [ask(1, "Q", answer("x", { shown: [{ index: 0, text: "x", status: "cited", cites: [cite({ quote: "secret text" })], refersTo: [] }] }))]))).kind).toBe(
      "refused",
    );
    expect(refusal(() => s.create(NEW("Q", [{ ...ask(1, "Q"), state: "answered" }]))).kind).toBe("refused");
    expect(s.list()).toEqual({ conversations: [], skipped: 0 });
  });

  it("drops what is never stored from the selectors, and masks the question and the title", () => {
    const s = store();
    const turn = ask(1, "Why does API_KEY=hunter2-value fail?");
    turn.selectors = { ...turn.selectors, localFile: "/Users/me/x.txt", sendAsIs: "all", history: [{ role: "you", text: "before" }], conversation: "c-1" };
    const made = s.create(NEW("Why does API_KEY=hunter2-value fail?", [turn]));
    expect(made.turns[0]!.selectors).toEqual({ task: "ask", text: `Why does API_KEY=${MASK} fail?`, refs: ["api"] });
    expect(made.title).toBe(`Why does API_KEY=${MASK} fail?`);
    expect(fs.readFileSync(fileOf(A, made.id), "utf-8")).not.toMatch(/hunter2|x\.txt|sendAsIs|before/);
    // Masking again changes nothing, so a preview's hash holds after another write.
    expect(s.update(made.id, (c) => c)!.turns).toEqual(made.turns);
  });

  it("keeps a part's selector for the server, checked again on every read, and never shows it", () => {
    const s = store();
    const turn = ask(1, "Compare them");
    turn.selectors = { ...turn.selectors, refs: ["api", "db"], include: ["file:src/a.ts"], part: { by: "refs", ids: ["api"], others: ["db"], index: 1, of: 2 } };
    const made = s.create(NEW("Compare them", [{ ...turn, kind: "part", split: { group: 1, index: 1, of: 2 }, estTokens: 900 }]));
    expect(s.get(made.id)!.turns[0]!.selectors).toEqual(turn.selectors);
    expect(publicConversation(made).turns).toEqual([
      { n: 1, kind: "part", state: "waiting", question: "Compare them", split: { group: 1, index: 1, of: 2 }, refs: ["api", "db"], include: ["file:src/a.ts"], estTokens: 900 },
    ]);
    const bad = { ...turn, selectors: { ...turn.selectors, part: { by: "refs", ids: ["api"], others: [], index: 1, of: 2, extra: 1 } } } as unknown as StoredTurn;
    expect(refusal(() => s.create(NEW("Q", [bad]))).kind).toBe("refused");
  });

  it("says in words why nothing is stored when the key or a folder cannot be used, and throws only where something was to be written", () => {
    const key = path.join(keys, CONVERSATION_KEY_FILE);
    const cases: [string, () => void][] = [
      ["read or written by other accounts", () => fs.chmodSync(key, 0o644)],
      [
        "damaged",
        () => {
          fs.chmodSync(key, 0o600);
          fs.writeFileSync(key, "short\n");
        },
      ],
      [
        "not a plain file",
        () => {
          fs.rmSync(key);
          fs.symlinkSync(path.join(root, "elsewhere"), key);
        },
      ],
    ];
    const made = store().create(NEW());
    for (const [words, spoil] of cases) {
      spoil();
      const s = store();
      expect(s.problem()).toContain(words);
      expect(s.problem()).not.toContain(keys); // a browser on another computer may show it
      expect(s.list()).toEqual({ conversations: [], skipped: 0 });
      expect(s.get(made.id)).toBeNull();
      expect(s.update(made.id, (c) => c)).toBeNull();
      expect(refusal(() => s.create(NEW())).message).toBe(s.problem());
    }
    expect(fs.existsSync(path.join(root, "elsewhere"))).toBe(false); // never written through
  });

  it("never goes through a linked folder", () => {
    for (const at of [[".dp"], [".dp", "bmo"], [".dp", "bmo", "conversations"], [".dp", "bmo", "conversations", A]]) {
      root = tmpDir();
      const outside = tmpDir();
      fs.mkdirSync(path.join(root, ...at.slice(0, -1)), { recursive: true });
      fs.symlinkSync(outside, path.join(root, ...at));
      const s = store();
      expect(s.problem()).toContain("must be a plain folder");
      expect(refusal(() => s.create(NEW())).kind).toBe("refused");
      expect(refusal(() => removeConversationsOf(root, A)).message).toContain("not deleted");
      expect(fs.readdirSync(outside)).toEqual([]);
    }
  });
});

describe("whose conversations", () => {
  const user = (name: string, id?: string): UserEntry => ({ name, role: "engineer", password: "x", ...(id ? { id } : {}) });

  it("local only with sign-in off; nobody signed in has none; else a hash of the ID, or of the file and the name", () => {
    const usersFile = path.join(root, "users.json");
    expect(ownerOf({ loginRequired: false, user: null, usersFile })).toBe("local");
    expect(ownerOf({ loginRequired: true, user: null, usersFile })).toBeNull();
    const ann = ownerOf({ loginRequired: true, user: user("Ann", "1".repeat(32)), usersFile })!;
    expect(ann).toMatch(/^[0-9a-f]{64}$/);
    expect(ownerOf({ loginRequired: true, user: user("renamed", "1".repeat(32)), usersFile: "/other" })).toBe(ann);
    const old = ownerOf({ loginRequired: true, user: user("Ann"), usersFile })!;
    expect(old).not.toBe(ann);
    expect(ownerOf({ loginRequired: true, user: user("ann"), usersFile })).toBe(old);
    expect(ownerOf({ loginRequired: true, user: user("ann"), usersFile: path.join(root, "users2.json") })).not.toBe(old);
  });

  it("an account added after a removal under the same name is another owner; password, role and permissions keep the ID", () => {
    const file = usersPath(root);
    initUsers(file, TEST_HASH);
    addUser(file, "ann", "engineer", null, TEST_HASH);
    const ids = readUsers(file)!.map((u) => u.id);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    const annNow = () => readUsers(file)!.find((u) => u.name === "ann")!;
    const first = annNow();
    setPassword(file, "ann", null, TEST_HASH);
    changeUser(file, "ann", { role: "viewer", hub: ["credentials"] });
    expect(annNow()).toMatchObject({ id: first.id, role: "viewer", hub: ["credentials"] });
    removeUser(file, "ann");
    addUser(file, "ann", "engineer", null, TEST_HASH);
    const own = (u: UserEntry) => ownerOf({ loginRequired: true, user: u, usersFile: file });
    expect(own(annNow())).not.toBe(own(first));
  });

  it("an account without an ID gets none on a later write; an ID that is malformed or used twice is refused", () => {
    const file = writeTestUsers(root);
    const before = fs.readFileSync(file, "utf-8");
    writeUsers(file, readUsers(file)!);
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    addUser(file, "ann", "engineer", null, TEST_HASH);
    expect(readUsers(file)!.map((u) => !!u.id)).toEqual([false, false, false, true]);
    const doc = JSON.parse(fs.readFileSync(file, "utf-8"));
    doc.users[0].id = "nope";
    expect(() => parseUsers(JSON.stringify(doc))).toThrow(/"architect" has an "id"/);
    doc.users[0].id = doc.users[3].id;
    expect(() => parseUsers(JSON.stringify(doc))).toThrow(/of another user/);
  });
});

/** Write a prompt with what `owner` typed into BMO's hand-off folder of `dir`, as a turn of `conversation` (none: a first question). Gives whether its files are there. */
function waits(dir: string, owner: string, conversation?: string): () => boolean {
  const built: any = { template: "ask@1", system: "Answer.", user: `Typed by ${owner} in ${conversation ?? "a new one"}` };
  writeBmoHandoff(dir, TASKS.ask, built, { tag: tagOf(promptHash(built.system, built.user), owner), ...(conversation ? { conversation } : {}) });
  return () => fs.existsSync(path.join(bmoHandoffDir(dir), "prompt.md")) && fs.readFileSync(path.join(bmoHandoffDir(dir), "prompt.md"), "utf-8").includes(built.user);
}

describe("a prompt that waits for the person's own agent", () => {
  it("goes with a conversation that is pruned, and not with one that stays or that dp cannot read", () => {
    const s = store();
    const first = s.create(NEW("The first"));
    const there = waits(root, A, first.id);
    for (let i = 2; i <= BMO_CONVERSATION_LIMITS.kept; i++) s.create(NEW(`Number ${i}`));
    expect(there()).toBe(true);
    s.create(NEW("One too many"));
    expect(s.get(first.id)).toBeNull();
    expect(there()).toBe(false);

    // A file with another seal is skipped, and stays with its prompt.
    const [kept, other] = [s.list().conversations[0]!, s.list().conversations[1]!];
    const file = fileOf(A, kept.id);
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("Number", "Changed").replace("One too many", "Changed"));
    expect(s.get(kept.id)).toBeNull();
    const skipped = waits(root, A, kept.id);
    s.delete(other.id);
    expect([fs.existsSync(file), skipped()]).toEqual([true, true]);
  });

  it("goes with the next conversation that goes when a read-only server left it, and another person's never does", () => {
    const [s, still] = [store(), store(A, { readOnly: true })];
    const [one, two] = [s.create(NEW("One")), s.create(NEW("Two"))];
    const there = waits(root, A, one.id);
    expect(still.delete(one.id)).toBe(true);
    expect(there()).toBe(true);
    s.delete(two.id);
    expect(there()).toBe(false);
    const theirs = waits(root, B, "gone");
    s.delete(s.create(NEW("Three")).id);
    expect(theirs()).toBe(true);
    // Nor does the person's own first question, which is stored with its answer.
    const question = waits(root, A);
    s.delete(s.create(NEW("Four")).id);
    expect(question()).toBe(true);
  });
});

describe("removing a person", () => {
  /** A conversation of the signed-in `name` in `project`, stored with the key folder the server uses (XDG_CONFIG_HOME). */
  const chatOf = (project: string, usersFile: string, name: string) => {
    const user = readUsers(usersFile)!.find((u) => u.name === name)!;
    const owner = ownerOf({ loginRequired: true, user, usersFile })!;
    new ConversationStore({ projectRoot: project, owner, keyDir: keys }).create(NEW());
    return folder(owner, project);
  };

  it("deletes their conversations in every project of the hub, also when one cannot be deleted; no answer shows an ID", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const file = writeTestUsers(dir, ROLE_USERS);
    addUser(file, "sam", "engineer", "sam-password", TEST_HASH);
    const id = readUsers(file)!.find((u) => u.name === "sam")!.id!;
    const projects = (JSON.parse(fs.readFileSync(path.join(dir, "hub.json"), "utf-8")).projects as { path: string }[]).map((p) => path.join(dir, p.path));
    const theirs = projects.map((p) => chatOf(p, file, "sam"));
    const other = chatOf(projects[0]!, file, "viewer");
    // In one project the way there is a link: the account goes all the same.
    const outside = path.join(tmpDir(), "bmo");
    fs.renameSync(path.join(projects[1]!, ".dp", "bmo"), outside);
    fs.symlinkSync(outside, path.join(projects[1]!, ".dp", "bmo"));
    const arch = await new Client("", {}, createHubApp(dir).app).as("architect");
    expect((await arch.get("/api/people")).text).not.toContain(id);
    await ok(arch.delete("/api/people/sam"));
    expect(readUsers(file)!.some((u) => u.name === "sam")).toBe(false);
    expect(fs.existsSync(theirs[0]!)).toBe(false);
    expect(fs.existsSync(path.join(outside, "conversations", path.basename(theirs[1]!)))).toBe(true);
    expect(fs.existsSync(other)).toBe(true);
  });

  it("does so in a single project and with dp users remove, which says what it could not delete", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const file = usersPath(dir);
    const viewer = chatOf(dir, file, "viewer");
    const engineer = chatOf(dir, file, "engineer");
    await ok((await c.as("architect")).delete("/api/people/viewer"));
    expect([fs.existsSync(viewer), fs.existsSync(engineer)]).toEqual([false, true]);
    const outside = path.join(tmpDir(), "bmo");
    fs.renameSync(path.join(dir, ".dp", "bmo"), outside);
    fs.symlinkSync(outside, path.join(dir, ".dp", "bmo"));
    const r = spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "users", "remove", "engineer", dir], { encoding: "utf-8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Removed engineer (engineer).");
    expect(r.stderr).toContain("The BMO conversations of engineer");
    expect(r.stderr).toContain("could not be deleted: .dp/bmo must be a plain folder");
  });

  it("takes the prompt that waits for their agent out of each project's hand-off folder, whatever is left of their conversations", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const file = writeTestUsers(dir, ROLE_USERS);
    addUser(file, "sam", "engineer", "sam-password", TEST_HASH);
    const owner = (name: string) => ownerOf({ loginRequired: true, user: readUsers(file)!.find((u) => u.name === name)!, usersFile: file })!;
    const own = tmpDir();
    const extra = (id: string) => {
      const p = path.join(dir, id);
      fs.cpSync(path.join(dir, "payments"), p, { recursive: true });
      const hub = JSON.parse(fs.readFileSync(path.join(dir, "hub.json"), "utf-8"));
      hub.projects.push({ id, name: id, path: id });
      fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify(hub));
      return p;
    };
    // Their folder is there; it is gone; it cannot be reached; it holds only a first question; the prompt is somebody else's; the way is a link.
    const [there, gone, linked, question, others, outside, unlisted] = ["there", "gone", "linked", "question", "others", "outside", "unlisted"].map(extra) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    chatOf(there, file, "sam");
    const waiting = [waits(there, owner("sam"), "talk-1"), waits(gone, owner("sam"), "talk-2"), waits(linked, owner("sam"), "talk-3"), waits(question, owner("sam"))];
    chatOf(linked, file, "sam");
    fs.renameSync(path.join(linked, ".dp"), path.join(own, "dp"));
    fs.symlinkSync(path.join(own, "dp"), path.join(linked, ".dp"));
    chatOf(others, file, "sam");
    const theirs = waits(others, owner("engineer"), "talk-4");
    const behind = waits(outside, owner("sam"), "talk-5");
    fs.renameSync(bmoHandoffDir(outside), path.join(own, "bmo"));
    fs.symlinkSync(path.join(own, "bmo"), bmoHandoffDir(outside));
    const left = waits(unlisted, owner("sam"), "talk-6");
    const hub = JSON.parse(fs.readFileSync(path.join(dir, "hub.json"), "utf-8"));
    fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ ...hub, projects: hub.projects.filter((p: { id: string }) => p.id !== "unlisted") }));
    const name = owner("sam");

    const said: string[] = [];
    const log = vi.spyOn(console, "error").mockImplementation((m: string) => void said.push(m));
    try {
      await ok((await new Client("", {}, createHubApp(dir).app).as("architect")).delete("/api/people/sam"));
    } finally {
      log.mockRestore();
    }
    expect(waiting.map((w) => w())).toEqual([false, false, false, false]);
    expect([theirs(), behind(), left()]).toEqual([true, true, true]);
    const text = said.join("\n");
    expect(text).toContain('The BMO conversations of sam in "linked" could not be deleted: .dp must be a plain folder');
    expect(text).toContain('A prompt of sam in "outside", written for their own agent, could not be looked for or deleted: architecture/import/handoff/bmo must be a plain folder');
    expect(text).toContain(
      `dp looked in the projects that the hub lists now. A project that was taken off the list with its files kept can still hold BMO conversations of sam, in .dp/bmo/conversations/${name}/`,
    );
    expect(text.split("\n").filter((l) => /could not be/.test(l))).toHaveLength(2);
  });

  it("does so with dp users remove, for an account made before IDs too, and says in a hub which projects it did not look at", () => {
    const remove = (...args: string[]) => spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "users", "remove", ...args], { encoding: "utf-8" });
    const dir = tmpDir();
    copyDemoHub(dir);
    const file = writeTestUsers(dir, ROLE_USERS);
    const viewer = readUsers(file)!.find((u) => u.name === "viewer")!;
    expect(viewer.id).toBeUndefined();
    const project = path.join(dir, "payments");
    const there = waits(project, ownerOf({ loginRequired: true, user: viewer, usersFile: file })!, "talk-1");
    const r = remove("viewer", dir);
    expect(r.status, r.stderr).toBe(0);
    expect(there()).toBe(false);
    expect(r.stdout).toContain("A project that was taken off the list with its files kept can still hold BMO conversations of viewer");
    expect(r.stderr).toBe("");

    const alone = demoDir();
    const users = writeTestUsers(alone, ROLE_USERS);
    const own = waits(alone, ownerOf({ loginRequired: true, user: readUsers(users)!.find((u) => u.name === "viewer")!, usersFile: users })!, "talk-1");
    const one = remove("viewer", alone);
    expect(one.stdout).toBe("Removed viewer (viewer).\n");
    expect(own()).toBe(false);
  });
});

describe("one sender per turn", () => {
  it("refuses a second reservation of the same turn until it is released, and a late second release frees nothing", () => {
    const release = reserveTurn(root, A, "c1", 2);
    const again = refusal(() => reserveTurn(root, A, "c1", 2));
    expect(again.kind).toBe("busy");
    expect(again.message).toContain("another tab or window");
    for (const free of [reserveTurn(root, B, "c1", 2), reserveTurn(root, A, "c2", 2), reserveTurn(root, A, "c1", 3), reserveTurn(root, A, "c1", "next")]) free();
    release();
    const second = reserveTurn(root, A, "c1", 2);
    release();
    expect(refusal(() => reserveTurn(root, A, "c1", 2)).kind).toBe("busy");
    second();
  });
});

describe("a value sent as it is", () => {
  /** What a run's redaction knows after it built a prompt with `text` as the note `note:x`, and what the prompt held. */
  const run = (text: string, sendAsIs: "all" | { file: string; line: number; key?: string }[]): { sent: SentValues; prompt: string } => {
    const scope = new RedactionScope({ sendAsIs });
    const prompt = buildWithRedaction(scope, () => redactItem({ key: "note:x", kind: "note" }, text)).text;
    return { sent: scope.sentValues(), prompt };
  };
  const line1 = (key: string) => [{ file: "note:x", line: 1, key }];

  it("a plain word is taken out of the answer wherever it stands, and is not in the file", () => {
    const { sent, prompt } = run("password = hunter2", line1("password"));
    expect(prompt).toBe("password = hunter2");
    expect(sent).toEqual({ values: ["hunter2"], complete: true });
    const said = "the password is hunter2";
    const inner = cite({ ref: said, problem: said, quote: said });
    const nested = cite({
      kind: "answer",
      ref: "1.1",
      quote: said,
      target: { to: "answer", part: 1, statement: 1, text: said, cites: [inner, cite({ target: { to: "decision", id: "0001", title: said } })] },
    });
    const statement = { index: 0, text: `${said} (or Hunter2, or \`hunter2\`)`, status: "cited" as const, cites: [inner, nested], refersTo: ["hunter2"] };
    const kept = answerToStore(answer("", { shown: [statement], heldBack: [{ ...statement, index: 1, status: "bad-cite" }], unknowns: [`Is ${said}?`] }), sent)!;
    expect(JSON.stringify(kept)).not.toMatch(/hunter2|quote/i);
    expect(kept.shown[0]!.text).toBe(`the password is ${MASK} (or ${MASK}, or \`${MASK}\`)`);
    const s = store();
    const made = s.create(NEW("Q", [ask(1, textToStore("why hunter2?", sent), kept)]));
    expect(s.get(made.id)!.turns[0]!.answer).toEqual(kept);
    expect(fs.readFileSync(fileOf(A, made.id), "utf-8")).not.toMatch(/hunter2/i);
  });

  it('"all" is not stored, nor a run whose values dp cannot tell from the text around them', () => {
    const secret = answer("the password is hunter2");
    expect(answerToStore(secret, run("password = hunter2", "all").sent)).toBeNull();
    for (const text of ["password = hunter2 # the old one was hunter1", 'password = read("hunter2")', "password = correct horse battery", "password = 'host=db;key=hunter2'", "password = abc"]) {
      const { sent, prompt } = run(text, line1("password"));
      expect(prompt, text).toBe(text);
      expect(sent.complete, text).toBe(false);
      expect(answerToStore(secret, sent), text).toBeNull();
    }
    // A choice whose prompt was not built yet knows nothing; without a choice there is nothing to know.
    expect(new RedactionScope({ sendAsIs: line1("password") }).sentValues().complete).toBe(false);
    expect(new RedactionScope({ notSecret: [{ pattern: "pass*" }] }).sentValues()).toEqual(NOTHING);
  });

  it("the forms an answer can give a value in: without quotes, decoded, with Markdown's backslashes", () => {
    const stored = (text: string, item: { line: number; key?: string }, said: string) => {
      const { sent, prompt } = run(text, [{ file: "note:x", ...item }]);
      expect(prompt, text).toBe(text);
      expect(sent.complete, text).toBe(true);
      return answerToStore(answer(said), sent)!.shown[0]!.text;
    };
    expect(stored('"password": "hunter_2",', { line: 1, key: "password" }, "It is hunter\\_2.")).toBe(`It is ${MASK}.`);
    expect(stored("url: postgres://bob:p%40ss-w@db/x", { line: 1 }, "bob signs in with p@ss-w")).toBe(`bob signs in with ${MASK}`);
    const k8s = "kind: Secret\ndata:\n  password: aHVudGVyMg==\n";
    expect(stored(k8s, { line: 3, key: "password" }, "decoded it is hunter2, as aHVudGVyMg==")).toBe(`decoded it is ${MASK}, as ${MASK}`);
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIabcdefgh\nijklmnop\n-----END RSA PRIVATE KEY-----";
    expect(stored(pem, { line: 1 }, "It starts with MIIabcdefgh")).toBe(`It starts with ${MASK}`);
  });

  it("without a choice, what looks like a secret is masked all the same, and a file's hash and dp's own words stay", () => {
    const hash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    const c = cite({ kind: "attachment", ref: "notes.md", lines: "1-2", target: { to: "attachment", name: "notes.md", hash, from: 1, to_: 2 } });
    const a = answer("", { shown: [{ index: 0, text: "It sets API_KEY=abc123-xyz first.", status: "cited", cites: [c], refersTo: [] }] });
    const kept = answerToStore(a, NOTHING)!;
    expect(kept.shown[0]).toEqual({ index: 0, text: `It sets API_KEY=${MASK} first.`, status: "cited", cites: [c], refersTo: [] });
  });
});

describe("a part of an import", () => {
  const AT = "2026-12-22T10:00:00.000Z";
  const FILE = importFile("c2", [serviceObject("orders")], [{ source: "orders-service", target: "c2:stock", description: "Reserves goods in" }], { questions: ["Who owns it?"] });
  const part = (n: number, file?: ImportFile, more: Partial<StoredTurn> = {}): StoredTurn => ({
    n,
    kind: "part",
    state: file ? "answered" : "waiting",
    selectors: { task: "import-level", level: "c2", part: { by: "candidates", ids: [`c2:s${n}`], others: [], index: n, of: 3 } },
    split: { group: 1, index: n, of: 3, covers: [{ id: `c2:s${n}`, name: `s${n}` }] },
    ...(file
      ? {
          file,
          warnings: [{ pointer: "/objects/0", message: "Look at it." }],
          rests: [],
          at: AT,
          hash: "0".repeat(40),
          template: "import-level-part@2",
          provider: "ollama",
          model: "m",
          version: "main",
          limits: null,
        }
      : {}),
    ...more,
  });
  const IMPORT = (turns: StoredTurn[]) => ({ task: "import-level" as const, title: "Import C2", version: "main", turns });

  it("keeps its checked file whole, and shows what it proposed and never the file", () => {
    const s = store();
    const made = s.create(IMPORT([part(1, FILE), part(2)]));
    expect(s.get(made.id)!.turns[0]!.file).toEqual(FILE);
    expect(mode(fileOf(A, made.id))).toBe(0o600);
    const shown = publicConversation(s.update(made.id, (c) => ({ ...c, draft: { id: "bmo-import-c2", at: AT, parts: [1] } }))!);
    expect(shown).toMatchObject({ next: 2, about: { level: "c2" }, draft: { id: "bmo-import-c2", at: AT, parts: [1] } });
    expect(shown.turns[0]!.proposal).toEqual({
      objects: [{ id: "orders-service", name: "Orders", type: "container" }],
      relationships: [{ source: "orders-service", target: "c2:stock", description: "Reserves goods in" }],
      questions: ["Who owns it?"],
      warnings: [{ pointer: "/objects/0", message: "Look at it." }],
    });
    expect(JSON.stringify(shown)).not.toMatch(/"(file|rests|selectors|codePaths|evidence)"/);
    expect(s.list().conversations[0]).toMatchObject({ about: { level: "c2" }, draft: { id: "bmo-import-c2" }, waiting: 1 });
  });

  it("is outdated when an earlier part it was made with has another answer since, or none any more", () => {
    const later = "2026-12-22T11:00:00.000Z";
    const shown = (first: StoredTurn) => publicConversation(store().create(IMPORT([first, part(2, FILE, { rests: [{ n: 1, at: AT }] })]))).turns[1]!.outdated;
    expect([shown(part(1, FILE)), shown(part(1, FILE, { at: later })), shown(part(1))]).toEqual([undefined, true, true]);
  });

  it("writes nothing it would not read back: a file of another shape, an answer in the wrong place, an import that is no part", () => {
    const { part: _part, ...whole } = part(1, FILE).selectors;
    for (const [why, turn] of Object.entries({
      "no file": { ...part(1, FILE), file: undefined },
      "a file while it waits": { ...part(1), file: FILE },
      "a file with a field that is none": part(1, { ...FILE, extra: 1 } as ImportFile),
      "an answer to a question": { ...part(1, FILE), answer: answer("x") },
      "a level in one request": { ...part(1, FILE), selectors: whole },
      "a question with a file": { ...ask(1, "Why?", answer("x")), file: FILE },
      "a question that rests on parts": { ...ask(1, "Why?", answer("x")), rests: [{ n: 1, at: AT }] },
      "a time that is none": part(1, FILE, { rests: [{ n: 1, at: "yesterday" }] }),
    }))
      expect(() => store().create(IMPORT([turn as StoredTurn])), why).toThrow(BmoError);
    expect(store().list().conversations).toEqual([]);
  });

  it("is not kept when it holds a value that was sent as it is, wherever that stands, and never with it masked", () => {
    const sent: SentValues = { values: ["hunter2-part-value"], complete: true };
    const holding = (f: Partial<ImportFile>) => importToStore({ ...FILE, ...f }, [], sent);
    for (const f of [
      { questions: ["Is hunter2-part-value right?"] },
      { objects: [serviceObject("orders", { tags: { "hunter2-part-value": "x" } })] },
      { objects: [serviceObject("orders", { evidence: [{ kind: "file", path: "a.ts", text: "x = 'hunter2-part-value'" }] })] },
    ])
      expect(holding(f)).toEqual({ why: expect.stringMatching(/shown but not stored/) });
    expect(holding({})).toEqual({ file: FILE, warnings: [] });
    expect(importToStore(FILE, [{ pointer: "", message: "hunter2-part-value is odd." }], sent)).toMatchObject({ warnings: [{ message: `${MASK} is odd.` }] });
    expect(importToStore(FILE, [], { values: [], complete: false })).toEqual({ why: expect.stringMatching(/not stored/) });
  });

  it("is refused before it is sent when its answer might find no room; the answer it has now does not count", () => {
    const big = importFile(
      "c2",
      [],
      Array.from({ length: 500 }, (_, i) => ({ source: "a", target: "b", description: `Tells ${i} ${"x".repeat(900)}` })),
    );
    const conv = (...turns: StoredTurn[]) => ({ ...IMPORT(turns), id: "x", created: AT, updated: AT }) as StoredConversation;
    const size = Buffer.byteLength(JSON.stringify(big));
    const fill = Array.from({ length: Math.ceil(BMO_CONVERSATION_LIMITS.bytes / size) }, (_, i) => part(i + 1, big));
    const full = conv(...fill, part(fill.length + 1));
    expect(noRoomFor(full, full.turns.at(-1)!)).toMatch(/^This conversation has no room for another answer.*Make the draft from the parts you have/);
    const some = conv(part(1, big), part(2));
    expect([noRoomFor(some, some.turns[0]!), noRoomFor(some, some.turns[1]!)]).toEqual([null, null]);
    expect(fullProblem(some)).toMatch(/holds the parts of an import, so it takes no question/);
  });
});

describe("what is shown and what goes back to BMO", () => {
  const part = (n: number, index: number, a?: BmoCitedAnswer): StoredTurn => {
    const t = ask(n, "Compare them", a);
    return { ...t, kind: "part", split: { group: 3, index, of: 2, covers: [{ id: "api", name: "API" }] } };
  };
  const combine = (a?: BmoCitedAnswer): StoredTurn => ({ ...ask(5, "Compare them", a), kind: "combine", split: { group: 3, of: 2 } });
  const talk = (turns: StoredTurn[]): StoredConversation => ({ id: "c1", title: "T", task: "ask", version: "main", created: "", updated: "", turns });
  const first = [ask(1, "First?", answer("One.", { unknowns: ["Which one?"] })), ask(2, "Second?")];

  it("the next turn is the first that can be sent: a combine turn waits for every part", () => {
    const next = (...turns: StoredTurn[]) => publicConversation(talk(turns)).next;
    expect(next(first[0]!)).toBeNull();
    expect(next(part(3, 1), part(4, 2), combine())).toBe(3);
    expect(next(part(3, 1, answer("P1")), part(4, 2), combine())).toBe(4);
    expect(next(combine(), part(6, 1))).toBe(6);
    expect(next(part(3, 1, answer("P1")), part(4, 2, answer("P2")), combine())).toBe(5);
  });

  it("gives the public fields only", () => {
    const t = { ...part(3, 1), extra: "x" } as StoredTurn;
    t.selectors = { ...t.selectors, docs: ["README.md"], diagram: "landscape", lens: "architect" };
    const shown = publicConversation({ ...talk([t]), owner: A } as StoredConversation);
    expect(Object.keys(shown).sort()).toEqual(["created", "id", "next", "task", "title", "turns", "updated", "version"]);
    expect(shown.turns).toEqual([{ n: 3, kind: "part", state: "waiting", question: "Compare them", split: t.split, refs: ["api"], diagram: "landscape", lens: "architect" }]);
  });

  it("earlier turns: a question and its answer; a split counts once, by its combined answer or its parts'", () => {
    const one = [
      { role: "you", text: "First?" },
      { role: "bmo", text: "One.\nBMO asked: Which one?" },
    ];
    const parts = [part(3, 1, answer("P1")), part(4, 2, answer("P2"))];
    expect(earlierTurns(talk(first))).toEqual(one);
    expect(earlierTurns(talk([...first, ...parts, combine()]))).toEqual([...one, { role: "you", text: "Compare them" }, { role: "bmo", text: "P1\nP2" }]);
    expect(earlierTurns(talk([...first, ...parts, combine(answer("All"))]))).toEqual([...one, { role: "you", text: "Compare them" }, { role: "bmo", text: "All" }]);
    // Every turn of a split gets what stood before it, whatever its other parts answered.
    for (const n of [3, 4, 5]) expect(earlierTurns(talk([...first, ...parts, combine()]), n), String(n)).toEqual(one);
    expect(earlierTurns(talk(first), 1)).toEqual([]);
  });

  it("earlier turns: parts too long for one turn get an equal share each, and an empty combined answer stands for nothing", () => {
    const long = (c: string) => answer(c.repeat(1900), { shown: Array.from({ length: 3 }, (_, i) => ({ ...answer("").shown[0]!, index: i, text: c.repeat(1900) })) });
    const parts = [part(3, 1, long("a")), part(4, 2, answer("Short.")), { ...part(5, 3, long("c")), n: 5 }];
    const said = earlierTurns(talk(parts))[1]!.text;
    expect(said.length).toBeLessThanOrEqual(BMO_ASK_LIMITS.turnChars);
    expect(said).toContain("Short.");
    const [a, c] = ["a", "c"].map((x) => said.split(x).length - 1) as [number, number];
    expect(Math.abs(a - c)).toBeLessThan(10);
    expect(a + c).toBeGreaterThan(BMO_ASK_LIMITS.turnChars - 100);
    expect(said.split("…")).toHaveLength(3);
    expect(earlierTurns(talk([part(3, 1, answer("P1")), part(4, 2, answer("P2")), combine(answer("", { shown: [] }))]))[1]!.text).toBe("P1\nP2");
  });

  it("a title is the start of the question on one line, masked before it is cut", () => {
    expect(titleOf("  How does\n\nsign-in   work? ")).toBe("How does sign-in work?");
    expect(titleOf(" \n")).toBe("Conversation");
    const long = titleOf(`${"word ".repeat(14)}password=hunter2-planted-value`);
    expect(long).not.toContain("hunt");
    expect([...long].length).toBeLessThanOrEqual(80);
    expect(titleOf(long)).toBe(long);
  });
});
