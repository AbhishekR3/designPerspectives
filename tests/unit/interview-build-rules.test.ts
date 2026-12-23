/** What a build of the interview does with a label another line has, the purpose of a system that is on main, a typed technology that is a database, and an import a person was asked about; and what its warnings say (Wave 15a, COD-17). */

import { describe, expect, it } from "vitest";
import { createElement, createRelationship, updateElement } from "../../src/core/modelEdits.js";
import type { InterviewBuildResult } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Walk, type Repo } from "./interviewWalkFixture.js";

const DESK: Repo = {
  "app/Dockerfile": "FROM node:22\n",
  "app/orders/place.ts": 'import { pay } from "../billing/pay.js";\nexport const place = () => pay();\n',
  "app/orders/list.ts": "export const list = [];\n",
  "app/billing/pay.ts": "export const pay = () => 1;\n",
  "app/billing/tax.ts": "export const tax = 2;\n",
  "app/audit/log.ts": 'import { tax } from "../billing/tax.js";\nexport const log = () => tax;\n',
  "app/audit/keep.ts": "export const keep = 1;\n",
};

describe("a label that another line between the same two has", () => {
  const bank = (second: string): Walk =>
    new Walk(tmpDir(), DESK, {
      model: (ws) => {
        const shop = createElement(ws, { kind: "softwareSystem", name: "Shop", description: "Sells tea." });
        const other = createElement(ws, { kind: "softwareSystem", name: "Bank", description: "Keeps money.", external: true });
        createRelationship(ws, { sourceId: shop, destinationId: other, description: "Pays with" });
        createRelationship(ws, { sourceId: shop, destinationId: other, description: second });
      },
    }).begin();

  it("holds that card alone: the draft is made of the others", () => {
    const w = bank("Uses");
    const label = w.ids("c1").find((id) => id.endsWith("~label"))!;
    w.say(label, "set", { label: "Pays with" });
    w.say("c1:ask:outside", "some", { rows: [{ name: "Post", what: "Sends parcels with", way: "out" }] });
    const r = w.build("c1");
    expect(r.held).toEqual([{ card: label, why: "There is a line with this label between the two already. Give this one another label." }]);
    w.apply(r.draftId);
    expect(w.lines()).toEqual(["Shop -> Bank: Pays with", "Shop -> Bank: Uses", "Shop -> Post: Sends parcels with"]);
    // Another label, and it is written.
    w.say(label, "set", { label: "Asks for statements from" });
    const again = w.build("c1");
    expect(again.held).toEqual([]);
    w.apply(again.draftId);
    expect(w.lines()).toContain("Shop -> Bank: Asks for statements from");
  });

  it("two cards of one pair with one label: the first is written, the second waits", () => {
    const w = bank("Uses");
    // dp writes no line without a label, but a model from elsewhere can hold one.
    w.edit((ws) => void (ws.model.softwareSystems.flatMap((x) => x.relationships ?? []).find((r) => r.description === "Pays with")!.description = ""));
    const labels = w.ids("c1").filter((id) => id.endsWith("~label"));
    expect(labels).toHaveLength(2);
    for (const id of labels) w.say(id, "set", { label: "Checks cards with" });
    const r = w.build("c1");
    expect(r.held.map((h) => h.card)).toEqual([labels[1]]);
    w.apply(r.draftId);
    expect(w.lines().filter((l) => l.endsWith("Checks cards with"))).toHaveLength(1);
  });
});

describe("the purpose from step 1", () => {
  const withShop = (description: string): Walk => new Walk(tmpDir(), DESK, { model: (ws) => void createElement(ws, { kind: "softwareSystem", name: "Shop", description }) }).begin();
  const text = (w: Walk) => w.element("Shop").description ?? "";

  it("becomes the description of a system that is on main without one, and is not asked again", () => {
    const w = withShop("");
    w.say("about:purpose", "set", { purpose: "Sells tea to people who like tea." });
    expect(w.section("c1").ready).toBe(1);
    const r = w.build("c1");
    const item = Object.values(w.review(r.draftId)).find((x) => x.cards?.includes("about:purpose"))!;
    expect(item).toMatchObject({ decision: "accepted", typed: ["Sells tea to people who like tea."] });
    w.apply(r.draftId);
    expect(text(w)).toBe("Sells tea to people who like tea.");
    expect(w.section("c1").ready).toBe(0);
    expect(w.find("el:shop~about")).toBeUndefined();
  });

  it("is written where C1 was built before it was given", () => {
    const w = new Walk(tmpDir(), DESK).begin();
    w.say("c1:ask:outside", "some", { rows: [{ name: "Post", what: "Sends parcels with", way: "out" }] });
    w.bring("c1");
    expect(text(w)).toBe("");
    w.say("about:purpose", "set", { purpose: "Sells tea." });
    w.bring("c1");
    expect(text(w)).toBe("Sells tea.");
    // A person took it off again: it stays off.
    w.edit((ws, sc) => updateElement(ws, sc, w.element("Shop").id, { description: "" }));
    expect(w.section("c1").ready).toBe(0);
    // Given again, it is written again.
    w.say("about:purpose", "set", { purpose: "Sells tea and cups." });
    w.bring("c1");
    expect(text(w)).toBe("Sells tea and cups.");
  });

  it("never replaces a description, and gives way to the one asked for", () => {
    const w = withShop("Our tea shop.");
    w.say("about:purpose", "set", { purpose: "Sells tea." });
    expect(w.section("c1").ready).toBe(0);
    const other = withShop("");
    other.say("el:shop~about", "set", { description: "Sells tea and cups." }).say("about:purpose", "set", { purpose: "Sells tea." });
    other.bring("c1");
    expect(text(other)).toBe("Sells tea and cups.");
  });
});

/** C1 and C2 of the desk in the model: Shop with the container app. */
function withC2(repo: Repo = DESK): Walk {
  const w = new Walk(tmpDir(), repo).begin();
  w.say("c1:ask:outside", "some", { rows: [{ name: "Post", what: "Sends parcels with", way: "out" }] });
  w.bring("c1");
  w.say("c2:app", "yes", { description: "Takes the orders.", technology: "TypeScript" });
  w.bring("c2");
  if (w.find("c3:ask:choose")) w.say("c3:ask:choose", "set", { containers: { yes: ["el:app"], no: [] } });
  return w;
}

describe("a technology that is a database", () => {
  it("makes a new container one, on its card and in a row; what uses one is none", () => {
    const w = new Walk(tmpDir(), {
      ...DESK,
      "k8s/all.yaml": "apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: ledger\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: desk\n",
    }).begin();
    w.say("c1:ask:outside", "some", { rows: [{ name: "Post", what: "Sends parcels with", way: "out" }] });
    w.bring("c1");
    w.say("c2:ledger", "yes", { description: "Keeps the books.", technology: "PostgreSQL 16" });
    w.say("c2:desk", "yes", { description: "Shows the orders.", technology: "Node.js, PostgreSQL" });
    w.say("c2:app", "yes", { description: "Takes the orders.", technology: "TypeScript" });
    w.bring("c2");
    const type = (name: string) => w.element(name).properties?.["dp.archType"];
    expect(type("ledger")).toBe("database");
    expect([type("desk"), type("app")]).toEqual([undefined, undefined]);
    if (w.find("c3:ask:choose")) w.say("c3:ask:choose", "set", { containers: { yes: ["el:app"], no: [] } });
    expect(w.ids("c3:app")).toContain("c3:ask:app:data");
  });
});

describe("the warnings of a build", () => {
  const LINE = "c3:line:app/orders>app/billing";
  const parts = (w: Walk): Walk => {
    for (const f of ["app/orders", "app/billing", "app/audit"]) w.say(`c3:${f}`, "yes", { description: "Does its part.", technology: "TypeScript" });
    return w;
  };
  const said = (r: InterviewBuildResult): string[] => r.warnings.map((x) => x.message);
  const AUDIT = 'The code of "Audit" imports the code of "Billing" (1 import), but there is no relationship from "Audit" to "Billing".';

  it.each(["no", "yes", "turn"])("say nothing of an import whose line was answered with %s, and tell of the one nobody was asked about", (choice) => {
    const w = parts(withC2());
    w.say(LINE, choice, choice === "no" ? undefined : { label: "Takes payments with" });
    const r = w.build("c3:app");
    expect(said(r)).toEqual([AUDIT]);
    // No place in a file the person never sees, but the card.
    expect(r.warnings[0]).toMatchObject({ pointer: "", card: expect.stringMatching(/^c3:app\/(audit|billing)$/) });
  });

  it("I don't know settles nothing", () => {
    const w = parts(withC2());
    w.say(LINE, "dont-know");
    expect(said(w.build("c3:app"))).toEqual([AUDIT, 'The code of "Orders" imports the code of "Billing" (1 import), but there is no relationship from "Orders" to "Billing".']);
  });

  it("a line from an import that does not name the folder it leads to is checked all the same", () => {
    const UP = "c3:line:app/orders/print>app/orders";
    const w = withC2({ ...DESK, "app/orders/print/slip.ts": 'import { list } from "../list.js";\nexport const slip = () => list;\n', "app/orders/print/page.ts": "export const page = 1;\n" });
    for (const f of ["app/orders", "app/orders/print"]) w.say(`c3:${f}`, "yes", { description: "Does its part.", technology: "TypeScript" });
    // The label dp proposes: one a person typed would prove the line by itself.
    w.say(UP, "yes", { label: "Calls" });
    const r = w.build("c3:app");
    // Its words are in the line, so the apply takes it. "Partly": dp compares no import between a folder and one inside it.
    expect(r.unchecked.filter((x) => x.endsWith(": Calls"))).toEqual([]);
    expect(Object.values(w.review(r.draftId)).find((x) => x.cards?.includes(UP))).toMatchObject({ level: "partly", decision: "accepted" });
  });
});
