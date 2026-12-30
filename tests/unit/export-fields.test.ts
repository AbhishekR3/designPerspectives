/** The texts of an export that may be secrets, in words (Wave 38b, PRO-18; ui/src/common/exportFields.ts): for a made-up key in every place that a real report can name, the words say where it stands and the way leads there, and neither holds the key nor repeats a name that was flagged itself. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DP_PROPERTY_KEYS } from "../../src/core/modelEdits.js";
import type { ExportOptions } from "../../src/export/exportHtml.js";
import { factsOf } from "../../src/export/exportReport.js";
import type { AppState, ExportFacts, ExportSecret, ShownThread } from "../../src/shared/types.js";
import { exportFields, flaggedNames, knownPlaces, type ExportField } from "../../ui/src/common/exportFields.js";
import { spotOf } from "../../ui/src/common/exportPlaces.js";
import { gitCommit, runOneFile, smallProject } from "./exportFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { dice } from "./modelTablesFixture.js";

type Json = Record<string, any>;

let keys = 0;
/** A made-up key, another one each time, so that none explains another. In two pieces: whole, a push of this file would be refused. */
const key = (): string => "sk_live_" + `${++keys}`.padStart(4, "0") + "aB3dE5fG7hJ2";
const KEY = /sk_live_/;
/** A name that looks like a secret, and gives an ID that does too. */
const TOKEN = "xoxb-" + "123456789012-123456789012-abcdefghijklmnopqrstuvwx";
/** A name that looks like a secret, with an ID that looks like none and still says it: "password-hunter2correct". */
const PASSWORD = "password: " + "hunter2correct";

const fileOf = (dir: string, name: string): string => path.join(dir, "architecture", name);
/** Change a JSON file of the model by hand, as another tool would. */
function byHand(dir: string, name: string, change: (json: Json) => void): void {
  const json = JSON.parse(fs.readFileSync(fileOf(dir, name), "utf-8")) as Json;
  change(json);
  fs.writeFileSync(fileOf(dir, name), JSON.stringify(json, null, 2));
}
const containers = (ws: Json): Json[] => ws.model.softwareSystems[0].containers;

/** What the page has when the dialog opens: the state on screen and the comments. */
async function onScreen(dir: string, model = "main"): Promise<{ state: AppState; threads: ShownThread[] }> {
  const c: Client = client(dir);
  return { state: await ok(c.at(model).get("/api/state")), threads: (await ok(c.get("/api/comments"))).threads };
}
const factsIn = async (dir: string, o: Partial<ExportOptions> = {}): Promise<ExportFacts> => factsOf((await runOneFile(dir, { with: ["attachments", "checklist"], ...o })).report);
const refusedIn = async (dir: string, o: Partial<ExportOptions> = {}): Promise<ExportSecret[]> => (await factsIn(dir, o)).refused;

/** The version that was exported, on a page that can change it and can open everything. */
const page = (threads: ShownThread[] = [], version = "main"): Parameters<typeof exportFields>[2] => ({ version, threads, readOnly: false, can: () => true });

/** Where the page leads to: "element:web notes dp.notes" and the line, or the file that it names instead. */
const leads = ({ way }: ExportField): string => {
  if (way === null) return "";
  if ("file" in way) return ` in ${way.file}`;
  const { open, part, line } = way.go;
  return ` > ${[spotOf(open), ...part].join(" ")}${line === undefined ? "" : ` line ${line}`}`;
};
/** The words as a person reads them. */
const read = ({ what, of }: ExportField): string => `${what}${of === null ? "" : ` of ${of}`}`;
const words = (fields: ExportField[]): Record<string, string> => Object.fromEntries(fields.map((f) => [f.field, read(f)]));
const wordsAndWays = (fields: ExportField[]): Record<string, string> => Object.fromEntries(fields.map((f) => [f.field, read(f) + leads(f)]));

/** A text of a report by its field alone. */
const named = (field: string, reason = "looks like it holds a secret value"): ExportSecret => ({ field, reason, place: null, mark: "" });
/** The words for a list of fields, with the page's state. */
const said = (state: AppState, names: string[], threads: ShownThread[] = []): Record<string, string> =>
  words(
    exportFields(
      names.map((field) => named(field)),
      state,
      page(threads),
    ),
  );

/** `smallProject` with a flow, a decision, a reference note, a comment with a reply, an item of the checklist and an attached text file, each with a key in it, and keys in the texts of the model. */
async function keysEverywhere(): Promise<{ dir: string; ids: Record<string, string>; hash: string; thread: { id: string; replies: { id: string }[] }; item: string }> {
  const { dir, c, ids } = await smallProject();
  await ok(c.post("/api/flows", { title: "Buy" }));
  const steps = [ids.r1, ids.r2, ids.r3].map((relationshipId, i) => ({ relationshipId, description: `Step ${i + 1}` }));
  await ok(c.put("/api/flows/flow-buy", { steps }));
  await ok(c.post("/api/decisions", { title: "Keep it", context: `With ${key()}` }));
  await ok(c.post("/api/reference", { title: "House rules", intro: `The key is ${key()}` }));
  const { id } = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.api }, text: `Is it ${key()}?`, author: "Dana" }));
  await ok(c.post(`/api/comments/${id}/replies`, { text: `It is ${key()}.`, author: "Eli" }));
  await ok(c.post("/api/checklist", { text: `Change ${key()}`, kind: "task" }));
  const { hash } = await ok(c.upload("password = " + "hunter2" + "hunter2x", "keys.txt"));
  await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash, name: "keys.txt" }] }));
  byHand(dir, "workspace.json", (ws) => {
    Object.assign(ws, { name: `Shop ${key()}`, description: key() });
    ws.properties = { ...ws.properties, "dp.notes": key(), theirs: key() };
    const [web] = containers(ws);
    Object.assign(web!, { description: key(), technology: key(), url: `https://example.org/${key()}`, tags: `Element,${key()}`, location: key() });
    web!.properties = { ...web!.properties, "dp.notes": key(), "dp.owner": key(), "dp.run.url": `http://${key()}`, "dp.tag.Team": key(), theirs: key() };
    const [calls] = web!.relationships as Json[];
    Object.assign(calls!, { technology: key(), url: `https://example.org/${key()}` });
    calls!.properties = { "dp.notes": key(), "dp.code.from": key(), "dp.endpoints": key() };
    const [flow] = ws.views.dynamicViews as Json[];
    flow!.description = key();
    flow!.properties["dp.stepData"] = key();
    for (const step of flow!.relationships) step.description = `Step with ${key()}`;
    // Two steps side by side have one name.
    flow!.relationships[2].order = flow!.relationships[1].order;
    const view = (ws.views.containerViews as Json[])[0]!;
    view.properties = { "dp.stickies": JSON.stringify([{ id: "s1", text: key(), x: 1, y: 1 }]) };
  });
  byHand(dir, "designperspectives.json", (sc) => {
    sc.tagGroups = [{ name: "Team", values: [{ name: key(), color: "#aabbcc" }] }];
    sc.characteristics[0].description = key();
  });
  const { threads } = await onScreen(dir);
  const item = fs.readdirSync(fileOf(dir, "checklist"))[0]!.replace(".json", "");
  return { dir, ids, hash, thread: threads[0]!, item };
}

describe("a real report with a key in every place", () => {
  it("says of each where it stands, leads to what can be opened, and never holds the key", async () => {
    const { dir, ids, hash, thread, item } = await keysEverywhere();
    const { state, threads } = await onScreen(dir);
    const refused = await refusedIn(dir);
    const fields = exportFields(refused, state, page(threads));
    expect(fields.map(({ field, reason }) => ({ field, reason: `${field.startsWith("attachment:") ? "the attached file keys.txt " : ""}${reason}` }))).toEqual(
      refused.map(({ field, reason }) => ({ field, reason })),
    );
    const [web, line, reply] = [`> element:${ids.web}`, `Web → Api: Calls > line:${ids.r2}`, thread.replies[0]!.id];
    const [ofWeb, ofLine] = ["Web in architecture/workspace.json", "Web → Api: Calls in architecture/workspace.json"];
    expect(wordsAndWays(fields)).toEqual({
      "workspace.name": "The name of the project > project",
      "workspace.description": "The description of the project in architecture/workspace.json",
      "workspace.dp.notes": "Notes of the project in architecture/workspace.json",
      "workspace.theirs": "A property of the project in architecture/workspace.json",
      [`element:${ids.web}.description`]: `Description of Web ${web} description`,
      [`element:${ids.web}.technology`]: `Technology of Web ${web} technology`,
      [`element:${ids.web}.url`]: `Main link of Web ${web} dp.links url`,
      [`element:${ids.web}.tags`]: `Tags of ${ofWeb}`,
      [`element:${ids.web}.location`]: `Location of ${ofWeb}`,
      [`element:${ids.web}.dp.notes`]: `Notes of Web ${web} notes dp.notes`,
      [`element:${ids.web}.dp.owner`]: `Owner of Web ${web} dp.owner`,
      [`element:${ids.web}.dp.run.url`]: `Address of Web ${web} running dp.run.url`,
      // The value is none of the group's, so the list of the group does not show it.
      [`element:${ids.web}.dp.tag.Team`]: `The tag “Team” of ${ofWeb}`,
      [`element:${ids.web}.theirs`]: `A property of ${ofWeb}`,
      [`relationship:${ids.r2}.technology`]: `Technology of ${line} technology`,
      [`relationship:${ids.r2}.url`]: `Main link of ${ofLine}`,
      [`relationship:${ids.r2}.dp.notes`]: `Notes of ${line} notes dp.notes`,
      // Neither end has code paths, so the line has no field for a file.
      [`relationship:${ids.r2}.dp.code.from`]: `File it leaves from of ${ofLine}`,
      [`relationship:${ids.r2}.dp.endpoints`]: `API endpoints of ${line} endpoints dp.endpoints`,
      [`view:containers-${ids.shop}.dp.stickies`]: "Sticky notes of the diagram “Shop — containers” > sticky:s1",
      "view:flow-buy.description": "Description of the flow “Buy” > flow:flow-buy description",
      "view:flow-buy.dp.stepData": "Example data of the steps of the flow “Buy” in architecture/workspace.json",
      "view:flow-buy.step1.description": "Step 1 of the flow “Buy” > flow:flow-buy step:0 description",
      "view:flow-buy.step2.description": "Step 2 of the flow “Buy” > flow:flow-buy step:1 description",
      "view:flow-buy.step2.description#2": "Step 2 (the 2nd text there) of the flow “Buy” > flow:flow-buy step:2 description",
      "decision:0001-keep-it.md": "The text of decision 0001 > decision:0001 context",
      "reference:house-rules.md": "The text of the reference note house-rules > reference:house-rules intro",
      [`comment:${thread.id}`]: `A comment on Api > comment:${thread.id}`,
      [`comment:${thread.id}.${reply}`]: `A reply to a comment on Api > comment:${thread.id} ${reply}`,
      [`checklist:${item}`]: `An item of the checklist > task:${item}`,
      "sidecar.tagGroups[0].values[0].name": "The tag groups > tag value:0",
      "sidecar.characteristics[0].description": "The list of characteristics > chars 0 description",
      [`attachment:${hash.slice(0, 12)}`]: `The attached file keys.txt > element:${ids.db} dp.attachments 0`,
    });
    expect(JSON.stringify(fields)).not.toMatch(KEY);
    // The name for the tick is shown only where the words do not say which text it is.
    expect(fields.filter((f) => f.vague).map((f) => f.field)).toEqual([
      "workspace.theirs",
      `element:${ids.web}.theirs`,
      `checklist:${item}`,
      "sidecar.tagGroups[0].values[0].name",
      "sidecar.characteristics[0].description",
    ]);
  });

  it("the same of a commit leads into that commit, also while the main model is on screen: what is not shown there without a way to change it is named by its file", async () => {
    const { dir } = await keysEverywhere();
    gitCommit(dir, "With keys", "2026-11-05T10:00:00Z");
    const refused = await refusedIn(dir, { version: "ref:HEAD" });
    expect(refused.length).toBeGreaterThan(25);
    const main = await onScreen(dir);
    const at = { ...page(main.threads, "ref:HEAD"), readOnly: true };
    const before = exportFields(refused, main.state, at);
    const then = await onScreen(dir, "ref:HEAD");
    // Of a version that is not on screen the page asks nothing.
    const after = exportFields(refused, then.state, at);
    const asked = exportFields(refused, main.state, { ...at, can: () => expect.unreachable("asked about a version that is not there") });
    expect(asked).toEqual(before);
    const [then1, before1] = [wordsAndWays(after), wordsAndWays(before)];
    const web = refused.find((r) => r.field.endsWith(".dp.run.url"))!.place!.id;
    for (const all of [then1, before1]) {
      expect(all["decision:0001-keep-it.md"]).toMatch(/ > decision:0001 context$/);
      expect(all[`element:${web}.dp.notes`]).toMatch(new RegExp(` > element:${web} notes dp.notes$`));
      // Nobody can change a commit, so its page has no field for these.
      expect(all["workspace.name"]).toBe("The name of the project in architecture/workspace.json");
      expect(all["sidecar.characteristics[0].description"]).toBe("The list of characteristics in architecture/designperspectives.json");
      expect(all[`element:${web}.dp.run.url`]).toBe("Address of Web in architecture/workspace.json");
    }
    // Which row of the list a step is, is known once the flow is there.
    expect([before1["view:flow-buy.step1.description"], then1["view:flow-buy.step1.description"]]).toEqual([
      "Step 1 of the flow “Buy” > flow:flow-buy",
      "Step 1 of the flow “Buy” > flow:flow-buy step:0 description",
    ]);
    expect(words(after)).toEqual(words(before));
    expect(JSON.stringify(after)).not.toMatch(KEY);
  });

  it("has words for every property that dp gives an element, a relationship or a diagram", async () => {
    const { dir, ids } = await smallProject();
    const { state } = await onScreen(dir);
    // The two that dp writes by itself, with a fixed value.
    const own = DP_PROPERTY_KEYS.filter((k) => !["dp.flow", "dp.level"].includes(k)).map((k) => k.replace("*", "Team"));
    for (const k of own) {
      const [f] = exportFields([named(`element:${ids.web}.${k}`)], state, page());
      expect(f!.vague, k).toBe(false);
      expect(f!.what, k).toMatch(/^[A-Z][^.]+$/);
    }
  });
});

describe("a name that was flagged itself", () => {
  it("is not said, neither beside its own texts nor in the name of a line, a diagram or a comment", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { name: `Vault ${key()}`, notes: key() }));
    await ok(c.patch(`/api/relationships/${ids.r1}`, { notes: key() }));
    await ok(c.patch(`/api/relationships/${ids.r3}`, { description: `Reads with ${key()}`, notes: key() }));
    for (const target of [
      { type: "element", id: ids.web },
      { type: "diagram", id: `components-${ids.web}` },
      { type: "relationship", id: ids.r3 },
    ])
      await ok(c.post("/api/comments", { kind: "comment", target, text: `See ${key()}`, author: "Dana" }));
    const { state, threads } = await onScreen(dir);
    const fields = exportFields(await refusedIn(dir), state, page(threads));
    expect(JSON.stringify(fields)).not.toMatch(KEY);
    const w = wordsAndWays(fields);
    expect(w[`element:${ids.web}.name`]).toBe(`Name of the element ${ids.web} > element:${ids.web} name`);
    expect(w[`element:${ids.web}.dp.notes`]).toBe(`Notes of the element ${ids.web} > element:${ids.web} notes dp.notes`);
    expect(w[`relationship:${ids.r1}.dp.notes`]).toBe(`Notes of the relationship ${ids.r1} > line:${ids.r1} notes dp.notes`);
    // The label of this line was flagged, and its ends were not.
    expect(w[`relationship:${ids.r3}.description`]).toBe(`Description of Api → Db > line:${ids.r3} description`);
    expect(w[`relationship:${ids.r3}.dp.notes`]).toBe(`Notes of Api → Db > line:${ids.r3} notes dp.notes`);
    expect(threads).toHaveLength(3);
    for (const t of threads) expect(w[`comment:${t.id}`]).toBe(`A comment > comment:${t.id}`);
    // Nor in the title of the page, which the browser's history keeps: the page is told which names those are.
    const known = await knownPlaces(await factsIn(dir), state, threads);
    expect([known.telling, known.more, flaggedNames(known, state)]).toEqual([[], false, [expect.stringMatching(/^Vault sk_live_/)]]);
  });

  it.each([
    ["looks like a secret too", TOKEN, /xoxb/],
    ["was made from it", PASSWORD, /hunter2/],
  ])("is not said either when its ID %s and the report has only a hash of it: a line that ends at it has no name", async (_how, name, tells) => {
    const { dir, c, ids } = await smallProject();
    const { id } = await ok(c.post("/api/elements", { kind: "softwareSystem", name }));
    expect(id).toMatch(tells);
    const flow = await ok(c.post("/api/flows", { title: name }));
    for (const target of [
      { type: "element", id },
      { type: "diagram", id: `context-${id}` },
      { type: "diagram", id: flow.key },
    ])
      await ok(c.post("/api/comments", { kind: "comment", target, text: `See ${key()}`, author: "Dana" }));
    // A line of another tool: its own ID is no secret.
    byHand(dir, "workspace.json", (ws) => void containers(ws)[0]!.relationships.push({ id: "r9", sourceId: ids.web, destinationId: id, description: "Asks", properties: { "dp.notes": key() } }));
    const { state, threads } = await onScreen(dir);
    const facts = await factsIn(dir);
    expect(facts.refused.map((r) => r.field)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^element:hidden-[0-9a-f]{12}\.name$/), "relationship:r9.dp.notes", ...threads.map((t) => `comment:${t.id}`)]),
    );
    // Nothing that dp sends says it, the places neither.
    expect(JSON.stringify(facts)).not.toMatch(tells);
    // The page has the ID, finds it again, and leads there: an element has none in its address.
    const known = await knownPlaces(facts, state, threads);
    expect(known).toMatchObject({ more: false, telling: expect.arrayContaining([id, `context-${id}`, flow.key]) });
    expect(flaggedNames(known, state)).toContain(name);
    const fields = exportFields(known.refused, state, page(threads));
    expect(wordsAndWays(fields)[facts.refused.find((r) => /^element:hidden-.*\.name$/.test(r.field))!.field]).toBe(`Name of an element whose own name may be a secret > element:${id} name`);
    const shown = ({ field, reason, what, of, way }: ExportField) => JSON.stringify({ field, reason, what, of, file: way && "file" in way ? way.file : null });
    expect(fields.filter((f) => tells.test(shown(f))).map(read)).toEqual([]);
    // Nobody can tell which name it was, so no name is said, and what is not hidden can still be opened.
    expect(wordsAndWays(fields)["relationship:r9.dp.notes"]).toBe("Notes of the relationship r9 > line:r9 notes dp.notes");
    for (const t of threads) expect(wordsAndWays(fields)[`comment:${t.id}`]).toBe(`A comment > comment:${t.id}`);
  });

  it("a thing whose ID may be a secret is said by what it is", async () => {
    const { dir } = await smallProject();
    const { state } = await onScreen(dir);
    const hash = "0123456789ab";
    expect(
      said(state, [
        `element:hidden-${hash}.name`,
        `element:hidden-${hash}.notes`,
        `relationship:hidden-${hash}.description`,
        `view:hidden-${hash}.title`,
        `decision:hidden-${hash}.md`,
        `reference:hidden-${hash}.md`,
      ]),
    ).toEqual({
      [`element:hidden-${hash}.name`]: "Name of an element whose own name may be a secret",
      [`element:hidden-${hash}.notes`]: "Notes of an element whose own name may be a secret",
      [`relationship:hidden-${hash}.description`]: "Description of a relationship whose own name may be a secret",
      [`view:hidden-${hash}.title`]: "Title of a diagram or a flow whose own name may be a secret",
      [`decision:hidden-${hash}.md`]: "A text of a decision whose own name may be a secret",
      [`reference:hidden-${hash}.md`]: "A text of a reference note whose own name may be a secret",
    });
  });

  it("the address that such a thing runs at is not called its main link", async () => {
    const { dir } = await smallProject();
    byHand(dir, "workspace.json", (ws) => void ws.model.softwareSystems.push({ id: TOKEN, name: "Bank", properties: { "dp.run.url": `http://${key()}` } }));
    const { state } = await onScreen(dir);
    const f = exportFields(await refusedIn(dir), state, page()).find((x) => /^element:hidden-[0-9a-f]{12}\.url$/.test(x.field));
    expect(f?.what).toMatch(/^[A-Z].* of an element whose own name may be a secret$/);
    expect(f!.what).not.toContain("Main link");
  });
});

describe("what the page does not know", () => {
  it("an ID with dots is told from what stands behind it, also when another ID is its start", async () => {
    const { dir, c, ids } = await smallProject();
    byHand(dir, "workspace.json", (ws) => {
      for (const id of ["web.v2", "web.v2.dp.notes"]) containers(ws).push({ id, name: `The ${id}`, relationships: [{ id: `${id}.line`, sourceId: id, destinationId: ids.db, description: "Asks" }] });
    });
    const state: AppState = await ok(c.get("/api/state"));
    expect(said(state, ["element:web.v2.dp.notes", "element:web.v2.dp.notes.dp.notes", "element:web.dp.notes", "relationship:web.v2.line.dp.notes"])).toEqual({
      "element:web.v2.dp.notes": "Notes of The web.v2",
      "element:web.v2.dp.notes.dp.notes": "Notes of The web.v2.dp.notes",
      "element:web.dp.notes": "Notes of Web",
      "relationship:web.v2.line.dp.notes": "Notes of The web.v2 → Db: Asks",
    });
    // Its name was flagged: only the ID is said, whole.
    expect(said(state, ["element:web.v2.name"])).toEqual({ "element:web.v2.name": "Name of the element web.v2" });
  });

  it("something that is not in the version on screen is said by its ID", async () => {
    const { dir } = await smallProject();
    const { state } = await onScreen(dir);
    expect(
      said(state, [
        "element:gone.v2.dp.notes",
        "element:gone.name",
        "relationship:a--b.dp.tag.Team",
        "view:flow-gone.step12.description",
        "view:containers-gone.dp.notes#3",
        "decision:0042-gone.md",
        "decision:by-hand.md",
        "comment:c-1",
        "comment:c-1.r-2#4",
      ]),
    ).toEqual({
      "element:gone.v2.dp.notes": "Notes of the element gone.v2",
      "element:gone.name": "Name of the element gone",
      "relationship:a--b.dp.tag.Team": "The tag “Team” of the relationship a--b",
      "view:flow-gone.step12.description": "Step 12 of the flow flow-gone",
      "view:containers-gone.dp.notes#3": "Notes (the 3rd text there) of the diagram containers-gone",
      "decision:0042-gone.md": "The text of decision 0042",
      "decision:by-hand.md": "The text of a decision",
      "comment:c-1": "A comment",
      "comment:c-1.r-2#4": "A reply to a comment (the 4th text there)",
    });
  });

  it("a comment is said by what it is about only while that is there and may be seen", async () => {
    const { dir, c, ids } = await smallProject();
    const { id } = await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.web }, text: "Look", author: "Dana" }));
    const { state, threads } = await onScreen(dir);
    const [thread] = threads;
    const at = (t: Partial<ShownThread>) => said(state, [`comment:${id}`], [{ ...thread!, ...t }])[`comment:${id}`];
    expect(at({})).toBe("A comment on Web");
    for (const t of [{ target: { type: "hidden" as const } }, { missing: true }, { target: { type: "element" as const, id: "gone" } }]) expect(at(t), JSON.stringify(t)).toBe("A comment");
  });

  it("a property is a property, also with a name that every object has something under", async () => {
    const { dir, ids } = await smallProject();
    const { state } = await onScreen(dir);
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"])
      for (const field of [`element:${ids.web}.${name}`, `workspace.${name}`, `sidecar.${name}[0]`]) {
        const [f] = exportFields([named(field)], state, page());
        expect([typeof f!.what, f!.vague], field).toEqual(["string", true]);
      }
  });

  it("no name of a field makes it fail, and the tick keeps the name as it is", async () => {
    const { dir, ids } = await smallProject();
    const { state, threads } = await onScreen(dir);
    const roll = dice(5);
    const PIECES = [
      "element",
      "relationship",
      "view",
      "decision",
      "comment",
      "data",
      "attachment",
      "workspace",
      "sidecar",
      "hidden-0123456789ab",
      ":",
      ".",
      "#",
      "2",
      "step1",
      "dp.notes",
      ids.web!,
      "[",
      "]",
      "/",
      " ",
      "\n",
      "é",
      "🙂",
    ];
    const names = [
      "",
      ":",
      ".",
      "#2",
      "element:",
      "element:.",
      "relationship:.x",
      "view:",
      "decision:",
      "reference:",
      "comment:",
      "comment:.",
      "attachment:",
      "data:/state.elements[web].x",
      "checklist:",
      "new:thing",
    ];
    for (let n = 0; n < 3000; n++) names.push(Array.from({ length: roll(7) }, () => PIECES[roll(PIECES.length)]!).join(""));
    const refused = names.map((field) => named(field, "a reason"));
    const fields = exportFields(refused, state, page(threads));
    expect(fields.map((f) => f.field)).toEqual(names);
    for (const f of fields) expect([typeof f.what, f.what !== "", f.reason], JSON.stringify(f.field)).toEqual(["string", true, "a reason"]);
    expect(said(state, ["data:/state.elements[web].x", "new:thing"])).toEqual({ "data:/state.elements[web].x": "A text in the page", "new:thing": "A text in the page" });
  });
});
