/** The cards of the import interview, family by family: when each appears, what it is prefilled with, what it would write, and what an answer does to the other cards; and the tables behind them (IDs, choices, standing questions, the look-ups by path). */

import { describe, expect, it } from "vitest";
import { containerOf } from "../../src/import/analysis.js";
import { FLOOR, STANDING, standingFor, type Met, type Need } from "../../src/import/interviewBank.js";
import { bmoIds, cardIds, choiceOf, familyOf, FAMILIES, fill, GROUPS, onChecklist, standingOf, writesDraft } from "../../src/import/interviewFamilies.js";
import { evidenceIndex, pathIndex, sharedMark } from "../../src/import/interviewGround.js";
import { cardWords } from "../../src/shared/interviewWords.js";
import { HUB_PERMISSIONS, PROJECT_PERMISSIONS } from "../../src/shared/permissions.js";
import type { FilledCard, InterviewLevel } from "../../src/shared/types.js";
import {
  component,
  container,
  described,
  dockerfile,
  field,
  files,
  folders,
  host,
  imports,
  Interview,
  leftOut,
  line,
  link,
  modelOf,
  optionsIn,
  outside,
  owner,
  person,
  readme,
  scanOf,
  service,
  setting,
  startedPackage,
  system,
  ticks,
  unknown,
  uses,
  valueIn,
  webhook,
  workload,
  type Options,
  type Piece,
} from "./interviewPlanFixture.js";

const SHOP = system("shop", { name: "Shop" });
const withShop = (...more: Parameters<typeof modelOf>): Options => ({ model: modelOf(SHOP, ...more) });
const proposal = (i: Interview, id: string) => i.plan().proposals.get(id)!;
/** The cards of a section that start like this. */
const like = (i: Interview, section: string, start: string): string[] => i.ids(section).filter((id) => id.startsWith(start));

// ---------------------------------------------------------------- the tables

describe("the table of families", () => {
  it("has every choice a wording names, and a group for every family", () => {
    for (const f of FAMILIES) {
      for (const [v, w] of Object.entries(f.variants)) {
        expect(
          w.choices.filter((c) => !f.choices.some((x) => x.key === c)),
          `${f.key} ${v}`,
        ).toEqual([]);
        expect(w.choices.length).toBeLessThanOrEqual(4);
      }
      const groups = f.level === null ? [...GROUPS.about, ...GROUPS.bmo] : f.level === "any" ? [...GROUPS.c1, ...GROUPS.c2, ...GROUPS.c3] : f.key === "c3:choose" ? GROUPS.choose : GROUPS[f.level];
      expect(groups.map((g) => g.id)).toContain(f.group);
    }
  });

  it("reads back every card ID the plan makes", () => {
    const i = new Interview(
      [
        uses("Stripe", "api/package.json"),
        host("api.acme.com", "api/a.ts"),
        setting("PARTNER_URL", "x.env"),
        unknown("api/package.json", "@scope/lib"),
        webhook("/hooks/pay", "api/a.ts"),
        service("api", 1, { folder: "api" }),
        service("worker", 2, { folder: "api" }),
        service("db", 3, { image: "postgres" }),
        link("api", "db", 4),
        owner("/api/", "@core"),
        folders("api/orders", "api/billing", "api/models", "api/services", "lib/x"),
        imports("api/orders", "api/billing", 2),
      ],
      withShop(person("customer"), line("customer", "shop", ""), container("api", ["api"]), component("old", "api")),
    ).users("customers", "systems");
    i.say("c1:deps:api", "some", { items: ticks(["npm:@scope/lib"]) })
      .say("c2:shared:api", "each")
      .say("c3:layers:api", "apart");
    const cards = i.plan().sections.flatMap((s) => s.cards.map((c) => ({ c, s })));
    expect(cards.length).toBeGreaterThan(45);
    for (const { c, s } of cards) {
      const ref = familyOf(c.id)!;
      expect(ref, c.id).not.toBeNull();
      expect([null, "any", s.level], c.id).toContain(ref.family.level);
      for (const x of c.choices) expect(choiceOf(c.id, x.key), `${c.id} ${x.key}`).not.toBeNull();
      if (ref.family.key === "standing") expect(standingOf(c.id)).not.toBeNull();
      // What the page says of its answer once the scan has nothing of it any more.
      expect(cardWords(c.id)).not.toMatch(/know any more|(^|\s)(c[123]|about|el|rel):|#|~/);
    }
    const keys = new Set(cards.map(({ c }) => familyOf(c.id)!.family.key));
    expect([...keys]).toEqual(expect.arrayContaining(["c1:dep", "c1:callers", "c1:~line", "c2:shared", "c2:line", "c2:uses", "c3:layers", "c3:line", "c3:~files", "~owner", "~label"]));
  });

  it("throws for a value a text needs and nobody gave", () => {
    expect(() => fill("{name} is {what}.", { name: "A" })).toThrow('"what" is missing');
  });
});

describe("the words of the questions", () => {
  /** Every text a person can read in a table: what stands under these keys, however deep. */
  const texts = (x: unknown, key = ""): string[] => {
    if (typeof x === "string") return ["question", "why", "label", "hint", "note", "title", "page", "detail", "typed"].includes(key) ? [x] : [];
    return x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => texts(v, Array.isArray(x) ? key : k)) : [];
  };
  it("are plain: no name of a permission, no Markdown, no word of dp's own files", () => {
    const all = [FAMILIES, STANDING, GROUPS].flatMap((t) => texts(t));
    expect(all.length).toBeGreaterThan(200);
    // "import" and "open" are words of their own; a name with a dot is not.
    const names = [...PROJECT_PERMISSIONS, ...HUB_PERMISSIONS].filter((p) => p.includes("."));
    expect(all.filter((t) => names.some((p) => t.includes(p)) || /\*\*\w|`|\bevidence\b|\bcandidates?\b/i.test(t))).toEqual([]);
  });
});

describe("the standing questions", () => {
  /** What can hold together at a level. */
  const NEEDS: Record<InterviewLevel, Need[]> = {
    c1: ["web"],
    c2: ["web", "containers", "unlinked", "other-repos"],
    c3: ["folders", "loose-files", "several-files", "part", "parts", "unlinked", "store", "outside", "caller"],
  };
  const MET: Record<InterviewLevel, Met[]> = {
    c1: ["staff", "callers", "identity-found", "messages-found"],
    c2: ["shared-card", "storage-found", "schedule-found", "whole-system"],
    c3: ["layers-card", "loose-files", "key-code"],
  };
  function* subsets<T>(list: readonly T[]): Generator<Set<T>> {
    for (let bits = 0; bits < 1 << list.length; bits++) yield new Set(list.filter((_, n) => bits & (1 << n)));
  }
  /** Staff, callers, services with the same code and a CronJob each come with a card. */
  const cardsOf = (m: Set<Met>): number => Number(m.has("staff")) + Number(m.has("callers")) + Number(m.has("shared-card") || m.has("schedule-found"));
  const canBe = (level: InterviewLevel, cards: number, n: Set<Need>, m: Set<Met>): boolean =>
    cards >= cardsOf(m) &&
    (!n.has("unlinked") || n.has(level === "c3" ? "parts" : "containers")) &&
    !(n.has("other-repos") && m.has("whole-system")) &&
    (level !== "c3" ||
      ((!n.has("parts") || n.has("part")) &&
        (!n.has("folders") || (n.has("parts") && n.has("several-files"))) &&
        n.has("loose-files") === m.has("loose-files") &&
        (!n.has("loose-files") || (!n.has("folders") && n.has("several-files"))) &&
        (!m.has("layers-card") || n.has("folders")) &&
        (!m.has("key-code") || n.has("several-files"))));

  it.each(["c1", "c2", "c3"] as const)("reach the floor in every state of %s, and each is asked in some state", (level) => {
    const asked = new Set<string>();
    for (const n of subsets(NEEDS[level]))
      for (const m of subsets(MET[level])) {
        for (const cards of [0, 1, 2, 3, 8]) {
          if (!canBe(level, cards, n, m)) continue;
          const { questions, added } = standingFor(level, cards, n, m);
          expect(cards + questions.length, `${level} ${cards} ${[...n].join()} ${[...m].join()}`).toBeGreaterThanOrEqual(FLOOR);
          expect(added).toBe(questions.filter((q) => !(q.always === true || q.always?.every((x) => n.has(x)))).length);
          if (cards >= FLOOR) expect(added).toBe(0);
          for (const q of questions) asked.add(q.key);
        }
      }
    expect([...asked].sort()).toEqual(STANDING[level].map((q) => q.key).sort());
  });

  it("reach it for one container with everything known: its storage, and that this is all of it", () => {
    const i = new Interview([uses("MinIO", "package.json"), files("a.ts")], withShop(container("app", ["."]))).say("about:repos", "whole");
    expect(i.ids("c2")).toEqual(["stores", "schedule", "tools", "readers", "secrets", "copies"].map((k) => `c2:ask:${k}`));
  });

  it("stay with an answer, whatever their conditions", () => {
    const { questions } = standingFor("c1", 20, new Set(), new Set(["staff"]), new Set(["support", "manual"]));
    expect(questions.map((q) => q.key)).toEqual(["outside", "company", "support", "inbound", "manual"]);
    const i = new Interview([uses("Stripe", "a.json")]).users("developers").say("c1:ask:support", "none").users("staff");
    expect(i.card("c1:ask:support")).toMatchObject({ state: "answered", of: "-", basis: "standing" });
  });
});

describe("whose code a path is", () => {
  it("is found as the analysis finds it, for every path", () => {
    const names = ["a", "b", "c"];
    const paths = [".", "a/", ...names.flatMap((x) => [x, ...names.flatMap((y) => [`${x}/${y}`, `${x}/${y}/${x}`])])];
    // Containers with one or two of the paths; the same path more than once, so there are ties.
    const containers = Array.from({ length: 17 }, (_, n) => ({
      id: `k${(n * 7) % 17}`,
      codePaths: n % 3 ? [paths[(n * 5) % paths.length]!] : [paths[(n * 3) % paths.length]!, paths[(n * 11) % paths.length]!],
    }));
    const byId = [...containers].sort((x, y) => (x.id < y.id ? -1 : 1));
    for (const set of [byId, byId.slice(3, 9), byId.slice(0, 1)]) {
      const home = pathIndex(set, (c) => c.codePaths);
      for (const p of [...paths.filter((x) => !x.endsWith("/")), "a/b/c/d.ts", "ab/x", "z"]) expect(home(p)[0]?.id ?? null, p).toBe(containerOf(set, p)?.id ?? null);
    }
  });

  it("takes the mark of a shared-code card from the services alone", () => {
    const pieces = [service("api", 1, { folder: "api" }), service("worker", 2, { folder: "api" }), files("api/a.ts")];
    const mark = sharedMark(evidenceIndex(scanOf(pieces)).shared[0]!);
    expect(new Interview(pieces, withShop()).card("c2:shared:api").of).toBe(mark);
    expect(new Interview([...pieces, service("web", 3, { folder: "web" }), owner("/api/", "@x")], withShop()).card("c2:shared:api").of).toBe(mark);
    expect(new Interview([...pieces, service("cron", 3, { folder: "api" })], withShop()).card("c2:shared:api").of).not.toBe(mark);
  });
});

// ---------------------------------------------------------------- C1

describe("outside systems", () => {
  it("proposes a known one with the words of its category", () => {
    const i = new Interview([uses("Stripe", "api/package.json", 3), uses("Stripe", "web/package.json", 5)]);
    const card = i.card("c1:system:Stripe");
    expect(card).toMatchObject({ question: "Does this system use Stripe (payments)?", backed: true, name: "Stripe", step: 2, group: "systems" });
    expect(card.saw).toEqual([
      { text: "The package stripe", path: "api/package.json", line: 3 },
      { text: "The package stripe", path: "web/package.json", line: 5 },
    ]);
    expect(valueIn(card, "description")).toBe("Payments service");
    expect(proposal(i, card.id)).toEqual({
      base: "Stripe",
      object: { type: "system", name: "Stripe", external: true, archType: "cloud", technologies: [], codePaths: [] },
      now: {},
      evidence: [
        { kind: "scan", fact: "f1" },
        { kind: "scan", fact: "f2" },
      ],
    });
  });

  it("asks whether we run it for a store, and for whatever a compose file starts", () => {
    const i = new Interview([uses("Redis", "api/package.json"), uses("Stripe", "api/package.json", 2)]);
    expect(i.card("c1:system:Redis")).toMatchObject({ question: "Do you run Redis yourself?", backed: false });
    expect(i.card("c1:system:Redis").choices.map((c) => [c.key, c.label])).toEqual([
      ["part", "We run it"],
      ["yes", "It is an outside service"],
      ["no", "Not used"],
    ]);
    // Nobody said yet that it is outside, so nothing asks what passes.
    expect(like(i, "c1", "c1:system:")).toEqual(["c1:system:Redis", "c1:system:Stripe", "c1:system:Stripe~line"]);
    expect(like(i.say("c1:system:Redis", "yes"), "c1", "c1:system:Redis")).toEqual(["c1:system:Redis", "c1:system:Redis~line"]);
  });

  it("asks what passes for each one that stays, under the name it was given", () => {
    const i = new Interview([uses("Stripe", "a.json")]);
    const lineCard = i.card("c1:system:Stripe~line");
    expect(lineCard).toMatchObject({ question: "What passes between Shop and Stripe?", backed: true });
    expect([valueIn(lineCard, "label"), valueIn(lineCard, "way"), valueIn(lineCard, "owner")]).toEqual(["Sends payment requests to", "out", undefined]);
    expect(proposal(i, lineCard.id).line).toEqual({ from: "own", to: "card:c1:system:Stripe", technologies: [] });
    expect(i.say("c1:system:Stripe", "rename", { name: "Card payments" }).card(lineCard.id).question).toBe("What passes between Shop and Card payments?");
    expect(i.say("c1:system:Stripe", "no").find(lineCard.id)).toBeUndefined();
    expect(i.say("c1:system:Stripe", "part").find(lineCard.id)).toBeUndefined();
  });

  it("asks only about settings that may hold the address of something dp does not know", () => {
    const asked = ["PARTNER_URL", "BANK_HOST", "partnerApiUrl"];
    const not = ["BASE_URL", "DATABASE_URL", "REDIS_HOST", "TIMEOUT", "URL_PREFIX", "STRIPE_URL", "API_URL", "SEARCH_URL"];
    const i = new Interview([
      ...[...asked, ...not].map((name, n) => setting(name, "x.env", n + 1)),
      host("api.acme.com", "deploy.yml", 9),
      setting("ACME_ENDPOINT", "deploy.yml", 9),
      uses("Stripe", "a.json"),
      service("api", 1, { folder: "api" }),
      service("finder", 2, { image: "acme/finder" }),
      link("api", "finder", 3, "SEARCH_URL", "http"),
    ]);
    expect(like(i, "c1", "c1:var:")).toEqual(asked.map((n) => `c1:var:${n}`));
  });

  it("asks who another team is, and leaves out who owns it once it is in the model", () => {
    const pieces = [host("api.acme.com", "a.ts", 4)];
    const i = new Interview(pieces).say("c1:host:api.acme.com", "team", { name: "Acme" });
    const id = "c1:host:api.acme.com~line";
    expect(valueIn(i.card(id), "owner")).toBe("team");
    expect(i.card(id).after).toBe("c1:host:api.acme.com");
    expect(i.card("c1:host:api.acme.com~about").after).toBe("c1:host:api.acme.com");
    expect(proposal(i, "c1:host:api.acme.com")).toMatchObject({ base: "", object: { name: "" }, evidence: [{ kind: "file", path: "a.ts", lines: [4, 4], text: "api.acme.com" }] });
    const on = new Interview(pieces, { ...withShop(outside("acme", { name: "Acme" })), answers: i.answers, made: { "c1:host:api.acme.com": "acme" } });
    expect(field(on.card(id), "owner")).toBeUndefined();
    expect(on.card("c1:host:api.acme.com").state).toBe("inModel");
  });

  it("is in the model when main has the line, and both lines when both were answered", () => {
    const pieces = [uses("Stripe", "a.json")];
    const id = "c1:system:Stripe~line";
    const stripe = outside("stripe", { name: "Stripe" });
    expect(new Interview(pieces, withShop(stripe, line("shop", "stripe", "Pays with"))).card(id)).toMatchObject({ state: "inModel", modelId: "shop-stripe", note: "In the model already." });
    const back = withShop(stripe, line("stripe", "shop", "Reports to"));
    expect(new Interview(pieces, back).card(id).state).toBe("open");
    expect(new Interview(pieces, back).say(id, "yes", { way: "in" }).card(id).state).toBe("inModel");
    const both = new Interview(pieces, withShop(stripe, line("shop", "stripe", "Pays with"))).say(id, "yes");
    both.answers = { [id]: { ...both.answers[id]!, choice: "yes", values: { way: "both", label: "Settles with" } } };
    expect(both.card(id).state).not.toBe("inModel");
    both.model = modelOf(SHOP, stripe, line("shop", "stripe"), line("stripe", "shop"));
    expect(both.card(id).state).toBe("inModel");
  });
});

describe("packages dp does not know", () => {
  it("asks once for each container, what sounds like a service first and tools last", () => {
    const i = new Interview(
      [
        unknown("api/package.json", "zod", "acme-client", "bank-sdk", "left-pad"),
        { unknownDependencies: [{ ecosystem: "npm", name: "a-linter", path: "api/package.json", aside: "dev" }] },
        { unknownDependencies: [{ ecosystem: "go", name: "b.org/x", path: "api/jobs/go.mod", aside: "indirect" }] },
        unknown("web/package.json", "react"),
        unknown("package.json", "husky"),
      ],
      { roots: ["api", "web"] },
    );
    expect(like(i, "c1", "c1:deps:").sort()).toEqual(["c1:deps:.", "c1:deps:api", "c1:deps:web"]);
    const f = field(i.card("c1:deps:api"), "some.items")!;
    expect(f.kind === "ticks" && f.options).toEqual([
      { id: "npm:acme-client", label: "acme-client", detail: "api/package.json" },
      { id: "npm:bank-sdk", label: "bank-sdk", detail: "api/package.json" },
      { id: "npm:left-pad", label: "left-pad", detail: "api/package.json" },
      { id: "npm:zod", label: "zod", detail: "api/package.json" },
      { id: "npm:a-linter", label: "a-linter", detail: "api/package.json", group: "Used only for development" },
      { id: "go:b.org/x", label: "b.org/x", detail: "api/jobs/go.mod", group: "Pulled in by another package" },
    ]);
    expect(i.card("c1:deps:.").question).toMatch(/^The code uses packages/);
  });

  it("asks once for the repository when more than ten files name them, and says how many it does not show", () => {
    const i = new Interview(
      Array.from({ length: 11 }, (_, n) => unknown(`svc${n}/package.json`, ...Array.from({ length: 30 }, (_, k) => `lib-${n}-${k}`))),
      { roots: Array.from({ length: 11 }, (_, n) => `svc${n}`) },
    );
    expect(like(i, "c1", "c1:deps:")).toEqual(["c1:deps:*"]);
    expect(optionsIn(i.card("c1:deps:*"), "some.items")).toHaveLength(300);
    expect(i.card("c1:deps:*").why).toContain("330 packages. Most packages are libraries: leave those unticked. Not shown: 30 more.");
  });

  it("asks what a ticked one talks to, and remembers a tick on another card", () => {
    const pieces = (more: string[]) => [unknown("api/package.json", "libfoo"), unknown("web/package.json", ...more)];
    const i = new Interview(pieces(["react"]), { roots: ["api", "web"] }).say("c1:deps:api", "some", { items: ticks(["npm:libfoo"]) });
    expect(i.card("c1:dep:npm:libfoo")).toMatchObject({ question: "What does the package libfoo talk to?", after: "c1:deps:api" });
    // The manifests moved: what was decided about a package counts wherever it stands now.
    const moved = new Interview(pieces(["react", "libfoo"]).slice(1), { roots: ["api", "web"], answers: i.answers });
    expect(valueIn(moved.card("c1:deps:web"), "some.items")).toEqual(["npm:libfoo"]);
    expect(moved.card("c1:dep:npm:libfoo").after).toBe("c1:deps:web");
    expect(i.say("c1:deps:api", "none").find("c1:dep:npm:libfoo")).toBeUndefined();
  });
});

describe("who calls, and who uses it", () => {
  it("guesses the caller of a webhook from its address, and takes a line on main for the answer", () => {
    const pieces = [webhook("/webhooks/stripe", "api/a.ts", 7), uses("Stripe", "a.json")];
    const id = "c1:webhook:/webhooks/stripe";
    const i = new Interview(pieces);
    expect(valueIn(i.card(id), "system.who")).toBe("card:c1:system:Stripe");
    expect(valueIn(i.card(id), "system.label")).toBe("Sends events to");
    expect(proposal(i, id)).toEqual({
      base: "",
      line: { from: `card:${id}`, to: "own", technologies: [] },
      now: {},
      evidence: [{ kind: "file", path: "api/a.ts", lines: [7, 7], text: "/webhooks/stripe" }],
    });
    // The caller is on main, the line is not: it still has to be drawn.
    const stripe = outside("stripe", { name: "Stripe" });
    const answered = { answers: i.say(id, "system").answers };
    const half = new Interview(pieces, { ...withShop(stripe), ...answered });
    expect(half.card(id).state).toBe("answered");
    expect(half.section("c1").ready).toBe(1);
    expect(new Interview(pieces, { ...withShop(stripe, line("stripe", "shop", "Sends events to")), ...answered }).card(id).state).toBe("inModel");
    expect(i.say("c1:system:Stripe", "no").card(id)).toMatchObject({ state: "changed" });
  });

  it("makes a card for each tick of step 1, and none for a person main has", () => {
    const i = new Interview([]).users("customers", "new:Auditors", "systems");
    expect(like(i, "c1", "c1:person:")).toEqual(["c1:person:auditors", "c1:person:customers"]);
    expect(i.ids("c1")).toContain("c1:callers");
    expect(i.ids("c1")).not.toContain("c1:ask:inbound");
    expect(valueIn(i.card("c1:person:auditors"), "name")).toBe("Auditors");
    expect(proposal(i, "c1:person:customers")).toMatchObject({ base: "Customer", object: { type: "person", name: "Customer" }, line: { from: "card:c1:person:customers", to: "own" } });
    i.model = modelOf(SHOP, person("customer", { name: "Customer", description: "" }));
    expect(i.card("c1:person:customers")).toMatchObject({ state: "inModel", modelId: "customer" });
    // Their own card has the field for it, and it may stay empty: once they are on main, C1 cannot be finalized without it.
    expect(i.card("el:customer~about").fields.map((f) => f.key)).toEqual(["description"]);
    i.model = modelOf(SHOP, person("customer", { name: "Customer", description: "Buys tea." }));
    expect(i.find("el:customer~about")).toBeUndefined();
  });
});

// ---------------------------------------------------------------- every level

describe("descriptions and labels", () => {
  it("are asked only where they are empty, also of a person on main, never of a copy of the catalog", () => {
    const i = new Interview(
      [readme(".", "Sells tea.")],
      withShop(
        outside("bank", { description: "" }),
        outside("mail", { description: "", linked: true }),
        person("ann", { description: "" }),
        line("shop", "bank", "Uses"),
        line("ann", "shop", " "),
        container("api", [], { description: "", technologies: [] }),
        container("db"),
        line("api", "db", "uses"),
        line("api", "bank", "Pays with"),
      ),
    );
    expect(like(i, "c1", "el:")).toEqual(["el:ann~about", "el:bank~about"]);
    expect(like(i, "c1", "rel:")).toEqual(["rel:ann-shop~label", "rel:shop-bank~label"]);
    expect(like(i, "c2", "el:")).toEqual(["el:api~about"]);
    expect(like(i, "c2", "rel:")).toEqual(["rel:api-db~label"]);
    expect(i.card("el:api~about").fields.map((f) => [f.key, f.required ?? false])).toEqual([
      ["description", true],
      ["technology", false],
    ]);
    expect(proposal(i, "el:api~about")).toEqual({ base: "", on: "el:api", now: { description: "", technologies: "" }, evidence: [] });
    expect(i.card("rel:api-db~label").question).toBe("What passes from api to db?");
  });

  it("ask what a thing is built with when only that is missing, and never a file or a folder", () => {
    const parts = [
      container("api", ["api"], { technologies: ["TypeScript"] }),
      container("cron", [], { technologies: [] }),
      container("orders-csv", [], { technologies: [], archType: "storage" }),
      component("nightly", "api", [], { technologies: [] }),
    ];
    const i = new Interview([files("api/a.ts")], withShop(...parts));
    expect(like(i, "c2", "el:")).toEqual(["el:cron~about"]);
    expect(i.card("el:cron~about")).toMatchObject({ question: "What is cron built with?", fields: [{ key: "technology", required: true }] });
    // A part with no code of its own is likely built with what it stands in: an offer, no prefill.
    const inside = i.say("c3:ask:choose", "set", { containers: ticks(["el:api"]) }).card("el:nightly~about");
    expect(field(inside, "technology")).toMatchObject({ offers: [{ text: "TypeScript" }] });
    expect(valueIn(inside, "technology")).toBeUndefined();
  });

  it("stay, as done, when main has them by now", () => {
    const i = new Interview([], withShop(outside("bank", { description: "" }), line("shop", "bank", "")))
      .say("el:bank~about", "set", { description: "Holds the money." })
      .say("rel:shop-bank~label", "set", { label: "Pays with" });
    expect(i.section("c1").ready).toBe(2);
    i.model = modelOf(SHOP, outside("bank", { description: "Somebody's words." }), line("shop", "bank", "Pays with"));
    expect(i.card("el:bank~about")).toMatchObject({ state: "inModel", modelId: "bank" });
    expect(i.card("rel:shop-bank~label").state).toBe("inModel");
    expect(i.section("c1").ready).toBe(0);
  });

  it("offer what the folder says of itself", () => {
    const i = new Interview(
      [service("api", 1, { folder: "api" }), files("api/a.ts"), described("api/package.json", "api", "Takes orders."), readme("api", "The API of the shop.")],
      withShop(container("api", ["api"], { description: "" })),
    );
    const f = field(i.card("c2:api~about"), "description");
    expect(f?.kind === "text" && f.offers).toEqual([
      { text: "Takes orders.", path: "api/package.json" },
      { text: "The API of the shop.", path: "api/README.md", line: 3 },
    ]);
  });
});

// ---------------------------------------------------------------- C2

describe("containers", () => {
  it("has the folder, the technology and the words the code gives for each", () => {
    const i = new Interview(
      [
        service("api", 1, { folder: "api" }),
        dockerfile("api", "api/Dockerfile"),
        service("db", 2, { image: "postgres" }),
        workload("cron", "k8s/cron.yml"),
        files("api/a.ts", "api/b.ts"),
        described("api/package.json", "api", "Takes orders."),
      ],
      withShop(),
    );
    expect(proposal(i, "c2:api").object).toEqual({ type: "container", name: "api", parent: "own", technologies: ["TypeScript"], codePaths: ["api"] });
    expect(proposal(i, "c2:db").object).toMatchObject({ archType: "database", technologies: ["PostgreSQL"], codePaths: [] });
    expect(proposal(i, "c2:cron").object).toMatchObject({ codePaths: [], technologies: [] });
    expect(valueIn(i.card("c2:api"), "description")).toBe("Takes orders.");
    expect(valueIn(i.card("c2:db"), "description")).toBe("Database");
    expect(field(i.card("c2:db"), "provider")).toBeDefined();
    expect(field(i.card("c2:api"), "provider")).toBeUndefined();
    expect(i.card("c2:db").question).toBe("Does db (postgres) belong to this system?");
    expect(i.card("c2:db").choices.map((c) => c.key)).not.toContain("library");
  });

  it("gives the whole folder to one part alone, and the files that start it when there are others", () => {
    const alone = new Interview([dockerfile(".", "Dockerfile"), files("a.ts")], withShop());
    expect(proposal(alone, "c2:root").object).toMatchObject({ name: "shop-code", codePaths: ["."] });
    expect(alone.card("c2:root").question).toBe("Is shop-code a part you deploy on its own?");
    const two = new Interview([dockerfile(".", "Dockerfile"), dockerfile("web", "web/Dockerfile"), files("a.ts", "web/b.ts")], withShop());
    expect(proposal(two, "c2:root").object).toMatchObject({ codePaths: ["Dockerfile"] });
  });

  it("asks first about services with the same code, and each gets its card by the answer", () => {
    const pieces = [
      service("api", 1, { folder: "app" }),
      service("jobs", 2, { folder: "app" }),
      service("web", 3, { image: "acme/web" }),
      service("admin", 4, { image: "acme/web" }),
      service("db1", 5, { image: "postgres" }),
      service("db2", 6, { image: "postgres" }),
      files("app/a.ts"),
    ];
    const i = new Interview(pieces, withShop());
    expect(like(i, "c2", "c2:shared:")).toEqual(["c2:shared:app", "c2:shared:image:acme/web"]);
    expect(like(i, "c2", "c2:db")).toEqual(["c2:db1", "c2:db2"]);
    expect(i.card("c2:shared:app").question).toBe("api and jobs run from the same code. Are they one container?");
    expect(i.find("c2:api")).toBeUndefined();
    expect(i.say("c2:shared:app", "dont-know").card("c2:api").state).toBe("open");
    i.say("c2:shared:app", "one", { keep: "card:c2:jobs" });
    expect(i.find("c2:api")).toBeUndefined();
    expect(i.card("c2:jobs").after).toBe("c2:shared:app");
    // All on main: there is nothing left to decide.
    i.model = modelOf(SHOP, container("api"), container("jobs"));
    expect(new Interview(pieces, { model: i.model }).find("c2:shared:app")).toBeUndefined();
  });

  it("asks whether a package and a service of one folder are the same part", () => {
    const pieces = [service("api", 1, { folder: "app" }), startedPackage("shop-api", "app/package.json"), service("db", 2, { image: "postgres" }), link("shop-api", "db", 3), files("app/a.ts")];
    const i = new Interview(pieces, withShop());
    const card = i.card("c2:shop-api");
    expect(card).toMatchObject({ question: "shop-api has the same folder as api. Are they the same part?", backed: true });
    expect(card.choices[0]).toMatchObject({ key: "same", label: "The same part" });
    expect(valueIn(card, "same.which")).toBe("card:c2:api");
    // dp proposes to write nothing, so what it would write stands on the answer that does.
    expect(card.fields).toEqual([]);
    expect(valueIn(card, "yes.technology")).toBe("TypeScript");
    // Until someone says otherwise its lines are the other's.
    expect(like(i, "c2", "c2:line:")).toEqual(["c2:line:api>db"]);
    expect(like(i.say("c2:shop-api", "yes"), "c2", "c2:line:")).toEqual(["c2:line:shop-api>db"]);
  });

  it("takes the Dockerfile a compose file builds from for its service, and no other one of that folder", () => {
    const twin = (file: string) => new Interview([service("api", 1, { folder: "app" }), dockerfile("nightly", `app/${file}`), files("app/a.ts")], withShop()).card("c2:nightly");
    expect(twin("Dockerfile")).toMatchObject({ question: "nightly has the same folder as api. Are they the same part?", backed: true });
    expect(twin("Dockerfile.nightly").backed).toBe(false);
  });

  it("does not ask about the second trace of a folder once the first one is no part", () => {
    const image = dockerfile("demo/api", "demo/api/Dockerfile");
    const pack = startedPackage("shop-api", "demo/api/package.json");
    const code = [service("web", 2, { folder: "web" }), files("demo/api/a.ts", "web/a.ts")];
    const [IMAGE, PACK] = ["c2:demo-api", "c2:shop-api"];
    const start = (...pieces: Piece[]) => new Interview([...pieces, ...code], withShop());
    const status = (i: Interview, id: string) => i.inputs().analysis.levels[1]!.items.find((c) => c.id === id)!.status;
    const asked = (i: Interview) => like(i, "c2", "c2:").filter((id) => [IMAGE, PACK, "c2:api"].includes(id));

    for (const no of ["no", "library"]) {
      const i = start(service("api", 1, { folder: "demo/api" }), image, pack);
      expect(asked(i)).toEqual(["c2:api", IMAGE, PACK]);
      i.say("c2:api", i.card("c2:api").choices.some((c) => c.key === no) ? no : "library");
      expect(asked(i)).toEqual(["c2:api"]);
      // It counts as decided, by the same answer, so the level can be final and BMO is told.
      expect([IMAGE, PACK].map((id) => status(i, id))).toEqual(["rejected", "rejected"]);
      // Taken back, or changed: both are asked about again.
      expect(asked(i.say("c2:api", "yes"))).toEqual(["c2:api", IMAGE, PACK]);
      expect(status(i, PACK)).toBe("left");
    }

    // "The same part", and then the first one is no part: the answer to the second says no more than that.
    const same = start(service("api", 1, { folder: "demo/api" }), pack)
      .say(PACK, "same", { which: "card:c2:api" })
      .say("c2:api", "library");
    expect(asked(same)).toEqual(["c2:api"]);
    expect(status(same, PACK)).toBe("rejected");
    // Whatever else they said of it keeps its question.
    const two = start(service("api", 1, { folder: "demo/api" }), pack)
      .say(PACK, "yes")
      .say("c2:api", "library");
    expect(asked(two)).toEqual(["c2:api", PACK]);
    expect(two.card(PACK).answer).toMatchObject({ choice: "yes" });

    // The Dockerfile of a folder and the package in it, with no compose file.
    expect(asked(start(image, pack).say(IMAGE, "library"))).toEqual([IMAGE]);

    // Two services of the folder, said to be one part: the "no" to that one is about both.
    const two1 = start(service("api", 1, { folder: "demo/api" }), service("worker", 2, { folder: "demo/api" }), image, pack);
    two1.say(like(two1, "c2", "c2:shared:")[0]!, "one", { keep: "card:c2:api" });
    expect(asked(two1)).toEqual(["c2:api", IMAGE, PACK]);
    expect(asked(two1.say("c2:api", "library"))).toEqual(["c2:api"]);
    expect([IMAGE, PACK].map((id) => status(two1, id))).toEqual(["rejected", "rejected"]);
  });

  it("still asks where the second one can have another answer", () => {
    const left = (first: Piece[], no: string[], id: string) => {
      const i = new Interview([...first, service("web", 9, { folder: "web" }), files("api/a.ts", "web/a.ts")], withShop());
      for (const x of no) i.say(x, "library");
      return i.find(id)?.state;
    };
    const api = service("api", 1, { folder: "api" });
    const nightly = dockerfile("nightly", "api/Dockerfile.nightly");
    const pack = startedPackage("shop-api", "api/package.json");
    // Another Dockerfile starts something of its own, and what that is says nothing of the package.
    expect(left([api, nightly], ["c2:api"], "c2:nightly")).toBe("open");
    expect(left([nightly, pack], ["c2:nightly"], "c2:shop-api")).toBe("open");
    // The other one of the folder may be the part the package belongs to.
    expect(left([api, nightly, pack], ["c2:api"], "c2:shop-api")).toBe("open");
    expect(left([api, nightly, pack], ["c2:api", "c2:nightly"], "c2:shop-api")).toBeUndefined();
    // A job that only uses the folder's image is no part, and that says nothing of what else runs there.
    const migrate = service("migrate", 1, { folder: "api" });
    expect(left([migrate, dockerfile("api", "api/Dockerfile"), pack], ["c2:migrate"], "c2:api")).toBe("open");
    expect(left([migrate, pack], ["c2:migrate"], "c2:shop-api")).toBe("open");
    // Two packages in one folder: one is no part, the other can well be.
    expect(left([startedPackage("a-tools", "api/package.json"), startedPackage("b-app", "api/pyproject.toml")], ["c2:a-tools"], "c2:b-app")).toBe("open");
  });

  it("proposes the part at the top of the code for a folder no part has", () => {
    const pieces = [startedPackage("shop", "package.json"), service("jobs", 1, { folder: "jobs" }), files("src/a.ts", "src/b.ts", "jobs/x.ts")];
    const i = new Interview(pieces, withShop());
    expect(valueIn(i.card("c2:folder:src"), "part.which")).toBe("card:c2:shop");
    expect(valueIn(i.say("c2:shop", "library").card("c2:folder:src"), "part.which")).toBeUndefined();
  });

  it("asks about a twin of a shared folder once the parts of that folder are known", () => {
    const pieces = [service("api", 1, { folder: "app" }), service("worker", 2, { folder: "app" }), startedPackage("shop-api", "app/package.json"), files("app/a.ts")];
    const i = new Interview(pieces, withShop());
    const shared = like(i, "c2", "c2:shared:")[0]!;
    expect(i.find("c2:shop-api")).toBeUndefined();
    i.say(shared, "each");
    const twin = i.card("c2:shop-api");
    expect(optionsIn(twin, "same.which")).toContain(valueIn(twin, "same.which"));
  });

  it("gives no description to parts that share a folder: they would all say the same", () => {
    const pieces = [service("api", 1, { folder: "app" }), service("worker", 2, { folder: "app" }), described("app/package.json", "shop-api", "The HTTP API of the shop."), files("app/a.ts")];
    const i = new Interview(pieces, withShop());
    i.say(like(i, "c2", "c2:shared:")[0]!, "each");
    for (const id of ["c2:api", "c2:worker"]) expect(valueIn(i.card(id), "description")).toBeUndefined();
  });

  it("lists what only keeps data last, and asks for more lines only when two parts could talk, or when nothing reaches a store", () => {
    const pieces = [service("db", 1, { image: "postgres" }), service("web", 2, { folder: "web" }), files("web/a.ts")];
    expect(new Interview([...pieces, link("web", "db", 3)], withShop()).find("c2:ask:calls")).toBeUndefined();
    expect(new Interview(pieces.slice(1), withShop()).find("c2:ask:calls")).toBeUndefined();
    expect(new Interview(pieces.slice(0, 1), withShop()).find("c2:ask:calls")).toBeUndefined();
    expect(new Interview(pieces, withShop()).card("c2:ask:calls").question).toMatch(/^dp found no line between the parts/);
    const two = new Interview([...pieces, service("api", 3, { folder: "api" }), files("api/a.ts")], withShop());
    expect(two.find("c2:ask:calls")).toBeDefined();
    expect(optionsIn(two.card("c2:web"), "same.which")).toEqual(["card:c2:api", "card:c2:db"]);
  });

  it("proposes to leave out a tool for a developer's machine, and draws no line to it", () => {
    const i = new Interview([service("mail", 1, { image: "acme/mailhog", devOnly: "image" }), service("api", 2, { folder: "api" }), link("api", "mail", 3), files("api/a.ts")], withShop());
    expect(i.card("c2:mail")).toMatchObject({ question: "mail (acme/mailhog) looks like a local test tool. Leave it out?", group: "test-tools", backed: true });
    expect(i.card("c2:mail").choices.map((c) => c.key)).toEqual(["no", "yes"]);
    expect(i.card("c2:mail").fields).toEqual([]);
    expect(like(i, "c2", "c2:line:")).toEqual([]);
    expect(like(i.say("c2:mail", "yes"), "c2", "c2:line:")).toEqual(["c2:line:api>mail"]);
  });

  it("asks what the code is when nothing says how it is run", () => {
    const pieces = [service("db", 1, { image: "postgres" }), files("a.ts", "lib/b.ts")];
    const i = new Interview(pieces, withShop());
    expect(like(i, "c2", "c2:folder:")).toEqual([]);
    expect(proposal(i, "c2:ask:root")).toMatchObject({ base: "shop-code", object: { name: "Shop", codePaths: ["."] } });
    expect(valueIn(i.card("c2:ask:root"), "one.technology")).toBe("TypeScript");
    i.say("c2:ask:root", "several", { rows: [{ name: "Loader", path: "lib" }] });
    expect(optionsIn(i.say("c2:ask:stores", "none").card("c2:db"), "same.which")).toEqual(["card:c2:ask:root#loader"]);
    i.model = modelOf(SHOP, container("loader", ["lib"], { name: "Loader" }));
    i.made = { "c2:ask:root#loader": "loader" };
    expect(i.card("c2:ask:root")).toMatchObject({ state: "inModel", note: "In the model already." });
  });

  it("asks about a folder no part has, once a part has code", () => {
    const pieces = [service("api", 1, { folder: "api" }), files("api/a.ts", "tools/x.ts", "tools/y.ts", "top.ts"), leftOut("docs", "docs"), files("docs/z.ts")];
    const i = new Interview(pieces, withShop());
    expect(like(i, "c2", "c2:folder:")).toEqual(["c2:folder:.", "c2:folder:tools"]);
    expect(i.card("c2:folder:tools").question).toBe("tools has 2 source files and belongs to no part. What is it?");
    expect(i.card("c2:folder:.").question).toBe("The top folder itself has 1 source file and belongs to no part. What is it?");
    expect(proposal(i, "c2:folder:tools")).toMatchObject({ object: { codePaths: ["tools"] }, evidence: [] });
    expect(proposal(i, "c2:folder:.").object!.codePaths).toEqual(["top.ts"]);
    expect(optionsIn(i.card("c2:folder:tools"), "part.which")).toEqual(["card:c2:api"]);
    i.say("c2:folder:tools", "part", { which: "card:c2:api" });
    i.model = modelOf(SHOP, container("api", ["api", "tools"]));
    expect(i.card("c2:folder:tools").state).toBe("inModel");
    expect(i.take("c2:folder:tools").find("c2:folder:tools")).toBeUndefined();
  });

  it("asks about what C1 called a part of the system", () => {
    const i = new Interview([uses("Redis", "api/package.json", 2), service("api", 1, { folder: "api" }), files("api/a.ts")], withShop()).say("c1:system:Redis", "part");
    expect(i.card("c2:from:Redis").question).toBe("You said that Redis is part of your system. Is it a container of its own?");
    expect(proposal(i, "c2:from:Redis")).toMatchObject({ base: "Redis", object: { archType: "cache", technologies: ["Redis"] }, evidence: [{ kind: "scan", fact: "f1" }] });
    i.model = modelOf(SHOP, container("store", [], { technologies: ["Redis"] }));
    expect(i.card("c2:from:Redis")).toMatchObject({ state: "inModel", modelId: "store" });
  });
});

describe("lines between the parts", () => {
  const pieces: Piece[] = [
    service("web", 1, { folder: "web" }),
    service("api", 2, { folder: "api" }),
    service("db", 3, { image: "postgres" }),
    service("broker", 4, { image: "rabbitmq" }),
    link("web", "api", 11),
    link("web", "api", 12, "API_URL", "http"),
    link("api", "db", 13),
    link("api", "broker", 14),
    link("api", "web", 15),
    files("web/a.ts", "api/a.ts"),
  ];

  it("are one for each pair, a setting before a start order, with the label that fits", () => {
    const i = new Interview(pieces, withShop());
    expect(like(i, "c2", "c2:line:")).toEqual(["c2:line:web>api", "c2:line:api>db", "c2:line:api>broker", "c2:line:api>web"]);
    const [call, store, queue, back] = like(i, "c2", "c2:line:").map((id) => i.card(id)) as [FilledCard, FilledCard, FilledCard, FilledCard];
    expect(call.why).toBe("compose.yml gives web the address of api in API_URL.");
    expect(call.saw).toHaveLength(2);
    expect([call, store, queue, back].map((c) => [c.backed, valueIn(c, "label")])).toEqual([
      [true, "Calls"],
      [true, "Reads from and writes to"],
      [false, undefined],
      [false, undefined],
    ]);
    const f = field(queue, "label");
    expect(f?.kind === "text" && f.offers?.map((o) => o.text)).toEqual(["Publishes messages to", "Takes messages from"]);
    expect(proposal(i, call.id)).toEqual({
      base: "",
      line: { from: "card:c2:web", to: "card:c2:api", technologies: [] },
      now: {},
      evidence: [
        { kind: "file", path: "compose.yml", lines: [12, 12], text: "api" },
        { kind: "file", path: "compose.yml", lines: [11, 11], text: "api" },
      ],
    });
  });

  it("belong to the part another one went into", () => {
    const i = new Interview([...pieces, service("proxy", 5, { image: "acme/proxy" }), link("proxy", "api", 16), link("proxy", "web", 17)], withShop()).say("c2:proxy", "same", {
      which: "card:c2:web",
    });
    expect(like(i, "c2", "c2:line:").filter((id) => id.includes("proxy"))).toEqual([]);
    expect(i.card("c2:line:web>api").saw).toHaveLength(3);
    expect(like(i.say("c2:api", "library"), "c2", "c2:line:")).toEqual([]);
  });

  it("lead to an outside system from the part whose folder uses it, with the words main has", () => {
    const more = [...pieces, uses("Stripe", "api/package.json", 4), uses("Stripe", "compose.yml", 21), setting("STRIPE_API_URL", "compose.yml", 21, "compose service web; value looks like a URL")];
    const main = withShop(outside("stripe", { name: "Stripe" }), line("shop", "stripe", "Charges cards with"));
    const i = new Interview(more, main);
    expect(like(i, "c2", "c2:line:").filter((id) => id.includes("system"))).toEqual(["c2:line:api>system:Stripe", "c2:line:web>system:Stripe"]);
    expect(valueIn(i.card("c2:line:api>system:Stripe"), "label")).toBe("Charges cards with");
    expect(i.card("c2:line:web>system:Stripe").why).toBe("compose.yml gives web the address of Stripe in STRIPE_API_URL.");
    expect(proposal(i, "c2:line:api>system:Stripe").line).toEqual({ from: "card:c2:api", to: "el:stripe", technologies: [] });
    // Not on main yet: C1 asks about it.
    expect(like(new Interview(more, withShop()), "c2", "c2:line:").filter((id) => id.includes("system"))).toEqual([]);
  });

  it("are in the model in the direction proposed, or turned round when a person said so", () => {
    const main = (...l: [string, string]) => withShop(container("web", ["web"]), container("api", ["api"]), line(...l));
    expect(new Interview(pieces, main("web", "api")).card("c2:line:web>api")).toMatchObject({ state: "inModel", modelId: "web-api" });
    expect(new Interview(pieces, main("api", "web")).card("c2:line:web>api").state).toBe("open");
    const turned = new Interview(pieces, withShop(container("web", ["web"]), container("api", ["api"]))).say("c2:line:web>api", "turn");
    expect(turned.card("c2:line:web>api").state).toBe("answered");
    turned.model = main("api", "web").model!;
    expect(turned.card("c2:line:web>api").state).toBe("inModel");
  });

  it("stand when the draft of the parts is applied", () => {
    const i = new Interview(pieces, withShop()).say("c2:web", "yes").say("c2:api", "yes").say("c2:line:web>api", "yes");
    i.model = modelOf(SHOP, container("web", ["web"]), container("back-end", ["api"]));
    i.made = { "c2:web": "web", "c2:api": "back-end" };
    expect(i.card("c2:line:web>api").state).toBe("answered");
  });

  it("name a container of main the scan did not find by its ID", () => {
    const i = new Interview(pieces, withShop(container("old", ["old"]), person("ann"), line("ann", "shop", "Works with")));
    expect(optionsIn(i.card("c2:uses:ann"), "parts.parts")).toContain("el:old");
    expect(valueIn(i.card("c2:uses:ann"), "parts.label")).toBe("Works with");
    expect(proposal(i, "c2:uses:ann").line).toEqual({ from: "el:ann", to: "card:c2:uses:ann", technologies: [] });
    i.say("c2:uses:ann", "parts", { parts: ticks(["el:old", "card:c2:web"]) });
    expect(i.card("c2:uses:ann").state).toBe("answered");
    i.model = modelOf(...i.model.elements, ...i.model.relationships, line("ann", "old", "Works with"));
    expect(i.card("c2:uses:ann").state).toBe("answered");
    i.model = modelOf(...i.model.elements, container("web", ["web"]), ...i.model.relationships, line("ann", "web", "Works with"));
    expect(i.card("c2:uses:ann").state).toBe("inModel");
  });
});

describe("owners", () => {
  const pieces = [service("api", 1, { folder: "api" }), service("web", 2, { folder: "web" }), files("api/a.ts", "web/a.ts"), owner("*", "@shop"), owner("/api/", "@core", 2)];

  it("are asked about where CODEOWNERS says another one than the model would show", () => {
    const i = new Interview(pieces, { ...withShop(), intake: (x) => void (x.ownership = "@shop") });
    i.model = modelOf(system("shop", { name: "Shop", owner: "@shop" }));
    expect(like(i, "c2", "c2:").filter((id) => id.endsWith("~owner"))).toEqual(["c2:api~owner"]);
    expect(i.card("c2:api~owner")).toMatchObject({ question: "Is @core the owner of api?", why: "CODEOWNERS gives /api/ to them.", backed: true });
    expect(proposal(i, "c2:api~owner")).toEqual({ base: "", on: "card:c2:api", owner: "@core", now: { owner: "@shop" }, evidence: [{ kind: "file", path: "CODEOWNERS", text: "@core" }] });
    expect(i.say("c2:api", "library").find("c2:api~owner")).toBeUndefined();
  });
});

// ---------------------------------------------------------------- C3

describe("components", () => {
  const APP = container("app", ["src"]);
  const inApp = (pieces: Piece[], ...more: Parameters<typeof modelOf>) => new Interview(pieces, withShop(APP, ...more));

  it("have a name of their own, with the folder above when two would be alike", () => {
    const i = inApp([folders("src/order_items", "src/shop/cart", "src/admin/cart", "src/a/x/models", "src/b/x/models", "src/api")], component("api", "app", [], { name: "API" }));
    const names = Object.fromEntries(like(i, "c3:app", "c3:src").flatMap((id) => (id.includes("~") ? [] : [[id.slice(3), proposal(i, id).object!.name]])));
    expect(names).toEqual({
      "src/order_items": "Order items",
      "src/shop/cart": "Cart (shop)",
      "src/admin/cart": "Cart (admin)",
      "src/a/x/models": "Models (a/x/models)",
      "src/b/x/models": "Models (b/x/models)",
      "src/api": "Api",
    });
    // Asked about under the name it would get, with the folder in the line below. The lists show the same name.
    expect(i.card("c3:src/order_items")).toMatchObject({
      name: "Order items",
      question: "Is Order items a part of its own in app?",
      why: "The folder src/order_items has 2 source files. dp takes each such folder for a part.",
    });
    expect(proposal(i, "c3:src/order_items")).toMatchObject({ base: "order_items", object: { parent: "el:app", technologies: ["TypeScript"], codePaths: ["src/order_items"] } });
    // It has the name of the folder and no code of its own, so it is that component.
    expect(i.card("c3:src/api")).toMatchObject({ state: "inModel", modelId: "api" });
  });

  it("have a line where one imports the other, the most first, and go along into another one", () => {
    const i = inApp([folders("src/a", "src/b", "src/c"), imports("src/a", "src/b", 1), imports("src/c", "src/b", 4), imports("src/a", "src/c", 2)]);
    const of = () => like(i, "c3:app", "c3:line:");
    expect(of()).toEqual(["c3:line:src/c>src/b", "c3:line:src/a>src/c", "c3:line:src/a>src/b"]);
    expect(i.card("c3:line:src/a>src/b")).toMatchObject({ backed: true, why: "dp reads imports by their pattern. It found 1 import of B in A, first in src/a/a.ts." });
    expect(proposal(i, "c3:line:src/a>src/b").evidence).toEqual([{ kind: "file", path: "src/a/a.ts", lines: [1, 1], text: "b" }]);
    i.say("c3:src/a", "part", { which: "card:c3:src/c" });
    expect(of()).toEqual(["c3:line:src/c>src/b"]);
    expect(i.card("c3:line:src/c>src/b").why).toContain("5 imports of B in C");
    i.say("c3:src/b", "no");
    expect(of()).toEqual([]);
  });

  it("are asked about after the question whether the folders are layers", () => {
    const i = inApp([folders("src/controllers", "src/services", "src/models", "src/orders"), imports("src/controllers", "src/services", 3), imports("src/orders", "src/models", 1)]);
    const id = "c3:layers:src";
    expect(i.card(id).question).toBe("controllers, models and services look like layers. Is each of them a component?");
    const parts = () =>
      i
        .section("c3:app")
        .cards.filter((c) => c.group === "parts")
        .map((c) => c.id);
    const lines = () => like(i, "c3:app", "c3:line:");
    expect([parts(), lines()]).toEqual([["c3:src/orders"], []]);
    i.say(id, "apart");
    expect([parts().length, lines().length]).toEqual([4, 2]);
    expect(i.card("c3:src/models").after).toBe(id);
    i.say(id, "one", { name: "Core" });
    expect([parts(), lines()]).toEqual([["c3:src/orders"], [`c3:line:src/orders>layers:src`]]);
    expect(proposal(i, `c3:line:src/orders>layers:src`).line!.to).toBe(`card:${id}`);
    expect(i.ids("c3:app")).toEqual(expect.arrayContaining([`${id}~about`, `${id}~files`]));
    i.say(id, "feature", { rows: [{ name: "Selling", paths: "src/controllers, src/services/a.ts" }] });
    expect(parts()).toEqual(["c3:src/models", "c3:src/orders"]);
    expect(i.card(id).state).toBe("answered");
  });

  it("can be put together by a person, folder by folder", () => {
    const id = "c3:ask:app:layers";
    expect(optionsIn(inApp([folders("src/a", "src/b")]).card(id), "some.folders")).toEqual(["card:c3:src/a", "card:c3:src/b"]);
    const i = inApp([folders("src/a", "src/b", "src/c")]).say(id, "some", { name: "Core", folders: ticks(["card:c3:src/a", "card:c3:src/b"], ["card:c3:src/c"]) });
    expect(like(i, "c3:app", "c3:src/").filter((x) => !x.includes("~"))).toEqual(["c3:src/c"]);
    expect(i.card(id).state).toBe("answered");
    expect(optionsIn(i.card(id), "some.folders")).toHaveLength(3);
    expect(new Interview([folders("src/b", "src/c", "src/d")], { ...withShop(APP), answers: i.answers }).card(id)).toMatchObject({ state: "changed", note: "“src/a” is not in the list any more." });
  });

  it("are asked for the files to open first when they have two or more, always on one page", () => {
    const i = inApp(
      [folders("src/a", "src/b"), files("src/one/x.ts"), { facts: [{ level: "c3", kind: "component-dir", name: "one", path: "src/one" }] as never }],
      component("done", "app", ["src/zz"], { keyCode: [{ path: "src/zz/a.ts" }] }),
    );
    expect(i.section("c3:app").pages.find((p) => p.group === "files")).toMatchObject({ id: "rows:files", rows: true, cards: ["c3:src/a~files", "c3:src/b~files"] });
    const code = field(i.card("c3:src/a~files"), "set.code");
    expect(code).toMatchObject({ kind: "keyCode", name: "A", paths: ["src/a"], max: 5 });
    i.say("c3:src/a~files", "set", { code: [{ path: "src/a/a.ts" }] });
    expect(i.card("c3:src/a~files").state).toBe("answered");
    i.model = modelOf(SHOP, APP, component("a", "app", ["src/a"], { name: "A", keyCode: [{ path: "src/a/a.ts" }] }));
    expect(i.card("c3:src/a~files")).toMatchObject({ state: "inModel", modelId: "a" });
  });

  it("get no line for a folder with the sign that parts the two names", () => {
    expect(like(inApp([folders("src/a>b", "src/c"), imports("src/a>b", "src/c", 1)]), "c3:app", "c3:line:")).toEqual([]);
  });

  it("belong to the container with the longest path above them", () => {
    const i = new Interview([folders("src/a", "src/web/b")], withShop(APP, container("web", ["src/web"]))).say("c3:ask:choose", "set", { containers: ticks(["el:app", "el:web"]) });
    expect(like(i, "c3:app", "c3:src").filter((x) => !x.includes("~"))).toEqual(["c3:src/a"]);
    expect(like(i, "c3:web", "c3:src").filter((x) => !x.includes("~"))).toEqual(["c3:src/web/b"]);
  });

  it("offer the files of a container without folders, tests aside", () => {
    const i = inApp([files("src/a.ts", "src/b.ts", "src/b.test.ts", "src/__init__.py")]);
    expect(optionsIn(i.card("c3:ask:app:files"), "some.files")).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("offers the stores and the outside systems of main for the lines nobody can see", () => {
    const i = inApp([folders("src/a", "src/b")], container("db", [], { archType: "database" }), container("other"), outside("bank"));
    const column = (id: string, key: string) => {
      const f = field(i.card(id), "some.rows");
      return f?.kind === "rows" ? f.columns.find((c) => c.key === key)?.options?.map((o) => o.id) : undefined;
    };
    expect(column("c3:ask:app:data", "to")).toEqual(["el:db"]);
    expect(column("c3:ask:app:data", "from")).toEqual(["card:c3:src/a", "card:c3:src/b"]);
    expect(column("c3:ask:app:outside", "to")).toEqual(["el:bank"]);
  });
});

// ---------------------------------------------------------------- step 1

describe("the folders dp left out", () => {
  it("are listed with what is chosen for each, and an added one stays in the list", () => {
    const pieces = [leftOut("docs/examples", "examples"), files("docs/examples/a.ts", "tests/a.ts"), leftOut("tests", "tests")];
    const i = new Interview(pieces);
    const card = i.card("about:folders");
    const f = field(card, "folders")!;
    expect(f.kind === "each" && f.items).toEqual([
      { id: "docs/examples", label: "docs/examples", detail: "3 source files, left out because of the name examples" },
      { id: "tests", label: "tests", detail: "3 source files, left out because of the name tests" },
    ]);
    i.say("about:folders", "set", { folders: { "docs/examples": "back", tests: "keep" } });
    expect(i.card("about:folders").state).toBe("answered");
    const scanned = new Interview(pieces.slice(1), { answers: i.answers });
    const g = field(scanned.card("about:folders"), "folders")!;
    expect(g.kind === "each" && g.items.map((x) => x.id)).toEqual(["docs/examples", "tests"]);
    expect(scanned.card("about:folders").state).toBe("answered");
    expect(new Interview([...pieces, leftOut("spec", "spec")], { answers: i.answers }).card("about:folders")).toMatchObject({ state: "changed", note: "1 new since you answered." });
    expect(new Interview([]).find("about:folders")).toBeUndefined();
  });

  it("shows what the intake holds already where an answer only adds to it", () => {
    const i = new Interview([], {
      intake: (x) => {
        x.mustNotOpen = ["secrets/**"];
        x.glossary = [{ term: "book", means: "a ledger" }];
        x.runtime = "In a cloud: two regions";
      },
    });
    expect(i.card("about:closed")).toMatchObject({ state: "answered", saw: [{ text: "Closed already: secrets/**" }] });
    expect(i.card("about:glossary").saw).toEqual([{ text: "There already: book, a ledger" }]);
    expect(valueIn(i.card("about:runtime"), "cloud.where")).toBe("two regions");
  });
});

describe("the families of what comes from BMO", () => {
  const object = bmoIds.object("c3:shop--api", "Audit log");
  const between = bmoIds.line("c2", "api", "Audit log");
  const check = bmoIds.check("i-1");

  it("are read back with their parts", () => {
    const read = (id: string) => ((r) => r && [r.family.key, r.parts])(familyOf(id));
    expect(read(object)).toEqual(["bmo:object", { section: "c3:shop--api", slug: "audit-log" }]);
    expect(read(between)).toEqual(["bmo:line", { section: "c2", from: "api", to: "audit-log" }]);
    expect(read(check)).toEqual(["check:", { item: "i-1" }]);
  });

  it("write a draft only with yes, are held against nothing, and leave an unknown one on the checklist, but for what is on it", () => {
    expect([object, between, check].map((id) => writesDraft(id, "yes"))).toEqual([true, true, false]);
    expect([object, between, check].map((id) => writesDraft(id, "no"))).toEqual([false, false, false]);
    expect([object, between, check].map(onChecklist)).toEqual([true, true, false]);
    for (const id of [object, between, check]) {
      const { compare, backed, basis, choices } = familyOf(id)!.family;
      expect([compare, backed, basis, choices.some((c) => c.rejects)]).toEqual(["never", "never", "bmo", false]);
    }
  });

  it("stand in the last group of each level, which is one page", () => {
    for (const level of ["c1", "c2", "c3"] as const) expect(GROUPS[level].at(-1)).toMatchObject({ id: "bmo", title: "BMO found these too", rows: true });
    for (const step of ["about", "choose"] as const) expect(GROUPS[step].map((g) => g.id)).not.toContain("bmo");
  });
});

describe("a card ID that nobody made", () => {
  it("is of no family", () => {
    for (const id of ["bmo:x", "bmo:c4:object:x", "bmo:c2:object:", "bmo:c2:line:a", "bmo:c2:object:x~about", "check:", "c4:z", "c1:", "about:none", "c1:ask:nope", "constructor"])
      expect(familyOf(id), id).toBeNull();
    expect(familyOf(cardIds.partLine("api", "system:A > B"))!.parts).toEqual({ from: "api", to: "system:A > B" });
  });
});
