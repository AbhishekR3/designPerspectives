/** What a person whose role has a "Cannot see" list can try on purpose: versions in which nothing says that a part is hidden now, many guesses in one request, names that are taken, files by their hash, the order in which people ask, and a role that changes meanwhile (Wave 19, SEC-04). */

import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project } from "../../src/core/project.js";
import { saveRoles } from "../../src/core/roles.js";
import { allViews } from "../../src/core/workspace.js";
import { NEEDS_WHOLE, PARTS_HIDDEN } from "../../src/shared/hidingWords.js";
import { WITHHELD } from "../../src/shared/permissions.js";
import { ok, type Client } from "./helpers.js";
import {
  BY_VERSION,
  copyOf,
  everything,
  git,
  hiddenNames,
  inventedNames,
  keptDir,
  leakProject,
  leaks,
  READS,
  ROLES,
  seenNames,
  serve,
  signIn,
  walk,
  type LeakIds,
  type LeakPlace,
  type Names,
  type Said,
} from "./visibilityLeakFixture.js";

const made = keptDir();
const start = path.join(made.dir, "start");
let ids: LeakIds;

beforeAll(async () => {
  fs.mkdirSync(start);
  ids = await leakProject(start);
}, 60_000);
afterAll(() => made.drop());

const place = (name: string): Promise<LeakPlace> => signIn(copyOf(start, path.join(made.dir, name)), ids);
const few = (): Names => ({
  ...seenNames(ids),
  element: ["web", "api"],
  line: ["page--orders"],
  diagram: ["containers-shop", "flow-buy"],
  decision: ["0004"],
  words: ["vault"],
  file: ["src/web/page.ts"],
  folder: ["src"],
});
/** The reads that take no time: not those that search, or ask for many versions. */
const quick = [...BY_VERSION].filter((key) => !["GET /api/backtrack", "GET /api/context", "GET /api/find", "POST /api/bmo/preview"].includes(key));

/**
 * A flow, a sticky note and a decision that main says are about a hidden part. An older commit has them from before they were, and a draft
 * makes them about something else: there nothing in the version itself says that they are hidden now. What main hides stays hidden in
 * every version (the elements, the lines, the decisions and the code of main do).
 */
describe("what main hides, in a version that has it about something visible", () => {
  const WORDS = { "a decision": /ZQXmoveddecision|ZQXmovedcontext/, "a flow": /ZQXmovedflow|ZQXmovedwords/, "a sticky note": /ZQXmovednote/ };
  const versions: Record<string, Said[]> = {};
  let all: Said[];

  beforeAll(async () => {
    const { dir, arch, nina } = await place("moved");
    const about = async (at: Client, line: string, element: string): Promise<void> => {
      await ok(at.put("/api/flows/flow-zqxmovedflow", { steps: [{ relationshipId: line, description: "A step" }] }));
      await ok(at.patch(`/api/diagrams/containers-shop/stickies/${note}`, { on: element }));
      await ok(at.put(`/api/decisions/${decision}`, { affects: [element] }));
    };
    await ok(arch.post("/api/flows", { title: "ZQXmovedflow", description: "ZQXmovedwords" }));
    const note: string = (await ok(arch.post("/api/diagrams/containers-shop/stickies", { text: "ZQXmovednote", x: 1, y: 1 }))).id;
    await ok(arch.post("/api/decisions", { title: "ZQXmoveddecision", context: "ZQXmovedcontext", status: "accepted" }));
    const decision: string = (await ok(arch.get("/api/decisions"))).find((d: { title: string }) => d.title === "ZQXmoveddecision").id;
    await about(arch, "page--orders", "web");
    git(dir, "add", "-A", "--", "architecture/workspace.json", "architecture/designperspectives.json", "architecture/decisions");
    git(dir, "commit", "-q", "-m", "A flow, a note and a decision");
    git(dir, "tag", "earlier");
    await about(arch, "payments--zqxkeysid", "zqxvaultid");

    const names: Names = { ...few(), diagram: ["containers-shop", "flow-zqxmovedflow"], decision: ["0004", decision], words: ["ZQXmoved"] };
    const keys = [...quick, "GET /api/find", "GET /api/context"];
    const inMain = await walk(nina, names, [["main"]], keys);
    for (const word of Object.values(WORDS)) expect(leaks(inMain, word)).toEqual([]); // main hides all three
    const known = new Set<string>((await ok(nina.get("/api/state"))).drafts.map((d: { id: string }) => d.id));
    const { id } = await ok(arch.post("/api/drafts", { title: "Tidy up" }));
    await about(arch.at(`draft:${id}`), "page--orders", "web");
    const hers = `draft:${(await ok(nina.get("/api/state"))).drafts.find((d: { id: string }) => !known.has(d.id)).id}`;
    versions["an older commit"] = await walk(nina, names, [["ref:earlier"], ["ref:earlier", "main"], ["main", "ref:earlier"]], keys);
    versions["a draft"] = await walk(nina, names, [[hers], [hers, "main"], [hers, "base"], ["main", hers]], keys);
    versions["the history of commits"] = await walk(nina, names, [["main"]], ["GET /api/history"]);
    all = [...(await walk(arch, names, [["ref:earlier"]], keys)), ...(await walk(arch, names, [[`draft:${id}`]], keys))];
  }, 60_000);

  it.each(Object.keys(WORDS).flatMap((what) => ["an older commit", "a draft", "the history of commits"].map((where) => [what, where] as const)))("%s stays hidden in %s", (what, where) => {
    const word = WORDS[what as keyof typeof WORDS];
    expect(leaks(all, word).length, "who sees everything is told").toBeGreaterThan(3);
    expect(leaks(versions[where]!, word)).toEqual([]);
  });
});

describe("what only one of the versions on screen hides", () => {
  /** What `nina` calls the draft that `arch` makes, and what she is told of `about` in it. */
  const newDraft = async ({ arch, nina }: LeakPlace, change: (at: Client) => Promise<unknown>): Promise<{ real: string; hers: string }> => {
    const list = async (): Promise<string[]> => (await ok(nina.get("/api/state"))).drafts.map((d: { id: string }) => `draft:${d.id}`);
    const known = await list();
    const real = `draft:${(await ok(arch.post("/api/drafts", { title: "Tidy up" }))).id}`;
    await change(arch.at(real));
    const [hers, ...more] = (await list()).filter((d) => !known.includes(d));
    expect([hers, more]).toEqual([expect.stringMatching(/^draft:hidden-/), []]);
    return { real, hers: hers! };
  };

  it("a part that a draft hides is not told as new or gone when main is beside it, whichever of the two is shown", async () => {
    const p = await place("hides-more");
    // The bank is there for everybody in main. Its new words are of the draft alone.
    const { real, hers } = await newDraft(p, (at) => ok(at.patch("/api/elements/bank", { description: "Behind the counter", tags: { "Data class": "Restricted" } })));
    expect((await ok(p.nina.get("/api/state"))).elements.map((e: { id: string }) => e.id)).toContain("bank");
    for (const [model, compare] of [
      ["main", "draft"],
      ["draft", "main"],
      ["draft", "base"],
    ]) {
      const at = (who: Client, draft: string): Client => who.at(model === "draft" ? draft : "main", compare === "draft" ? draft : compare);
      for (const url of ["/api/changes", "/api/state", "/api/diagrams/landscape"]) {
        expect((await at(p.arch, real).get(url)).text, `${url} for who sees everything`).toMatch(/"bank"/);
        const told = await at(p.nina, hers).get(url);
        expect([told.status, /"(id|name)":"bank"|payments--bank|Behind the counter/i.exec(told.text)?.[0]], `${url} [${model} against ${compare}]`).toEqual([200, undefined]);
      }
    }
  });

  it("a part that was hidden when a draft was made stays hidden in it, after the draft took its tag away and main has it no more", async () => {
    const p = await place("hidden-then");
    await ok(p.arch.post("/api/elements", { kind: "softwareSystem", id: "zqxgoneid", name: "ZQXgonename" }));
    const { id } = (await ok(p.arch.get("/api/state"))).elements.find((e: { name: string }) => e.name === "ZQXgonename");
    await ok(p.arch.patch(`/api/elements/${id}`, { tags: { "Data class": "Restricted" } }));
    const { real, hers } = await newDraft(p, (at) => ok(at.patch(`/api/elements/${id}`, { description: "ZQXgonewords", tags: { "Data class": null } })));
    await ok(p.arch.delete(`/api/elements/${id}`));
    const keys = [...quick, "GET /api/find", "GET /api/context"];
    const versions = (draft: string): [string, string?][] => [[draft], [draft, "main"], [draft, "base"], ["main", draft]];
    const word = /ZQXgone/i;
    expect(leaks(await walk(p.arch, few(), versions(real), keys), word).length).toBeGreaterThan(5);
    expect(leaks(await walk(p.nina, few(), versions(hers), keys), word)).toEqual([]);
  });
});

describe("guesses", () => {
  const boxes = (dir: string): unknown => allViews(new Project(dir).workspace).flatMap((v) => v.elements.filter((e) => /zqx/.test(e.id)).map((e) => [v.key, e.id, e.x, e.y]));

  it("a thousand IDs in one request that places boxes, sizes or lines: hidden ones are passed over like invented ones, and none is moved", async () => {
    const { dir, nina } = await place("guesses");
    const [hidden, invented] = [hiddenNames(ids), inventedNames(hiddenNames(ids))];
    const many = (n: Names): string[] => [...n.element, ...n.line, ...n.line.map((l) => `derived:${l.replace("--", "->")}`), ...Array.from({ length: 1000 }, (_, i) => `guess-${i}`), "web"];
    const each = (list: string[], value: unknown) => Object.fromEntries(list.map((id) => [id, value]));
    const was = boxes(dir);
    expect(was).not.toEqual([]);
    for (const key of ["landscape", "containers-shop", "components-api"])
      for (const [url, body] of [
        [`/api/diagrams/${key}/positions`, (l: string[]) => ({ positions: each(l, { x: 11, y: 12 }) })],
        [`/api/diagrams/${key}/layout`, (l: string[]) => ({ sizes: each(l, { w: 210, h: 90 }) })],
        [`/api/diagrams/${key}/layout`, (l: string[]) => ({ edges: each(l, { labelT: 0.3 }) })],
        [`/api/diagrams/${key}/layout`, (l: string[]) => ({ positions: each(l, null) })],
      ] as const) {
        const [a, b] = [await nina.put(url, body(many(hidden))), await nina.put(url, body(many(invented)))];
        expect([a.status, a.text], `${url} ${JSON.stringify(body(["web"]))}`).toEqual([b.status, b.text]);
        expect(a.status, a.text).toBeLessThan(500);
        expect(a.text).not.toMatch(/zqx|guess-/i);
      }
    expect(boxes(dir)).toEqual(was);
  });

  it.each([
    ["a system", "/api/elements", { kind: "softwareSystem", name: "zqxvaultid" }],
    ["a container of another system", "/api/elements", { kind: "container", name: "zqxkeysid", parentId: "bank" }],
    ["a component", "/api/elements", { kind: "component", name: "zqxledgerid", parentId: "web" }],
    ["a flow", "/api/flows", { title: "ZQXflowtitle" }],
  ])("a name that a hidden part has, given to %s: one sentence, no second ID that says it is taken, and nothing written", async (what, url, body) => {
    const { dir, nina } = await place(`taken-${what.split(" ")[1]}`);
    const file = path.join(dir, "architecture/workspace.json");
    const was = fs.readFileSync(file, "utf8");
    const r = await nina.post(url, body);
    expect([r.status, r.json()]).toEqual([422, { detail: PARTS_HIDDEN }]);
    expect(fs.readFileSync(file, "utf8")).toBe(was);
  });

  it("a file that only a hidden part has is not attached to a decision, a reply or a comment by its hash: the words are those for a hash that nothing has", async () => {
    const { arch, nina } = await place("hashes");
    const [closed, none] = [ids.files.closed, inventedNames(hiddenNames(ids)).hash[0]!];
    const mine = (await ok(nina.post("/api/comments", { kind: "comment", target: { type: "element", id: "web" }, text: "Hers" }))).id as string;
    const asks: [string, string, (attachments: unknown) => object][] = [
      ["PUT", "/api/decisions/0004", (attachments) => ({ attachments })],
      ["POST", "/api/decisions", (attachments) => ({ title: "With a file", attachments })],
      ["POST", `/api/comments/${ids.threads.open}/replies`, (attachments) => ({ text: "See", attachments })],
      ["PATCH", `/api/comments/${mine}`, (attachments) => ({ attachments })],
    ];
    for (const [method, url, body] of asks) {
      const with_ = (hash: string): object => body({ add: [{ hash, name: "a.txt" }] });
      const [a, b] = [await nina.req(method, url, with_(closed)), await nina.req(method, url, with_(none))];
      expect([a.status, a.text.replace(closed, "")], url).toEqual([b.status, b.text.replace(none, "")]);
      expect(a.status, url).toBe(422);
      expect(a.text).not.toMatch(/zqx/i);
    }
    expect((await ok(nina.get("/api/decisions"))).map((d: { title: string }) => d.title)).not.toContain("With a file");
    await ok(arch.put("/api/decisions/0004", { attachments: { add: [{ hash: closed, name: "a.txt" }] } }));
  });
});

describe("what a server keeps between two requests", () => {
  it("nobody gets what was worked out for another person, whoever asks first", async () => {
    const beside = [
      "GET /api/find",
      "GET /api/history",
      "GET /api/home",
      "GET /api/home/diagrams",
      "GET /api/home/notices",
      "GET /api/bmo/command",
      "GET /api/attachments",
      "GET /api/bmo/not-secret",
      "GET /api/commit",
    ];
    const keys = [...quick, ...beside, ...Object.keys(READS).filter((k) => k.includes("/api/drafts/"))];
    const versions = [["main"], ["ref:v1", "main"], [`draft:${ids.drafts.hers}`, "main"]] as const;
    // What dp keeps is kept by the folder, also for two servers of one: so each order is asked of a folder of its own.
    const [one, two] = [await place("nina-first/shop"), await place("arch-first/shop")];
    // The objects of each answer, in one order: a list of drafts is in the order of their IDs, and a stand-in for an ID is made of the folder, like the numbers and marks taken out here.
    const look = async ({ dir }: LeakPlace, who: Client): Promise<string[][]> =>
      (await walk(who, few(), versions, keys)).map((s) => [
        `${s.ask.method} ${s.ask.url} ${JSON.stringify(s.ask.body ?? "")} [${s.at}] ${s.status}`,
        ...s.text
          .replaceAll(dir, "the folder")
          .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "time")
          .replace(/"version":"[^"]*"|"(noticeS|s)cope":"[0-9a-f]{16}"|hidden-[0-9a-f]{16}/g, "")
          .split("{")
          .map((x) => x.replace(/[\]},]+$/, ""))
          .sort(),
      ]);
    /** What two looks do not have in common. */
    const other = (a: string[][], b: string[][]): string[] =>
      a.flatMap(([ask, ...said], n) => {
        const [mine, theirs] = [new Set(said), new Set(b[n]!.slice(1))];
        return [...said.filter((x) => !theirs.has(x)), ...[...theirs].filter((x) => !mine.has(x))].map((x) => `${ask}: ${x.slice(0, 300)}`);
      });
    const [ninaFirst, archAfter, ninaAgain] = [await look(one, one.nina), await look(one, one.arch), await look(one, one.nina)];
    const [archFirst, ninaAfter] = [await look(two, two.arch), await look(two, two.nina)];
    expect(ninaFirst.length).toBeGreaterThan(60);
    expect(other(ninaFirst, ninaAgain)).toEqual([]);
    expect(other(ninaFirst, ninaAfter)).toEqual([]);
    expect(other(archFirst, archAfter)).toEqual([]);
    expect(other(archFirst, ninaFirst)).not.toEqual([]);
  }, 60_000);
});

describe("the rule of a role", () => {
  it("holds on a read-only server", async () => {
    const { nina } = await signIn(start, ids, serve(start, { readOnly: true }));
    const answers = await walk(nina, few(), [["main"], ["ref:v1", "main"]], [...quick, "GET /api/find", "GET /api/context"]);
    expect(leaks(answers)).toEqual([]);
    expect(answers.filter((s) => s.status === 200).length).toBeGreaterThan(40);
    expect((await ok(nina.get("/api/state"))).partial).toMatchObject({ role: "Role partner" });
  });

  it("whose list matches nothing hides nothing, but the answer still says that it is a part, and what needs the whole project stays refused", async () => {
    const dir = copyOf(start, path.join(made.dir, "nothing"));
    saveRoles(dir, [...ROLES.filter((r) => r.id !== "partner"), everything("partner", ["Data class: Nowhere", "not-a-tag"])], null);
    const { arch, nina } = await signIn(dir, ids);
    const [all, part] = [await ok(arch.get("/api/state")), await ok(nina.get("/api/state"))];
    expect(part.partial).toEqual({ role: "Role partner", elements: [], flows: [] });
    expect(part.elements).toEqual(all.elements);
    expect(part.flows).toEqual(all.flows);
    expect(part.permissions.filter((x: string) => (WITHHELD as readonly string[]).includes(x))).toEqual([]);
    const refused = await nina.get("/api/import");
    expect([refused.status, refused.json()]).toEqual([403, { detail: NEEDS_WHOLE }]);
  });

  it("a session from before somebody got the role shows them nothing any more, and a new one what the role sees", async () => {
    const { arch, fred, base } = await place("another-role");
    expect((await fred.get("/api/state")).text).toMatch(/zqx/i);
    await ok(arch.patch("/api/people/fred", { role: "partner" }));
    const before = await fred.get("/api/state");
    expect([before.status, before.text]).toEqual([401, expect.not.stringMatching(/zqx/i)]);
    const after = await (await base.as("fred")).get("/api/state");
    expect([after.status, after.text]).toEqual([200, expect.not.stringMatching(/zqx/i)]);
    expect(after.json().partial).toMatchObject({ role: "Role partner" });
  });
});

// The numbers that dp gives the views here count the hidden diagrams in the one model and not in the other: only their order says something.
it("an ordinary change is made in a file whose views have no numbers yet, as another program writes it", async () => {
  const dir = copyOf(start, path.join(made.dir, "no-numbers"));
  const file = path.join(dir, "architecture/workspace.json");
  const ws = JSON.parse(fs.readFileSync(file, "utf8")) as { views: Record<string, unknown> };
  for (const list of Object.values(ws.views)) if (Array.isArray(list)) for (const view of list as { order?: number }[]) delete view.order;
  fs.writeFileSync(file, JSON.stringify(ws));
  const { nina } = await signIn(dir, ids);
  const r = await nina.patch("/api/elements/web", { description: "Hers" });
  expect([r.status, r.json().detail]).toEqual([200, undefined]);
});
