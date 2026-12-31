/** Opening a diagram changes nothing (Wave 36, DRF-03): the page then saves where the boxes stand, and with that dp makes the diagram's view where none is stored yet. None of it makes what somebody was shown an old one: the version of a draft and of main, what an apply is bound to, and what an agent changed. */

import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "../../src/core/modelEdits.js";
import { versionOf as versionNow } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { change, element, line, newDraft, place as served, send, versionOf } from "./agentDraftFixture.js";
import { ok, tmpDir, type Client } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

/** Diagrams that have no stored view: of a system with no containers, and of a container with no components. */
const UNSEEN = ["context-bank", "containers-bank", "components-jobs"];
const place = () => served((ws) => void createElement(ws, { kind: "container", id: "jobs", name: "The jobs", parentId: "shop" }));

const viewsIn = (file: string): string[] =>
  Object.values(JSON.parse(fs.readFileSync(file, "utf-8")).views as Record<string, { key: string }[]>)
    .flat()
    .map((v) => v.key);

/** What the page does when a person opens a diagram: it reads it, and saves a place for each box that has none. */
async function open(who: Client, ...keys: string[]): Promise<void> {
  for (const key of keys) {
    const { nodes } = await ok(who.get(`/api/diagrams/${key}`));
    const positions = Object.fromEntries((nodes as { id: string }[]).map((n, i) => [n.id, { x: 40 + i * 260, y: 1200 }]));
    await ok(who.put(`/api/diagrams/${key}/positions?auto=true`, { positions }));
  }
}

describe("a diagram that somebody opens for the first time", () => {
  it.each(UNSEEN)("%s: the view that dP makes for it is no other version, of a draft or of main", async (key) => {
    const { dir, person, folder } = place();
    const id = await newDraft(person);
    const main = (): string => versionNow(new Project(dir));
    const [draft, was] = [await versionOf(person, id), main()];
    await open(person.at(`draft:${id}`), key);
    await open(person, key);
    for (const at of [folder(id), `${dir}/architecture`]) expect(viewsIn(`${at}/workspace.json`)).toContain(key); // it is stored now
    expect([await versionOf(person, id), main()]).toEqual([draft, was]);
  });

  it("says the same whether it was opened before or after its element got another name", async () => {
    const { person } = place();
    const [one, two] = [await newDraft(person, "One"), await newDraft(person, "Two")].map((id) => ({ id, at: person.at(`draft:${id}`) })) as [{ id: string; at: Client }, { id: string; at: Client }];
    const rename = (who: Client) => ok(who.patch("/api/elements/bank", { name: "The other bank" }));
    await open(one.at, "context-bank");
    await rename(one.at);
    await rename(two.at);
    await open(two.at, "containers-bank", "context-bank");
    expect(await versionOf(person, one.id)).toBe(await versionOf(person, two.id));
  });

  it("counts as soon as somebody puts something on it, or writes about it in the file", async () => {
    const { dir, person } = place();
    const now = (): string => versionNow(new Project(dir));
    const [file, seen] = [`${dir}/architecture/workspace.json`, [now()]];
    await open(person, "context-bank");
    await ok(person.post("/api/diagrams/context-bank/stickies", { text: "Ask them", x: 10, y: 10 }));
    seen.push(now());
    const views = JSON.parse(fs.readFileSync(file, "utf-8"));
    const view = (views.views.systemContextViews as Record<string, unknown>[]).find((v) => v.key === "context-bank")!;
    for (const more of [{ title: "Who the bank is" }, { title: undefined, description: "Who the bank is" }, { description: "The bank — context", properties: { "dp.level": "context", mine: "x" } }]) {
      Object.assign(view, more);
      fs.writeFileSync(file, JSON.stringify(views));
      seen.push(now());
    }
    expect(new Set(seen).size).toBe(5);
  });

  it("leaves an apply as it was shown, whether the diagram is opened in the draft, on main or in both", async () => {
    for (const where of [["draft"], ["main"], ["draft", "main"]]) {
      const { person } = place();
      const id = await newDraft(person);
      await send(person, id, [change("bank", { description: "Bigger" }), element("container", "Ledger", "shop")]);
      const { of } = await ok(person.get(`/api/drafts/${id}/apply-preview`));
      for (const w of where) await open(w === "main" ? person : person.at(`draft:${id}`), ...UNSEEN);
      expect((await ok(person.get(`/api/drafts/${id}/apply-preview`))).of, where.join(" and ")).toBe(of);
      await ok(person.post(`/api/drafts/${id}/apply`, { of }));
    }
  });

  it("is nothing to settle in an apply when both sides opened it, each at another time and under another name", async () => {
    const { person } = place();
    const id = await newDraft(person);
    const at = person.at(`draft:${id}`);
    await ok(at.patch("/api/elements/bank", { name: "The other bank" }));
    await open(at, ...UNSEEN);
    await open(person, ...[...UNSEEN].reverse());
    const { conflicts, of } = await ok(person.get(`/api/drafts/${id}/apply-preview`));
    expect(conflicts).toEqual([]);
    await ok(person.post(`/api/drafts/${id}/apply`, { of }));
    expect((await ok(person.get("/api/diagrams/context-bank"))).title).toBe("The other bank — context");
  });

  it("is no change of anybody since the agent's, which can be taken out and put back as they were shown", async () => {
    for (const act of ["take-out", "put-back"]) {
      const { person, agent } = place();
      const id = await newDraft(person);
      await send(agent(), id, [change("bank", { description: "Bigger" }), element("softwareSystem", "Mail", undefined, { ref: "$m" }), line("api", "$m", "Sends")]);
      const look = () => ok(person.get(`/api/drafts/${id}/agent-changes`));
      const { version, run } = await look();
      // A person walks through what the agent did: its new system has no view of its own yet either.
      await open(person.at(`draft:${id}`), "context-mail", "containers-mail", ...UNSEEN);
      expect(await look()).toMatchObject({ version, changedSince: false });
      await ok(person.post(`/api/drafts/${id}/${act}`, { run, version, ...(act === "take-out" ? { keys: ["el:mail"] } : {}) }));
      expect((await ok(person.at(`draft:${id}`).get("/api/state"))).elements.some((e: { id: string }) => e.id === "mail")).toBe(false);
    }
  });

  it("does not stop the agent, whose next list goes on with the same run", async () => {
    const { person, agent, copies } = place();
    const id = await newDraft(person);
    const { version } = await send(agent(), id, [element("softwareSystem", "Mail")]);
    await open(person.at(`draft:${id}`), "context-mail", ...UNSEEN);
    await ok(
      agent()
        .at(`draft:${id}`)
        .post("/api/edits", { operations: [change("mail", { description: "Post" })], version }),
    );
    expect(fs.readdirSync(copies(id))).toEqual(["1"]);
  });
});
