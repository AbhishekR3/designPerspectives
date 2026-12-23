/** What a build of the import interview does where main was changed by hand after a draft (COD-17, Wave 15a): a technology taken off a line stays off, key code that does not fit waits with its reason, and what a linked copy has from the shared catalog is neither asked for nor offered as a draft. */

import { describe, expect, it } from "vitest";
import { linkCatalog, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { cardsToBuild, importFileFrom } from "../../src/import/fromInterview.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { fill } from "../../src/import/interviewFamilies.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { KEY_CODE_MAX, type KeyCodeEntry } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { applyAll, build, loaded, sectionOf, shop, stripe, type Asked, type Shop } from "./interviewDraftFixture.js";
import { put, Walk } from "./interviewWalkFixture.js";

/** A one-file program and a site: few cards, so every standing question about the program is asked. */
const SMALL = {
  "api/Dockerfile": "FROM python:3.12\n",
  "api/main.py": "def hook():\n    return 1\n\n\ndef place():\n    return 2\n\n\ndef tax():\n    return 3\n",
  "site/package.json": '{"name":"site","scripts":{"start":"node server.js"}}',
  "site/server.js": "1;\n",
  CODEOWNERS: "/site/ @shop/web\n",
};

/** Why a build is refused, with what it says of each answer. */
function refused(w: Walk, section: string): InterviewBuildRefused {
  try {
    w.build(section);
  } catch (e) {
    if (e instanceof InterviewBuildRefused) return e;
    throw e;
  }
  throw new Error(`The draft of ${section} was made.`);
}
const ready = (w: Walk, section: string): number => w.section(section).ready;

describe("the technology of a line that a person took off", () => {
  const line: Asked = {
    id: "c1:system:Stripe~line",
    choice: "yes",
    values: { label: "Sends payment requests to", way: "out", protocol: "HTTPS" },
    proposal: { line: { from: "own", to: "card:c1:system:Stripe", technologies: [] } },
  };
  /** Our system, Stripe and the line between them on main, by a draft. */
  function drawn(): Shop {
    const s = shop();
    applyAll(s, build(s, "c1", [stripe(s), line]));
    return s;
  }
  const technology = (s: Shop) => s.main.workspace.model.softwareSystems.flatMap((x) => x.relationships ?? []).find((r) => r.id === "shop--stripe")!.technology;
  /** What the next build has of the line, and whether its card waits for one. `at`: when it was answered. */
  function next(s: Shop, at?: string) {
    const sections = [sectionOf("c1", [stripe(s), line])];
    if (at !== undefined) for (const c of sections[0]!.cards) if (c.id === line.id) c.answer!.at = at;
    const l = loaded(s, sections, [stripe(s), line]);
    const b = importFileFrom(l.plan!, l.inputs!, "c1", "Ann");
    return { line: b.file.relationships[0], replace: [...(b.replace.get("shop--stripe") ?? [])], waits: [...cardsToBuild(l.plan!, l.inputs!, "c1").cards] };
  }

  it("stays off, and its card is done", () => {
    const s = drawn();
    expect(technology(s)).toBe("HTTPS");
    expect(next(s).waits).toEqual([]);
    s.main.edit((ws) => updateRelationship(ws, "shop--stripe", { technology: [] }));
    const n = next(s);
    expect(n.line!.technologies).toBeUndefined();
    expect(n.waits).toEqual([]);
  });

  it("is written once more when the card is answered again", () => {
    const s = drawn();
    s.main.edit((ws) => updateRelationship(ws, "shop--stripe", { technology: [] }));
    const n = next(s, "2027-01-01T00:00:00.000Z");
    expect(n).toMatchObject({ line: { technologies: ["HTTPS"] }, replace: ["technologies"], waits: [line.id] });
  });

  it("is filled in where main had the line without one, and another one stays", () => {
    const s = shop();
    applyAll(s, build(s, "c1", [stripe(s), { ...line, values: { label: "Sends payment requests to", way: "out" } }]));
    expect(next(s)).toMatchObject({ line: { technologies: ["HTTPS"] }, waits: [line.id] });
    s.main.edit((ws) => updateRelationship(ws, "shop--stripe", { technology: ["gRPC"] }));
    expect(next(s)).toMatchObject({ waits: [] });
  });
});

/** C1 and C2 on main, with the parts of the program "api" to ask about. */
function withC2(): Walk {
  const w = new Walk(tmpDir(), SMALL).begin();
  w.bring("c1");
  w.approve("c2");
  w.bring("c2");
  w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
  return w.scan();
}

describe("key code that does not fit", () => {
  const pins = (n: number): KeyCodeEntry[] => Array.from({ length: n }, (_, k) => ({ path: "api/main.py", name: `pin${k}` }));
  const answer: KeyCodeEntry[] = [
    { path: "api/main.py", name: "hook" },
    { path: "api/main.py", name: "place" },
  ];
  const start = "c3:ask:api:start";
  const keyCode = (w: Walk): string[] => (JSON.parse(w.element("api").properties?.["dp.code.key"] ?? "[]") as KeyCodeEntry[]).map((k) => k.name!);

  it("waits whole, with the limit and what is there in the reason", () => {
    const w = withC2();
    w.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: pins(KEY_CODE_MAX - 1) }));
    w.say(start, "some", { code: answer });
    const e = refused(w, "c3:api");
    expect(e.message).toBe(TEXTS.onlyHeld);
    expect(e.body.held).toEqual([{ card: start, why: fill(TEXTS.keyCodeFull, { name: "api", max: KEY_CODE_MAX, n: KEY_CODE_MAX - 1, more: 2 }) }]);

    // The rest is built without it, and nothing of it is written.
    w.say("c3:ask:api:framework", "some", { technology: "FastAPI" });
    const r = w.bring("c3:api");
    expect(r.held.map((h) => h.card)).toEqual([start]);
    expect(keyCode(w)).toEqual(pins(KEY_CODE_MAX - 1).map((k) => k.name));

    // With room for both it goes in, the second beside the first.
    w.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: pins(KEY_CODE_MAX - 2) }));
    w.bring("c3:api");
    expect(keyCode(w)).toEqual([...pins(KEY_CODE_MAX - 2), ...answer].map((k) => k.name));
    expect(ready(w, "c3:api")).toBe(0);
  });

  it("counts what other answers bring, and not what is there already", () => {
    const w = withC2();
    w.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: [answer[0]!, ...pins(KEY_CODE_MAX - 3)] }));
    w.say(start, "some", { code: answer }).say("c3:ask:api:rules", "some", { code: [{ path: "api/main.py", name: "tax" }, { path: "api/Dockerfile" }] });
    const r = w.bring("c3:api");
    expect(r.held).toEqual([{ card: "c3:ask:api:rules", why: fill(TEXTS.keyCodeFull, { name: "api", max: KEY_CODE_MAX, n: KEY_CODE_MAX - 1, more: 2 }) }]);
    expect(keyCode(w)).toHaveLength(KEY_CODE_MAX - 1);
  });

  it("that a person took off again is not held: the question says so, as for every other value", () => {
    const w = withC2();
    w.say(start, "some", { code: answer }).bring("c3:api");
    w.edit((ws, sc) => updateElement(ws, sc, "api", { keyCode: pins(KEY_CODE_MAX) }));
    expect(w.card(start)).toMatchObject({ state: "changed", note: fill(TEXTS.goneValue, { name: "api" }) });
    expect(ready(w, "c3:api")).toBe(0);
  });
});

describe("several questions about the key code of one thing", () => {
  const [start, rules] = ["c3:ask:api:start", "c3:ask:api:rules"];

  it("what main has already does not wait with an answer that is new", () => {
    const w = withC2();
    w.say(start, "some", { code: [{ path: "api/main.py", name: "hook" }] }).bring("c3:api");
    w.say(rules, "some", { code: [{ path: "api/main.py", name: "tax" }] });
    expect(ready(w, "c3:api")).toBe(1);
    expect(w.element("api").technology).toBe("Python");
    w.say("c3:ask:api:framework", "some", { technology: "Python" });
    expect(ready(w, "c3:api")).toBe(1);
  });

  it("a file that is gone by the time of the draft is told to the question that picked it", () => {
    const pick = (w: Walk, id: string, path: string) => w.say(id, "some", { code: [{ path }] });
    const w = withC2().change({ "api/a.py": "A = 1\n", "api/b.py": "B = 1\n" });
    pick(pick(w, start, "api/a.py"), rules, "api/b.py");
    put(w.dir, { "api/a.py": null });
    const r = w.bring("c3:api");
    expect((r.warnings as { card?: string; message: string }[]).map((x) => [x.card, x.message.includes("api/a.py")])).toEqual([
      [start, true],
      [start, true],
    ]);
    expect(ready(w, "c3:api")).toBe(1);
    expect(refused(w, "c3:api").body.held).toMatchObject([{ card: start, why: expect.stringContaining("api/a.py") }]);

    // And both, when both are gone.
    const all = withC2().change({ "api/a.py": "A = 1\n", "api/b.py": "B = 1\n" });
    pick(pick(all, start, "api/a.py"), rules, "api/b.py");
    put(all.dir, { "api/a.py": null, "api/b.py": null });
    expect(refused(all, "c3:api").body.held).toMatchObject([
      { card: start, why: expect.stringContaining("api/a.py") },
      { card: rules, why: expect.stringContaining("api/b.py") },
    ]);

    // One file that both have is said to both.
    const one = withC2().change({ "api/a.py": "A = 1\n" });
    pick(pick(one, start, "api/a.py"), rules, "api/a.py");
    put(one.dir, { "api/a.py": null });
    expect(refused(one, "c3:api").body.held).toMatchObject([{ card: start }, { card: rules }]);
  });
});

describe("a linked copy of the shared catalog", () => {
  const link = (w: Walk, id: string, kind: "container" | "component" | "softwareSystem", more: { description?: string; technology?: string } = {}): Walk =>
    w.edit((ws) => linkCatalog(ws, id, { id: `cat-${id}`, kind, name: id, description: more.description ?? "", technology: more.technology ?? null, parentId: null }));
  const framework = "c3:ask:api:framework";

  it("is not asked what it is built around", () => {
    const w = withC2();
    expect(w.ids("c3:api")).toContain(framework);
    link(w, "api", "container", { technology: "Python" });
    expect(w.ids("c3:api")).not.toContain(framework);
  });

  it("an answer from before is shown and closed, and no draft is offered for it", () => {
    const w = withC2().say(framework, "some", { technology: "FastAPI" });
    expect(ready(w, "c3:api")).toBe(1);
    link(w, "api", "container", { technology: "Python" });
    expect(w.card(framework)).toMatchObject({ state: "inModel", choices: [], note: fill(TEXTS.fromCatalog, { name: "api" }), answer: { choice: "some" } });
    expect(ready(w, "c3:api")).toBe(0);
    expect(refused(w, "c3:api").message).toBe(TEXTS.nothingNew);
    // The rest of the section goes on without it.
    w.say("c3:ask:api:start", "some", { code: [{ path: "api/main.py" }] });
    expect(w.bring("c3:api").report.updated).toMatchObject([{ id: "api", fields: ["keyCode"] }]);
    expect(w.element("api").technology).toBe("Python");
    expect(ready(w, "c3:api")).toBe(0);
  });

  it("takes from a row with its name only what is not the catalog's", () => {
    const w = withC2();
    link(w, "site", "container");
    w.say("c2:ask:stores", "some", { rows: [{ name: "Site", kind: "storage", technology: "Node.js" }] });
    expect(w.bring("c2").report.updated).toMatchObject([{ id: "site", fields: ["archType"] }]);
    expect(w.element("site").description ?? "").toBe("");
    expect(w.element("site").technology ?? "").toBe("");
    expect(ready(w, "c2")).toBe(0);
  });

  it("gets its owner, its folders and its key code from the answers, which are no part of the catalog", () => {
    const w = withC2().edit((ws, sc) => updateElement(ws, sc, "site", { owner: "" }));
    link(w, "site", "container", { description: "The page people open", technology: "Node.js" });
    w.say("c2:site~owner", "other", { owner: "Web team" });
    expect(w.bring("c2").report.updated).toMatchObject([{ id: "site", fields: ["owner"] }]);
    expect(w.element("site").properties?.["dp.owner"]).toBe("Web team");
    expect(ready(w, "c2")).toBe(0);
  });

  it("our own system gets the owner of step 1, and keeps the description of the catalog", () => {
    const w = withC2();
    link(w, "shop", "softwareSystem");
    w.say("about:purpose", "set", { purpose: "Sells tea to people who like tea." }).say("about:owner", "set", { owner: "Orders team" });
    expect(w.bring("c1").report.updated).toMatchObject([{ id: "shop", fields: ["owner"] }]);
    expect(w.element("shop").description ?? "").toBe("");
    expect(ready(w, "c1")).toBe(0);
  });
});
