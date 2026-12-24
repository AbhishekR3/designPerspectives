/** The rules of the preset "Security basics" (Wave 8b): which containers face the outside, and sensitive data that is not encrypted, by the technology of a line compared word by word or by a tag; what each finds, leaves alone and cannot tell. */

import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { buildIndex, setProp } from "../../src/core/modelEdits.js";
import { readRules } from "../../src/core/rules/settings.js";
import {
  ask,
  box,
  boxes,
  calls,
  cardsDb,
  expectAcknowledgeable,
  line,
  model,
  NOTHING,
  ordersDb,
  outside,
  PROBLEM,
  ruleOn,
  run,
  saidBy,
  store,
  system,
  type Obj,
  type Parts,
  type Said,
} from "./detectorFixture.js";

const element = (id: string) => ({ type: "element", id }) as const;
const relationship = (id: string) => ({ type: "relationship", id }) as const;

describe("a container that faces the outside", () => {
  const rule = "security/external-facing";

  it("is found once, with everybody from outside who has a line to it", () => {
    const { found, lines, notChecked } = ask(rule, {
      people: [outside("ana"), box("bob")],
      containers: boxes("web", "job"),
      systems: [outside("bank")],
      lines: [line("ana", "web", {}, { technology: "HTTPS" }), line("bank", "web"), line("bob", "web"), line("bob", "job"), ...calls("web", "job")],
    });
    expect(found).toMatchObject([{ id: findingId(rule, element("web"), []), target: element("web"), severity: "info", class: "computed", title: expect.stringContaining('"WEB"') as string }]);
    expect(found[0]!.detail).toContain("ANA, BANK");
    expect(found[0]!.evidence.map((e) => e.element)).toEqual(["ana", "bank"]);
    expect(found[0]!.evidence[0]!.fact).toContain("HTTPS");
    expect(lines).toEqual([expect.stringContaining(": WEB.")]);
    expect(notChecked).toEqual([]);
  });

  it("a component's line counts for its container, and what is inside a system from outside is outside", () => {
    const r = ask(rule, {
      containers: [box("web", {}, { components: boxes("login") }), box("api")],
      systems: [outside("bank", { containers: [box("gate", {}, { components: boxes("sender") })] })],
      lines: [line("gate", "login"), line("sender", "api")],
    });
    expect(r.targets).toEqual(["web", "api"]);
  });

  const NEAR: [string, Parts][] = [
    ["people and systems of your own", { people: boxes("bob"), containers: boxes("web"), systems: boxes("crm"), lines: calls("bob", "web").concat(calls("crm", "web")) }],
    ["a container that calls the outside itself", { containers: boxes("web"), systems: [outside("bank")], lines: calls("web", "bank") }],
    [
      "a line between two from outside",
      { people: [outside("ana")], systems: [outside("bank", { containers: boxes("gate") }), outside("mail")], lines: [line("ana", "gate"), line("ana", "mail"), line("mail", "bank")] },
    ],
  ];
  it.each(NEAR)("leaves alone %s", (_, parts) => {
    expect(ask(rule, parts)).toEqual(NOTHING);
  });

  it("a system drawn without containers is found itself; for one with containers it is said that the line does not name one", () => {
    const people = [outside("ana")];
    expect(ask(rule, { people, systems: boxes("crm"), lines: calls("ana", "crm") }).targets).toEqual(["crm"]);
    const systems = [system("crm", "web", "api")];
    const r = ask(rule, { people, systems, lines: calls("ana", "crm") });
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 software system has a line from outside.*: CRM\./)]);
    // Drawn to one of the containers too: the line at the system says nothing more.
    const drawn = ask(rule, { people, systems, lines: [...calls("ana", "crm"), ...calls("ana", "web")] });
    expect([drawn.targets, drawn.notChecked]).toEqual([["web"], []]);
  });

  it("an acknowledgement silences it until nobody from outside has a line to it, and stays while the line is at the whole system", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => (idx.el("ana").location = "Internal"),
      blind: [(idx) => (idx.rel("ana--web").destinationId = "shop")],
    });
  });
});

describe("sensitive data that is not encrypted", () => {
  const rule = "security/unencrypted-sensitive";
  /** API reads the cards over this technology; `props` are properties of the line, `more` its other fields. */
  const over = (technology: string, more: Obj = {}, letters = "R"): Parts => ({ containers: [...boxes("api"), cardsDb], lines: [line("api", "db", { cards: letters }, { technology, ...more })] });

  it("is found at the line, for the data its letters name", () => {
    const { found, lines, notChecked } = ask(rule, PROBLEM[rule]);
    expect(found).toMatchObject([{ id: findingId(rule, relationship("api--db"), ["cards"]), target: relationship("api--db"), severity: "warning", class: "approximate" }]);
    expect(found[0]!.title).toMatch(/"cards".*HTTP.*"API → DB"/);
    expect(found[0]!.evidence[0]).toEqual({ fact: "Technology: HTTP" });
    expect(lines).toEqual([expect.stringContaining('"cards" on API → DB')]);
    expect(notChecked).toEqual([]);
  });

  const TECHNOLOGIES: [technology: string, found: boolean][] = [
    ["HTTP", true],
    ["http", true],
    ["HTTP/2", true],
    ["JSON/HTTP", true],
    ["REST over HTTP", true],
    ["HTTPS, HTTP", true],
    ["FTP", true],
    ["Telnet", true],
    ["HTTPS", false],
    ["JSON/HTTPS", false],
    ["HTTPS/2", false],
    ["HTTP over TLS", false],
    ["HTTPS (HTTP/2)", false],
    ["HTTP/2 (TLS 1.3)", false],
    ["FTP over SSH", false],
    ["HTTP, TLS 1.3", false],
    ["VPN, HTTP", false],
    ["HTTP, SSH tunnel", false],
    ["HTTP without TLS", true],
    ["HTTP (no TLS)", true],
    ["HTTP (non-TLS)", true],
    ["HTTP, no TLS", true],
    ["Unencrypted HTTP", true],
    ["HTTP not over TLS", true],
    ["HTTP without any TLS", true],
    ["HTTP (TLS disabled)", true],
    ["HTTP, TLS off", true],
    ["TLS disabled, HTTP", true],
    ["HTTP or HTTPS", true],
    ["HTTPS or HTTP", true],
    ["HTTP over TLS or mTLS", false],
    ["HTTP over TLS, no VPN", false],
    ["HTTPS or gRPC", false],
    ["HTTP/1.1 or HTTPS", true],
    ["HTTPS or plain HTTP", true],
    ["HTTP/HTTPS", true],
    ["HTTP (HTTPS)", true],
    ["HTTPS/HTTP", true],
    ["HTTP and HTTPS", true],
    ["HTTPS and HTTP", true],
    ["HTTP (TLS not enabled)", true],
    ["HTTP with optional TLS", true],
    ["HTTP (TLS optional)", true],
    ["FTP/SFTP", true],
    ["HTTPS, HTTP optional", true],
    ["HTTP (TLS is not enabled)", true],
    ["HTTP not encrypted", true],
    ["HTTPS, HTTP disabled", false],
    ["HTTP is not used, HTTPS", false],
    ["HTTPS, not HTTP", false],
    ["HTTPS only, no HTTP", false],
    ["HTTP over non-blocking TLS", false],
    ["HTTP/TLS", false],
    ["SFTP", false],
    ["FTPS", false],
    ["SQL", false],
  ];
  it.each(TECHNOLOGIES)("the technology %s, compared word by word: %s", (technology, found) => {
    const r = ask(rule, over(technology));
    expect(r.targets).toEqual(found ? ["api--db"] : []);
    expect(r.notChecked).toEqual([]);
  });

  it("a technology longer than any name is cut where it is shown: at 120 characters", () => {
    const [fits, long] = [`HTTP ${"x".repeat(115)}`, `HTTP ${"x".repeat(116)}`];
    expect(ask(rule, over(fits)).found[0]!.title).toContain(`goes over ${fits}: `);
    const cut = ask(rule, over(long)).found[0]!;
    expect(cut.title).toContain(`goes over ${long.slice(0, 120)}…: `);
    expect(cut.evidence[0]).toEqual({ fact: `Technology: ${long.slice(0, 120)}…` });
    const many = Array.from({ length: 60 }, (_, i) => `tech ${i}`).join(", ");
    const listed = ask(rule, over(`${many}, HTTP`)).found[0]!;
    expect(listed.title).toContain("goes over HTTP: ");
    expect(listed.evidence[0]).toEqual({ fact: `Technology: ${many.slice(0, 120)}…` });
  });

  it("a mark that is not exactly true, in a file edited by hand, counts on a line and on a box: any value that says something", () => {
    const parts = (sensitive: unknown): Parts => ({
      containers: [...boxes("api"), store("db", "database", [{ name: "cards", kind: "table", sensitive }], { tags: "Unencrypted" })],
      lines: [line("api", "db", { cards: "R" }, { technology: "HTTP" })],
    });
    for (const yes of ["yes", 1]) expect(ask(rule, parts(yes)).targets, String(yes)).toEqual(["api--db", "db"]);
    for (const no of [false, "", 0, null]) expect(ask(rule, parts(no)), String(no)).toEqual(NOTHING);
  });

  it("whatever the letters are, an old write too, and whoever has the line", () => {
    for (const letters of ["C", "U", "D", "old"]) expect(ask(rule, over("HTTP", {}, letters)).targets, letters).toEqual(["api--db"]);
    expect(ask(rule, { people: boxes("ana"), containers: [cardsDb], lines: [line("ana", "db", { cards: "R" }, { technology: "HTTP" })] }).targets).toEqual(["ana--db"]);
    expect(ask(rule, { containers: [...boxes("api"), ordersDb], lines: [line("api", "db", { orders: "R" }, { technology: "HTTP" })] })).toEqual(NOTHING);
  });

  it("a line's own sensitive items count by their level: one marked public is nothing to hide", () => {
    const items = ["public", "internal", "confidential", "restricted"].map((level) => ({ item: `the ${level} one`, level }));
    const r = ask(rule, { containers: boxes("a", "b"), lines: [line("a", "b", {}, { technology: "HTTP" }, { sensitive: items })] });
    expect(r.found.map((f) => f.id)).toEqual(["the internal one", "the confidential one", "the restricted one"].map((name) => findingId(rule, relationship("a--b"), [name])));
    expect(ask(rule, { containers: boxes("a", "b"), lines: [line("a", "b", {}, { technology: "HTTP" }, { sensitive: items.slice(0, 1) })] })).toEqual(NOTHING);
    expect(ask(rule, { containers: [box("a", { sensitive: items.slice(0, 1) }, { tags: "Unencrypted" })] })).toEqual(NOTHING);
  });

  it("a tag says it too: on the line or on what has the data, a plain one or the value of a tag group, in any case", () => {
    expect(ask(rule, over("SQL", { tags: "Relationship, unencrypted" })).targets).toEqual(["api--db"]);
    const tagged = (props: Obj, more: Obj = {}): Parts => ({
      containers: [
        box(
          "db",
          {
            archType: "database",
            data: [
              { name: "cards", kind: "table", sensitive: true },
              { name: "log", kind: "table" },
            ],
            ...props,
          },
          more,
        ),
      ],
    });
    const plain = ask(rule, tagged({}, { tags: "Element,Container,Unencrypted" }));
    expect(plain.found).toMatchObject([{ id: findingId(rule, element("db"), ["cards"]), target: element("db"), title: expect.stringMatching(/"DB".*"cards".*"Unencrypted"/) as string }]);
    expect(ask(rule, tagged({ "tag.At rest": "UNENCRYPTED" })).targets).toEqual(["db"]);
    expect(ask(rule, tagged({ "tag.At rest": "Encrypted" }, { tags: "Not unencrypted" }))).toEqual(NOTHING);
    expect(ask(rule, { containers: [box("a", { sensitive: [{ item: "names", level: "restricted" }] }, { tags: "Unencrypted" })] }).found.map((f) => f.id)).toEqual([
      findingId(rule, element("a"), ["names"]),
    ]);
    // What a tag says of a box is not said again of the lines to it.
    const both = ask(rule, {
      containers: [...boxes("api"), store("db", "database", [{ name: "cards", kind: "table", sensitive: true }], { tags: "Unencrypted" })],
      lines: [line("api", "db", { cards: "R" }, { technology: "SQL" })],
    });
    expect(both.targets).toEqual(["db"]);
  });

  it("each piece of data is found once at each place, also when both the technology and a tag say it", () => {
    const db = store(
      "db",
      "database",
      ["cards", "pins"].map((name) => ({ name, kind: "table", sensitive: true })),
    );
    const lines = [line("api", "db", { cards: "R", pins: "R" }, { technology: "HTTP, FTP", tags: "Unencrypted" }, { sensitive: [{ item: "cards", level: "restricted" }] })];
    const r = ask(rule, { containers: [...boxes("api"), db], lines });
    expect(r.found.map((f) => f.id)).toEqual(["cards", "pins"].map((name) => findingId(rule, relationship("api--db"), [name])));
  });

  it("the technologies and the tags are the team's own", () => {
    expect(ask(rule, over("Plain TCP"))).toEqual(NOTHING);
    expect(ask(rule, over("Plain TCP"), { technologies: ["plain tcp"] }).targets).toEqual(["api--db"]);
    for (const part of ["TCP", "Plain text", "TCP plain"]) expect(ask(rule, over(part), { technologies: ["plain tcp"] }), part).toEqual(NOTHING);
    expect(ask(rule, over("HTTP"), { technologies: ["Telnet"] })).toEqual(NOTHING);
    expect(ask(rule, over("HTTP"), { technologies: [] })).toEqual(NOTHING);
    // A name of theirs that says "encrypted" itself is one they do not trust.
    for (const technology of ["TLS 1.0", "HTTP over TLS 1.0", "HTTP, TLS 1.0"]) expect(ask(rule, over(technology), { technologies: ["HTTP", "TLS 1.0"] }).targets, technology).toEqual(["api--db"]);
    for (const technology of ["TLS 1.3", "HTTP over TLS 1.3", "HTTP, TLS 1.3"]) expect(ask(rule, over(technology), { technologies: ["HTTP", "TLS 1.0"] }), technology).toEqual(NOTHING);
    expect(ask(rule, over("SQL", { tags: "Open" }), { tags: ["open"] }).targets).toEqual(["api--db"]);
    expect(ask(rule, over("SQL", { tags: "Unencrypted" }), { tags: ["open"] })).toEqual(NOTHING);
  });

  it("a name of the team's own beside something that encrypts: another way when it is its encrypted twin, else what goes over it", () => {
    for (const technology of ["MQTT/MQTTS", "MQTT or WSS", "MQTT"]) expect(ask(rule, over(technology), { technologies: ["MQTT"] }).targets, technology).toEqual(["api--db"]);
    for (const technology of ["MQTT/WSS", "MQTT over WSS", "MQTTS"]) expect(ask(rule, over(technology), { technologies: ["MQTT"] }), technology).toEqual(NOTHING);
  });

  it("names that begin alike are each looked for, in whichever order the list has them", () => {
    const COUNTS: [list: string[], found: string[], not: string[]][] = [
      [["TLS", "TLS 1.0"], ["TLS", "TLS 1.0", "TLS 1.3", "HTTP over TLS 1.0"], ["SSH"]],
      [
        ["TLS 1.0", "TLS 1.1"],
        ["TLS 1.0", "TLS 1.1", "HTTP over TLS 1.1"],
        ["TLS", "TLS 1.3", "HTTP over TLS 1.3"],
      ],
      // The shorter name alone is encrypted here, so only the longer one says what the team does not trust.
      [
        ["HTTP", "HTTP over TLS 1.0"],
        ["HTTP", "HTTP over TLS 1.0"],
        ["HTTP over TLS 1.3", "TLS 1.0"],
      ],
    ];
    for (const [list, found, not] of COUNTS)
      for (const technologies of [list, [...list].reverse()]) {
        for (const technology of found) expect(ask(rule, over(technology), { technologies }).targets, `${technology}, with ${technologies.join(" and ")}`).toEqual(["api--db"]);
        for (const technology of not) expect(ask(rule, over(technology), { technologies }), `${technology}, with ${technologies.join(" and ")}`).toEqual(NOTHING);
      }
  });

  it("a name of 60 characters is stored and looked for whichever characters they are, and one of 61 is refused", () => {
    // Each of these is one character and two units of a JavaScript string.
    for (const letter of ["𝐀", "x"]) {
      const name = letter.repeat(60);
      expect(ruleOn(rule, { technologies: [name] }).overrides[rule]?.params?.technologies).toEqual([name]);
      expect(ask(rule, over(name), { technologies: [name] }).targets).toEqual(["api--db"]);
      expect(() => ruleOn(rule, { technologies: [name + letter] })).toThrow(/at most 60 characters/);
    }
  });

  it("both lists empty, or with blank words only: said that there is nothing to look for, and an acknowledgement stays; one that is filled is enough", () => {
    const parts = over("HTTP", { tags: "Unencrypted" });
    const ws = model(parts);
    const [known] = ask(rule, parts).found;
    acknowledgeFinding(ws, buildIndex(ws), known!.target, { finding: known!.id, reason: "Known.", by: "Ann", date: "2026-12-24" });
    /** With these lists in the file as they are: the edit leaves out a blank word. */
    const withLists = (technologies: string[], tags: string[]): Said =>
      saidBy(run(ws, readRules({ rules: { presets: ["security-basics"], overrides: { [rule]: { params: { technologies, tags } } } } })), rule);
    const SAID = expect.stringMatching(/^This project's lists of technologies and tags .* are empty, so there was nothing to look for\.$/) as string;
    expect(ask(rule, parts, { technologies: [], tags: [] })).toEqual({ ...NOTHING, notChecked: [SAID] });
    for (const blank of [[], [""], [" ", "  "]]) {
      expect(withLists(blank, blank)).toEqual({ ...NOTHING, notChecked: [SAID] });
      for (const r of [withLists(["HTTP"], blank), withLists(blank, ["Unencrypted"])]) expect([r.targets, r.notChecked]).toEqual([["api--db"], []]);
      // A filled one that finds nothing here did look, so the acknowledgement is stale.
      for (const r of [withLists(["Telnet"], blank), withLists(blank, ["Open"])]) expect(r).toEqual({ ...NOTHING, stale: [known!.id] });
    }
  });

  it("a stored list that is too long, or has too long a name in it, does not count: dp's own does", () => {
    const targets = (technologies: string[], technology: string): string[] =>
      saidBy(run(model(over(technology)), readRules({ rules: { presets: ["security-basics"], overrides: { [rule]: { params: { technologies } } } } })), rule).targets;
    const names = (n: number): string[] => ["SQL", ...Array.from({ length: n - 1 }, (_, i) => `Old ${i}`)];
    const COUNTS: [string[], boolean][] = [
      [names(50), true],
      [names(51), false],
      [["SQL", "x".repeat(60)], true],
      [["SQL", "x".repeat(61)], false],
      [["SQL", "𝐀".repeat(60)], true],
      [["SQL", "𝐀".repeat(61)], false],
    ];
    for (const [technologies, counts] of COUNTS) {
      const which = `${technologies.length} names, ${technologies[1]!.length} characters`;
      expect(targets(technologies, "SQL"), which).toEqual(counts ? ["api--db"] : []);
      expect(targets(technologies, "HTTP"), which).toEqual(counts ? [] : ["api--db"]);
    }
  });

  it("a line with sensitive data and no technology: said, with the line; one without sensitive data says nothing", () => {
    const r = ask(rule, over(""));
    expect(r.found).toEqual([]);
    expect(r.notChecked).toEqual([expect.stringMatching(/1 line with sensitive data names no technology.*API → DB/)]);
    expect(ask(rule, { containers: [...boxes("api"), ordersDb], lines: [line("api", "db", { orders: "R" })] })).toEqual(NOTHING);
  });

  describe("a line without data letters over something that does not encrypt", () => {
    const quiet = (db: Obj, more: Obj = { technology: "HTTP" }, from = "api", to = "db"): Parts => ({ containers: [...boxes("api"), db], lines: [line(from, to, {}, more)] });

    it("at a box with sensitive data: said with the line, and nothing is found", () => {
      const UNSURE: [Parts, RegExp][] = [
        [quiet(cardsDb), /: API → DB\./],
        [quiet(cardsDb, { technology: "SQL", tags: "Unencrypted" }), /: API → DB\./],
        [quiet(cardsDb, { technology: "FTP" }, "db", "api"), /: DB → API\./],
        [quiet(box("db", { sensitive: [{ item: "names", level: "restricted" }] })), /: API → DB\./],
        [quiet({ ...cardsDb, components: boxes("tables") }, { technology: "HTTP" }, "api", "tables"), /: API → TABLES\./],
      ];
      for (const [parts, words] of UNSURE) {
        const r = ask(rule, parts);
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^1 line that is not encrypted goes to or from a box with sensitive data and has no data letters/)]);
        expect(r.notChecked[0]).toMatch(words);
      }
    });

    it("at a whole system, or a container, with sensitive data somewhere inside, and at a component of a container that holds it: said with the line", () => {
      const parted = box("db", {}, { components: [box("tables", { data: [{ name: "cards", kind: "table", sensitive: true }] }), ...boxes("proc")] });
      const bank = (...containers: Obj[]): Obj => box("bank", {}, { containers });
      const to = (id: string, technology: string, ...systems: Obj[]): Parts => ({ containers: boxes("api"), systems, lines: [line("api", id, {}, { technology })] });
      const UNSURE: [string, Obj][] = [
        ["bank", bank(cardsDb)],
        ["bank", bank(parted)],
        ["db", bank(parted)],
        ["tables", bank({ ...cardsDb, components: boxes("tables") })],
      ];
      for (const [id, system] of UNSURE) {
        const r = ask(rule, to(id, "HTTP", system));
        expect(r.found).toEqual([]);
        expect(r.notChecked).toEqual([expect.stringMatching(/^1 line that is not encrypted .*no data letters/)]);
        expect(r.notChecked[0]).toContain(`: API → ${id.toUpperCase()}.`);
        expect(ask(rule, to(id, "HTTPS", system))).toEqual(NOTHING);
      }
      // Beside the sensitive data: another component of the container, another system, or a container of the same system.
      expect(ask(rule, to("proc", "HTTP", bank(parted)))).toEqual(NOTHING);
      expect(ask(rule, to("bank", "HTTP", bank(ordersDb), box("vault", {}, { containers: [{ ...cardsDb, id: "safe" }] })))).toEqual(NOTHING);
      expect(ask(rule, to("gate", "HTTP", bank(box("gate"), cardsDb)))).toEqual(NOTHING);
    });

    const ENOUGH_SAID: [string, Parts][] = [
      ["it is encrypted", quiet(cardsDb, { technology: "HTTPS" })],
      ["what is at its ends is not sensitive", quiet(ordersDb)],
      ["what is at its ends is marked public", quiet(box("db", { sensitive: [{ item: "prices", level: "public" }] }))],
      [
        "its letters name other data",
        { containers: [...boxes("api"), store("db", "database", ["orders", { name: "cards", kind: "table", sensitive: true }])], lines: [line("api", "db", { orders: "R" }, { technology: "HTTP" })] },
      ],
    ];
    it.each(ENOUGH_SAID)("says nothing when %s", (_, parts) => {
      expect(ask(rule, parts)).toEqual(NOTHING);
    });

    it("says nothing more of a line that is found for its own sensitive items", () => {
      const parts = { containers: [...boxes("api"), cardsDb], lines: [line("api", "db", {}, { technology: "HTTP" }, { sensitive: [{ item: "names", level: "internal" }] })] };
      expect([ask(rule, parts).targets, ask(rule, parts).notChecked]).toEqual([["api--db"], []]);
    });
  });

  it("an acknowledgement silences it until the technology encrypts, and stays while the line names none or has no letters", () => {
    expectAcknowledgeable(rule, {
      mend: (idx) => (idx.rel("api--db").technology = "HTTPS"),
      blind: [(idx) => (idx.rel("api--db").technology = ""), (idx) => setProp(idx.rel("api--db"), "dp.data.access", null)],
    });
  });
});
