/** Each change of a commit as a sentence on the History page (DRF-06, REC-04): every kind that the diff can give, made from real commits of the demo, and names that could break a sentence. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding, clearAcknowledgement } from "../../src/core/acknowledgements.js";
import { storedMarks, writeMarks } from "../../src/core/contractData.js";
import { createDecision, deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { createFlow, deleteFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, deleteElement, deleteRelationship, moveElement, setPinned, setStyle, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, serializeRoles } from "../../src/core/roles.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { addSticky, deleteSticky, updateSticky } from "../../src/core/stickies.js";
import type { HistoryChange, HistoryItem, ObjectTarget } from "../../src/shared/types.js";
import { changedFields, layoutLine, moreThan, sentenceOf, SENTENCES_FIRST } from "../../ui/src/common/historyText.js";
import { ownGitWorld } from "./commitFixture.js";
import { demoStory, sentences } from "./historyFixture.js";

ownGitWorld();

const FILES = JSON.stringify([{ local: "/tmp/a.txt", name: "a.txt", by: "Ann", at: "2026-12-01T10:00:00.000Z" }]);
/** The labels that a table of src/core/diff.ts gives to fields: a new field needs a sentence that somebody has read. */
const diffSource = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/core/diff.ts"), "utf-8");
function labelsOf(table: string): string[] {
  const from = diffSource.indexOf(`const ${table}:`);
  const text = diffSource.slice(from, diffSource.indexOf("\n];", from));
  return [...text.matchAll(/^ {2}\["\w+", "([^"]+)"\],$/gm)].map((m) => m[1]!);
}
const labelsIn = (ch: Pick<HistoryChange, "items">): string[] => [...new Set(ch.items.flatMap((it) => it.fields))].sort();

describe("a sentence for every kind of change", () => {
  it("elements: each field by its name, never what is in it; added and removed", async () => {
    const { step } = demoStory();
    const changed = await step(({ ws, sc, idx }) => {
      const patches: Record<string, Record<string, unknown>> = {
        "payments-service": { name: "Payments" },
        "mobile-app": { description: "New words" },
        "web-application": { technology: "Go" },
        "payment-network": { external: true },
        "sms-gateway": { url: "https://example.com/sms" },
        "notification-service": { runUrl: "http://127.0.0.1:4299/" },
        "api-application": { otelService: "api-x" },
        "session-cache": { owner: "Cache team" },
        atm: { archType: "cloud" },
        "statement-store": { tags: { Risk: "High" } },
        "e-mail-system": { links: [{ label: "a", url: "https://example.com/a" }] },
        "event-listener": { notes: "A new note" },
        "single-page-application": { details: [{ title: "T", columns: ["a"], rows: [["b"]] }] },
        "payment-orchestrator": { tradeoffs: [{ kind: "risk", text: "A new risk" }] },
        "personal-banking-customer": { usage: [{ users: "All", frequency: "daily" }] },
        "fraud-check-client": { sensitive: [{ item: "Scores", level: "internal" }] },
        "payment-validator": { characteristics: [{ name: "Scalability", rating: 3 }] },
        "statement-job": { cost: [{ item: "Compute", monthly: 10 }] },
        "channel-router": { codePaths: ["sample_code/notifications/router.ts"] },
        "payments-controller": { keyCode: [] },
        database: { data: [{ name: "users", kind: "table" }] },
        "customer-service-staff": { name: "Staff", description: "They help", owner: "Support", notes: "Many", links: [] },
      };
      // Marked external in the demo or not, the other value is a change.
      const network = idx.el("payment-network");
      patches["payment-network"] = { external: network.location !== "External" };
      for (const [id, patch] of Object.entries(patches)) updateElement(ws, sc, id, patch);
      idx.el("payment-events").properties!["dp.attachments"] = FILES;
      idx.el("event-stream").properties!["dp.catalog"] = "kafka";
      idx.el("pipeline-worker").properties!["my.own"] = "1";
      moveElement(ws, "template-renderer", "payments-service");
    });
    expect(sentences(changed).sort()).toEqual(
      [
        "Payments: name changed.",
        "Mobile App: description changed.",
        "Web Application: technology changed.",
        "Payment Network: whether it is external changed.",
        "SMS Gateway: URL changed.",
        "Notification Service: address it runs at changed.",
        "API Application: service name in traces changed.",
        "Session Cache: owner changed.",
        "ATM: symbol changed.",
        "Statement Store: tags changed.",
        "E-mail System: links changed.",
        "Payment Events: attachments changed.",
        "Event Listener: notes changed.",
        "Single-Page Application: details changed.",
        "Payment Orchestrator: tradeoffs changed.",
        "Personal Banking Customer: usage changed.",
        "Fraud Check Client: sensitive information changed.",
        "Payment Validator: characteristics changed.",
        "Statement Job: cost changed.",
        "Channel Router: code changed.",
        "Payments Controller: key code changed.",
        "Event Stream: shared catalog changed.",
        "Database: data changed.",
        "Template Renderer: parent changed.",
        "Pipeline Worker: other data changed.",
        "Staff: name, description, owner and notes changed.",
      ].sort(),
    );
    expect(labelsIn(changed)).toEqual([...labelsOf("ELEMENT_FIELDS"), "Parent", "Other data"].sort());
    // What an element is stands beside the sentence.
    const kinds = Object.fromEntries(changed.items.map((it) => [it.name, sentenceOf(it).kind]));
    expect(kinds).toMatchObject({ Staff: "Person", ATM: "Software System", Payments: "Container", "Event Listener": "Component" });

    const moved = await step(({ ws }) => {
      createElement(ws, { kind: "person", name: "Auditor" });
      deleteElement(ws, "session-cache");
    });
    expect(sentences(moved)).toEqual([
      "Auditor was added.",
      "Session Cache was removed.",
      "Security Component → Session Cache (Stores sessions and one-time passcodes in) was removed.",
      "Payments Controller → Session Cache (Looks up session tokens in) was removed.",
      // The flows lose the steps on those lines.
      "The flow Make a payment: steps changed.",
      "The flow Make a payment, variant B: steps changed.",
    ]);
  });

  it("lines: both ends and the words, then each field; one with no words, added and removed", async () => {
    const { step } = demoStory();
    const changed = await step(({ ws, idx }) => {
      const rel = (id: string, patch: Record<string, unknown>) => updateRelationship(ws, id, patch);
      rel("personal-banking-customer--atm", { description: "Takes out cash with" });
      idx.rel("atm--mainframe-banking-system").destinationId = "monitoring-platform";
      idx.rel("fraud-analyst--fraud-detection-system").sourceId = "site-reliability-engineer";
      rel("web-application--single-page-application", { technology: "HTTP/2" });
      rel("api-application--event-stream", { condition: { flag: "x", value: "on" } });
      rel("payments-controller--session-cache", { kind: "async-message" });
      rel("payments-controller--payment-orchestrator", { notes: "A note" });
      idx.rel("payment-orchestrator--payment-validator").properties = { "dp.attachments": FILES };
      rel("payment-orchestrator--fraud-check-client", { sensitive: [{ item: "Payee", level: "internal" }] });
      rel("payment-orchestrator--event-publisher", { stages: [{ name: "One", description: "First" }] });
      rel("payment-validator--mainframe-banking-system", { example: "{}" });
      rel("payment-orchestrator--mainframe-banking-system", { format: "JSON" });
      rel("fraud-check-client--fraud-detection-system", { endpoints: [{ method: "GET", path: "/x" }] });
      rel("event-publisher--payment-events", { contract: [] });
      rel("security-component--session-cache", { codePaths: ["sample_code/api/store.py"] });
      rel("sign-in-controller--security-component", { codeFrom: "" });
      rel("reset-password-controller--security-component", { codeTo: "sample_code/api/security.py" });
      rel("security-component--database", { dataAccess: [{ asset: "users", ops: "R" }] });
      idx.rel("payments-service--monitoring-platform").properties = { "my.own": "1" };
      idx.rel("api-application--monitoring-platform").description = "";
    });
    expect(sentences(changed).sort()).toEqual(
      [
        "Personal Banking Customer → ATM (Takes out cash with): description changed.",
        "ATM → Monitoring Platform (Checks balances and records withdrawals in): where it ends changed.",
        "Site Reliability Engineer → Fraud Detection System (Reviews held payments using): where it starts changed.",
        "Web Application → Single-Page Application (Delivers to the customer's web browser): technology changed.",
        "API Application → Event Stream (Publishes usage events to): condition changed.",
        "Payments Controller → Session Cache (Looks up session tokens in): connector kind changed.",
        "Payments Controller → Payment Orchestrator (Hands each payment to): notes changed.",
        "Payment Orchestrator → Payment Validator (Validates the payment using): attachments changed.",
        "Payment Orchestrator → Fraud Check Client (Checks fraud risk using): sensitive information changed.",
        "Payment Orchestrator → Event Publisher (Records the outcome with): stages changed.",
        "Payment Validator → Mainframe Banking System (Checks the available balance with): example data changed.",
        "Payment Orchestrator → Mainframe Banking System (Submits approved payments to): data format changed.",
        "Fraud Check Client → Fraud Detection System (Requests a risk score from): endpoints changed.",
        "Event Publisher → Payment Events (Publishes payment outcomes to): contracts changed.",
        "Security Component → Session Cache (Stores sessions and one-time passcodes in): code changed.",
        "Sign In Controller → Security Component (Checks sign-in details with): file it starts in changed.",
        "Reset Password Controller → Security Component (Changes the password with): file it ends in changed.",
        "Security Component → Database (Reads from and writes to): data access changed.",
        "Payments Service → Monitoring Platform (Sends metrics, logs and traces to): other data changed.",
        "API Application → Monitoring Platform: description changed.",
      ].sort(),
    );
    expect(labelsIn(changed)).toEqual([...labelsOf("RELATIONSHIP_FIELDS"), "Other data"].sort());

    const moved = await step(({ ws }) => {
      createRelationship(ws, { sourceId: "fraud-analyst", destinationId: "atm", description: "Watches" });
      deleteRelationship(ws, "personal-banking-customer--customer-service-staff");
      deleteRelationship(ws, "api-application--monitoring-platform");
    });
    expect(sentences(moved)).toEqual([
      "Fraud Analyst → ATM (Watches) was added.",
      "Personal Banking Customer → Customer Service Staff (Asks questions to) was removed.",
      "API Application → Monitoring Platform was removed.",
    ]);
  });

  it("flows: each field, added and removed", async () => {
    const { step } = demoStory();
    const own = (view: { properties?: Record<string, string> | null }, key: string, value: string) => (view.properties = { ...view.properties, [key]: value });
    const changed = await step(({ ws }) => {
      const view = (key: string) => ws.views.dynamicViews.find((v) => v.key === key)!;
      updateFlow(ws, "flow-sign-in", { title: "Signing in" });
      updateFlow(ws, "flow-publish-usage-event", { description: "New words" });
      updateFlow(ws, "flow-payment-confirmation", { variant: "A", variantOf: "Confirming" });
      updateFlow(ws, "flow-view-account-balances", { steps: [{ relationshipId: "single-page-application--accounts-summary-controller", description: "Asks" }] });
      own(view("flow-make-a-payment"), "dp.attachments", FILES);
      own(view("flow-make-a-payment-variant-b"), "my.own", "1");
      createFlow(ws, 'Buy a "ticket"');
    });
    expect(sentences(changed).sort()).toEqual(
      [
        'The flow Buy a "ticket" was added.',
        "The flow Signing in: name changed.",
        "The flow Publish usage event: description changed.",
        "The flow Payment confirmation: variant and variant group changed.",
        "The flow View account balances: steps changed.",
        "The flow Make a payment: attachments changed.",
        "The flow Make a payment, variant B: other data changed.",
      ].sort(),
    );
    expect(labelsIn(changed)).toEqual([...labelsOf("FLOW_FIELDS"), "Other data"].sort());
    expect(sentences(await step(({ ws }) => deleteFlow(ws, "flow-sign-in")))).toEqual(["The flow Signing in was removed."]);
  });

  it("decisions: each field, what the status became, added and removed", async () => {
    const { step } = demoStory();
    const PATCHES: Record<string, [Record<string, unknown>, string]> = {
      Title: [{ title: "Renamed" }, "Renamed: title changed."],
      Status: [{ status: "accepted" }, "One Status is now Accepted."],
      Kind: [{ kind: "policy" }, "One Kind: kind changed."],
      Date: [{ date: "2026-11-02" }, "One Date: date changed."],
      "Decided by": [{ deciders: ["Ana"] }, "One Decided by: who decides changed."],
      About: [{ affects: ["atm"] }, "One About: what it is about changed."],
      Replaces: [{ supersedes: ["0002"] }, "One Replaces: what it replaces changed."],
      Tags: [{ tags: ["x"] }, "One Tags: tags changed."],
      "Review by": [{ reviewBy: "2027-01-01" }, "One Review by: review date changed."],
      "Decide by": [{ decideBy: "2027-01-01" }, "One Decide by: date to decide by changed."],
      Expires: [{ expires: "2027-01-01" }, "One Expires: date it expires changed."],
      "Applies to": [{ appliesTo: "All" }, "One Applies to: what it applies to changed."],
      Context: [{ context: "c" }, "One Context: context changed."],
      Decision: [{ decision: "d" }, "One Decision: decision changed."],
      Alternatives: [{ alternatives: [{ name: "Another" }] }, "One Alternatives: alternatives changed."],
      Consequences: [{ consequences: "c" }, "One Consequences: consequences changed."],
      Compliance: [{ compliance: "c" }, "One Compliance: compliance changed."],
      Links: [{ links: [{ kind: "web", title: "a", target: "https://example.com" }] }, "One Links: links changed."],
      Assumptions: [{ assumptions: ["k-0123456789"] }, "One Assumptions: assumptions changed."],
      "Expected impact": [{ impacts: ["Scalability:+1"] }, "One Expected impact: expected impact changed."],
      "Revisit triggers": [{ triggers: [{ text: "Later" }] }, "One Revisit triggers: revisit triggers changed."],
    };
    const ids = new Map<string, string>();
    const names = [...Object.keys(PATCHES), "Attachments", "Proposed by", "several"];
    const added = await step(({ decisions }) => {
      for (const name of names) ids.set(name, createDecision(decisions, { title: `One ${name}` }));
    });
    expect(sentences(added)).toEqual(names.map((n) => `Decision ${ids.get(n)} One ${n} was added.`));

    const changed = await step(({ decisions }) => {
      for (const [name, [patch]] of Object.entries(PATCHES)) updateDecision(decisions, ids.get(name)!, patch, undefined, ["Scalability"]);
      decisions.find((d) => d.id === ids.get("Attachments"))!.attachments = JSON.parse(FILES);
      decisions.find((d) => d.id === ids.get("Proposed by"))!.proposedBy = "Ann";
      updateDecision(decisions, ids.get("several")!, { status: "rejected", context: "a", decision: "b", consequences: "c", compliance: "d", tags: ["e"] });
    });
    expect(sentences(changed)).toEqual([
      ...Object.entries(PATCHES).map(([name, [, says]]) => `Decision ${ids.get(name)} ${says}`),
      `Decision ${ids.get("Attachments")} One Attachments: attachments changed.`,
      `Decision ${ids.get("Proposed by")} One Proposed by: who proposed it changed.`,
      `Decision ${ids.get("several")} One several is now Rejected; tags, context, decision and 2 more changed as well.`,
    ]);
    expect(labelsIn(changed)).toEqual(labelsOf("DECISION_FIELDS").sort());

    // One that is accepted and replaces another says so of both.
    const both = await step(({ decisions }) => {
      updateDecision(decisions, ids.get("Replaces")!, { status: "accepted" });
      deleteDecision(decisions, ids.get("Tags")!);
      decisions.find((d) => d.id === "0006")!.extra.push({ heading: "More", body: "Of our own" });
    });
    expect(sentences(both)).toEqual([
      "Decision 0002 Publish payment events on Kafka instead of calling services directly is now Superseded.",
      "Decision 0006 Mask personal data before it leaves the bank's own systems: other data changed.",
      `Decision ${ids.get("Replaces")} One Replaces is now Accepted.`,
      `Decision ${ids.get("Tags")} One Tags was removed.`,
    ]);
  });

  it("a decision whose file cannot be read, as after a merge that was left open: no status is told that it does not have, and none of its fields", async () => {
    const { dir, commit, latest } = demoStory();
    const folder = path.join(dir, "architecture/decisions");
    const file = path.join(
      folder,
      fs.readdirSync(folder).find((f) => f.startsWith("0002"))!,
    );
    const was = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, was.replace("---\n", "---\n<<<<<<< HEAD\n"));
    commit("Left open");
    const broken = (await latest()).changes[0]!;
    fs.writeFileSync(file, was);
    commit("Repaired");
    const repaired = (await latest()).changes[0]!;
    for (const ch of [broken, repaired]) {
      expect(sentences(ch)).toHaveLength(1);
      expect(sentences(ch)[0]).toMatch(/^Decision 0002 .*changed\.$/);
      expect(sentences(ch)[0]).not.toMatch(/ is now |; |\b(title|date|who decides)\b/);
    }
  });

  it("settings: tag groups, lenses, characteristics, cost, the workspace, and what dP does not know", async () => {
    const { step } = demoStory();
    const changed = await step(({ ws, sc }) => {
      sc.tagGroups[0]!.description = "New words";
      sc.tagGroups[1]!.values.push({ name: "Old", color: "#000000" });
      Object.assign(sc.tagGroups[2]!, { more: 1 });
      sc.tagGroups.push({ name: 'Zone "A"', description: "", values: [] });
      sc.lenses.find((l) => l.name === "Finance")!.showTechnology = true;
      sc.lenses.find((l) => l.name === "Finance")!.showDescriptions = false;
      sc.characteristics.pop();
      sc.cost.currency = "EUR";
      Object.assign(sc, { somethingNew: 1 });
      ws.name = "Bank";
      ws.description = "New words";
      Object.assign(ws.model, { impliedRelationshipsStrategy: "x" });
      Object.assign(ws.views, { configuration: { branding: { logo: "x" } } });
    });
    expect(sentences(changed).sort()).toEqual(
      [
        "The tag group Risk: description changed.",
        "The tag group Lifecycle: values changed.",
        "The tag group Tier: other data changed.",
        'The tag group Zone "A" was added.',
        "The lens Finance was changed.",
        "Characteristics list was changed.",
        // The demo has dp's own cost settings, which are in no file until somebody changes them.
        "Cost settings were added.",
        'Setting "somethingNew" was added.',
        "Workspace name was changed.",
        "Workspace description was changed.",
        'Model data "impliedRelationshipsStrategy" was added.',
        'View settings "configuration" was added.',
      ].sort(),
    );
    const gone = await step(({ sc }) => {
      sc.tagGroups.pop();
      sc.cost.currency = "GBP";
      sc.lenses = sc.lenses.filter((l) => l.name !== "Finance");
      delete (sc as unknown as Record<string, unknown>).somethingNew;
    });
    expect(sentences(gone).sort()).toEqual(['Setting "somethingNew" was removed.', 'The tag group Zone "A" was removed.', "Cost settings were changed.", "The lens Finance was removed."].sort());
  });

  it("rules and presets: switched on or off, how serious, a limit, and what dP does not know", async () => {
    const { step } = demoStory();
    const one = await step(({ sc }) =>
      changeRules(sc, {
        presets: { "c4-basics": false, structure: true },
        overrides: { "structure/cycle": { off: true }, "c4/unconnected": { severity: "error" }, "structure/many-driving": { params: { from: 9 } } },
      }),
    );
    // `structure` is on in the demo already.
    expect(sentences(one)).toEqual([
      "The preset C4 basics was switched off.",
      "The rule Every box has a line: how serious it is changed.",
      "The rule No loops of dependencies was switched off.",
      "The rule Not everything about a part is driving: its limits changed.",
    ]);
    const two = await step(({ sc }) => {
      changeRules(sc, { overrides: { "structure/cycle": { off: null, severity: "error" }, "c4/unconnected": null } });
      Object.assign(sc.rules as object, { more: 1 });
    });
    expect(sentences(two)).toEqual([
      "The rule Every box has a line: how serious it is changed.",
      "The rule No loops of dependencies was switched on; how serious it is changed as well.",
      "Rules and presets: other data changed.",
    ]);
    const three = await step(({ sc }) => Object.assign((sc.rules as { overrides: object }).overrides, { "new/rule": { off: true } }));
    expect(sentences(three)).toEqual(["The rule new/rule was switched off."]);
  });

  it("roles: the change in the words of the People page, as a sentence", async () => {
    const { step } = demoStory();
    const roles = (change: (r: ReturnType<typeof presetRoles>) => ReturnType<typeof presetRoles>) =>
      step(({ dir }) => fs.writeFileSync(path.join(dir, "architecture/roles.json"), serializeRoles(change(presetRoles()))));
    const [first] = presetRoles();
    const viewer = { ...first!, id: "guest", name: "Guest", permissions: [], cannotSee: ["Risk: High"] };
    expect(sentences(await roles((r) => [...r, viewer]))).toEqual(["New role Guest with no permissions; cannot see Risk: High."]);
    expect(sentences(await roles((r) => [...r, { ...viewer, name: "Visitor", permissions: ["comment"] }]))).toEqual(["Role Visitor renamed from Guest; gains comment."]);
    expect(sentences(await roles((r) => r))).toEqual(["Role Visitor removed."]);
  });

  it("pinned diagrams, sticky notes, acknowledgements, contract checks and the files of a diagram", async () => {
    const { step } = demoStory();
    let note = "";
    const target: ObjectTarget = { type: "element", id: "atm" };
    const finding = findingId("c4/unconnected", target, []);
    const LINE = "event-listener--payment-events";
    const one = await step(({ ws, sc, idx }) => {
      setPinned(sc, "landscape", true);
      setPinned(sc, "containers-internet-banking-system", false);
      note = addSticky(ws, "landscape", { text: 'Ask **Ana** "why"', x: 1, y: 2 });
      acknowledgeFinding(ws, idx, target, { finding, reason: "It is old", date: "2026-12-01" });
      Object.assign(ws.views.containerViews[0]!, { properties: { ...ws.views.containerViews[0]!.properties, "dp.attachments": FILES } });
    });
    expect(sentences(one)).toEqual([
      "The diagram System landscape was pinned.",
      expect.stringMatching(/^The diagram .+ — containers: attachments changed\.$/),
      "The diagram Internet Banking System — containers is not pinned any more.",
      'Sticky note "Ask Ana "why"" on System landscape was added.',
      'Acknowledgement of "Every box has a line" on "ATM" was added.',
    ]);
    const two = await step(({ ws, idx }) => {
      updateSticky(ws, "landscape", note, { x: 50, text: "Ask Bo" });
      clearAcknowledgement(ws, idx, finding);
      writeMarks(
        idx.rel(LINE),
        storedMarks(idx.rel(LINE)).map((m) => ({ ...m, hash: "1:other" })),
      );
    });
    expect(sentences(two)).toEqual([
      'Sticky note "Ask Bo" on System landscape: text and position changed.',
      'Acknowledgement of "Every box has a line" on "ATM" was removed.',
      'Contract check of sample_code/payments/events.schema.json (message) on "Event Listener → Payment Events: Consumes payment outcomes from": content changed.',
    ]);
    const three = await step(({ ws, idx }) => {
      deleteSticky(ws, "landscape", note);
      writeMarks(idx.rel(LINE), []);
    });
    expect(sentences(three)).toEqual([
      'Sticky note "Ask Bo" on System landscape was removed.',
      'Contract check of sample_code/payments/events.schema.json (message) on "Event Listener → Payment Events: Consumes payment outcomes from" was removed.',
    ]);
  });

  it("a label of a form that says nothing alone is said in other words: who, where to, whether, how much", async () => {
    const { step } = demoStory();
    const target: ObjectTarget = { type: "element", id: "atm" };
    const finding = findingId("c4/unconnected", target, []);
    const LINE = "event-listener--payment-events";
    let note = "";
    await step(({ ws, idx }) => {
      note = addSticky(ws, "landscape", { text: "Ask Ana", x: 1, y: 2 });
      acknowledgeFinding(ws, idx, target, { finding, reason: "It is old", by: "Ann", date: "2026-12-01" });
    });
    const again = await step(({ ws, sc, idx }) => {
      updateSticky(ws, "landscape", note, { on: "atm" });
      acknowledgeFinding(ws, idx, target, { finding, reason: "It is old", by: "Bo", date: "2026-12-01" });
      writeMarks(
        idx.rel(LINE),
        storedMarks(idx.rel(LINE)).map((m) => ({ ...m, by: "Bo" })),
      );
      // Two limits of one rule are told once; a rule that says of itself that it is on, as it was by its preset, is not switched.
      changeRules(sc, { overrides: { "structure/god-component": { params: { dependents: 30, dependencies: 40 } }, "structure/cycle": { off: false } } });
    });
    expect(sentences(again)).toEqual([
      "The rule No loops of dependencies: whether it is on changed.",
      "The rule No box in the middle of everything: its limits changed.",
      'Sticky note "Ask Ana" on System landscape: what it is stuck to changed.',
      'Acknowledgement of "Every box has a line" on "ATM": who said so changed.',
      'Contract check of sample_code/payments/events.schema.json (message) on "Event Listener → Payment Events: Consumes payment outcomes from": who said so changed.',
    ]);
  });
});

describe("the names in a sentence", () => {
  const item = (over: Partial<HistoryItem>): HistoryItem => ({ id: "x", type: "element", kind: "container", name: "X", change: "changed", fields: ["Notes"], homeKey: null, ...over });
  const says = (over: Partial<HistoryItem>): string => sentences({ items: [item(over)] })[0]!;

  it("with quotes, an arrow, a colon or 300 letters stand as they are, in full", async () => {
    const { step } = demoStory();
    const ODD = ['The "big" one', "From here → there", "Bank: accounts", "y".repeat(300), '"]→: ('];
    const added = await step(({ ws }) => {
      for (const name of ODD) {
        const id = createElement(ws, { kind: "softwareSystem", name });
        createRelationship(ws, { sourceId: id, destinationId: "atm", description: "Reads: a → b (all)" });
      }
      createRelationship(ws, { sourceId: "atm", destinationId: "e-mail-system", description: "z".repeat(300) });
    });
    const all = sentences(added);
    for (const name of ODD) {
      expect(all).toContain(`${name} was added.`);
      expect(all).toContain(`${name} → ATM (Reads: a → b (all)) was added.`);
    }
    expect(all).toContain(`ATM → E-mail System (${"z".repeat(300)}) was added.`);
    // Only the name is the link, and the name of a line is its ends.
    const link = sentenceOf(added.items.find((it) => it.type === "relationship" && it.name.startsWith("Bank"))!);
    expect(link).toMatchObject({ before: "", name: "Bank: accounts → ATM", kind: null });
  });

  it("of settings are found between the first and the last quote, over line ends too", () => {
    expect(sentenceOf(item({ type: "setting", kind: "lens", name: 'Lens "The "big" one"', fields: [] }))).toMatchObject({ before: "The lens ", name: 'The "big" one', after: " was changed." });
    expect(says({ type: "setting", kind: "tagGroup", name: 'Tag group "a\nb"', change: "added", fields: [] })).toBe("The tag group a\nb was added.");
    // Something else with such a name is no setting.
    expect(says({ name: 'Rule "Loops"' })).toBe('Rule "Loops": notes changed.');
  });

  it("of a line are cut at the first colon after the first arrow, at once also for a name of 400,000 letters", () => {
    const line = (name: string) => {
      const { name: ends, after } = sentenceOf(item({ type: "relationship", kind: "relationship", name, change: "added" }));
      return [ends, after];
    };
    expect(line("Web app → Ledger: Reads accounts")).toEqual(["Web app → Ledger", " (Reads accounts) was added."]);
    expect(line("Web app → Ledger")).toEqual(["Web app → Ledger", " was added."]);
    expect(line("a: b → c: d: e → f")).toEqual(["a: b → c", " (d: e → f) was added."]);
    expect(line("Ledger: Reads accounts")).toEqual(["Ledger: Reads accounts", " was added."]);
    expect(line(" → b: c")).toEqual([" → b: c", " was added."]);
    const long = " → ".repeat(133_334);
    // A pattern that looks for the colon again after each arrow needs seconds here.
    const from = performance.now();
    expect(line(long)).toEqual([long, " was added."]);
    expect(line(`a${long}: b`)).toEqual([`a${long}`, " (b) was added."]);
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it("of fields: up to four by name, then three and a number", () => {
    expect(changedFields(["Name"])).toBe("name");
    expect(changedFields(["Name", "URL"])).toBe("name and URL");
    expect(changedFields(["Name", "Owner", "Tags", "Links"])).toBe("name, owner, tags and links");
    expect(changedFields(["Name", "Owner", "Tags", "Links", "Notes"])).toBe("name, owner, tags and 2 more");
  });
});

describe("what a sentence leads to", () => {
  const to = (over: Partial<HistoryItem>) => sentenceOf({ id: "x", type: "element", kind: "container", name: "X", change: "changed", fields: [], homeKey: "landscape", ...over }).to;

  it("the diagram, the page of a decision or a rule, in this version, or in the one before for what is gone", () => {
    expect(to({})).toEqual({ version: "this", key: "landscape", reveal: "x" });
    expect(to({ change: "removed" })).toEqual({ version: "before", key: "landscape", reveal: "x" });
    expect(to({ homeKey: null })).toBeNull();
    expect(to({ type: "relationship", kind: "relationship" })).toEqual({ version: "this", key: "landscape" });
    expect(to({ type: "decision", kind: "choice", id: "0004", homeKey: null })).toEqual({ version: "this", page: "decisions/0004" });
    expect(to({ type: "decision", kind: "choice", id: "0004", homeKey: null, change: "removed" })).toEqual({ version: "before", page: "decisions/0004" });
    expect(to({ type: "setting", kind: "rules", id: "rule:structure/cycle", homeKey: null })).toEqual({ version: "this", page: "rules/structure/cycle" });
    expect(to({ type: "setting", kind: "rules", id: "preset:c4-basics", homeKey: null })).toEqual({ version: "this", page: "rules" });
    expect(to({ type: "flow", kind: "flow", id: "flow-buy", homeKey: null, change: "removed" })).toEqual({ version: "before", key: "flow-buy" });
    expect(to({ type: "setting", kind: "tagGroup", homeKey: null })).toBeNull();
  });
});

describe("the lines beside the sentences", () => {
  const with_ = (summary: Partial<HistoryChange["summary"]>): HistoryChange => ({
    project: "p",
    parent: null,
    items: [],
    summary: { added: 0, changed: 0, removed: 0, layout: 0, code: 0, ...summary },
  });

  it("say of the layout that something moved, as well or alone, and nothing when nothing did", async () => {
    expect(layoutLine(with_({ changed: 2 }))).toBeNull();
    expect(layoutLine(with_({ layout: 3 }))).toBe("Boxes or lines were moved or restyled.");
    expect(layoutLine(with_({ layout: 3, changed: 1 }))).toBe("Boxes or lines were moved or restyled.");
    // A new box has a place, which counts too: whether somebody moved another cannot be told.
    expect(layoutLine(with_({ layout: 3, added: 1 }))).toBe("The layout changed as well.");
    expect(layoutLine(with_({ layout: 3, removed: 1 }))).toBe("The layout changed as well.");

    const { step } = demoStory();
    const coloured = await step(({ ws, sc }) => setStyle(ws, sc, "atm", { color: "#ff0000" }));
    expect(coloured.items).toEqual([]);
    expect(layoutLine(coloured)).toBe("Boxes or lines were moved or restyled.");
  });

  it("say how many more there are, by the summary and not by the list that was sent", () => {
    const ch = with_({ added: 90, changed: 40, removed: 5, layout: 7 });
    expect(moreThan(ch, SENTENCES_FIRST)).toBe(127);
    expect(moreThan(ch, 100)).toBe(35);
    expect(moreThan(ch, 135)).toBe(0);
    expect(moreThan(with_({ added: 1 }), 8)).toBe(0);
  });
});
