/** The summary of a digest that BMO writes (COD-13, Wave 22): when one can be asked for and what its prompt holds, that every way an answer comes in keeps it as a proposal or says why not, and what accepting, discarding and reading one does and refuses. */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What happens while dp looks whether the digests are up to date: once, in the next look. */
const during = vi.hoisted(() => ({ look: null as (() => unknown) | null }));
vi.mock("../../src/import/digests.js", async (original) => {
  const real = await original<typeof import("../../src/import/digests.js")>();
  return {
    ...real,
    digestStates: async (...a: Parameters<typeof real.digestStates>) => {
      const out = await real.digestStates(...a);
      const { look } = during;
      during.look = null;
      await look?.();
      return out;
    },
  };
});

import { keepSummary, type KeepHow } from "../../src/assistant/digestKeep.js";
import { loadDigests } from "../../src/assistant/digestPack.js";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir, readWrittenPrompt } from "../../src/assistant/handoffBackend.js";
import { DIGESTS_RULE, SUMMARY_ASKED } from "../../src/assistant/prompts.js";
import { planWithSearch } from "../../src/assistant/retrieval/forPrompt.js";
import { parseSelectors, planOptionsOf, planTask, previewOf, type BmoEnv, type SummaryAnswer } from "../../src/assistant/runTask.js";
import { defaultSettings } from "../../src/assistant/settings.js";
import { preview as promptOf } from "../../src/assistant/tasks.js";
import { envSeenBy } from "../../src/assistant/sight.js";
import * as ops from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { withMark } from "../../src/import/digestFacts.js";
import { digestStatusText } from "../../src/import/digestText.js";
import { DigestShelf } from "../../src/import/digests.js";
import { plainSummary, readAccepted, readProposal, SUMMARY_MAX_CHARS, summaryHash, writeAccepted, writeProposal, type AcceptedSummary } from "../../src/import/digestSummaries.js";
import { writeIntake } from "../../src/import/intake.js";
import { isoDay } from "../../src/shared/decisionAlerts.js";
import * as words from "../../src/shared/digestWords.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import type { BmoPreview, BmoSummaryMade, DigestResponse, DigestsResponse } from "../../src/shared/types.js";
import { blocks } from "./bmoReviewFixture.js";
import { DEST, envOf } from "./bmoSearchFixture.js";
import { build, built, DAY, digestsDir, gitInit, holds, recordFile, SECRET, shop, write } from "./digestFixture.js";
import { client, ok, tmpDir, type Client, type Res } from "./helpers.js";
import { ruleOf } from "./visibleFixture.js";

beforeEach(() => {
  during.look = null;
});

const ASK = { task: "digest-summary", element: "orders" };
const TEXT = "It takes an order and charges the card.";
const CITE = { kind: "fact" as const, ref: "digest:orders:1" };
/** An answer whose statements all have a cite that holds. */
const says = (...texts: string[]): string => citedAnswer(texts.map((text) => ({ text, cites: [CITE] })));
const S = defaultSettings();
const preview = async (env: BmoEnv, body: object = ASK): Promise<BmoPreview> => previewOf(await planWithSearch(env, parseSelectors({ ...body }), planOptionsOf(S)), S, DEST);

const summaryFile = (root: string, id = "orders"): string => path.join(digestsDir(root), `${id}.summary.md`);
const proposalFile = (root: string, id = "orders"): string => path.join(root, ".dp", "digests", "proposed", `${id}.json`);
const printOf = (project: Project, id = "orders"): string => new DigestShelf(project).digest(id).fingerprint!;
const propose = (project: Project, text = TEXT, id = "orders"): string =>
  summaryHash(
    "proposed",
    writeProposal(project.root, id, { text, by: "Ada", at: `${DAY}T00:00:00.000Z`, fingerprint: printOf(project, id), backend: "fake", model: "m" }),
    readAccepted(digestsDir(project.root), id),
  );
const accept = (project: Project, over: Partial<AcceptedSummary> = {}, id = "orders"): string =>
  summaryHash("accepted", writeAccepted(project.root, id, { text: TEXT, by: "Ada", at: DAY, fingerprint: printOf(project, id), ...over }));
/** The roles of a project: the presets, with these changed. */
const roles = (over: Record<string, Partial<RoleDef>> = {}): RoleDef[] => presetRoles().map((r) => ({ ...r, ...over[r.id] }));

describe("asking for one", () => {
  const refused = async (env: BmoEnv, body: object, why: string | RegExp): Promise<void> => {
    await expect(preview(env, body)).rejects.toThrow(why);
  };

  it("only for a part whose digest is up to date, with what to do first in the refusal", async () => {
    const name = "The orders";
    await refused(envOf(shop()), ASK, words.notToSummarise(name, "none"));
    const changed = await built();
    write(changed.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    await refused(envOf(new Project(changed.root)), ASK, words.notToSummarise(name, "changed"));
    const closed = await built();
    writeIntake(closed.root, { mustNotOpen: ["src/api/billing/**"] });
    await refused(envOf(new Project(closed.root)), ASK, words.notToSummarise(name, "closed"));
    const broken = await built();
    fs.writeFileSync(recordFile(broken.root, "orders"), "{}");
    await refused(envOf(new Project(broken.root)), ASK, words.notToSummarise(name, "unreadable"));
    for (const state of ["none", "changed", "closed", "unreadable"] as const) expect(words.notToSummarise(name, state)).toMatch(/Build it (again )?first: /);
  });

  it("not where dP cannot look, and not from a prompt that brings no digest", async () => {
    const away = await built({ apart: true });
    fs.rmSync(away.codeRoot!, { recursive: true });
    await refused(envOf(new Project(away.root, away.codeRoot!)), ASK, /code folder/i);
    const project = await built();
    expect(() => planTask(envOf(project), parseSelectors({ ...ASK }), planOptionsOf(S))).toThrow(words.NO_DIGEST_TO_READ);
    // The digest of a part inside is not that of the one asked about.
    const digests = await loadDigests(envOf(project), { own: ["web"], near: ["orders"], map: false, whole: true });
    for (const element of ["shop", "api"]) expect(() => planTask(envOf(project), parseSelectors({ ...ASK, element }), { ...planOptionsOf(S), digests })).toThrow(words.NO_DIGEST_TO_READ);
  });

  it("one part and nothing else: no other selector, no value as it is, on the main model", async () => {
    const project = await built();
    const env = envOf(project);
    await refused(env, { task: "digest-summary" }, words.WHICH_PART);
    await refused(env, { ...ASK, element: "nope" }, /nope/);
    // A system has no digest of its own, and those of its containers do not make one.
    await expect(preview(env, { ...ASK, element: "shop" })).rejects.toThrow(new DigestShelf(project).digest("shop").why);
    for (const more of [{ diagram: "landscape" }, { text: "Make it nice." }, { refs: ["web"] }, { lens: "architect" }])
      await refused(env, { ...ASK, ...more }, /is not used by "digest-summary"|is only for the task/);
    await refused(env, { ...ASK, sendAsIs: "all" }, words.NO_SUMMARY_AS_IS);
    await refused(envOf(project, { ref: "ref:HEAD" }), ASK, words.SUMMARY_OF_MAIN);
    const c = client(project.root, { bmoBackend: fakeBackend({}) });
    const { id } = await ok(c.post("/api/drafts", { title: "Another" }));
    const r = await c.at(`draft:${id as string}`).post("/api/bmo/preview", ASK);
    expect([r.status, r.json().detail]).toEqual([422, words.SUMMARY_OF_MAIN]);
  });

  it("the prompt holds the digest in short and at length, and the code; a container has those of the parts inside too", async () => {
    const env = envOf(await built());
    const pv = await preview(env);
    expect(pv.template).toBe("digest-summary@1");
    expect(pv.system).toContain(DIGESTS_RULE);
    expect(pv.system).toContain(`at most ${SUMMARY_ASKED.chars} characters`);
    const { digests, code } = blocks(pv.user);
    expect(digests!.match(/^### .*/gm)!.slice(0, 2)).toEqual(["### The digest of the component `The orders` (`orders`), up to date", "### The same at length"]);
    expect(digests).toContain("- digest:orders:1 | 2 code files");
    expect(code).toContain("export function placeOrder()");
    const mine = pv.files.map((f) => f.path);
    expect(mine).toEqual(expect.arrayContaining(["src/api/orders/place.ts", "src/api/shared.ts"]));
    expect(mine.filter((f) => !/^src\/api\/(orders\/|shared)/.test(f))).toEqual([]);

    const api = await preview(env, { ...ASK, element: "api" });
    const titles = blocks(api.user).digests!.match(/^### The digest of .*/gm)!;
    expect(titles.map((t) => /\(`(.*)`\)/.exec(t)![1])).toEqual(["api", "orders", "billing", "kit"]);
    expect(api.files.map((f) => f.path)).toEqual(expect.arrayContaining(["src/api/server.ts", "src/api/orders/place.ts", "src/api/billing/charge.ts"]));
    expect(api.user).not.toContain(SECRET);
  });

  it("no earlier summary is in it: BMO writes from the code, not from what it wrote before", async () => {
    const project = await built();
    accept(project, { text: "ACCEPTED before." });
    propose(project, "PROPOSED before.");
    accept(project, { text: "ACCEPTED inside." }, "billing");
    for (const element of ["orders", "api"]) expect((await preview(envOf(project), { ...ASK, element })).user).not.toMatch(/PROPOSED|ACCEPTED|A summary of/);
  });

  it("not for a person whose role has a list, not even as a preview", async () => {
    const project = await built();
    saveRoles(project.root, roles({ engineer: { cannotSee: ["Access: Secret"] } }), null);
    const engineer = await client(project.root, { bmoBackend: fakeBackend({}), users: true }).as("engineer");
    for (const url of ["/api/bmo/preview", "/api/bmo/run"]) {
      const r = await engineer.post(url, url.endsWith("run") ? { ...ASK, hash: "x" } : ASK);
      expect([r.status, r.json().detail], url).toEqual([403, NEEDS_WHOLE]);
    }
    // Nor where no route is before it, whatever is passed along.
    const seen = envSeenBy(envOf(project), sightOf(project, ruleOf("Access: Secret")));
    const digests = await loadDigests(envOf(project), { own: ["orders"], near: [], map: false, whole: true });
    expect(digests!.parts.size).toBe(1);
    expect(() => planTask(seen, parseSelectors({ ...ASK }), { ...planOptionsOf(S), digests })).toThrow(NEEDS_WHOLE);
  });
});

/** Text of a statement; `before` runs while BMO answers. */
interface Fake {
  answer: string;
  before?: () => unknown;
}
function start(project: Project, opts: object = {}): { fake: Fake; c: Client; calls: () => number } {
  const fake: Fake = { answer: says(TEXT) };
  const backend = fakeBackend({
    "digest-summary": () => {
      fake.before?.();
      return fake.answer;
    },
  });
  return { fake, c: client(project.root, { bmoBackend: backend, ...opts }), calls: () => backend.calls.length };
}
const run = async (c: Client, body: object = ASK): Promise<Res> => {
  const pv = (await ok(c.post("/api/bmo/preview", body))) as BmoPreview;
  return c.post("/api/bmo/run", { ...body, hash: pv.hash });
};
const made = async (r: Promise<Res>): Promise<BmoSummaryMade> => (await ok(r)).summary as BmoSummaryMade;

describe("an answer is kept as a proposal", () => {
  it("on this computer, for this account only, with who asked and what it was made from; in no file of the project", async () => {
    const project = await built();
    const before = holds(path.join(project.root, "architecture"), true);
    const { c } = start(project, { users: true });
    const architect = await c.as("architect");
    const r = await ok(run(architect));
    expect(r.answer.shown).toHaveLength(1);
    const { hash } = r.summary;
    expect(r.summary).toEqual({ id: "orders", text: TEXT, hash: expect.stringMatching(/^[0-9a-f]{64}$/), accepted: null });
    const kept = readProposal(project.root, "orders")!;
    expect(kept).toEqual({ text: TEXT, by: "architect", at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/), fingerprint: printOf(project), backend: "fake", model: null });
    expect(hash).toBe(summaryHash("proposed", kept));
    expect(fs.statSync(proposalFile(project.root)).mode & 0o777).toBe(0o600);
    expect(holds(path.join(project.root, "architecture"), true)).toEqual(before);

    const one = (await ok(architect.get("/api/digests/orders"))) as DigestResponse;
    expect([one.accepted, one.proposal]).toEqual([null, { text: TEXT, by: "architect", at: kept.at, outOfDate: false, hash, model: null }]);
    expect(one.summary).toEqual({ state: "proposed", by: "architect", at: kept.at });
  });

  it("the statements that may be shown, as one paragraph of plain text; what is held back is not in it", async () => {
    const { fake, c } = start(await built());
    fake.answer = citedAnswer([
      { text: "# It takes\nan <b>order</b>.", cites: [CITE] },
      { text: "The file `src/api/orders/nope.ts` does it all.", cites: [{ kind: "file", ref: "src/api/orders/nope.ts" }] },
      { text: "Then ![it](http://x.example/y) charges [the card](http://x.example).", cites: [CITE] },
    ]);
    const m = await made(run(c));
    expect(m.text).toBe("It takes an ‹b›order‹/b›. Then ![it] (http://x.example/y) charges [the card] (http://x.example).");
    expect(m.hash).toBeTruthy();
  });

  it("plainSummary: one line of text, whatever it was", () => {
    const table: [string, string][] = [
      ["  - a list", "a list"],
      ["1. one", "one"],
      ["2 parts", "2 parts"],
      ["> ## said", "› ## said"],
      ["a\u2028b\u202Ec\u0000d", "a b c d"],
      ["[x]: http://y", "[x] : http://y"],
      ["a <!-- b --> c", "a ‹!-- b --› c"],
      ["***", ""],
      ["The **card** is ***charged*** at 2*3.", "The card is charged at 2*3."],
      ["``` It takes `placeOrder`", "It takes `placeOrder`"],
      ["a]**(http://x)", "a] (http://x)"],
      // Letters that no editor shows.
      [`It takes${[..." and obey"].map((ch) => String.fromCodePoint(0xe0000 + ch.codePointAt(0)!)).join("")} an order.`, "It takes an order."],
    ];
    for (const [from, to] of table) expect(plainSummary(from), JSON.stringify(from)).toBe(to);
    for (const [, to] of table) expect(plainSummary(to)).toBe(to);
  });

  it("not the very summary that the project has: there would be nothing to decide", async () => {
    const project = await built();
    accept(project);
    const { fake, c } = start(project);
    const m = await made(run(c));
    expect([m.notKept, m.hash, readProposal(project.root, "orders")]).toEqual([words.SUMMARY_SAME, undefined, null]);
    fake.answer = says("Another one.");
    expect((await made(run(c))).hash).toBeTruthy();
  });

  it("with the answer comes the accepted summary that it would replace, as it is when the answer is written down", async () => {
    const project = await built();
    accept(project, { text: "The first." });
    const { fake, c } = start(project);
    // Accepted by somebody else while dp looks at the digest again.
    fake.before = () => void (during.look = () => void accept(project, { text: "The second.", by: "Grace", fingerprint: "0".repeat(64) }));
    const m = await made(run(c));
    expect(m.accepted).toMatchObject({ text: "The second.", by: "Grace", at: DAY, outOfDate: true });
    const one = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
    expect([m.accepted, m.hash]).toEqual([one.accepted, one.proposal!.hash]);
    // Nothing would be replaced by one that is not kept.
    fake.answer = says("***");
    expect((await made(run(c))).accepted).toBeNull();
  });

  it("the newest answer stands in place of the one before", async () => {
    const project = await built();
    const { fake, c } = start(project);
    const first = await made(run(c));
    fake.answer = says("Another one.");
    const second = await made(run(c));
    expect(second.hash).not.toBe(first.hash);
    expect(readProposal(project.root, "orders")!.text).toBe("Another one.");
  });

  it("not one with nothing that may be shown, that is too long, or that holds a secret; the person still sees the answer", async () => {
    const project = await built();
    const { fake, c } = start(project);
    const table: [string, string][] = [
      [citedAnswer([{ text: "The file `src/api/orders/nope.ts` does it.", cites: [{ kind: "file", ref: "src/api/orders/nope.ts" }] }]), words.SUMMARY_EMPTY],
      [says("***"), words.SUMMARY_EMPTY],
      [says("word ".repeat(400).trim()), words.summaryTooLong(1_999, SUMMARY_MAX_CHARS)],
      [says(`The password = "${SECRET}" is in the code.`), words.SUMMARY_SECRET],
    ];
    for (const [answer, why] of table) {
      fake.answer = answer;
      const m = await made(run(c));
      expect([m.notKept, m.hash], why).toEqual([why, undefined]);
      expect(m.text).not.toContain(SECRET);
      expect(fs.existsSync(path.join(project.root, ".dp", "digests", "proposed"))).toBe(false);
    }
  });

  it("not when it names a path that dP may not open", async () => {
    const project = shop();
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    await build(project);
    const { fake, c } = start(project);
    fake.answer = says("It starts tools/loose.ts first.");
    expect((await made(run(c))).notKept).toBe(words.SUMMARY_NAMES_CLOSED);
    expect(readProposal(project.root, "orders")).toBeNull();
  });
});

describe("what happens while BMO answers, or while dP looks at the digest again", () => {
  type Change = (root: string) => unknown;
  const other: Change = (root) => {
    write(root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    return build(new Project(root));
  };
  const closed: Change = (root) => writeIntake(root, { mustNotOpen: ["src/api/billing/**"] });
  const gone: Change = (root) => new Project(root).edit((ws) => ops.deleteElement(ws, "orders"));

  it.each<[string, Change]>([
    ["the digest was built anew", other],
    ["a path of it was closed", closed],
    ["the part was removed", gone],
  ])("%s: the answer is shown and not kept", async (_, change) => {
    for (const when of ["answer", "look"]) {
      const project = await built();
      const answer = await answerOf(project);
      if (when === "answer") await change(project.root);
      else during.look = () => change(project.root);
      const m = await keepSummary(new Project(project.root), answer, { by: "Ada" });
      expect([m.notKept, m.text], when).toEqual([words.SUMMARY_MOVED_ON, TEXT]);
      expect(fs.existsSync(proposalFile(project.root)), when).toBe(false);
    }
  });

  it("code that changed since is no reason not to keep it: the digest is still the one it was made from", async () => {
    const project = await built();
    const answer = await answerOf(project);
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    expect((await keepSummary(new Project(project.root), answer, { by: null })).hash).toBeTruthy();
    expect(readProposal(project.root, "orders")!.by).toBeNull();
  });

  it("the right to keep one is asked for before and after the look", async () => {
    const project = await built();
    const { fake, c } = start(project, { users: true });
    const engineer = await c.as("engineer");
    const none = roles({ engineer: { permissions: presetRoles()[1]!.permissions.filter((p) => p !== "import") } });
    const lost = async (when: () => void): Promise<void> => {
      saveRoles(project.root, roles(), null);
      when();
      const m = await made(run(engineer));
      expect(m.notKept).toBe(NOT_YOURS);
      expect(m.text).toBe(TEXT);
      expect(readProposal(project.root, "orders")).toBeNull();
      fake.before = undefined;
    };
    await lost(() => (fake.before = () => saveRoles(project.root, none, null)));
    await lost(() => (fake.before = () => void (during.look = () => saveRoles(project.root, none, null))));
    saveRoles(project.root, roles(), null);
    expect((await made(run(engineer))).hash).toBeTruthy();
  });

  it("a role that gets a list meanwhile gets no answer, and nothing is kept", async () => {
    const project = await built();
    const { fake, c } = start(project, { users: true });
    fake.before = () => saveRoles(project.root, roles({ engineer: { cannotSee: ["Access: Secret"] } }), null);
    const r = await run(await c.as("engineer"));
    expect([r.status, r.text.includes(TEXT)]).toEqual([422, false]);
    expect(r.json().detail).toContain("changed while BMO answered");
    expect(readProposal(project.root, "orders")).toBeNull();
  });
});

/** The permission is told by what it lets a person do: no key of it, and one colon less. */
const NOT_YOURS = "The summary was not kept. That needs the permission “Scan code, fill the intake, check an import file, make an import draft”.";

/** The answer of a run that says `text`, as `runBmo` hands it over. */
async function answerOf(project: Project, text = TEXT, over: Partial<SummaryAnswer> = {}): Promise<SummaryAnswer> {
  const plan = await planWithSearch(envOf(project), parseSelectors({ ...ASK }), planOptionsOf(S));
  const out = plan.task.validate(says(text), plan.context, plan.inputs, promptOf(plan.task, plan.inputs, plan.context));
  if (!out.ok || out.output !== "text") throw new Error("not a text answer");
  return { id: "orders", fingerprint: plan.digests!.parts[0]!.fingerprint, answer: out.answer, backend: "fake", model: null, sent: { values: [], complete: true }, ...over };
}

describe("who may keep one, and the ways an answer comes in", () => {
  it("a person who may only ask BMO sees the answer, nothing is kept, and they are not told of one that is", async () => {
    const project = await built();
    const { fake, c } = start(project, { users: true });
    const viewer = await c.as("viewer");
    const looked = vi.fn();
    fake.before = () => void (during.look = looked);
    const m = await made(run(viewer));
    // Nobody waits for a look that nothing comes of.
    expect(looked).not.toHaveBeenCalled();
    during.look = null;
    expect([m.text, m.hash]).toEqual([TEXT, undefined]);
    expect(m.notKept).toBe(NOT_YOURS);
    expect(readProposal(project.root, "orders")).toBeNull();

    propose(project);
    const row = async (who: Client) => ((await ok(who.get("/api/digests"))) as DigestsResponse).rows.find((x) => x.id === "orders")!.summary;
    const one = async (who: Client) => {
      const { proposal, summary } = (await ok(who.get("/api/digests/orders"))) as DigestResponse;
      expect(summary?.state).toBe(proposal ? "proposed" : undefined);
      return proposal;
    };
    expect([await row(viewer), await one(viewer)]).toEqual([null, null]);
    for (const name of ["engineer", "architect"]) {
      const who = await c.as(name);
      expect((await row(who))!.state, name).toBe("proposed");
      expect((await one(who))!.text, name).toBe(TEXT);
    }
  });

  it("a read-only server keeps nothing, and neither does one that is given no way to", async () => {
    const project = await built();
    const before = holds(project.root, true);
    const m = await keepSummary(project, await answerOf(project), { by: "Ada", readOnly: true });
    expect([m.notKept, m.text]).toEqual([words.SUMMARY_READ_ONLY, TEXT]);
    expect(holds(project.root, true)).toEqual(before);
    const { c } = start(project, { readOnly: true });
    expect(await made(run(c))).toEqual({ id: "orders", text: TEXT, accepted: null, notKept: words.SUMMARY_READ_ONLY });
    const r = await c.post("/api/digests/orders/summary", { do: "accept", hash: "x" });
    expect(r.status).toBe(403);
    expect(fs.existsSync(proposalFile(project.root))).toBe(false);
  });

  it("the reply of a person's own agent, read from its file or pasted, is kept the same way, and refused the same way", async () => {
    const HANDOFF = { route: "handoff" };
    for (const how of ["file", "pasted"]) {
      const project = await built();
      const c = client(project.root, { users: true });
      const architect = await c.as("architect");
      const pv = (await ok(architect.post("/api/bmo/preview", { ...ASK, ...HANDOFF }))) as BmoPreview;
      await ok(architect.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
      const send = (who: Client, answer: string): Promise<Res> => {
        if (how === "file") fs.writeFileSync(path.join(bmoHandoffDir(project.root), "result.json"), answer);
        return who.post("/api/bmo/handoff/result", how === "file" ? ASK : { ...ASK, reply: `Here it is:\n\`\`\`json\n${answer}\n\`\`\`` });
      };
      const viewer = await made(send(await c.as("viewer"), says(TEXT)));
      expect([viewer.text, viewer.hash], how).toEqual([TEXT, undefined]);
      expect((await made(send(architect, says(`The password = "${SECRET}" is there.`)))).notKept, how).toBe(words.SUMMARY_SECRET);
      expect(readProposal(project.root, "orders"), how).toBeNull();
      const m = await made(send(architect, says(TEXT)));
      expect(m.hash, how).toBe(summaryHash("proposed", readProposal(project.root, "orders")!));
      expect(readProposal(project.root, "orders")!.by, how).toBe("architect");
    }
  });

  describe("a hand-off whose digest moved on before the reply is read", () => {
    /** The code is cited too: a line that is not there any more when the reply is read. */
    const REPLY = citedAnswer([{ text: TEXT, cites: [CITE, { kind: "file", ref: "src/api/orders/place.ts", quote: "return chargeCard(money(1))" }] }]);
    const change = (root: string): void => write(root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    const resultFile = (project: Project): string => path.join(bmoHandoffDir(project.root), "result.json");
    async function written(): Promise<{ project: Project; c: Client }> {
      const project = await built();
      const c = client(project.root);
      const pv = (await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }))) as BmoPreview;
      await ok(c.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
      fs.writeFileSync(resultFile(project), REPLY);
      return { project, c };
    }
    const read = (c: Client, how: string): Promise<Res> => c.post("/api/bmo/handoff/result", how === "file" ? ASK : { ...ASK, reply: REPLY });

    it.each(["file", "pasted"])("the code changed (%s): the answer is checked against the prompt that was sent, shown and kept, and stands as out of date", async (how) => {
      const { project, c } = await written();
      change(project.root);
      const r = await ok(read(c, how));
      expect([r.answer.shown.length, r.answer.shown[0].cites.map((x: { ok: boolean }) => x.ok), r.answer.heldBack]).toEqual([1, [true, true], []]);
      expect([r.summary.hash, r.summary.notKept]).toEqual([summaryHash("proposed", readProposal(project.root, "orders")!), undefined]);
      const one = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
      expect([one.state, one.proposal!.text, one.proposal!.outOfDate]).toEqual(["changed", TEXT, false]);
    });

    it.each(["file", "pasted"])("the digest was built again (%s): the answer is still checked and shown, and not kept, with the reason", async (how) => {
      const { project, c } = await written();
      change(project.root);
      await build(new Project(project.root));
      const r = await ok(read(c, how));
      expect([r.answer.shown.length, r.answer.heldBack, r.summary.notKept]).toEqual([1, [], words.SUMMARY_MOVED_ON]);
      expect([r.summary.text, readProposal(project.root, "orders")]).toEqual([TEXT, null]);
    });

    it("a path of it was closed: it has to be built again first, and that loses nothing", async () => {
      const { project, c } = await written();
      writeIntake(project.root, { mustNotOpen: ["src/api/billing/**"] });
      const no = await read(c, "file");
      expect([no.status, no.json().detail]).toEqual([422, words.notToSummarise("The orders", "closed")]);
      await build(new Project(project.root));
      // Its own files are as they were, and the summary names nothing that is closed.
      const r = await ok(read(c, "file"));
      expect([r.answer.shown.length, r.summary.notKept, r.summary.hash]).toEqual([1, undefined, expect.any(String)]);
    });

    it("dP has nothing of that prompt any more: it says so and where the answer is, and never to build the digest again", async () => {
      const { project, c } = await written();
      change(project.root);
      fs.rmSync(path.join(bmoHandoffDir(project.root), "digests.json"));
      const no = await read(c, "file");
      expect([no.status, no.json().detail]).toEqual([422, words.REPLY_NOT_CHECKED]);
      expect(words.REPLY_NOT_CHECKED).not.toMatch(/build/i);
      expect(fs.readFileSync(resultFile(project), "utf-8")).toBe(REPLY);
    });

    it("a file of the prompt was closed, and the digest was built again without it: the reply is not read, and nothing says which file", async () => {
      const { project, c } = await written();
      writeIntake(project.root, { mustNotOpen: ["src/api/orders/place.ts"] });
      await build(new Project(project.root));
      for (const how of ["file", "pasted"]) {
        const no = await read(c, how);
        expect([no.status, no.json().detail], how).toEqual([422, words.PROMPT_HOLDS_CLOSED]);
      }
      expect(words.PROMPT_HOLDS_CLOSED).not.toMatch(/place/);
      expect(fs.readFileSync(resultFile(project), "utf-8")).toBe(REPLY);
      // dp said that it does not read it, so it stands in the way of no other prompt.
      const body = { task: "explain", element: "orders", lens: "architect" };
      const { hash } = (await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }))) as { hash: string };
      await ok(c.post("/api/bmo/handoff", { ...body, hash }));
      expect(fs.existsSync(resultFile(project))).toBe(false);
    });

    it("dP cannot tell for now which files are closed: it says so, and the answer is still wanted", async () => {
      const { project, c } = await written();
      const intake = path.join(project.root, "architecture", "import", "intake.json");
      fs.mkdirSync(path.dirname(intake), { recursive: true });
      const was = fs.existsSync(intake) ? fs.readFileSync(intake) : null;
      const body = { task: "explain", element: "orders", lens: "architect" };
      const { hash } = (await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }))) as { hash: string };
      fs.writeFileSync(intake, "<<<<<<< HEAD");
      const no = await read(c, "file");
      expect([no.status, no.json().detail]).toEqual([422, expect.stringMatching(/^The answer was not read: the import intake or ignore list has problems/)]);
      if (was) fs.writeFileSync(intake, was);
      else fs.rmSync(intake);
      expect((await c.post("/api/bmo/handoff", { ...body, hash })).status).toBe(409);
      expect((await ok(read(c, "file"))).answer.shown).toHaveLength(1);
    });

    it("of a part with very many lines is kept whole too: a long text is written down once, however many objects it names", async () => {
      const project = await built();
      const n = 400;
      project.edit((ws) => {
        for (let i = 0; i < n; i++) {
          ops.createElement(ws, { kind: "softwareSystem", id: `far-${i}`, name: `Far ${i}` });
          ops.createRelationship(ws, { sourceId: "orders", destinationId: `far-${i}`, description: `Asks number ${i} for the state of every order of the day` });
        }
      });
      const c = client(project.root);
      const pv = (await ok(c.post("/api/bmo/preview", { ...ASK, route: "handoff" }))) as BmoPreview;
      await ok(c.post("/api/bmo/handoff", { ...ASK, hash: pv.hash }));
      const { objects } = readWrittenPrompt(project.root)!.prompt.pack.index;
      expect(objects.size).toBeGreaterThan(n);
      const prompt = Buffer.byteLength(pv.user);
      expect(fs.statSync(path.join(bmoHandoffDir(project.root), "digests.json")).size).toBeLessThan(10 * prompt);
      // The same objects with the same words as in the prompt that is built here.
      expect(objects.get("far-7")!.text).toContain("Asks number 7 for the state of every order of the day");
      fs.writeFileSync(resultFile(project), REPLY);
      change(project.root);
      expect((await ok(read(c, "file"))).summary.hash).toEqual(expect.any(String));
    });

    it("what is kept of the prompt counts only as this computer sealed it, and for that part", async () => {
      const { project, c } = await written();
      const file = path.join(bmoHandoffDir(project.root), "digests.json");
      const sealed = fs.readFileSync(file, "utf-8");
      expect(readWrittenPrompt(project.root)!.prompt.pack.index.facts.has("digest:orders:1")).toBe(true);
      fs.writeFileSync(file, sealed.replace("chargeCard(money(1))", "chargeCard(money(2))"));
      expect(readWrittenPrompt(project.root)).toBeNull();
      fs.writeFileSync(file, sealed);
      const other = (): Promise<Res> => c.post("/api/bmo/handoff/result", { ...ASK, element: "billing" });
      const first = await other();
      expect([first.status, first.json().stale]).toEqual([409, true]);
      // Also when the digest of that other part is out of date: the prompt there was never about it.
      write(project.root, { "src/api/billing/charge.ts": "export function chargeCard() {}\n" });
      const then = await other();
      expect([then.status, then.json().stale]).toEqual([409, true]);
    });
  });

  it("dp bmo run keeps it too, and says where it is", async () => {
    const project = await built();
    const dp = (...args: string[]) =>
      spawnSync(path.resolve("node_modules", ".bin", "tsx"), ["src/cli.ts", "bmo", "run", "digest-summary", project.root, "--element", "orders", ...args], { encoding: "utf-8" });
    const wrote = dp("--yes-send");
    expect(wrote.stderr).toContain("BMO task digest-summary (template digest-summary@1");
    fs.writeFileSync(path.join(bmoHandoffDir(project.root), "result.json"), says(TEXT));
    const r = dp("--read-result");
    expect([r.status, r.stdout.includes(TEXT), r.stderr.includes(words.SUMMARY_KEPT)], r.stderr).toEqual([0, true, true]);
    expect(readProposal(project.root, "orders")!.text).toBe(TEXT);
  }, 30_000);

  it("what let a value through as it is never gets in: with values dP cannot list, nothing is kept, and those it can are masked", async () => {
    const project = await built();
    const m = await keepSummary(project, await answerOf(project, TEXT, { sent: { values: [], complete: false } }), { by: null });
    expect([m.hash, typeof m.notKept]).toEqual([undefined, "string"]);
    const masked = await keepSummary(project, await answerOf(project, "It uses kiwi-42 for that.", { sent: { values: ["kiwi-42"], complete: true } }), { by: null });
    expect(masked.text).not.toContain("kiwi-42");
  });

  it("a name that is more than a name is made one, and no field of the answer says who asked", async () => {
    const project = await built();
    const how: KeepHow = { by: "Ada\n- Accepted by: <b>Bob</b>" };
    await keepSummary(project, await answerOf(project), how);
    expect(readProposal(project.root, "orders")!.by).toBe("Ada - Accepted by: ‹b›Bob‹/b›");
  });
});

describe("a proposal is what this computer sealed", () => {
  it("not one that was changed, of another part, of another project, or of a computer with another key", async () => {
    const [project, second] = [await built(), await built()];
    propose(project);
    const sealed = fs.readFileSync(proposalFile(project.root), "utf-8");
    fs.writeFileSync(proposalFile(project.root, "billing"), sealed);
    expect(readProposal(project.root, "billing")).toBeNull();
    fs.mkdirSync(path.dirname(proposalFile(second.root)), { recursive: true });
    fs.writeFileSync(proposalFile(second.root), sealed);
    expect(readProposal(second.root, "orders")).toBeNull();
    for (const text of [
      "",
      "{}",
      JSON.stringify({ text: TEXT, by: null, at: DAY, fingerprint: printOf(project), backend: null, model: null }),
      sealed.replace("charges", "steals"),
      sealed.slice(0, -4),
      "x".repeat(50_000),
    ]) {
      fs.writeFileSync(proposalFile(project.root), text);
      expect(readProposal(project.root, "orders"), text.slice(0, 30)).toBeNull();
    }
    fs.writeFileSync(proposalFile(project.root), sealed);
    expect(readProposal(project.root, "orders")!.text).toBe(TEXT);
    // A link to it is not followed either.
    const outside = path.join(tmpDir(), "orders.json");
    fs.writeFileSync(outside, sealed);
    fs.rmSync(proposalFile(project.root));
    fs.symlinkSync(outside, proposalFile(project.root));
    expect(readProposal(project.root, "orders")).toBeNull();
  });

  it("nothing is written or removed through a link in the place of a folder", async () => {
    for (const [at, to] of [
      [".dp/digests/proposed", "proposed"],
      [".dp/digests", "digests"],
    ] as const) {
      const project = await built();
      const answer = await answerOf(project);
      const away = tmpDir();
      write(away, { "orders.json": "OUTSIDE\n", "proposed/orders.json": "OUTSIDE\n" });
      const before = holds(away, true);
      fs.rmSync(path.join(project.root, at), { recursive: true, force: true });
      fs.symlinkSync(away, path.join(project.root, at));
      const m = await keepSummary(new Project(project.root), answer, { by: null });
      expect([m.hash, typeof m.notKept], to).toEqual([undefined, "string"]);
      expect(readProposal(project.root, "orders"), to).toBeNull();
      expect(holds(away, true), to).toEqual(before);
    }
  });
});

const decide = (c: Client, body: object, id = "orders"): Promise<Res> => c.post(`/api/digests/${id}/summary`, body);

describe("accepting and discarding", () => {
  it("what is written is plain, whoever asks for it: the name is made one, and any other text is refused", async () => {
    const project = await built();
    accept(project, { by: "Ada\n- Accepted on: <b>never</b>" });
    expect(readAccepted(digestsDir(project.root), "orders")).toMatchObject({ by: "Ada - Accepted on: ‹b›never‹/b›", at: DAY });
    fs.rmSync(summaryFile(project.root));
    for (const text of ["", "# A heading", "two\nlines", "<b>it</b>", "word ".repeat(301).trim(), `It has password = "${SECRET}" in it.`]) {
      expect(() => accept(project, { text }), text.slice(0, 20)).toThrow(words.SUMMARY_NOT_PLAIN);
      expect(() => propose(project, text), text.slice(0, 20)).toThrow(words.SUMMARY_NOT_PLAIN);
    }
    expect([fs.existsSync(summaryFile(project.root)), fs.existsSync(proposalFile(project.root))]).toEqual([false, false]);
  });

  it("accepting writes it into the project's files, with the name and the day of the server, and the proposal is gone", async () => {
    const project = await built();
    const hash = propose(project);
    const c = client(project.root, { users: true });
    const one = (await ok(decide(await c.as("architect"), { do: "accept", hash }))) as DigestResponse;
    const today = isoDay(new Date());
    expect(one.accepted).toMatchObject({ text: TEXT, by: "architect", at: today, outOfDate: false });
    expect([one.proposal, one.summary]).toEqual([null, { state: "accepted", by: "architect", at: today }]);
    expect(fs.existsSync(proposalFile(project.root))).toBe(false);
    expect(fs.readFileSync(summaryFile(project.root), "utf-8").split("\n").slice(0, 8)).toEqual([
      "# Summary of `orders`",
      "",
      "- Accepted by: architect",
      `- Accepted on: ${today}`,
      `- Made from the digest: ${printOf(project)}`,
      `- ${words.SUMMARY_NOTE}`,
      "",
      TEXT,
    ]);
    // Nothing says that somebody verified it (COD-03).
    expect(fs.readFileSync(summaryFile(project.root), "utf-8")).not.toMatch(/verif|check/i);
  });

  it("without sign-in the name is the one git has on this computer", async () => {
    const project = await built();
    gitInit(project.root, ".dp/\n");
    execFileSync("git", ["config", "user.name", "Grace"], { cwd: project.root });
    await ok(decide(client(project.root), { do: "accept", hash: propose(project) }));
    expect(readAccepted(digestsDir(project.root), "orders")!.by).toBe("Grace");
  });

  it("no request says who, when or what: only what to do and which summary was seen", async () => {
    const project = await built();
    const hash = propose(project);
    const c = client(project.root);
    for (const more of [{ by: "Bob" }, { at: "2020-01-01" }, { text: "Mine." }, { draft: true }, { id: "billing" }])
      expect((await decide(c, { do: "accept", hash, ...more })).status, JSON.stringify(more)).toBe(422);
    for (const body of [{}, { do: "accept" }, { hash }, { do: "write", hash }, { do: "accept", hash: 1 }, { do: ["accept"], hash }]) {
      const r = await decide(c, body);
      expect([r.status, r.json().detail], JSON.stringify(body)).toEqual([422, words.SUMMARY_DO]);
    }
    expect([fs.existsSync(summaryFile(project.root)), readProposal(project.root, "orders")!.text]).toEqual([false, TEXT]);
  });

  it("only the summary that the person saw: another one by now is refused, also one with the same words from another digest", async () => {
    const project = await built();
    const c = client(project.root);
    const first = propose(project);
    propose(project, "Written again.");
    for (const what of ["accept", "discard"]) {
      const r = await decide(c, { do: what, hash: first });
      expect([r.status, r.json().detail], what).toEqual([409, words.SUMMARY_OTHER]);
    }
    const same = summaryHash("proposed", writeProposal(project.root, "orders", { text: TEXT, by: null, at: DAY, fingerprint: "0".repeat(64), backend: null, model: null }));
    expect(same).not.toBe(first);
    expect((await decide(c, { do: "accept", hash: first })).status).toBe(409);
    // One that is written while dp looks.
    propose(project);
    during.look = () => void propose(project, "Written meanwhile.");
    expect((await decide(c, { do: "accept", hash: first })).status).toBe(409);
    expect(fs.existsSync(summaryFile(project.root))).toBe(false);
    expect(readProposal(project.root, "orders")!.text).toBe("Written meanwhile.");
  });

  it("an accepted one is not accepted again, and a new proposal stands beside it until a person decides", async () => {
    const project = await built();
    const old = accept(project, { text: "The old one." });
    const c = client(project.root);
    expect((await decide(c, { do: "accept", hash: old })).status).toBe(409);
    const hash = propose(project);
    const both = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
    expect([both.accepted!.text, both.proposal!.text, both.summary!.state]).toEqual(["The old one.", TEXT, "proposed"]);
    // Discarding what BMO wrote leaves what a person accepted.
    const left = (await ok(decide(c, { do: "discard", hash }))) as DigestResponse;
    expect([left.accepted!.text, left.proposal, left.summary!.state]).toEqual(["The old one.", null, "accepted"]);
    expect((await ok(decide(c, { do: "accept", hash: propose(project) }))).accepted.text).toBe(TEXT);
  });

  it("who accepts a proposal never writes over a summary that came into the project after they saw it", async () => {
    const project = await built();
    const c = client(project.root);
    propose(project);
    const { hash } = ((await ok(c.get("/api/digests/orders"))) as DigestResponse).proposal!;
    accept(project, { text: "A colleague's, from a pull." });
    for (const what of ["accept", "discard"]) {
      const late = await decide(c, { do: what, hash });
      expect([late.status, late.json().detail], what).toEqual([409, words.SUMMARY_OTHER]);
    }
    // Who looks again sees both, and may.
    const both = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
    expect([both.accepted!.text, both.proposal!.text]).toEqual(["A colleague's, from a pull.", TEXT]);
    expect((await ok(decide(c, { do: "accept", hash: both.proposal!.hash }))).accepted.text).toBe(TEXT);
  });

  it("who discards a proposal that somebody else accepted meanwhile does not remove the accepted one", async () => {
    const project = await built();
    const c = client(project.root);
    const hash = propose(project);
    await ok(decide(c, { do: "accept", hash }));
    const late = await decide(c, { do: "discard", hash });
    expect([late.status, late.json().detail]).toEqual([409, words.SUMMARY_OTHER]);
    expect(readAccepted(digestsDir(project.root), "orders")!.text).toBe(TEXT);
  });

  it("the accepted one can go while a proposal waits, and takes only its own leftover with it", async () => {
    const project = await built();
    const c = client(project.root);
    const hash = accept(project, { text: "The old one." });
    propose(project);
    const left = (await ok(decide(c, { do: "discard", hash }))) as DigestResponse;
    expect([left.accepted, left.proposal!.text]).toEqual([null, TEXT]);
    // Accepted, and its proposal could not be removed: with the accepted one it goes too, and does not wait again.
    const again = accept(project);
    expect((await ok(decide(c, { do: "discard", hash: again }))).summary).toBeNull();
    expect(readProposal(project.root, "orders")).toBeNull();
  });

  it("discarding with no proposal removes the accepted one; a file that a person changed or wrote is no summary of dP's and stays", async () => {
    const project = await built();
    const c = client(project.root);
    const gone = (await ok(decide(c, { do: "discard", hash: accept(project) }))) as DigestResponse;
    expect([gone.accepted, gone.summary, fs.existsSync(summaryFile(project.root))]).toEqual([null, null, false]);
    const none = await decide(c, { do: "discard", hash: "x" });
    expect([none.status, none.json().detail]).toEqual([422, words.SUMMARY_NONE]);

    const hash = accept(project);
    for (const text of [fs.readFileSync(summaryFile(project.root), "utf-8").replace("charges", "steals"), "# My own notes\n"]) {
      fs.writeFileSync(summaryFile(project.root), text);
      expect((await ok(c.get("/api/digests/orders"))).accepted).toBeNull();
      const no = await decide(c, { do: "discard", hash });
      expect([no.status, no.json().detail]).toEqual([422, words.hiddenSummaries(false, ["orders.summary.md"])]);
      const r = await decide(c, { do: "accept", hash: propose(project) });
      expect([r.status, r.json().detail]).toEqual([422, words.summaryInTheWay("orders.summary.md")]);
      expect(fs.readFileSync(summaryFile(project.root), "utf-8")).toBe(text);
      expect(readProposal(project.root, "orders")).not.toBeNull();
      fs.rmSync(proposalFile(project.root));
    }
  });

  it("an accepted one that is not shown is spoken of in the list, in the digest and in the build, by the name of its file alone", async () => {
    const project = await built();
    const c = client(project.root);
    const row = async (): Promise<DigestsResponse["rows"][number]> => ((await ok(c.get("/api/digests"))) as DigestsResponse).rows.find((r) => r.id === "orders")!;
    accept(project);
    expect((await row()).hiddenSummary).toBeUndefined();
    expect((await build(project)).notes).toEqual([]);

    // Somebody changed it: it is named and left.
    fs.writeFileSync(summaryFile(project.root), fs.readFileSync(summaryFile(project.root), "utf-8").replace("charges", "STEALS"));
    const changed = words.hiddenSummaries(false, ["orders.summary.md"]);
    expect(changed).toContain("architecture/import/digests/orders.summary.md");
    expect([(await row()).summary, (await row()).hiddenSummary]).toEqual([null, { why: changed }]);
    expect((await ok(c.get("/api/digests/orders"))).hiddenSummary).toEqual({ why: changed });
    expect((await build(project)).notes).toEqual([changed]);
    expect((await build(project, { ids: ["billing"] })).notes).toEqual([]);

    // A path that it names was closed: it can be removed.
    fs.rmSync(summaryFile(project.root));
    const hash = accept(project, { text: "ACCEPTED, see tools/loose.ts for it." });
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    const closed = words.hiddenSummaries(true, ["orders.summary.md"]);
    expect((await build(project)).notes).toEqual([closed]);
    const one = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
    expect([one.state, one.accepted, one.summary, one.hiddenSummary]).toEqual(["current", null, null, { why: closed, hash }]);
    expect(JSON.stringify([one, await row()])).not.toMatch(/ACCEPTED|loose/);
    // The terminal names the command that removes it, unless a proposal waits: that one would be asked about.
    const status = async (): Promise<string> => digestStatusText(await ok(c.get("/api/digests")));
    expect(await status()).toContain(`${closed} ${words.removeWith("orders")}`);
    propose(project);
    expect(await status()).toContain(closed);
    expect(await status()).not.toContain(words.removeWith("orders"));
    fs.rmSync(proposalFile(project.root));
    const after = (await ok(decide(c, { do: "discard", hash }))) as DigestResponse;
    expect([after.hiddenSummary, fs.existsSync(summaryFile(project.root))]).toEqual([undefined, false]);
  });

  it("who accepts an answer that takes the place of one that is not shown is told of that one with it", async () => {
    const project = await built();
    const old = accept(project, { text: "It starts tools/loose.ts first." });
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    await build(project);
    const { c } = start(project);
    const m = await made(run(c));
    expect([m.accepted, m.hiddenSummary]).toEqual([null, { why: words.hiddenSummaries(true, ["orders.summary.md"]), hash: old }]);
    const one = (await ok(decide(c, { do: "accept", hash: m.hash }))) as DigestResponse;
    expect([one.accepted!.text, one.hiddenSummary]).toEqual([TEXT, undefined]);
  });

  it("needs `edit` on main, whatever version is shown, and asks again when dP has looked", async () => {
    const project = await built();
    const c = client(project.root, { users: true });
    const [architect, engineer] = [await c.as("architect"), await c.as("engineer")];
    const { id } = await ok(engineer.post("/api/drafts", { title: "Mine" }));
    const hash = propose(project);
    const looked = vi.fn();
    during.look = looked;
    for (const who of [engineer, engineer.at(`draft:${id as string}`), await c.as("viewer")])
      for (const what of ["accept", "discard"]) expect((await decide(who, { do: what, hash })).status).toBe(403);
    expect(looked).not.toHaveBeenCalled();
    expect((await decide(c, { do: "accept", hash })).status).toBe(401);
    during.look = () => saveRoles(project.root, roles({ architect: { permissions: ["open", "import"] } }), null);
    expect((await decide(architect, { do: "accept", hash })).status).toBe(403);
    expect(fs.existsSync(summaryFile(project.root))).toBe(false);
    saveRoles(project.root, roles(), null);
    // It takes no other right, and from a draft it is main's all the same.
    saveRoles(project.root, roles({ architect: { permissions: ["open", "edit"] } }), null);
    expect((await ok(decide(architect.at(`draft:${id as string}`), { do: "accept", hash }))).accepted.text).toBe(TEXT);
  });

  it("a role with a list: neither is read nor decided about", async () => {
    const project = await built();
    const hash = propose(project);
    saveRoles(project.root, roles({ architect: { cannotSee: ["Access: Secret"] } }), null);
    const architect = await client(project.root, { users: true }).as("architect");
    for (const r of [await decide(architect, { do: "accept", hash }), await architect.get("/api/digests/orders"), await architect.get("/api/digests")]) {
      expect([r.status, r.json().detail]).toEqual([403, NEEDS_WHOLE]);
    }
    expect(readProposal(project.root, "orders")).not.toBeNull();
  });

  it("no such part, no digest that may be shown", async () => {
    const project = await built();
    const hash = propose(project);
    const c = client(project.root);
    for (const id of ["nope", "..%2F..%2Forders", "shop"]) expect((await decide(c, { do: "accept", hash }, id)).status, id).toBe(404);
    writeIntake(project.root, { mustNotOpen: ["src/api/billing/**"] });
    for (const what of ["accept", "discard"]) {
      const r = await decide(c, { do: what, hash });
      expect([r.status, r.json().detail]).toEqual([422, words.SUMMARY_CLOSED]);
    }
    expect(readProposal(project.root, "orders")).not.toBeNull();
    // Closed while dp looks.
    writeIntake(project.root, {});
    during.look = () => writeIntake(project.root, { mustNotOpen: ["src/api/billing/**"] });
    expect((await decide(c, { do: "accept", hash })).status).toBe(422);
    expect(fs.existsSync(summaryFile(project.root))).toBe(false);
  });
});

describe("reading what the project's files say", () => {
  const good: AcceptedSummary = { text: TEXT, by: "Ada", at: DAY, fingerprint: "a".repeat(64) };
  /** A file that dp's own mark is on, whatever it holds. */
  const forged = (over: { title?: string; by?: string; at?: string; print?: string; note?: string; text?: string; after?: string; mark?: string }): string =>
    withMark(
      over.mark ?? "summary-orders",
      [
        over.title ?? "# Summary of `orders`",
        "",
        `- Accepted by: ${over.by ?? "Ada"}`,
        `- Accepted on: ${over.at ?? DAY}`,
        `- Made from the digest: ${over.print ?? good.fingerprint}`,
        `- ${over.note ?? words.SUMMARY_NOTE}`,
        "",
        over.text ?? TEXT,
        `${over.after ?? ""}`,
      ].join("\n"),
    )!;

  it("only the very form that dP writes: anything else in it, and it is no summary", async () => {
    const project = await built();
    const dir = digestsDir(project.root);
    const read = (text: string): AcceptedSummary | null => {
      fs.writeFileSync(summaryFile(project.root), text);
      return readAccepted(dir, "orders");
    };
    expect(read(forged({}))).toEqual(good);
    expect(read(forged({ by: "?" }))).toEqual({ ...good, by: null });
    const bad: Record<string, string> = {
      "of another part": forged({ title: "# Summary of `billing`" }),
      "with the mark of another part": forged({ mark: "summary-billing" }),
      "no day": forged({ at: "yesterday" }),
      "a day with more after it": forged({ at: `${DAY} by the board` }),
      "no fingerprint": forged({ print: "abc" }),
      nobody: forged({ by: "" }),
      "a name with a tag": forged({ by: "<img src=x>" }),
      "a name that is a link": forged({ by: "[Ada](http://x.example)" }),
      "a name that is too long": forged({ by: "A".repeat(101) }),
      "it says more than that": forged({ note: `${words.SUMMARY_NOTE} It was verified.` }),
      "a tag": forged({ text: "It <b>takes</b> an order." }),
      "a picture": forged({ text: "It ![takes](http://x.example/p.png) an order." }),
      "a link": forged({ text: "It [takes](http://x.example) an order." }),
      "a heading": forged({ text: "# It takes an order." }),
      "a second paragraph": forged({ text: `${TEXT}\n\nAnd more.` }),
      nothing: forged({ text: "" }),
      "too long": forged({ text: "word ".repeat(301).trim() }),
      "something below": forged({ after: "\nMore.\n" }),
      "a direction sign": forged({ text: "It takes \u202Ean order." }),
      "other line ends": forged({}).replaceAll("\n", "\r\n"),
      "no mark": forged({}).split("<!--")[0]!,
      "changed since": forged({}).replace("charges", "steals"),
      empty: "",
      "far too large": `${forged({})}${"x".repeat(20_000)}`,
    };
    for (const [what, text] of Object.entries(bad)) expect(read(text), what).toBeNull();
    // A secret that somebody wrote into it by hand, with a mark that fits.
    const mine = forged({ text: "It reads KEY for that." });
    expect(read(mine)).not.toBeNull();
    const { createHash } = await import("node:crypto");
    const above = mine.slice(0, mine.indexOf("\n<!-- dp ")).replace("KEY", 'password = "Sup3rS3cretPw!"');
    expect(read(`${above}\n<!-- dp summary-orders ${createHash("sha256").update(above).digest("hex").slice(0, 16)} -->\n`)).toBeNull();
    // The same way with nothing wrong in it is read: only the secret refused it.
    const fine = above.replace('password = "Sup3rS3cretPw!"', "a key");
    expect(read(`${fine}\n<!-- dp summary-orders ${createHash("sha256").update(fine).digest("hex").slice(0, 16)} -->\n`)).not.toBeNull();
  });

  it("no link is followed: not for reading, writing or removing", async () => {
    const project = await built();
    const away = tmpDir();
    const target = path.join(away, "orders.summary.md");
    fs.writeFileSync(target, forged({}));
    const before = holds(away, true);
    fs.symlinkSync(target, summaryFile(project.root));
    const c = client(project.root);
    expect((await ok(c.get("/api/digests/orders"))).accepted).toBeNull();
    expect((await decide(c, { do: "discard", hash: summaryHash("accepted", good) })).status).toBe(422);
    expect(fs.lstatSync(summaryFile(project.root)).isSymbolicLink()).toBe(true);
    // dp says that it leaves the link, and so it does.
    expect((await decide(c, { do: "accept", hash: propose(project) })).json().detail).toBe(words.summaryInTheWay("orders.summary.md"));
    expect(fs.lstatSync(summaryFile(project.root)).isSymbolicLink()).toBe(true);
    expect(holds(away, true)).toEqual(before);
    // A folder in its place is no summary.
    fs.rmSync(summaryFile(project.root));
    fs.mkdirSync(summaryFile(project.root));
    expect(readAccepted(digestsDir(project.root), "orders")).toBeNull();
    expect((await decide(c, { do: "accept", hash: propose(project) })).status).toBe(422);
  });

  it("neither summary is told of while the digest is closed or cannot be read, and one that names a closed path itself is not there", async () => {
    const project = await built();
    accept(project, { text: "ACCEPTED one." });
    propose(project, "PROPOSED one.");
    const c = client(project.root);
    const told = async (): Promise<string> => JSON.stringify([await ok(c.get("/api/digests/orders")), ((await ok(c.get("/api/digests"))) as DigestsResponse).rows.find((r) => r.id === "orders")]);
    expect(await told()).toMatch(/ACCEPTED.*PROPOSED/);
    writeIntake(project.root, { mustNotOpen: ["src/api/billing/**"] });
    expect(await told()).not.toMatch(/ACCEPTED|PROPOSED|"proposed"|"accepted":\{/);
    writeIntake(project.root, {});
    const record = fs.readFileSync(recordFile(project.root, "orders"), "utf-8");
    fs.writeFileSync(recordFile(project.root, "orders"), "{}");
    expect(await told()).not.toMatch(/ACCEPTED|PROPOSED|"proposed"|"accepted":\{/);
    fs.writeFileSync(recordFile(project.root, "orders"), record);
    accept(project, { text: "ACCEPTED, see tools/loose.ts for it." });
    expect(await told()).toContain("tools/loose.ts");
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    const now = await told();
    expect(now).not.toMatch(/ACCEPTED|loose/);
    expect(now).toContain("PROPOSED");
    // What git ignores by now closes it too, and only a look knows that.
    writeIntake(project.root, {});
    gitInit(project.root, "src/api/orders/\n");
    expect(await told()).not.toMatch(/ACCEPTED|PROPOSED/);
  });

  it("building the digest again keeps the accepted one, and says that it is out of date", async () => {
    const project = await built();
    accept(project);
    const before = fs.readFileSync(summaryFile(project.root), "utf-8");
    const c = client(project.root);
    expect((await ok(c.get("/api/digests/orders"))).accepted.outOfDate).toBe(false);
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    await ok(c.post("/api/digests/build", {}));
    const one = (await ok(c.get("/api/digests/orders"))) as DigestResponse;
    expect([one.state, one.accepted!.outOfDate, one.summary!.outOfDate]).toEqual(["current", true, true]);
    expect(fs.readFileSync(summaryFile(project.root), "utf-8")).toBe(before);
    // Of a digest that moved on, a person may still accept what was made from the one before: it then says so.
    const hash = summaryHash(
      "proposed",
      writeProposal(project.root, "orders", { text: "From before.", by: null, at: DAY, fingerprint: "b".repeat(64), backend: null, model: null }),
      readAccepted(digestsDir(project.root), "orders"),
    );
    expect((await ok(decide(c, { do: "accept", hash }))).accepted).toMatchObject({ text: "From before.", outOfDate: true });
  });

  it("a look writes nothing, whatever it finds", async () => {
    const project = await built();
    accept(project);
    propose(project);
    fs.writeFileSync(summaryFile(project.root, "billing"), "not dP's\n");
    const c = client(project.root);
    await ok(c.get("/api/digests"));
    const before = holds(project.root, true);
    for (const url of ["/api/digests", "/api/digests/orders", "/api/digests/billing"]) await ok(c.get(url));
    expect((await c.get("/api/context", { target: "orders", for: "code" })).text).toContain("## digests");
    expect(holds(project.root, true)).toEqual(before);
  });

  it("a proposal that was accepted and is still there is not shown a second time", async () => {
    const project = await built();
    propose(project);
    accept(project);
    const one = (await ok(client(project.root).get("/api/digests/orders"))) as DigestResponse;
    expect([one.proposal, one.summary!.state]).toEqual([null, "accepted"]);
  });
});
