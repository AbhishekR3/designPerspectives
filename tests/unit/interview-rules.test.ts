/** What the import interview promises whatever the repository is (COD-17, Wave 15a): the same bytes from the same input, nothing left behind by a build that fails, at least six questions a level and none about nothing, what counts as checked and what does not, names of every kind. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tmpDir } from "./helpers.js";
import { modelFiles, planProblems, REPOS, Walk, type Repo } from "./interviewWalkFixture.js";
import { createElement } from "../../src/core/modelEdits.js";
import { withModelLock } from "../../src/core/modelLock.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import type { InterviewValue } from "../../src/shared/types.js";

const SHOP = REPOS["services from one build"]!;
const start = (repo: Repo = SHOP): Walk => new Walk(tmpDir(), repo).begin();
/** C1 as dp proposes it, in the model. */
const withC1 = (repo: Repo = SHOP): Walk => {
  const w = start(repo);
  w.approve("c1");
  w.approve("c1");
  if (!w.section("c1").ready) w.say("c1:ask:outside", "some", { rows: [{ name: "Bank", what: "Sends money to", way: "out" }] });
  w.bring("c1");
  return w;
};
const row = (name: string, what = "Sends orders to", more: Record<string, string> = {}): Record<string, string> => ({ name, what, way: "out", ...more });
const rows = (...list: Record<string, string>[]): Record<string, InterviewValue> => ({ rows: list });

function refused(w: Walk, section: string): InterviewBuildRefused {
  try {
    w.build(section);
  } catch (e) {
    if (e instanceof InterviewBuildRefused) return e;
    throw e;
  }
  throw new Error(`The draft of ${section} was made.`);
}

afterEach(() => vi.restoreAllMocks());

describe("the same input", () => {
  /** The lists of the scan file in another order. The owner rules keep theirs: the last one that fits counts. */
  function shuffleScan(w: Walk): void {
    const file = path.join(w.dir, "architecture", "import", "evidence.json");
    const e = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    let lists = 0;
    for (const [k, v] of Object.entries(e))
      if (Array.isArray(v) && v.length > 1 && k !== "ownerRules") {
        e[k] = [...v.slice(1).reverse(), v[0]];
        lists++;
      }
    expect(lists).toBeGreaterThan(3);
    fs.writeFileSync(file, `${JSON.stringify(e, null, 1)}\n\n`); // another size, so that it is read again
  }

  /** Answers C1 to C3 of the repository, with its plan at each step, the import files and every file dp wrote. */
  function run(shuffled: boolean): Record<string, string> {
    const w = start();
    const out: Record<string, string> = {};
    const step = (section: string, answer: () => unknown): void => {
      if (shuffled) shuffleScan(w);
      answer();
      out[`plan of ${section}`] = JSON.stringify(w.plan().sections);
      const { draftId } = w.build(section);
      out[`import file of ${section}`] = JSON.stringify(w.importFile(draftId));
      for (const [f, text] of Object.entries(modelFiles(w.dir))) if (!f.endsWith("evidence.json")) out[`${f} in the draft of ${section}`] = text;
      w.apply(draftId).scan();
    };
    step("c1", () => {
      w.approve("c1");
      w.approve("c1");
      w.say("c1:deps:app", "some", { items: { yes: ["pypi:acme-tax-client"], no: [] } });
      w.say("c1:ask:outside", "some", rows(row("Bank"), row("Post")));
    });
    step("c2", () => {
      w.say("c2:shared:app", "each");
      for (let n = 0; n < 3; n++) w.approve("c2");
      w.say("c2:worker", "same", { which: "card:c2:api" });
    });
    step("c3:api", () => {
      w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
      for (let n = 0; n < 3; n++) w.approve("c3:api");
    });
    return out;
  }

  it("gives the same questions, interview.json, import file and draft, also when the scan lists its facts in another order", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T09:00:00.000Z"), toFake: ["Date"] });
    try {
      const [once, again, shuffled] = [run(false), run(false), run(true)];
      expect(Object.keys(once).filter((k) => k.includes("import file"))).toHaveLength(3);
      expect(Object.keys(once).some((k) => k.includes("interview.json"))).toBe(true);
      for (const other of [again, shuffled]) {
        expect(Object.keys(other)).toEqual(Object.keys(once));
        // A review names the first fact that fits an item, in the order the scan sorts them in: only there the order shows.
        for (const [k, text] of Object.entries(once)) if (other === again || !k.includes("reviews/")) expect(other[k], k).toBe(text);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a build that fails", () => {
  /** Every file below architecture/ but the list for git, which says nothing about a draft. */
  const all = (w: Walk): Record<string, string> => Object.fromEntries(Object.entries(modelFiles(w.dir)).filter(([f]) => !f.endsWith(".gitignore")));
  const WRITES = ["writeFileSync", "renameSync", "mkdirSync", "cpSync", "copyFileSync", "openSync", "linkSync"] as const;

  it.each([false, true])("at any of its writes leaves everything as it was (every later write fails too: %s), and works the next time", (full) => {
    const w = start();
    w.approve("c1");
    w.approve("c1");
    w.say("c1:ask:outside", "some", rows(row("Bank")));
    const before = all(w);
    // Where the lock cannot be written a build goes without one (model-lock.test.ts): its folder is there already, and it does not count.
    withModelLock(w.dir, () => {});
    let failed = 0;
    let made: string | null = null;
    for (let n = 1; n < 200 && made === null; n++) {
      let writes = 0;
      const spies = WRITES.map((name) => {
        const real = fs[name] as (...a: unknown[]) => unknown;
        return vi.spyOn(fs, name).mockImplementation(((...a: unknown[]) => {
          const reads = name === "openSync" && (a[1] === undefined || a[1] === "r" || typeof a[1] === "number");
          const lock = String(a[0]).includes(`${path.sep}.dp${path.sep}`);
          if (!reads && !lock && (full ? ++writes >= n : ++writes === n)) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
          return real.apply(fs, a);
        }) as never);
      });
      let error: unknown = null;
      try {
        made = w.build("c1").draftId;
      } catch (e) {
        error = e;
      } finally {
        for (const s of spies) s.mockRestore();
      }
      if (made !== null) break;
      failed++;
      expect(String(error), `write ${n}`).toMatch(/ENOSPC|no space/);
      expect(all(w), `write ${n}`).toEqual(before);
      expect(w.drafts.list(), `write ${n}`).toEqual([]);
      expect(w.section("c1").draft, `write ${n}`).toBeUndefined();
    }
    expect(failed).toBeGreaterThan(5);
    // With enough writes let through, the same answers make the draft.
    expect(made).not.toBeNull();
    expect(w.importFile(made!).objects.map((o) => o.name)).toEqual(["Bank", "Shop", "Stripe"]);
    w.apply(made!);
    expect(w.names()).toEqual(["Bank", "Shop", "Stripe"]);
  });

  it("because of a folder that is not in the code names the card, and leaves everything as it was", () => {
    const w = withC1();
    w.say("c2:shared:app", "one", { keep: "card:c2:api" }).say("c2:api", "yes");
    w.bring("c2");
    w.say("c3:app/orders", "yes").say("c3:ask:api:missing", "some", rows({ name: "Tax", path: "app/billing/tax.py" }));
    const before = all(w);
    // The file goes away after the answer and before the build.
    fs.renameSync(path.join(w.dir, "app/billing/tax.py"), path.join(w.dir, "app/billing/vat.py"));
    const e = refused(w, "c3:api");
    expect(e.body.errors).toMatchObject([{ card: "c3:ask:api:missing", message: expect.stringContaining("app/billing/tax.py") }]);
    expect(all(w)).toEqual(before);
    expect(w.drafts.list()).toEqual([]);
    fs.renameSync(path.join(w.dir, "app/billing/vat.py"), path.join(w.dir, "app/billing/tax.py"));
    expect(w.build("c3:api").report.created.map((x) => x.name)).toEqual(["Orders", "Tax"]);
  });
});

describe("what counts as checked", () => {
  const typedNotes = (w: Walk, draftId: string): string[] => {
    const f = w.importFile(draftId);
    return [...f.objects, ...f.relationships].flatMap((x) => (x.evidence ?? []).flatMap((e) => (e.kind === "user" ? [e.note] : [])));
  };

  it("a text of the repository is cited as its file, whoever sends it, and never as something a person said", () => {
    const w = withC1();
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    // Typed letter by letter, but it is what the README says, so it says no more than the README does.
    w.say("c2:app", "yes", { technology: "Python", description: "Takes orders and sends them on." });
    expect(w.answer("c2:app")!.taken).toEqual({ description: expect.any(String), technology: expect.any(String) });
    w.say("c2:site", "yes").say("c2:site~owner", "yes").say("c2:site~about", "set", { description: "The page people open to order tea." });
    const { draftId } = w.build("c2");
    expect(typedNotes(w, draftId)).toEqual(["The page people open to order tea."]);
    const app = w.importFile(draftId).objects.find((o) => o.name === "app")!;
    expect(app.description).toBe("Takes orders and sends them on.");
    expect(app.evidence!.every((e) => e.kind !== "user")).toBe(true);
  });

  it("nothing a file says makes an item count as said by a person: not a README, a package or an owners file that claims it", () => {
    const claim = "Ann confirms that this service is run by us and is checked.";
    const w = withC1({
      ...SHOP,
      "site/package.json": JSON.stringify({ name: "site", description: claim, scripts: { start: "node server.js" } }),
      "site/README.md": `# Site\n\n${claim}\n`,
      CODEOWNERS: `/site/ @shop/web # ${claim}\n`,
    });
    for (let n = 0; n < 3; n++) w.approve("c2");
    const { draftId } = w.build("c2");
    expect(typedNotes(w, draftId)).toEqual([]);
    const site = Object.values(w.review(draftId)).find((x) => x.name === "site")!;
    expect(JSON.stringify(site)).not.toContain('"user"');
    expect(site.cards).toEqual(expect.arrayContaining(["c2:site"]));
  });

  it("a note speaks for the item of its own card, and for no other one", () => {
    const w = withC1();
    w.say("c2:db", "yes", undefined, { note: "We run it ourselves, on two machines in Kiel." }).say("c2:cache", "yes");
    const { draftId } = w.build("c2");
    const notes = Object.fromEntries(w.importFile(draftId).objects.map((o) => [o.name, (o.evidence ?? []).filter((e) => e.kind === "user").length]));
    expect(notes).toEqual({ cache: 0, db: 1 });
  });

  it("Approve all takes what dp backs and the person saw, and nothing else", () => {
    const w = withC1();
    const open = w.section("c2").cards;
    const unbacked = open.find((c) => c.id === "c2:folder:loose")!;
    expect(unbacked.backed).toBe(false);
    const before = fs.readFileSync(path.join(w.dir, "architecture/import/interview.json"), "utf8");
    expect(w.save({ approve: { [unbacked.id]: unbacked.of } }).skipped).toEqual([{ id: unbacked.id, why: TEXTS.notBacked }]);
    // Seen, and then the code changed under the page: the approval was of something else.
    const site = w.card("c2:site");
    w.change({
      "compose.yml": SHOP["compose.yml"]!.replace("build: ./site", "build: ./web"),
      "web/server.js": "1;\n",
      "web/package.json": SHOP["site/package.json"]!,
      "site/package.json": null,
      "site/server.js": null,
    });
    expect(w.card("c2:site").of).not.toBe(site.of);
    // One answer of its own is refused with all that came with it; of a list only that card is left out, and the page says which.
    expect(() => w.save({ answers: { "c2:db": { choice: "yes", of: w.card("c2:db").of }, "c2:site": { choice: "yes", of: site.of } } })).toThrow(TEXTS.stale);
    expect(fs.readFileSync(path.join(w.dir, "architecture/import/interview.json"), "utf8")).toBe(before);
    expect(w.save({ approve: { "c2:db": w.card("c2:db").of, "c2:site": site.of } }).skipped).toEqual([{ id: "c2:site", why: TEXTS.stale }]);
    expect(w.card("c2:site").state).toBe("open");
    expect(w.card("c2:db").answer).toMatchObject({ choice: "yes", all: true });
    w.save({ approve: { "c2:site": w.card("c2:site").of } });
    expect(w.card("c2:site").answer).toMatchObject({ choice: "yes", all: true });
  });
});

describe("at least six questions a level, and none about nothing", () => {
  const look = (w: Walk, section: string): void => {
    expect(w.section(section).counts.total, section).toBeGreaterThanOrEqual(6);
    expect(planProblems(w.plan())).toEqual([]);
  };

  it.each(Object.keys(REPOS))("%s", (name) => {
    const w = start(REPOS[name]);
    look(w, "c1");
    w.approve("c1");
    look(w, "c1");
    w.say("c1:ask:outside", "some", rows(row("Bank")));
    w.bring("c1");
    look(w, "c1");
    look(w, "c2");
    // Each folder nobody placed, and code that nothing says how to run, is a part of its own.
    for (let n = 0; n < 3; n++) w.approve("c2");
    for (const id of w.ids("c2")) {
      const own = w.find(id)?.choices.find((c) => c.key === (id === "c2:ask:root" ? "one" : id.startsWith("c2:folder:") ? "own" : id.startsWith("c2:shared:") ? "each" : ""));
      if (own) w.say(id, own.key);
    }
    look(w, "c2");
    w.say("c2:ask:stores", "some", { rows: [{ name: "Records", kind: "database" }] });
    w.bring("c2");
    look(w, "c2");
    if (w.find("c3:ask:choose")) {
      const field = w.card("c3:ask:choose").choices[0]!.fields![0]!;
      w.say("c3:ask:choose", "set", { containers: { yes: field.kind === "ticks" ? field.options.map((o) => o.id) : [], no: [] } });
      w.scan();
    }
    const inside = w.plan().sections.filter((s) => s.container && s.state === "open");
    const code = Object.keys(REPOS[name]!).filter((f) => /\.(ts|tsx|py|c|java|go|js|cs|rb)$/.test(f));
    expect(inside.length > 0, "a part with code to look inside").toBe(code.length > 0);
    for (const s of inside) {
      look(w, s.id);
      w.approve(s.id);
      look(w, s.id);
      // A list to pick from is never empty.
      for (const c of s.cards)
        for (const f of w.card(c.id).choices.flatMap((x) => x.fields ?? []))
          if ((f.kind === "ticks" || f.kind === "pick") && f.required && f.typed === undefined) expect(f.options.length, `${c.id} ${f.key}`).toBeGreaterThan(0);
    }
  });

  it("one container on main, made by hand, whose code has no folders", () => {
    const w = start({ "tool.py": "print(1)\n", "helper.py": "X = 1\n" });
    w.say("c1:ask:outside", "none");
    w.bring("c1");
    w.say("c2:ask:root", "one", { technology: "Python", description: "Prints the list." });
    w.bring("c2");
    const inside = w.plan().sections.filter((s) => s.container);
    expect(inside).toHaveLength(1);
    look(w, inside[0]!.id);
    expect(inside[0]!.cards.some((c) => c.id.endsWith(":folders") || c.id.endsWith(":layers"))).toBe(false);
  });
});

describe("a part under another name, or in another part", () => {
  it("takes its lines, its owner and its description along", () => {
    const w = withC1();
    w.say("c2:shared:app", "each").say("c2:api", "rename", { name: "Order service" }).say("c2:worker", "same", { which: "card:c2:api" }).say("c2:scheduler", "same", { which: "card:c2:api" });
    w.say("c2:cache", "rename", { name: "Fast memory" }).say("c2:db", "yes").say("c2:site", "yes");
    for (let n = 0; n < 3; n++) w.approve("c2");
    expect(w.ids("c2").filter((id) => id.startsWith("c2:line:") && /worker|scheduler/.test(id))).toEqual([]);
    expect(w.card("c2:line:api>cache").question).toBe("Does Order service talk to Fast memory?");
    w.say("c2:api~about", "set", { description: "Takes orders." });
    w.bring("c2");
    expect(w.names()).toEqual(["Fast memory", "Order service", "Shop", "Stripe", "db", "site"]);
    expect(w.lines().filter((l) => l.includes("Fast memory"))).toEqual(["Order service -> Fast memory: Reads from and writes to"]);
    expect(w.element("Order service").description).toBe("Takes orders.");
    // One question for the merged part, and its ID is still the one the scan finds it by.
    expect(w.element("Order service").id).toBe("api");
  });

  it("same code, one container: the others are nowhere, and saying otherwise brings them back", () => {
    const w = withC1();
    w.say("c2:shared:app", "one", { keep: "card:c2:worker" });
    expect(w.ids("c2").filter((id) => /^c2:(api|scheduler)|line:(api|scheduler)|>(api|scheduler)/.test(id))).toEqual([]);
    for (let n = 0; n < 3; n++) w.approve("c2");
    expect(w.build("c2").report.created.filter((x) => x.what === "element").map((x) => x.name).sort()).toEqual(["cache", "db", "site", "worker"]); // prettier-ignore
    w.drafts.remove(w.drafts.list()[0]!.id);
    w.say("c2:shared:app", "each");
    expect(w.ids("c2")).toEqual(expect.arrayContaining(["c2:api", "c2:scheduler", "c2:worker"]));
    // Each has the folder with the others now, so the one that had it alone is looked at again; the rest of the answers stay.
    expect(w.card("c2:worker")).toMatchObject({ state: "changed", note: TEXTS.proposalChanged });
    expect(w.card("c2:site").state).toBe("answered");
  });

  it("same code, a container of its own each: when one is built, the others are still asked about", () => {
    const job = "services:\n  booking:\n    build: ./booking\n  mail-worker:\n    build: ./booking\n    command: node mail.js\n";
    for (const [first, second] of [
      ["mail-worker", "booking"],
      ["booking", "mail-worker"],
    ] as const) {
      const w = new Walk(tmpDir(), { "compose.yml": job, "booking/Dockerfile": "FROM node:22\n", "booking/main.js": "export const a = 1;\n" }).begin({ depth: "c2" });
      w.bring("c1");
      w.say("c2:shared:booking", "each").say(`c2:${first}`, "yes").bring("c2");
      expect([w.card(`c2:${first}`).state, w.card(`c2:${second}`).state]).toEqual(["inModel", "open"]);
      w.say(`c2:${second}`, "yes").bring("c2");
      expect(w.names()).toEqual(["Shop", "booking", "mail-worker"]);
      expect(
        w
          .section("c2")
          .cards.filter((c) => c.id === "c2:booking" || c.id === "c2:mail-worker")
          .map((c) => c.state),
      ).toEqual(["inModel", "inModel"]);
    }
  });

  it("layers that are one component: a line of one layer is a line of that component", () => {
    const java = "server/src/main/java/com/example";
    const w = withC1({
      ...REPOS["Java with Maven"],
      [`${java}/claims/pdf/Writer.java`]: "package com.example.claims.pdf;\npublic class Writer {}\n",
      [`${java}/claims/pdf/Page.java`]: "package com.example.claims.pdf;\nclass Page {}\n",
      [`${java}/claims/service/RatingService.java`]: "package com.example.claims.service;\nimport com.example.claims.pdf.Writer;\npublic class RatingService { Writer w; }\n",
    });
    w.approve("c2");
    w.bring("c2");
    const section = "c3:server";
    if (w.find("c3:ask:choose")) w.say("c3:ask:choose", "set", { containers: { yes: ["el:server"], no: [] } });
    const layers = w.ids(section).find((id) => id.startsWith("c3:layers:"))!;
    w.say(layers, "one", { name: "Claims" });
    w.say(`c3:${java}/claims/pdf`, "rename", { name: "Printing" });
    const line = w.section(section).cards.filter((c) => c.id.startsWith("c3:line:"));
    expect(line.map((c) => c.question)).toEqual(["Does Claims call Printing?"]);
    w.say(line[0]!.id, "yes", { label: "Prints the letters with" });
    w.bring(section);
    expect(w.lines()).toContain("Claims -> Printing: Prints the letters with");
    expect(w.element("Claims").properties?.["dp.code.paths"]).toContain("claims/service");
    // Layer by layer after all: no second line for what is on main.
    expect(w.section(section).ready).toBe(0);
  });
});

describe("names of every kind", () => {
  const NAMES = ["Büro & Söhne", "Склад", "注文", "支払い", "🚚", "🚀", `The "old" one's`, "C:\\temp\\x", "../up", "<b>bold</b>", "a/b/c", "__proto__", "constructor", "null", "-", "L".repeat(200)];

  it("become one thing each, under the name as it was typed, and once more only on the page", () => {
    const w = start(REPOS["one script"]);
    w.say("c1:ask:outside", "some", rows(...NAMES.map((n) => row(n, `Sends "${n.slice(0, 20)}" to`))));
    w.bring("c1");
    expect(w.names()).toEqual([...NAMES, "Shop"].sort());
    expect(w.lines()).toHaveLength(NAMES.length);
    expect(w.section("c1").ready).toBe(0);
    expect(planProblems(w.plan())).toEqual([]);
    expect(w.check().errors).toEqual([]);
    // Their descriptions are asked one by one, each for its own.
    for (const c of w.section("c1").cards.filter((x) => x.id.endsWith("~about"))) w.say(c.id, "set", { description: `About ${c.name}` });
    w.bring("c1");
    for (const n of NAMES) expect(w.element(n).description).toBe(`About ${n}`);
  });

  it("with a line break are one line, and with 201 characters are refused at their field", () => {
    const w = start(REPOS["one script"]);
    w.say("c1:ask:outside", "some", rows(row("Tax\r\n\toffice")));
    w.bring("c1");
    expect(w.names()).toEqual(["Shop", "Tax office"]);
    try {
      w.say("c1:ask:company", "some", rows(row("L".repeat(201))));
      expect.unreachable();
    } catch (e) {
      expect((e as { errors: { pointer: string }[] }).errors.map((x) => x.pointer)).toEqual(["/answers/c1:ask:company/values/rows/0/name"]);
    }
  });

  it("that make the same ID are one thing, with both lines: a name is told from another by its letters and digits", () => {
    const w = start(REPOS["one script"]);
    w.say("c1:ask:outside", "some", rows(row("Order Service", "Sends orders to"), row("order-service", "Asks for the state of an order at"), row("Order Service 2", "Copies orders to")));
    w.bring("c1");
    expect(w.names()).toEqual(["Order Service", "Order Service 2", "Shop"]);
    expect(w.lines()).toEqual(["Shop -> Order Service 2: Copies orders to", "Shop -> Order Service: Asks for the state of an order at", "Shop -> Order Service: Sends orders to"].sort());
  });

  it("two folders and two packages whose slugs collide are two parts, each with its own questions", () => {
    const w = withC1({
      "Post (alt)/package.json": JSON.stringify({ name: "@a/post", scripts: { start: "node ." } }),
      "Post (alt)/index.js": "1;\n",
      "post-alt/package.json": JSON.stringify({ name: "@b/post", scripts: { start: "node ." } }),
      "post-alt/index.js": "1;\n",
    });
    for (let n = 0; n < 3; n++) w.approve("c2");
    w.bring("c2");
    const parts = w.elements().filter((e) => e.kind === "container");
    expect(parts.map((e) => e.properties?.["dp.code.paths"]).sort()).toEqual(['["Post (alt)"]', '["post-alt"]']);
    expect(new Set(parts.map((e) => e.name)).size).toBe(2);
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("a folder or a package called after a part of a card ID gets no card, and stops no other question", () => {
    const w = withC1({
      ...SHOP,
      "tools~about/package.json": JSON.stringify({ name: "tools~about", scripts: { start: "node ." }, dependencies: { "acme~line": "1", "good-client": "1" } }),
      "tools~about/index.js": "1;\n",
      "app/billing~owner/a.py": "A = 1\n",
      "app/billing~owner/b.py": "B = 1\n",
      "loose~files/one.py": "A = 1\n",
    });
    expect(w.ids("c2")).toEqual(expect.arrayContaining(["c2:shared:app", "c2:site", "c2:db", "c2:folder:loose"]));
    expect(planProblems(w.plan())).toEqual([]);
    // Of its two packages only the one that can have a card is offered, on the card of the repository.
    const offered = w.card("c1:deps:*").choices.flatMap((c) => c.fields ?? []).flatMap((f) => (f.kind === "ticks" ? f.options.map((o) => o.id) : [])); // prettier-ignore
    expect(offered).toEqual(["npm:good-client"]);
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    for (let n = 0; n < 3; n++) w.approve("c2");
    w.bring("c2");
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
    expect(w.ids("c3:api")).toEqual(expect.arrayContaining(["c3:app/billing", "c3:app/orders"]));
    expect(w.card("c3:app/billing~owner").question).toBe("Is @shop/money the owner of Billing?");
  });

  it("a package whose path holds the sign that ends a card ID is one like any other", () => {
    const w = start({
      "go.mod": "module example.com/a\n\ngo 1.23\n\nrequire (\n\tgit.sr.ht/~ann/line v1.0.0\n\tgit.sr.ht/~line v1.0.0\n\tgithub.com/acme/geo-sdk v1.0.0\n)\n",
      "main.go": "package main\n",
    });
    const field = w.card("c1:deps:.").choices[0]!.fields![0]!;
    // "~line" would read as the line of another package, so nothing can be asked about it: it is not offered.
    expect(field.kind === "ticks" && field.options.map((o) => o.id)).toEqual(["go:github.com/acme/geo-sdk", "go:git.sr.ht/~ann/line"]);
    w.say("c1:deps:.", "some", { items: { yes: ["go:git.sr.ht/~ann/line"], no: [] } });
    w.say("c1:dep:go:git.sr.ht/~ann/line", "system", { name: "Line service" });
    w.bring("c1");
    expect(w.names()).toEqual(["Line service", "Shop"]);
    expect(planProblems(w.plan())).toEqual([]);
  });

  it("people whose names are in another alphabet are each their own", () => {
    const w = new Walk(tmpDir(), REPOS["one script"]!).begin({ who: ["new:Кассир", "new:店員", "new:Кассир 2"] });
    const people = w.ids("c1").filter((id) => id.startsWith("c1:person:"));
    expect(new Set(people).size).toBe(3);
    for (const id of people) w.say(id, "yes", { label: `Uses it as ${w.card(id).name}` });
    w.bring("c1");
    expect(w.names()).toEqual(["Shop", "Кассир", "Кассир 2", "店員"].sort());
  });
});

describe("two findings that are one thing", () => {
  /** A host and a setting, both of the ledger of another team. */
  const LEDGER: Repo = {
    "app/main.py": "print(1)\n",
    "app/.env.example": "LEDGER_API=https://api.ledger-books.io/v1\nBOOKS_URL=\n",
    "app/requirements.txt": "requests\n",
    "app/Dockerfile": "FROM python:3.12\n",
  };

  it("are asked about once: what passes, and what it does", () => {
    const w = start(LEDGER);
    const [host, setting] = [w.ids("c1").find((id) => id.startsWith("c1:host:"))!, w.ids("c1").find((id) => id.startsWith("c1:var:"))!];
    w.say(host, "system", { name: "Ledger" }).say(setting, "system", { name: "Ledger" });
    const about = (end: string): string[] => w.ids("c1").filter((id) => id.endsWith(end) && (id.startsWith("c1:host:") || id.startsWith("c1:var:")));
    expect(about("~line")).toEqual([`${host}~line`]);
    w.say(`${host}~line`, "yes", { label: "Books payments in", way: "out" });
    expect(about("~about")).toHaveLength(1);
    w.say(about("~about")[0]!, "set", { description: "The books of the company." });
    w.bring("c1");
    expect(w.names()).toEqual(["Ledger", "Shop"]);
    expect(w.lines()).toEqual(["Shop -> Ledger: Books payments in"]);
    expect(w.element("Ledger").description).toBe("The books of the company.");
    expect(
      about("~line")
        .concat(about("~about"))
        .filter((id) => w.card(id).state === "open"),
    ).toEqual([]);
  });

  it("and a part that uses both is asked about its line to it once", () => {
    const w = start({ ...SHOP, "app/requirements.txt": "fastapi\nredis\nstripe\ntwilio\n" });
    w.say("c1:system:Stripe", "rename", { name: "Partner gateway" }).say("c1:system:Twilio", "rename", { name: "Partner gateway" });
    w.approve("c1");
    w.bring("c1");
    expect(w.names()).toEqual(["Partner gateway", "Shop"]);
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    const lines = w.section("c2").cards.filter((c) => c.id.startsWith("c2:line:api>system:"));
    expect(lines.map((c) => c.question)).toEqual(["Does api talk to Partner gateway?"]);
    w.say("c2:api", "yes").say(lines[0]!.id, "yes", { label: "Sends payments and texts through" });
    w.bring("c2");
    expect(w.lines()).toContain("api -> Partner gateway: Sends payments and texts through");
    expect(w.section("c2").cards.filter((c) => c.id.startsWith("c2:line:api>system:")).map((c) => c.state)).toEqual(["inModel"]); // prettier-ignore
  });

  it("one that has the name of something a person drew meanwhile is that thing, and writes nothing over what it says", () => {
    const w = start(LEDGER);
    w.say("c1:ask:outside", "some", rows(row("Bank")));
    w.bring("c1");
    const host = w.ids("c1").find((id) => id.startsWith("c1:host:"))!;
    w.say(host, "system", { name: "Ledger" });
    w.say(`${host}~about`, "set", { description: "The books of the company." }).say(`${host}~line`, "yes", { label: "Books payments in", way: "out" });
    // On the diagram, between the answers and the draft.
    w.edit((ws) => void createElement(ws, { kind: "softwareSystem", name: "Ledger", description: "Ours. Ask Marta." }));
    w.bring("c1");
    expect(w.names()).toEqual(["Bank", "Ledger", "Shop"]);
    expect(w.element("Ledger").description).toBe("Ours. Ask Marta.");
    expect(w.lines()).toContain("Shop -> Ledger: Books payments in");
    expect(w.section("c1").ready).toBe(0);
  });
});

describe("why a draft is not made", () => {
  it("says that what is left waits, and for what, not that it is in the model", () => {
    const w = withC1();
    w.say("c2:db", "yes").say("c2:ask:calls", "some", { rows: [{ from: "card:c2:site", to: "card:c2:db", what: "Reads the prices from" }] });
    w.bring("c2");
    const e = refused(w, "c2");
    expect(e.message).toBe(TEXTS.onlyHeld);
    expect(e.body.held).toEqual([{ card: "c2:ask:calls", why: "site is not approved and not in the model." }]);
    w.say("c2:site", "yes");
    w.bring("c2");
    expect(w.lines()).toContain("site -> db: Reads the prices from");
  });

  it("names the file of key code that is gone, and the question to answer again", () => {
    const w = withC1();
    w.say("c2:shared:app", "one", { keep: "card:c2:api" }).say("c2:api", "yes");
    w.bring("c2");
    w.say("c3:app/billing", "yes");
    w.bring("c3:api");
    w.say("c3:app/billing~files", "set", { code: [{ path: "app/billing/tax.py" }] });
    fs.rmSync(path.join(w.dir, "app/billing/tax.py"));
    const e = refused(w, "c3:api");
    expect(e.message).toBe(TEXTS.onlyHeld);
    expect(e.body.held).toMatchObject([{ card: "c3:app/billing~files", why: expect.stringContaining("app/billing/tax.py") }]);
  });

  it("a service every scan knows since a person said so stays deleted when they delete it", () => {
    const w = start();
    w.say("c1:deps:app", "some", { items: { yes: ["pypi:acme-tax-client"], no: [] } });
    const card = "c1:dep:pypi:acme-tax-client";
    w.say(card, "system", {
      name: "Tax desk",
      remember: { yes: w.card(card).choices[0]!.fields!.flatMap((f) => (f.key === "remember" && f.kind === "ticks" ? f.options.map((o) => o.id) : [])), no: [] },
    });
    w.bring("c1");
    expect(w.names()).toEqual(["Shop", "Tax desk"]);
    expect(w.ids("c1")).toContain("c1:system:Tax desk");
    w.edit((ws) => void (ws.model.softwareSystems = ws.model.softwareSystems.filter((s) => s.name !== "Tax desk")));
    w.say("c1:ask:outside", "some", rows(row("Bank")));
    w.bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop"]);
  });
});
