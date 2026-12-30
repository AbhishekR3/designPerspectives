/** What GET /api/history says of each change of a commit (DRF-06): its kind, the names of its fields and its home diagram, in a fixed order, at most 100, never a value, and nothing of a part that is hidden (SEC-04). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { findingId } from "../../src/core/ackData.js";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { writeMarks } from "../../src/core/contractData.js";
import { createDecision, deleteDecision, updateDecision } from "../../src/core/decisions.js";
import { makeLens } from "../../src/core/designPerspectivesFile.js";
import { deleteFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, deleteElement, setPinned, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles, serializeRoles } from "../../src/core/roles.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { addSticky, updateSticky } from "../../src/core/stickies.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import { HISTORY_ITEMS_MAX, type HistoryItem, type HistoryList, type ObjectTarget } from "../../src/shared/types.js";
import { sentenceOf } from "../../ui/src/common/historyText.js";
import { git, initRepo, ownGitWorld } from "./commitFixture.js";
import { client, demoDir, ok, writeTestUsers, type Client } from "./helpers.js";
import { demoStory, type Parts } from "./historyFixture.js";
import { shop } from "./visibleFixture.js";

ownGitWorld();

const FILES = (path: string) => JSON.stringify([{ local: path, name: path.slice(5), by: "Ann", at: "2026-12-01T10:00:00.000Z" }]);
const about = (id: string): ObjectTarget => ({ type: "element", id });
const finding = (id: string): string => findingId("c4/unconnected", about(id), []);

describe("the changes of a commit", () => {
  it("elements, lines, flows, decisions, settings, sticky notes, acknowledgements, contract checks; in each what was added, changed, removed", async () => {
    const { step } = demoStory();
    let old = "";
    const LINE = "event-listener--payment-events";
    const mark = (file: string) => ({ kind: "json-schema" as const, file, line: "event-publisher--payment-events", hash: "1:a", date: "2026-12-01" });
    await step(({ ws, sc, idx }) => {
      createElement(ws, { kind: "softwareSystem", name: "Old one" });
      createRelationship(ws, { sourceId: "atm", destinationId: "payment-network", description: "Old line" });
      old = addSticky(ws, "landscape", { text: "Old", x: 1, y: 1 });
      addSticky(ws, "landscape", { text: "Stays", x: 1, y: 1 });
      acknowledgeFinding(ws, idx, about("atm"), { finding: finding("atm"), reason: "Old", date: "2026-12-01" });
      writeMarks(idx.rel(LINE), [mark("a.json"), mark("b.json")]);
      sc.tagGroups.push({ name: "Old group", values: [] });
    });
    const { items, summary } = await step(({ ws, sc, decisions, idx }) => {
      const now = (id: string, patch: Record<string, unknown>) => updateElement(ws, sc, id, patch);
      now("atm", { notes: "New", owner: "Us" });
      createElement(ws, { kind: "person", name: "Auditor" });
      deleteElement(ws, "old-one");
      createRelationship(ws, { sourceId: "fraud-analyst", destinationId: "atm", description: "Watches" });
      updateRelationship(ws, "personal-banking-customer--atm", { notes: "New" });
      deleteFlow(ws, "flow-make-a-payment-variant-b");
      updateFlow(ws, "flow-sign-in", { description: "New" });
      ws.model.softwareSystems.find((s) => s.id === "atm")!.relationships = ws.model.softwareSystems.find((s) => s.id === "atm")!.relationships!.filter((r) => r.description !== "Old line");
      createDecision(decisions, { title: "New" });
      updateDecision(decisions, "0004", { status: "accepted", context: "New" });
      deleteDecision(decisions, "0006");
      sc.tagGroups.pop();
      sc.tagGroups[0]!.description = "New";
      changeRules(sc, { overrides: { "structure/cycle": { off: true } } });
      setPinned(sc, "landscape", true);
      updateSticky(ws, "landscape", old, { text: "New" });
      addSticky(ws, "landscape", { text: "Newer", x: 1, y: 1 });
      acknowledgeFinding(ws, idx, about("atm"), { finding: finding("atm"), reason: "New", date: "2026-12-01" });
      acknowledgeFinding(ws, idx, about("sms-gateway"), { finding: finding("sms-gateway"), reason: "New", date: "2026-12-01" });
      writeMarks(idx.rel(LINE), [{ ...mark("a.json"), hash: "1:b" }]);
    });
    const plain = ({ type, kind, change, fields, homeKey, status, switched }: HistoryItem) => [
      type,
      kind,
      change,
      fields.join(),
      homeKey,
      ...(status ? [status] : []),
      ...(switched ? [switched] : []),
    ];
    expect(items.map(plain)).toEqual([
      ["element", "person", "added", "", "landscape"],
      ["element", "softwareSystem", "changed", "Owner,Notes", "landscape"],
      ["element", "softwareSystem", "removed", "", "landscape"],
      ["relationship", "relationship", "added", "", "context-atm"],
      ["relationship", "relationship", "changed", "Notes", "context-atm"],
      ["relationship", "relationship", "removed", "", "context-atm"],
      ["flow", "flow", "changed", "Description", "flow-sign-in"],
      ["flow", "flow", "removed", "", null],
      ["decision", "choice", "added", "", null],
      ["decision", "deferred", "changed", "Status,Context", null, "accepted"],
      ["decision", "policy", "removed", "", null],
      ["setting", "pin", "added", "", "landscape"],
      ["setting", "rules", "changed", "On or off", null, "off"],
      ["setting", "tagGroup", "changed", "Description", null],
      ["setting", "tagGroup", "removed", "", null],
      ["sticky", "sticky", "added", "", "landscape"],
      ["sticky", "sticky", "changed", "Text", "landscape"],
      ["acknowledgement", "acknowledgement", "added", "", "landscape"],
      ["acknowledgement", "acknowledgement", "changed", "Reason", "landscape"],
      ["mark", "mark", "changed", "Content", "components-notification-service"],
      ["mark", "mark", "removed", "", "components-notification-service"],
    ]);
    expect(summary.added + summary.changed + summary.removed).toBe(items.length);
  });

  it("are 100 at most, the first in that order, and the summary counts all of them", async () => {
    const { step } = demoStory();
    const names = Array.from({ length: 97 }, (_x, i) => `New ${String(i).padStart(2, "0")}`);
    const { items, summary } = await step(({ ws, sc, decisions }) => {
      for (const name of names) createElement(ws, { kind: "person", name });
      updateElement(ws, sc, "atm", { notes: "New" });
      for (let i = 0; i < 4; i++) createRelationship(ws, { sourceId: `new-0${i}`, destinationId: "atm", description: "Uses it" });
      createDecision(decisions, { title: "Not in the list" });
    });
    expect(HISTORY_ITEMS_MAX).toBe(100);
    expect(items.map((it) => it.name)).toEqual([...names, "ATM", "New 00 → ATM: Uses it", "New 01 → ATM: Uses it"]);
    expect(summary).toMatchObject({ added: 97 + 4 + 1, changed: 1, removed: 0 });
  });

  it("each lead to a diagram that is there and shows it, in the version that it names", async () => {
    const { step, dir, c } = demoStory();
    const change = await step(({ ws, sc, decisions }) => {
      createElement(ws, { kind: "component", name: "New part", parentId: "web-application" });
      createRelationship(ws, { sourceId: "new-part", destinationId: "security-component", description: "Asks" });
      createElement(ws, { kind: "container", name: "New box", parentId: "atm" });
      updateElement(ws, sc, "pii-masker", { notes: "New" });
      deleteElement(ws, "statement-job");
      deleteFlow(ws, "flow-sign-in");
      setPinned(sc, "landscape", true);
      deleteDecision(decisions, "0006");
      addSticky(ws, "containers-atm", { text: "New", x: 1, y: 1 });
    });
    const [sha, parent] = [git(dir, "rev-parse", "HEAD").trim(), git(dir, "rev-parse", "HEAD~1").trim()];
    expect(change.parent).toBe(parent);
    let looked = 0;
    for (const it of change.items) {
      const { to } = sentenceOf(it);
      if (!to) continue;
      const there = c.header("X-DP-Model", `ref:${to.version === "this" ? sha : parent}`);
      if (to.page) {
        expect(to.page, it.name).toBe(`decisions/${it.id}`);
        await ok(there.get(`/api/decisions/${it.id}`));
        continue;
      }
      const d = await ok(there.get(`/api/diagrams/${to.key!}`));
      const ids = [...d.nodes, ...d.edges].flatMap((x: { id: string; relationshipIds?: string[] }) => [x.id, ...(x.relationshipIds ?? [])]);
      if (it.type === "element" || it.type === "relationship") expect(ids, `${it.name} on ${to.key}`).toContain(it.id);
      looked++;
    }
    // Two elements with a line, one changed, the job with its parts and lines, the flow, the pin and the note.
    expect(looked).toBeGreaterThan(15);
    expect(change.items.filter((it) => it.change === "removed" && it.type === "element")).toHaveLength(11);
  });

  it("never say a value: not what was there, and not what is there now, of any field", async () => {
    const { step } = demoStory();
    const fill =
      (v: string) =>
      ({ ws, sc, decisions, idx }: Parts): void => {
        const url = `https://example.com/${v}`;
        updateElement(ws, sc, "payments-service", {
          description: v,
          technology: v,
          url,
          runUrl: `http://${v}.example.com/`,
          otelService: v,
          owner: v,
          links: [{ label: v, url }],
          notes: v,
          details: [{ title: v, columns: [v], rows: [[v]] }],
          tradeoffs: [{ kind: "risk", text: v }],
          usage: [{ users: v, frequency: "daily", note: v }],
          sensitive: [{ item: v, level: "internal" }],
          characteristics: [{ name: "Scalability", rating: v === "valueone" ? 2 : 3, note: v }],
          cost: [{ item: v, monthly: 1 }],
          codePaths: [`src/${v}`],
          data: [{ name: v, kind: "table", description: v }],
        });
        idx.el("payments-service").properties!["dp.attachments"] = FILES(`/tmp/${v}.txt`);
        idx.el("payments-service").properties![`own.${v}`] = v;
        updateElement(ws, sc, "payments-controller", { codePaths: [`src/${v}`] });
        const pay = "payment-orchestrator--mainframe-banking-system";
        updateRelationship(ws, pay, {
          technology: v,
          condition: { flag: v, value: v, text: v },
          notes: v,
          sensitive: [{ item: v, level: "internal" }],
          stages: [{ name: v, description: v }],
          example: v,
          format: v,
        });
        updateRelationship(ws, pay, { endpoints: [{ method: "GET", path: `/${v}` }], codePaths: [`src/${v}`], contract: [{ kind: "openapi", file: `src/${v}.yaml` }] });
        updateFlow(ws, "flow-sign-in", { description: v, variant: v, variantOf: v, steps: [{ relationshipId: "single-page-application--sign-in-controller", description: v, example: v, format: v }] });
        updateDecision(
          decisions,
          "0004",
          {
            context: v,
            decision: v,
            consequences: v,
            compliance: v,
            appliesTo: v,
            deciders: [v],
            tags: [v],
            alternatives: [{ name: v, whyNot: v, wouldChooseIf: [v], notes: v }],
            triggers: [{ text: v }],
            links: [{ kind: "web", title: v, target: url }],
          },
          undefined,
          ["Scalability"],
        );
        decisions.find((d) => d.id === "0004")!.proposedBy = v;
        Object.assign(sc.tagGroups[0]!, { description: v });
        sc.tagGroups[1]!.values = [...sc.tagGroups[1]!.values.filter((x) => !x.name.startsWith("value")), { name: v, color: "#000000" }];
        sc.characteristics[0]!.description = v;
        sc.lenses.find((l) => l.name === "Finance")!.hiddenTagGroups = v === "valueone" ? ["Risk"] : [];
        changeRules(sc, { overrides: { "structure/layers": { params: { group: v === "valueone" ? "Risk" : "Lifecycle" } } } });
        ws.name = v;
        ws.description = v;
        acknowledgeFinding(ws, idx, about("atm"), { finding: finding("atm"), reason: v, by: v, date: "2026-12-01" });
      };
    await step(fill("valueone"));
    const change = await step(fill("valuetwo"));
    const of = (type: string, id: string) => change.items.find((it) => it.type === type && it.id === id)!.fields;
    expect(of("element", "payments-service")).toEqual(
      ["Description", "Technology", "URL", "Address it runs at", "Service name in traces", "Owner", "Links", "Attachments", "Notes", "Details", "Tradeoffs", "Usage", "Sensitive information"].concat([
        "Characteristics",
        "Cost",
        "Code",
        "Data",
      ]),
    );
    expect(of("relationship", "payment-orchestrator--mainframe-banking-system")).toEqual([
      "Technology",
      "Condition",
      "Notes",
      "Sensitive information",
      "Stages",
      "Example data",
      "Data format",
      "Endpoints",
      "Contracts",
      "Code",
    ]);
    expect(of("flow", "flow-sign-in")).toEqual(["Variant", "Variant group", "Description", "Steps"]);
    expect(of("decision", "0004")).toEqual(["Decided by", "Tags", "Applies to", "Context", "Decision", "Alternatives", "Consequences", "Compliance", "Links", "Proposed by", "Revisit triggers"]);
    expect(change.items.filter((it) => it.type === "setting").map((it) => it.name)).toEqual(
      expect.arrayContaining(["Workspace name", 'Lens "Finance"', 'Rule "Lines follow the layers"', 'Tag group "Lifecycle"']),
    );
    expect(change.items.find((it) => it.type === "acknowledgement")!.fields).toEqual(["Reason", "By"]);
    expect(JSON.stringify(change)).not.toMatch(/value(one|two)|"(Risk|Lifecycle)"/);
    // The keys of an item are these alone: one more needs a look at what it says.
    expect([...new Set(change.items.flatMap((it) => Object.keys(it)))].sort()).toEqual(["change", "fields", "homeKey", "id", "kind", "name", "type"]);
  });

  it("say of a rule whether it was switched, and not when it is on as before", async () => {
    const { step } = demoStory();
    const of = async (off: boolean | null) => (await step(({ sc }) => changeRules(sc, { overrides: { "structure/cycle": { off } } }))).items.map((it) => [it.id, it.switched ?? null]);
    // It is on by its preset, and stays on when somebody says so of it.
    expect(await of(false)).toEqual([["rule:structure/cycle", null]]);
    expect(await of(true)).toEqual([["rule:structure/cycle", "off"]]);
    expect(await of(null)).toEqual([["rule:structure/cycle", "on"]]);
  });
});

describe("for a role that does not see everything", () => {
  const role = (id: string, ...cannotSee: string[]): RoleDef => ({ id, name: id, permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee });
  const ROLES = [...presetRoles(), role("guest", "Access: Secret")];

  /** The shop with a person who sees it all and one who does not see the vault; `step` changes it and commits. */
  async function place() {
    const p = shop((ws, sc) => {
      createElement(ws, { kind: "container", id: "store", name: "The store", parentId: "shop" });
      updateElement(ws, sc, "store", { tags: { Access: "Open" } });
    });
    const dir = p.root;
    saveRoles(dir, ROLES, null);
    writeTestUsers(dir, [
      { name: "ada", role: "architect" },
      { name: "gina", role: "guest" },
    ]);
    initRepo(dir);
    let minute = 0;
    const commit = (subject: string): void => {
      const at = new Date(Date.UTC(2026, 11, 1, 12, minute++)).toISOString();
      vi.stubEnv("GIT_AUTHOR_DATE", at);
      vi.stubEnv("GIT_COMMITTER_DATE", at);
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", subject);
    };
    commit("The shop");
    const c = client(dir);
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    const latest = async (who: Client) => ((await ok(who.get("/api/history"))) as HistoryList).commits[0]!;
    const step = async (change: Parameters<typeof p.edit>[0]) => {
      p.reloadIfChanged();
      p.edit(change);
      commit("The vault is better");
      return { all: await latest(ada), seen: await latest(gina) };
    };
    return { dir, commit, step, ada, gina, latest };
  }
  const says = (x: unknown): string => JSON.stringify(x);
  const HIDDEN = /vault|keys|Unlock|Lose the/i;

  it("a hidden part is in no kind, no field, no home diagram and no name; a visible one is there as for everybody", async () => {
    const { step } = await place();
    const { all, seen } = await step((ws, sc, decisions) => {
      updateElement(ws, sc, "vault", { owner: "Us", notes: "More" });
      updateElement(ws, sc, "keys", { name: "The keys, new", description: "More" });
      updateElement(ws, sc, "page", { description: "More" });
      updateRelationship(ws, "keys--bank", { notes: "More" });
      updateRelationship(ws, "orders--vault", { technology: "SQL" });
      updateRelationship(ws, "customer--page", { technology: "HTTPS" });
      createElement(ws, { kind: "component", name: "Another key", parentId: "vault" });
      updateFlow(ws, ws.views.dynamicViews.find((v) => v.title === "Unlock")!.key, { description: "More" });
      updateDecision(decisions, "0002", { status: "deprecated", context: "More" });
      updateDecision(decisions, "0003", { context: "More" });
      setPinned(sc, "components-vault", true);
      setPinned(sc, "components-api", true);
      addSticky(ws, "components-vault", { text: "On the vault", x: 1, y: 1 });
      addSticky(ws, "containers-shop", { text: "Beside the vault", x: 1, y: 1, on: "vault" });
      addSticky(ws, "containers-shop", { text: "Free", x: 1, y: 1 });
    });
    expect(says(all.changes)).toMatch(HIDDEN);
    expect(all.changes[0]!.items.length).toBeGreaterThan(seen.changes[0]!.items.length + 7);
    expect(says(seen)).not.toMatch(HIDDEN);
    expect(seen.partial).toBe(true);
    expect(seen.changes[0]!.items.map((it) => [it.type, it.name, it.fields.join(), it.homeKey, it.status ?? null])).toEqual([
      ["element", "The page", "Description", "components-web", null],
      ["relationship", "The customer → The page: customer to page", "Technology", "components-web", null],
      ["decision", "0003 Order first", "Context", null, null],
      ["setting", expect.stringMatching(/^Pinned diagram: The api/), "", "components-api", null],
      ["sticky", 'Sticky note "Free" on The shop — containers', "", "containers-shop", null],
    ]);
    expect(seen.changes[0]!.summary).toMatchObject({ added: 2, changed: 3, removed: 0 });
    // What both are told of the same change is the same.
    for (const it of seen.changes[0]!.items) expect(all.changes[0]!.items).toContainEqual(it);
  });

  it("a visible decision that lost a hidden one it replaces, a stage that led to a hidden part, and a part that was hidden until this commit", async () => {
    const { step } = await place();
    const one = await step((ws, _sc, decisions) => {
      updateDecision(decisions, "0003", { supersedes: [] });
      const r = ws.model.softwareSystems
        .flatMap((s) => s.containers ?? [])
        .flatMap((c) => c.components ?? [])
        .flatMap((c) => c.relationships ?? [])
        .find((x) => x.id === "page--orders")!;
      updateRelationship(ws, r.id, { stages: [{ name: "Check" }, { name: "Queue", elementId: "bank" }, { name: "Send" }] });
    });
    expect(one.all.changes[0]!.items.map((it) => it.fields)).toContainEqual(["Replaces"]);
    // To them neither changed: that a hidden thing was named there would be told.
    expect(one.seen.changes[0]!.items).toEqual([]);
    expect(one.seen.partial).toBe(true);

    // The vault is open to everybody from now on: the commit that opened it still touches what was hidden.
    const two = await step((ws, sc) => updateElement(ws, sc, "vault", { tags: { Access: "Open" } }));
    expect(two.all.changes[0]!.items.map((it) => [it.name, it.fields])).toEqual([["The vault", ["Tags"]]]);
    expect(two.seen).toMatchObject({ partial: true, changes: [{ items: [] }] });
    expect(says(two.seen)).not.toMatch(HIDDEN);
  });

  it("a setting that names a hidden tag says no more than that it changed, and what the roles cannot see is not told", async () => {
    const { step, commit, dir, ada, gina, latest } = await place();
    const { all, seen } = await step((_ws, sc) => {
      sc.tagGroups.find((g) => g.name === "Access")!.values.push({ name: "Top secret", color: "#000000" });
      changeRules(sc, { overrides: { "structure/layers": { params: { group: "Access" } } } });
      sc.lenses.push(makeLens({ id: "of-the-few", name: "Of the few", defaultOverlay: "Access" }));
    });
    expect(says(seen.changes)).not.toMatch(/Top secret|Access: |"Secret"/);
    expect(seen.changes[0]!.items.map((it) => [it.name, it.fields])).toEqual(all.changes[0]!.items.map((it) => [it.name, it.fields]));
    expect(seen.changes[0]!.items.map((it) => [it.name, it.fields.join()])).toContainEqual(['Tag group "Access"', "Values"]);

    fs.writeFileSync(
      path.join(dir, "architecture/roles.json"),
      serializeRoles([...ROLES.slice(0, -1), role("guest", "Access: Secret", "Access: Open"), { ...role("partner", "Access: Secret"), permissions: [] }]),
    );
    commit("Roles");
    expect((await latest(ada)).changes[0]!.items.map((it) => it.name)).toEqual(["New role partner with no permissions; cannot see Access: Secret", "Role guest can no longer see Access: Open"]);
    const told = await latest(gina);
    expect(told.changes[0]!.items.map((it) => it.name)).toEqual(["New role partner with no permissions"]);
    expect(told.partial).toBe(true);
    expect(says(told.changes)).not.toMatch(/Access|cannot see|can no longer/);
  });
});

it("a project in no repository has no commits, and the demo of a person is not written to by a look", async () => {
  const dir = demoDir();
  const h: HistoryList = await ok(client(dir).get("/api/history"));
  expect(h.commits).toEqual([]);
  expect(h.projects[0]!.git).toBe(false);
});
