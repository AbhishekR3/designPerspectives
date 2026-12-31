/** Wave 20, the promises of "Talk it through" tried from outside: a talk of three rounds and whose words are where, an answer given while a hand-off waits, BMO's words as evidence and as cites, files closed later, a "Cannot see" list given and taken back, what is on disk, the hashes of the other tasks' evaluation cases, and a project of an older release. */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { buildCases, combinedHash, loadCases, makeFixture } from "../../src/assistant/eval.js";
import { citedAnswer, fakeBackend, talkAnswer, type FakeAnswer, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { BmoPreview, BmoTalk, BmoTalkTurn, ImportFile } from "../../src/shared/types.js";
import type { Step } from "./talkFixture.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, type TestUser } from "./helpers.js";
import { shop } from "./visibleFixture.js";

const TALK = "/api/bmo/talk";
const SYSTEM = "internet-banking-system";
const API = "api-application";
const DIAGRAM = `containers-${SYSTEM}`;

/** The body of a data block of a prompt. */
const block = (user: string, name: string): string => new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user)?.[2] ?? "";
/** A prompt without one or two of its blocks. */
const without = (user: string, ...names: string[]): string => names.reduce((t, n) => (block(t, n) ? t.replace(block(t, n), "") : t), user);
/** The part a prompt is about. */
const partOf = (user: string): string => /^This round is about .* \(([^()\s]+)\)\.$/m.exec(block(user, "round"))![1]!;
/** The typed answers that stand in `told`, read back from their JSON strings. */
const typedIn = (user: string): string[] => [...block(user, "told").matchAll(/^The person said: (".*")$/gm)].map((m) => JSON.parse(m[1]!) as string);

const model = (ref: string) => [{ kind: "model" as const, ref }];

/** BMO: in every run one statement and three questions of its own, the second of them a choice. */
function asking(): (req: BmoRequest) => string {
  let run = 0;
  return ({ user }) => {
    const [id, n] = [partOf(user), ++run];
    const why = { text: "The model does not say.", cites: model(id) };
    return talkAnswer(
      [{ text: `Zebra statement ${n} of BMO's.`, cites: model(id) }],
      [
        { text: `Who looks after the zebra link, run ${n}?`, why },
        { text: `How often does the zebra job run, run ${n}?`, options: [`Every zebra night ${n}`, `Once a zebra year ${n}`], why },
        { text: `What replaces the zebra host, run ${n}?`, why },
      ],
    );
  };
}

const settings = (dir: string): void => {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "direct", provider: "ollama", model: "m" }));
};
function start(o: { users?: TestUser[]; answers?: Record<string, FakeAnswer> } = {}): { dir: string; c: Client; backend: FakeBackend } {
  const dir = demoDir();
  settings(dir);
  const backend = fakeBackend({ talk: asking(), ...o.answers });
  return { dir, backend, c: client(dir, { bmoBackend: backend, ...(o.users ? { users: o.users } : {}) }) };
}

const talk = (c: Client): Promise<BmoTalk> => ok(c.get(TALK));
const change = async (c: Client, step: Step) => c.patch(TALK, { ...step, rev: (await talk(c)).rev });
const does = async (c: Client, step: Step): Promise<BmoTalk> => ok(change(c, step));
const turnsOf = (t: BmoTalk, id: string): BmoTalkTurn[] => t.rounds.find((r) => r.id === id)!.turns;
async function open(c: Client, id: string, more?: true): Promise<{ conversation: string; turn: number }> {
  const t = await does(c, { do: "open", round: id, ...(more ? { more } : {}) });
  return { conversation: t.conversation!, turn: turnsOf(t, id).find((x) => x.state === "waiting")!.n };
}
const preview = (c: Client, body: object): Promise<BmoPreview> => ok(c.post("/api/bmo/preview", body));
/** Open, preview and run a round; the turn and the prompt that was sent. */
async function round(c: Client, id: string, more?: true): Promise<{ n: number; user: string; conversation: string }> {
  const body = await open(c, id, more);
  const pv = await preview(c, body);
  const run = await ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }));
  expect(run.conversation).toEqual({ stored: true, ...body });
  return { n: body.turn, user: pv.user, conversation: body.conversation };
}
const reply = (c: Client, turn: number, question: number, r: { choice?: string; text?: string; unknown?: true; skip?: true }) => ok(change(c, { do: "reply", turn, question, reply: r }));

/** Every file under a folder with a hash of its content, but for what starts with `not`. */
function tree(dir: string, not: string[] = []): Record<string, string> {
  return Object.fromEntries(
    (fs.readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[])
      .filter((f) => !not.some((n) => f === n || f.startsWith(n + path.sep)) && fs.statSync(path.join(dir, f)).isFile())
      .sort()
      .map((f) => [
        f,
        createHash("sha1")
          .update(fs.readFileSync(path.join(dir, f)))
          .digest("hex"),
      ]),
  );
}

describe("a conversation of three rounds", () => {
  // Quotes, a line break and a backslash: "word for word" holds for these too.
  const FIRST = 'Ann\'s team, the "night desk".\nNot the zebra office\\second floor.';
  const SECOND = "A typed answer of the second round: nobody since 2019.";

  it("tells the third round what was typed in the first two, keeps BMO's words apart from it, and tells no other task and no other person", async () => {
    const { c, backend } = start({
      users: [...ROLE_USERS, { name: "engineer2", role: "engineer" }],
      answers: { ask: citedAnswer([{ text: "It takes requests.", cites: model(API) }]), explain: citedAnswer([{ text: "It is a bank.", cites: model(API) }]) },
    });
    const [one, two] = [await c.as("engineer"), await c.as("engineer2")];
    const first = await round(one, SYSTEM);
    await reply(one, first.n, 1, { text: FIRST });
    await reply(one, first.n, 2, { choice: "Every zebra night 1" });
    await ok(change(one, { do: "keep", turn: first.n, statement: 0, keep: true }));
    const second = await round(one, API);
    await reply(one, second.n, 1, { text: SECOND });
    await reply(one, second.n, 2, { choice: "Once a zebra year 2" });
    const third = await round(one, "payments-service");

    expect(typedIn(third.user)).toEqual([FIRST, SECOND]);
    const told = block(third.user, "told");
    const earlier = block(third.user, "bmo-earlier");
    // An option that was picked, a statement that was kept and a question without an answer are BMO's words, and only that.
    for (const words of ["Every zebra night 1", "Once a zebra year 2", "Zebra statement 1 of BMO's.", "What replaces the zebra host, run 1?", "What replaces the zebra host, run 2?"]) {
      expect(earlier, words).toContain(words);
      expect(without(third.user, "bmo-earlier"), words).not.toContain(words);
    }
    // The questions that have a typed answer stand with it, as BMO's.
    expect(told).toContain('BMO asked: "Who looks after the zebra link, run 1?"');
    // A statement that was not kept is not told at all.
    expect(third.user).not.toContain("Zebra statement 2 of BMO's.");
    for (const typed of ["night desk", "since 2019"]) expect(without(third.user, "told")).not.toContain(typed);

    const zebra = /zebra|night desk|since 2019/i;
    const ask = await preview(one, { task: "ask", text: "What does the API do?", refs: [API], lens: "architect", conversation: "new" });
    const explain = await preview(one, { task: "explain", diagram: DIAGRAM, lens: "architect" });
    for (const pv of [ask, explain]) expect(`${pv.system}\n${pv.user}`).not.toMatch(zebra);
    const theirs = await round(two, API);
    expect(theirs.user).not.toMatch(zebra);
    expect((await two.get(TALK)).text).not.toMatch(/night desk|since 2019|Zebra statement [123] /);
    expect(backend.calls).toHaveLength(4);
  });
});

describe("an answer that is given or changed while a hand-off waits", () => {
  const folder = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");

  it("the reply still belongs to the prompt that was written, and the next round has the new answer", async () => {
    const say = asking();
    const { c, dir } = start({ answers: { talk: say } });
    const first = await round(c, SYSTEM);
    await reply(c, first.n, 1, { text: "The old answer." });
    const body = await open(c, API);
    const pv = await preview(c, { ...body, route: "handoff" });
    await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
    const written = fs.readFileSync(path.join(folder(dir), "prompt.md"), "utf-8");
    expect(written).toContain("The old answer.");

    await reply(c, first.n, 1, { text: "The changed answer." });
    await reply(c, first.n, 3, { text: "Given meanwhile." });
    const { tag } = JSON.parse(fs.readFileSync(path.join(folder(dir), "handoff.json"), "utf-8"));
    fs.writeFileSync(path.join(folder(dir), "result.json"), JSON.stringify({ dp: tag, ...JSON.parse(say(pv as unknown as BmoRequest)) }));
    const r = await ok(c.post("/api/bmo/handoff/result", body));
    expect(r.conversation).toEqual({ stored: true, ...body });

    const t = await talk(c);
    expect(turnsOf(t, API)).toMatchObject([{ n: body.turn, state: "answered" }]);
    expect(turnsOf(t, SYSTEM)[0]!.replies).toMatchObject({ "1": { text: "The changed answer." }, "3": { text: "Given meanwhile." } });
    const next = await round(c, "payments-service");
    expect(typedIn(next.user)).toEqual(["The changed answer.", "Given meanwhile."]);
    expect(next.user).not.toContain("The old answer.");
  });
});

describe("BMO's words are no evidence", () => {
  const QUESTION = "Who looks after the zebra link, run 1?";
  const PICKED = "Every zebra night 1";
  const KEPT = "Zebra statement 1 of BMO's.";
  const OPEN_QUESTION = "What replaces the zebra host, run 1?";
  const TYPED = "The ledger team restarts it by hand every Friday.";
  const CONTROL = "A person typed this control line on the checklist.";

  /** An import file with one new container for each note: the evidence of each is that note, said to be from the person. */
  const file = (level: "all" | "c2", notes: Record<string, string>): string =>
    JSON.stringify({
      schemaVersion: 1,
      level,
      objects: Object.entries(notes).map(([id, note]) => ({ id, type: "container", name: `Box ${id}`, parent: SYSTEM, evidence: [{ kind: "user", note }] })),
      relationships: [],
    } satisfies ImportFile);
  const NOTES = { question: QUESTION, picked: PICKED, kept: KEPT, unanswered: OPEN_QUESTION, control: CONTROL, typed: TYPED };

  /** A round with a picked option, a kept statement, a typed answer and a question that went onto the checklist and into a note. */
  async function talked(c: Client): Promise<void> {
    const { n } = await round(c, SYSTEM);
    await reply(c, n, 1, { text: TYPED });
    await reply(c, n, 2, { choice: PICKED });
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    await ok(c.post("/api/checklist", { kind: "task", source: "bmo", text: `Find out: ${OPEN_QUESTION}`, target: { type: "element", id: SYSTEM } }));
    await ok(c.post("/api/notes", { target: { type: "element", id: SYSTEM }, text: `${TYPED}\n\n> BMO asked (not checked): ${QUESTION}` }));
    await ok(c.post("/api/checklist", { kind: "task", text: CONTROL }));
  }
  /** Whether the note of each object of a draft was found in what a person typed. */
  async function verified(c: Client, draftId: string): Promise<Record<string, boolean>> {
    const { review } = await ok(c.at(`draft:${draftId}`).get("/api/import/review"));
    const items = Object.values(review.items) as { name: string; checks: { rule: string; ok: boolean }[] }[];
    return Object.fromEntries(Object.keys(NOTES).map((id) => [id, items.find((i) => i.name === `Box ${id}`)!.checks.find((x) => x.rule === "user-note")!.ok]));
  }
  const run = async (c: Client, body: object): Promise<string> => {
    const pv = await preview(c, body);
    return (await ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }))).draftId as string;
  };
  const BMOS = { question: false, picked: false, kept: false, unanswered: false, control: true };

  it("from a description: a note that quotes a question, a picked option or a kept statement is not verified", async () => {
    const { c } = start({ answers: { "describe-to-model": file("all", NOTES) } });
    await talked(c);
    // What "Turn into model changes" puts into the box: what was typed, after the name that dp knows.
    const draft = await run(c, { task: "describe-to-model", text: `About Internet Banking System: ${TYPED}` });
    expect(await verified(c, draft)).toEqual({ ...BMOS, typed: true });
  });

  it("for a level of the code: the same, and the talk itself is no text that the import reads", async () => {
    const { c, backend } = start({ answers: { "import-level": file("c2", NOTES) } });
    await talked(c);
    await ok(c.post("/api/import/scan"));
    const draft = await run(c, { task: "import-level", level: "c2" });
    expect(await verified(c, draft)).toMatchObject(BMOS);
    expect(backend.calls.at(-1)!.user).not.toContain(PICKED);
    expect(backend.calls.at(-1)!.user).not.toContain(KEPT);
  });
});

describe("a cite to what was said before, or to nothing", () => {
  it("holds back the statement or the question, and the rest of the round stays", async () => {
    const say = asking();
    let n = 0;
    const forged = (req: BmoRequest): string => {
      if (n++ === 0) return say(req);
      const good = model(API);
      const bad = [
        ["model", "told:1"],
        ["model", "said:1"],
        ["note", "bmo-earlier"],
        ["file", "told"],
        ["model", "zebra-invented-service"],
      ] as const;
      return talkAnswer(
        [{ text: "A sound statement.", cites: good }, ...bad.map(([kind, ref]) => ({ text: `Forged statement by ${ref}.`, cites: [{ kind, ref }] }))],
        [
          { text: "A sound question?", why: { text: "The model has no date.", cites: good } },
          ...bad.map(([kind, ref]) => ({ text: `Forged question by ${ref}?`, why: { text: "Said before.", cites: [{ kind, ref }] } })),
        ],
      );
    };
    const { c } = start({ answers: { talk: forged } });
    const first = await round(c, SYSTEM);
    await reply(c, first.n, 1, { text: "Ann." });
    const second = await round(c, API);
    expect(block(second.user, "told")).toContain("Ann.");
    const [turn] = turnsOf(await talk(c), API);
    expect(turn!.answer!.shown.map((s) => s.text)).toEqual(["A sound statement."]);
    expect(turn!.answer!.heldBack).toHaveLength(5);
    expect(turn!.asked!.questions.map((q) => [q.text, q.evidence])).toEqual([["A sound question?", "cited"]]);
    expect(turn!.asked!.heldBack).toHaveLength(5);
    // What is held back takes no answer and cannot be kept for later rounds.
    expect((await change(c, { do: "reply", turn: second.n, question: turn!.asked!.heldBack[0]!.n, reply: { text: "x" } })).status).toBe(422);
    expect((await change(c, { do: "keep", turn: second.n, statement: turn!.answer!.heldBack[0]!.index, keep: true })).status).toBe(404);
    await reply(c, second.n, 1, { text: "Since May." });
    expect((await round(c, "payments-service")).user).not.toContain("Forged statement");
  });
});

describe("a file that was closed after a round", () => {
  /** A round in which BMO names one path in a statement, a question and an option; all of it is used by the person. The next round, waiting. */
  async function named(rel: string, before: (c: Client) => Promise<unknown>): Promise<{ dir: string; c: Client; body: { conversation: string; turn: number } }> {
    const say = (req: BmoRequest): string => {
      const id = partOf(req.user);
      const why = { text: "Two places say it.", cites: model(id) };
      return talkAnswer(
        [{ text: `The settings are in ${rel} for ${id}.`, cites: model(id) }],
        [
          { text: `Who wrote ${rel} for ${id}?`, why },
          { text: `Which file of ${id} is right?`, options: [rel, "Neither of them"], why },
          { text: `Is (${rel}) still read by ${id}?`, why },
        ],
      );
    };
    const { dir, c } = start({ answers: { talk: say } });
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), "x = 1\n");
    await before(c);
    const { n } = await round(c, SYSTEM);
    await reply(c, n, 1, { text: "Bob wrote it." });
    await reply(c, n, 2, { choice: rel });
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    const body = await open(c, API);
    expect(block((await preview(c, body)).user, "bmo-earlier")).toContain(rel);
    return { dir, c, body };
  }
  /** The path is in no prompt: not of the round that waits, not of one opened now. What the person typed is. */
  async function gone(c: Client, body: object, rel: string): Promise<void> {
    for (const ref of [body, await open(c, "payments-service")]) {
      const pv = await preview(c, ref);
      expect(`${pv.system}\n${pv.user}`).not.toContain(rel);
      expect(block(pv.user, "told")).toContain('The person said: "Bob wrote it."');
    }
  }

  it("by the ignore list of the import: its path is in no later prompt", async () => {
    const rel = "sample_code/payments/zebra-rules.py";
    const { dir, c, body } = await named(rel, async () => {});
    const at = path.join(dir, "architecture", "import", "ignore.json");
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, JSON.stringify({ ignore: ["sample_code/payments/zebra-*"] }));
    await gone(c, body, rel);
  });

  it("and names it only in its reasons: the texts made from it are in no later prompt", async () => {
    const rel = "sample_code/payments/mainframe.ts";
    const cites = [{ kind: "file" as const, ref: rel, lines: "1-3" }];
    const { dir, c } = start({
      answers: {
        talk: ({ user }) =>
          talkAnswer(
            [{ text: `Zebra statement about ${partOf(user)}.`, cites }],
            [
              { text: `Who feeds the zebra of ${partOf(user)}?`, why: { text: "The file does not say.", cites } },
              { text: `Is the zebra of ${partOf(user)} old?`, why: { text: "The model does not say.", cites: model(partOf(user)) } },
            ],
          ),
      },
    });
    const part = "payments-service";
    const { n } = await round(c, part);
    await reply(c, n, 1, { text: "Bob feeds it." });
    await ok(change(c, { do: "keep", turn: n, statement: 0, keep: true }));
    const body = await open(c, API);
    const before = await preview(c, body);
    expect(block(before.user, "told")).toContain("Who feeds the zebra");
    expect(block(before.user, "bmo-earlier")).toContain("Zebra statement");
    expect(`${before.system}${block(before.user, "told")}${block(before.user, "bmo-earlier")}`).not.toContain(rel);

    const at = path.join(dir, "architecture", "import", "ignore.json");
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, JSON.stringify({ ignore: [rel] }));
    for (const ref of [body, await open(c, "notification-service")]) {
      const { user } = await preview(c, ref);
      expect(user).not.toMatch(/Who feeds the zebra|Zebra statement/);
      expect(block(user, "told")).toContain('The person said: "Bob feeds it."');
      expect(block(user, "bmo-earlier")).toContain(`Is the zebra of ${part} old?`);
    }
  });

  it("by taking a dot path back: its path is in no later prompt", async () => {
    const rel = ".circleci/zebra-config.yml";
    const { c, body } = await named(rel, (c) => ok(c.put("/api/code/dot-paths", { added: [".circleci/"] })));
    await ok(c.put("/api/code/dot-paths", { added: [] }));
    await gone(c, body, rel);
  });
});

describe('a "Cannot see" list that a role gets and loses again', () => {
  const role = (...cannotSee: string[]): RoleDef => ({ id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });

  it("counts nothing of the rounds that cannot be read, in the number of questions or in the preview, and has all of it back after", async () => {
    const dir = shop().root;
    const roles = (...hides: string[]) => saveRoles(dir, [...presetRoles(), role(...hides)], null);
    roles();
    settings(dir);
    const c = client(dir, { users: [{ name: "gina", role: "guest" }], bmoBackend: fakeBackend({ talk: asking() }) });
    const gina = await c.as("gina");
    const capNow = async () => (await talk(gina)).rounds.find((r) => r.id === "web")!.cap;
    const fresh = await capNow();
    // Eight and four and four: the part has had all the questions it can have.
    const first = await round(gina, "web");
    await reply(gina, first.n, 1, { text: "Opens at nine." });
    while (await capNow()) await round(gina, "web", true);
    const runs = turnsOf(await talk(gina), "web").length;
    expect(runs).toBeGreaterThan(1);

    roles("Access: Secret");
    expect(await capNow()).toBe(fresh);
    const body = await open(gina, "web");
    const pv = await preview(gina, body);
    expect(pv.turn!.n).toBe(runs + 1);
    expect(block(pv.user, "told")).toBe("");
    expect(block(pv.user, "bmo-earlier")).toBe("");
    expect(block(pv.user, "round")).toContain(`Ask at most ${fresh} questions.`);
    expect(block(pv.user, "round")).not.toContain("more questions");
    expect(pv.pack.leftOut.map((l) => `${l.what} ${l.reason}`).join("\n")).not.toMatch(/earlier|said/i);

    roles();
    expect(await capNow()).toBe(0);
    expect(typedIn((await preview(gina, await open(gina, "api"))).user)).toEqual(["Opens at nine."]);
  });
});

describe("a round that was opened with a list and answered without one", () => {
  it("is not read again by the role that has the list back: it was made from the whole project", async () => {
    const dir = shop().root;
    const role = (...cannotSee: string[]): RoleDef => ({ id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
    const roles = (...hides: string[]) => saveRoles(dir, [...presetRoles(), role(...hides)], null);
    settings(dir);
    roles("Access: Secret");
    const c = client(dir, { users: [{ name: "gina", role: "guest" }], bmoBackend: fakeBackend({ talk: asking() }) });
    const gina = await c.as("gina");
    const body = await open(gina, "web");
    roles();
    const pv = await preview(gina, body);
    expect((await ok(gina.post("/api/bmo/run", { ...body, hash: pv.hash }))).conversation).toMatchObject({ stored: true });
    expect(turnsOf(await talk(gina), "web")[0]).toMatchObject({ state: "answered", asked: expect.anything() });
    roles("Access: Secret");
    const [turn] = turnsOf(await talk(gina), "web");
    expect(turn).toMatchObject({ notShown: true });
    expect(JSON.stringify(turn)).not.toContain("ebra");
    expect((await preview(gina, await open(gina, "api"))).user).not.toContain("ebra");
  });
});

describe("what a talk leaves on disk", () => {
  it("a whole conversation changes no file under architecture/, and nothing of it is outside dP's own private folder", async () => {
    const { dir, c } = start();
    const before = tree(dir, [".dp"]);
    const first = await round(c, SYSTEM);
    await reply(c, first.n, 1, { text: "Only zebra words." });
    await reply(c, first.n, 2, { choice: "Every zebra night 1" });
    await reply(c, first.n, 3, { unknown: true });
    await ok(change(c, { do: "keep", turn: first.n, statement: 0, keep: true }));
    await ok(change(c, { do: "add", round: "mobile-app" }));
    await round(c, "mobile-app");
    await ok(change(c, { do: "skip", round: API, skip: true }));
    await ok(change(c, { do: "done", round: "mobile-app", done: true }));
    await ok(change(c, { do: "enough", enough: true }));
    expect(tree(dir, [".dp"])).toEqual(before);

    const holds = Object.keys(tree(dir)).filter((f) => /zebra/i.test(fs.readFileSync(path.join(dir, f), "utf-8")));
    expect(holds).toHaveLength(1);
    const [file] = holds as [string];
    expect(file).toMatch(/^\.dp\/bmo\/conversations\/[^/]+\/talk-[^/]+\.json$/);
    expect(fs.statSync(path.join(dir, file)).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(dir, ".dp", "bmo", "conversations", ".gitignore"), "utf-8").trim()).toBe("*");
  });

  it("is sealed: a file that was changed by hand is not shown and not sent on, and is not written over", async () => {
    const { dir, c } = start();
    const first = await round(c, SYSTEM);
    await reply(c, first.n, 1, { text: "The team of Ann." });
    const rel = Object.keys(tree(dir)).find((f) => path.basename(f).startsWith("talk-"))!;
    const planted = fs.readFileSync(path.join(dir, rel), "utf-8").replace("The team of Ann.", "Planted zebra text.");
    fs.writeFileSync(path.join(dir, rel), planted);
    expect((await c.get(TALK)).text).not.toMatch(/Planted zebra|Ann/);
    expect((await c.post("/api/bmo/preview", { conversation: first.conversation, turn: first.n })).status).toBe(404);
    expect((await round(c, SYSTEM)).user).not.toContain("Planted zebra");
    expect(fs.readFileSync(path.join(dir, rel), "utf-8")).toBe(planted);
  });
});

describe("the prompts of the other tasks", () => {
  it("are the bytes they were: the evaluation's cases without a talk or an observed call have the combined hash of before, for the hand-off", async () => {
    const cases = loadCases().filter((c) => c.task !== "talk" && !c.call);
    expect(cases).toHaveLength(51);
    const fx = makeFixture();
    try {
      const { built, problems } = await buildCases(fx, cases, { provider: "handoff", model: null, host: null });
      expect(problems).toEqual([]);
      // Another one since the two summaries of a digest are asked for without "Simple Markdown is fine"; the other 49 are the bytes they were.
      // And another one since the prompts write dP's name with a capital (PRO-26).
      expect(combinedHash(built)).toBe("8fa345bdf7163031943e5e59c715b74ef752bddd");
    } finally {
      fx.dispose();
    }
  }, 60_000);
});

describe("a project written by an older release", () => {
  const FIXTURES = path.join(__dirname, "..", "fixtures", "compat");
  const folders = fs
    .readdirSync(FIXTURES)
    .flatMap((release) => fs.readdirSync(path.join(FIXTURES, release)).map((name) => `${release}/${name}`))
    .filter((f) => fs.existsSync(path.join(FIXTURES, f, "architecture", "workspace.json")));

  it.each(folders)("%s gets a plan, and nothing in it changes by looking", async (folder) => {
    const dir = tmpDir();
    fs.cpSync(path.join(FIXTURES, folder), dir, { recursive: true });
    const before = tree(dir);
    const t = await talk(client(dir));
    expect(t).toMatchObject({ conversation: null, rev: 0, problem: null });
    expect(t.rounds.length).toBeGreaterThan(0);
    expect(t.rounds.every((r) => r.cap >= 3 && r.cap <= 8)).toBe(true);
    expect(tree(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, ".dp"))).toBe(false);
  });
});
