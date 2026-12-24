/** Answers without a question in the import interview (COD-17, src/import/interviewDropped.ts): when a thing leaves the code or main, every answer that hangs on it is listed once and goes with one Remove; one that an answer can bring back is not listed. */

import { describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";
import { REPOS, Walk, type Repo } from "./interviewWalkFixture.js";
import { createElement, createRelationship, deleteElement, deleteRelationship, updateElement } from "../../src/core/modelEdits.js";
import { importFileFrom } from "../../src/import/fromInterview.js";
import { loadInterview, setLevelFinal } from "../../src/import/importStatus.js";
import { readIntake, writeIntake } from "../../src/import/intake.js";
import { writeInterview } from "../../src/import/interviewState.js";

const npm = (name: string, dependencies: Record<string, string> = {}): string => `${JSON.stringify({ name, scripts: { start: "node ." }, dependencies }, null, 2)}\n`;
/** Two programs. The first uses Stripe and Twilio, and holds two parts of its own. */
const REPO: Repo = {
  "api/package.json": npm("api", { stripe: "14", twilio: "5", express: "4" }),
  "api/index.js": 'require("./orders/place");\n',
  "api/orders/place.js": 'const { charge } = require("../payments/charge");\nexports.place = () => charge();\n',
  "api/orders/list.js": "exports.list = () => [];\n",
  "api/payments/charge.js": "exports.charge = () => 1;\n",
  "api/payments/refund.js": "exports.refund = () => 1;\n",
  "web/package.json": npm("web"),
  "web/index.js": "1;\n",
  CODEOWNERS: "/api/ @shop/api\n",
};
const start = (repo: Repo = REPO): Walk => new Walk(tmpDir(), repo).begin();
/** What the list shows: each entry, with what stands in it. */
const lost = (w: Walk): string[][] => w.plan().dropped.map((d) => [d.id, ...(d.also ?? [])]);
const lines = (w: Walk): string[] => lost(w).flatMap((d) => d.filter((id) => id.includes(":line:")));
/** Removes an entry as its button does. */
const remove = (w: Walk, id: string): void => {
  const d = w.plan().dropped.find((x) => x.id === id)!;
  w.save({ answers: Object.fromEntries([d.id, ...(d.also ?? [])].map((x) => [x, null])) });
};
const without = (dependency: string): Repo => {
  const { [dependency]: _gone, ...rest } = { stripe: "14", twilio: "5", express: "4" } as Record<string, string>;
  return { "api/package.json": npm("api", rest) };
};
const STRIPE = "c1:system:Stripe";

describe("a system that leaves the code", () => {
  it("is one entry with the answer about its line, and one Remove takes both", () => {
    const w = start().say(STRIPE, "yes");
    w.say(`${STRIPE}~line`, "yes", { label: "Charges cards with", way: "out" });
    expect(lost(w)).toEqual([]);
    w.change(without("stripe"));
    expect(w.find(`${STRIPE}~line`)).toBeUndefined();
    const { by, at } = w.answer(STRIPE)!;
    expect(w.plan().dropped).toEqual([{ id: STRIPE, choice: "yes", by, at, also: [`${STRIPE}~line`] }]);
    remove(w, STRIPE);
    expect(lost(w)).toEqual([]);
    expect(Object.keys(w.file.answers).filter((id) => id.startsWith("c1:system:"))).toEqual([]);
  });

  it("the answer about the line stands alone when the one about the system was taken away before", () => {
    const w = start().say(STRIPE, "yes");
    w.say(`${STRIPE}~line`, "yes", { label: "Charges cards with" });
    w.change(without("stripe"));
    w.save({ answers: { [STRIPE]: null } });
    expect(lost(w)).toEqual([[`${STRIPE}~line`]]);
    remove(w, `${STRIPE}~line`);
    expect(lost(w)).toEqual([]);
  });

  it("the answers about its line are not lost while an answer can bring them back: the system turned down, or closed in the intake", () => {
    const w = start().say(STRIPE, "yes");
    w.say(`${STRIPE}~line`, "yes", { label: "Charges cards with" });
    w.say(STRIPE, "no");
    expect(w.find(`${STRIPE}~line`)).toBeUndefined();
    expect(lost(w)).toEqual([]);
    w.say(STRIPE, "yes");
    expect(w.card(`${STRIPE}~line`).state).toBe("answered");
    w.say("about:closed", "yes", { globs: "api/**" });
    expect(w.find(`${STRIPE}~line`)).toBeUndefined();
    expect(lost(w)).toEqual([]);
  });

  it("the lines of the parts to it are listed one level deeper, before and after the part is on main, and the others stay", () => {
    const answered = (): Walk => {
      const w = start();
      w.approve("c1");
      w.approve("c1");
      w.bring("c1");
      w.approve("c2", (id) => !id.startsWith("c2:line:"));
      return w;
    };
    const w = answered();
    w.say("c2:line:api>system:Stripe", "yes", { label: "Charges cards with" }).say("c2:line:api>system:Twilio", "yes", { label: "Sends messages with" });
    w.change(without("stripe"));
    expect(lines(w)).toEqual(["c2:line:api>system:Stripe"]);
    expect(w.find("c2:line:api>system:Twilio")).toBeDefined();
    // Once the part is on main, and the package with its name is gone, the line starts at the element.
    const on = answered();
    on.bring("c2");
    on.change({ "api/package.json": null, "api/requirements.txt": "stripe\ntwilio\n" });
    const el = on
      .ids("c2")
      .filter((id) => id.startsWith("c2:line:el:api>system:"))
      .sort();
    expect(el).toEqual(["c2:line:el:api>system:Stripe", "c2:line:el:api>system:Twilio"]);
    for (const id of el) on.say(id, "no");
    expect(lines(on).filter((id) => id.includes("el:"))).toEqual([]);
    on.change({ "api/requirements.txt": "twilio\n" });
    expect(lines(on).filter((id) => id.includes("el:"))).toEqual([el[0]]);
    // The package moved to the other part: both ends are there, the line between them is not.
    on.change({ "api/requirements.txt": null, "web/requirements.txt": "twilio\n" });
    expect(lines(on).filter((id) => id.includes("el:"))).toEqual(el);
  });
});

describe("a part that leaves the code", () => {
  /** The two folders of "api" answered with everything there is to say of them. */
  const inside = (): Walk => {
    const w = start();
    w.bring("c1");
    w.approve("c2");
    w.bring("c2");
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: ["el:web"] } });
    for (const f of ["api/orders", "api/payments"]) w.say(`c3:${f}`, "yes").say(`c3:${f}~about`, "set", { description: "It does one thing." });
    w.say("c3:api/orders~files", "set", { code: [{ path: "api/orders/place.js" }] }).say("c3:api/payments~files", "none");
    w.say("c3:line:api/orders>api/payments", "yes", { label: "Asks for the money" });
    expect(lost(w)).toEqual([]);
    return w;
  };

  it("is one entry with its description and its files to open first; a line of it is another", () => {
    const w = inside();
    w.change({ "api/orders": null, "api/index.js": "1;\n" });
    expect(lost(w)).toEqual([["c3:api/orders", "c3:api/orders~about", "c3:api/orders~files"], ["c3:line:api/orders>api/payments"]]);
    remove(w, "c3:api/orders");
    expect(lost(w)).toEqual([["c3:line:api/orders>api/payments"]]);
  });

  it("only what the question rests on can go: the import of a line, the second file to pick from", () => {
    const w = inside();
    w.change({ "api/orders/place.js": "1;\n" });
    expect(lost(w)).toEqual([["c3:line:api/orders>api/payments"]]);
    // Of the two files left, one only says that the folder is a package: there is none to pick.
    const py = start({ "api/Dockerfile": "FROM python:3.12\n", "api/main.py": "1\n", "api/orders/__init__.py": "", "api/orders/place.py": "1\n", "api/orders/list.py": "1\n" });
    py.bring("c1");
    py.say("c2:api", "yes").bring("c2");
    py.say("c3:api/orders", "yes").say("c3:api/orders~files", "none");
    expect(lost(py)).toEqual([]);
    py.change({ "api/orders/list.py": null });
    expect(py.card("c3:api/orders").state).toBe("answered");
    expect(lost(py)).toEqual([["c3:api/orders~files"]]);
  });

  it("is on main with a container nobody looks into now: nothing is lost", () => {
    const w = inside();
    w.say("about:depth", "c2");
    expect(w.find("c3:api/orders")).toBeUndefined();
    expect(lost(w)).toEqual([]);
  });

  it("an owner goes with the rule that named it", () => {
    const w = start();
    w.bring("c1");
    w.say("c2:api", "yes").say("c2:api~owner", "yes");
    w.change({ CODEOWNERS: "/web/ @shop/web\n" });
    expect(w.card("c2:api").state).toBe("answered");
    expect(lost(w)).toEqual([["c2:api~owner"]]);
    w.change({ CODEOWNERS: "/api/ @shop/api\n" });
    expect(lost(w)).toEqual([]);
    expect(w.card("c2:api~owner").state).toBe("answered");
  });

  it("a folder that a file starts now is asked about as that part, and what was said of the folder is listed", () => {
    const w = start({ ...REPO, "jobs/nightly.py": "1\n", "jobs/weekly.py": "1\n" });
    w.bring("c1");
    w.say("c2:folder:jobs", "own", { name: "Jobs", technology: "Python" }).say("c2:folder:jobs~about", "set", { description: "Runs at night." });
    expect(lost(w)).toEqual([]);
    w.change({ "jobs/Dockerfile": "FROM python:3.12\n" });
    expect(w.card("c2:jobs").state).toBe("open");
    expect(lost(w)).toEqual([["c2:folder:jobs", "c2:folder:jobs~about"]]);
  });

  it("the question whether several services are one part goes when only one is left", () => {
    const w = start(REPOS["services from one build"]);
    w.bring("c1");
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    w.change({ "compose.yml": "services:\n  api:\n    build: ./app\n" });
    expect(lost(w)).toEqual([["c2:shared:app"]]);
  });

  it("the packages of a folder stay decided while one of them is there", () => {
    const w = start({ "package.json": npm("shop", { "acme-tax-client": "1", "acme-mail": "1" }) });
    w.say("c1:deps:.", "some", { items: { yes: ["npm:acme-tax-client"], no: ["npm:acme-mail"] } }).say("c1:dep:npm:acme-tax-client", "system", { name: "Acme Tax" });
    w.say("c1:dep:npm:acme-tax-client~line", "yes", { label: "Files taxes with" });
    w.change({ "package.json": npm("shop", { "acme-mail": "1" }) });
    expect(lost(w)).toEqual([["c1:dep:npm:acme-tax-client", "c1:dep:npm:acme-tax-client~line"]]);
    w.change({ "package.json": npm("shop") });
    expect(lost(w)).toEqual([["c1:dep:npm:acme-tax-client", "c1:dep:npm:acme-tax-client~line"], ["c1:deps:."]]);
  });
});

describe("a thing a person typed", () => {
  it("takes what was said of it along when they take the row out of the answer", () => {
    const w = start().say("c1:ask:outside", "some", { rows: [{ name: "Bank", what: "Pays through", way: "out" }] });
    w.say("c1:ask:outside#bank~about", "set", { description: "Holds the money." });
    w.say("c1:ask:outside", "some", { rows: [{ name: "Tax office", what: "Files taxes with", way: "out" }] });
    expect(lost(w)).toEqual([["c1:ask:outside#bank~about"]]);
    w.say("c1:ask:outside", "some", { rows: [{ name: "Bank", what: "Pays through", way: "out" }] });
    expect(lost(w)).toEqual([]);
    expect(w.card("c1:ask:outside#bank~about").state).toBe("answered");
  });
});

describe("a thing that main had", () => {
  /** Main as somebody drew it by hand: two containers, a user and a bank, with lines that say nothing. */
  const drawn = (): Walk => {
    const w = new Walk(tmpDir(), REPO, {
      model: (ws) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop" });
        createElement(ws, { kind: "container", parentId: shop, name: "Service" });
        createElement(ws, { kind: "container", parentId: shop, name: "Site" });
        const buyer = createElement(ws, { kind: "person", name: "Buyer" });
        const bank = createElement(ws, { kind: "softwareSystem", name: "Bank" });
        createRelationship(ws, { sourceId: buyer, destinationId: shop, description: "Buys at" });
        createRelationship(ws, { sourceId: shop, destinationId: bank, description: "Uses" });
      },
    });
    w.edit((ws, sc) => {
      updateElement(ws, sc, "service", { codePaths: ["api"] });
      updateElement(ws, sc, "site", { codePaths: ["web"] });
    });
    return w.scan().begin();
  };

  it("and nobody has a question for: its description, its line and who talks to it are listed, each once", () => {
    const w = drawn();
    w.say("el:bank~about", "set", { description: "Holds the money." }).say("rel:shop--bank~label", "set", { label: "Pays through" });
    w.say("c2:touch:bank", "none").say("c2:uses:buyer", "none");
    w.edit((ws) => deleteRelationship(ws, "buyer--shop"));
    expect(lost(w)).toEqual([["c2:uses:buyer"]]);
    w.edit((ws) => deleteElement(ws, "bank"));
    expect(lost(w)).toEqual([["c2:touch:bank"], ["c2:uses:buyer"], ["el:bank~about"], ["rel:shop--bank~label"]]);
    for (const [id] of lost(w)) remove(w, id!);
    expect(lost(w)).toEqual([]);
  });

  it("a container takes everything that was asked about its parts along, as one entry", () => {
    const w = drawn();
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:service"], no: ["el:site"] } });
    const asked = w.ids("c3:service").filter((id) => id.startsWith("c3:ask:service:"));
    expect(asked.length).toBeGreaterThan(1);
    for (const id of asked) w.say(id, "dont-know");
    w.edit((ws) => deleteElement(ws, "service"));
    expect(lost(w)).toEqual([[...asked].sort()]);
    remove(w, [...asked].sort()[0]!);
    expect(lost(w)).toEqual([]);
  });

  it("and an answer made: the question that made it is asked again, so nothing is lost until that answer goes", () => {
    const w = start().say("c1:ask:outside", "some", { rows: [{ name: "Bank", what: "Pays through", way: "out" }] });
    w.bring("c1");
    w.approve("c2");
    w.bring("c2");
    w.say("c2:touch:bank", "none");
    w.edit((ws) => deleteElement(ws, "bank"));
    expect(w.find("c2:touch:bank")).toBeUndefined();
    expect(w.card("c1:ask:outside").state).toBe("changed");
    expect(lost(w)).toEqual([]);
    w.say("c1:ask:outside", "none");
    expect(lost(w)).toEqual([["c2:touch:bank"]]);
  });
});

describe("an answer that is wanted still is not listed", () => {
  /** What the draft of a section would hold: the names with their descriptions, and the labels of the lines. */
  const draft = (w: Walk, section: string): unknown => {
    const { plan, inputs } = loadInterview(w.main, w.drafts);
    const { objects, relationships } = importFileFrom(plan!, inputs!, section, null).file;
    return [objects.map((o) => [o.name, o.description]), relationships.map((r) => r.description)];
  };
  /** The first program is on main, and everything inside it is answered. */
  const inside = (): Walk => {
    const w = start();
    w.bring("c1");
    w.approve("c2");
    w.bring("c2");
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: ["el:web"] } });
    for (const f of ["api/orders", "api/payments"]) w.say(`c3:${f}`, "yes").say(`c3:${f}~about`, "set", { description: `About ${f}.` });
    w.say("c3:api/orders~files", "set", { code: [{ path: "api/orders/place.js" }] });
    return w.say("c3:line:api/orders>api/payments", "yes", { label: "Asks for the money" });
  };
  const closed = (w: Walk, mustNotOpen: string[]): Walk => {
    writeIntake(w.dir, { ...readIntake(w.dir).intake, mustNotOpen });
    return w.scan();
  };

  it("what is inside a container that somebody deleted on main, before and after the next scan", () => {
    const w = inside();
    const before = draft(w, "c3:api");
    w.edit((ws) => deleteElement(ws, "api"));
    expect(lost(w)).toEqual([]);
    w.scan();
    expect(lost(w)).toEqual([]);
    w.say("c2:api", "yes").bring("c2");
    expect(draft(w, "c3:api")).toEqual(before);
  });

  it("a file somebody ticked as a part, with what they said of it", () => {
    const w = start({
      "api/package.json": npm("api"),
      "api/mail.js": "exports.mail = () => 1;\n",
      "api/rates.js": "exports.rates = () => 1;\n",
      "web/package.json": npm("web"),
      "web/index.js": "1;\n",
    });
    w.bring("c1");
    w.approve("c2");
    w.bring("c2");
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: ["el:web"] } });
    w.say("c3:ask:api:files", "some", { files: { yes: ["api/mail.js"], no: ["api/rates.js"] } }).say("c3:ask:api:files#api/mail.js~about", "set", { description: "Sends mail." });
    w.edit((ws) => deleteElement(ws, "api"));
    expect(lost(w)).toEqual([]);
    expect(lost(w.scan())).toEqual([]);
  });

  it("a package that dp knows by its answer, while another one of that service is there: Remove of one takes nothing from the other", () => {
    const w = start({ "api/package.json": npm("api", { "acme-money": "1" }), "api/index.js": "1;\n" });
    w.say("c1:deps:api", "some", { items: { yes: ["npm:acme-money"], no: [] } });
    w.say("c1:dep:npm:acme-money", "system", { name: "Stripe", remember: { yes: ["yes"], no: [] } }).scan();
    w.say(STRIPE, "yes").say(`${STRIPE}~line`, "yes", { label: "Charges cards with" });
    const before = draft(w, "c1");
    w.change({ "api/package.json": npm("api", { stripe: "14" }) });
    expect(lost(w)).toEqual([]);
    expect(draft(w, "c1")).toEqual(before);
  });

  it("what the code as a whole is, while a card asks about one of the parts it names", () => {
    const w = start({ "api/one.js": "1;\n", "jobs/one.js": "1;\n", "jobs/two.js": "1;\n", CODEOWNERS: "/jobs/ @shop/jobs\n" });
    const root = "c2:ask:root";
    w.bring("c1");
    w.say(root, "several", { rows: [{ name: "Night work", path: "jobs" }, { name: "Orders", path: "api" }] }).say(`${root}#night-work~owner`, "keep"); // prettier-ignore
    w.bring("c2");
    w.change({ "jobs/Dockerfile": "FROM node:22\n" });
    expect(w.find(root)).toBeUndefined();
    expect(w.card(`${root}#night-work~owner`).state).toBe("answered");
    expect(lost(w)).toEqual([]);
  });

  it("what lies behind a path that the intake closes, before and after the next scan", () => {
    const w = inside();
    const answered = Object.keys(w.file.answers).filter((id) => id.startsWith("c3:"));
    writeIntake(w.dir, { ...readIntake(w.dir).intake, mustNotOpen: ["api/**"] });
    expect(lost(w)).toEqual([]);
    closed(w, ["api/**"]);
    expect(answered.filter((id) => w.find(id) && id !== "c3:ask:choose")).toEqual([]);
    expect(lost(w)).toEqual([]);
    closed(w, []);
    expect(answered.map((id) => w.card(id).state)).toEqual(answered.map(() => "answered"));
  });

  it("a system that only closed code uses is listed, as nothing tells that from one that is gone, and its answer counts again after a scan", () => {
    const w = start().say(STRIPE, "yes");
    closed(w, ["api/**"]);
    expect(lost(w)).toEqual([[STRIPE]]);
    closed(w, []);
    expect(lost(w)).toEqual([]);
    expect(w.card(STRIPE).state).toBe("answered");
  });

  it("a package folder while a part lies below it: once that one is on main, the folder is asked about again", () => {
    const w = start({ "app/package.json": npm("app"), "app/i.js": "1;\n", "app/jobs/package.json": '{"name":"jobs"}\n', "app/jobs/a.js": "1;\n" });
    const folder = "c2:folder:app/jobs";
    w.bring("c1");
    w.say(folder, "no").change({ "app/jobs/a.js": null, "app/jobs/nightly/Dockerfile": "FROM node:22\n", "app/jobs/nightly/x.js": "1;\n" });
    expect(w.find(folder)).toBeUndefined();
    expect(lost(w)).toEqual([]);
    w.approve("c2");
    w.bring("c2");
    expect(w.card(folder).answer?.choice).toBe("no");
  });

  it("a container of main whose code path leads nowhere has its questions listed, and says why", () => {
    const w = inside();
    w.say("c3:ask:api:missing", "none");
    w.change({ api: null, ...Object.fromEntries(Object.entries(REPO).flatMap(([f, text]) => (f.startsWith("api/") ? [[f.replace("api/", "service/"), text]] : []))) });
    const entry = (id: string) => w.plan().dropped.find((d) => d.id === id);
    expect(entry("c3:ask:api:missing")).toMatchObject({ noCode: true });
    expect(entry("c3:api/orders")).not.toHaveProperty("noCode");
    w.edit((ws, sc) => updateElement(ws, sc, "api", { codePaths: ["service"] }));
    w.scan();
    expect(entry("c3:ask:api:missing")).toBeUndefined();
    expect(w.card("c3:ask:api:missing").answer?.choice).toBe("none");
  });
});

it("a folder that is a part of its own by an answer, and gone from the code, no longer keeps dp from asking what the code as a whole is", () => {
  const w = start({ "tools/a.js": "1;\n", "tools/b.js": "1;\n", "api/a.js": "1;\n", "api/b.js": "1;\n", "compose.yml": "services:\n  api:\n    build: ./api\n" });
  w.bring("c1");
  w.say("c2:folder:tools", "own").change({ "tools/a.js": null, "tools/b.js": null, "compose.yml": null });
  const asked = w.ids("c2").filter((id) => !id.startsWith("c2:folder:"));
  expect(lost(w)).toEqual([["c2:folder:tools"]]);
  remove(w, "c2:folder:tools");
  expect(w.ids("c2").filter((id) => !id.startsWith("c2:folder:"))).toEqual(asked);
});

it("our own system deleted on main while its containers are final: the questions are made all the same", () => {
  const w = start();
  w.bring("c1");
  w.approve("c2");
  w.bring("c2");
  w.edit((ws, sc) => {
    for (const id of ["api", "web"]) updateElement(ws, sc, id, { description: "A program." });
  });
  setLevelFinal(w.main, w.drafts, "c2", true);
  w.edit((ws) => deleteElement(ws, "shop"));
  expect(w.plan().sections.length).toBeGreaterThan(0);
});

it("an interview.json that somebody changed by hand, with things that are made of each other, is read to its end", () => {
  const w = start();
  w.main.edit(() => undefined);
  const answer = { choice: "some", by: null, at: "2026-01-01T00:00:00Z", values: { files: { yes: ["a.js"], no: [] } } };
  const id = "c3:ask:ghost:files";
  const file = { ...w.file, answers: { ...w.file.answers, [id]: answer, [`${id}#a.js~about`]: { ...answer, choice: "set" } }, made: { [`${id}#a.js`]: "ghost" } };
  writeInterview(w.dir, file);
  expect(lost(w)).toEqual([[id, `${id}#a.js~about`]]);
  // An element that is made of itself, or of another one that is made of it.
  const about = { ...answer, choice: "set", values: { description: "A thing." } };
  for (const made of [{ "el:x": "x" }, { "el:x": "y", "el:y": "x" }, Object.fromEntries(Array.from({ length: 5_000 }, (_, n) => [`c3:ask:e${n + 1}:missing#a`, `e${n}`]))] as Record<
    string,
    string
  >[]) {
    writeInterview(w.dir, { ...w.file, answers: { "el:x~about": about, "c3:ask:e0:missing": answer, "c2:line:el:x>api": { ...answer, choice: "yes" } }, made });
    expect(lost(w)).toEqual([["c2:line:el:x>api"], ["c3:ask:e0:missing"], ["el:x~about"]]);
  }
});
