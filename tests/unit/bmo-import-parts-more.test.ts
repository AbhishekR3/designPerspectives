/** Wave 33b: an import in parts over the API, around the parts themselves: a person who goes away while it is planned, one plan at a time, a hub of two projects, and "Use an LLM" off. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BmoRequest } from "../../src/assistant/backend.js";
import { fakeBackend, type FakeBackend } from "../../src/assistant/fakeBackend.js";
import { createHubApp } from "../../src/server/hub.js";
import { LLM_OFF, type BmoConversation, type ImportDraftResult } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir, type Res } from "./helpers.js";
import { candidateOf, importFile, scanShop, serviceObject, SERVICES, shopDir, writeAll } from "./importPartsFixture.js";

/** The steps of every planning: how many it took, and what to do at each one. The planning itself is the real one. */
const steps = vi.hoisted(() => ({ n: 0, at: null as null | (() => void) }));
vi.mock("../../src/assistant/turns.js", async (original) => {
  const real = await original<typeof import("../../src/assistant/turns.js")>();
  const planSplitInSteps: typeof real.planSplitInSteps = (env, sel, opts, o, between) =>
    real.planSplitInSteps(env, sel, opts, o, async () => {
      steps.n++;
      steps.at?.();
      await between();
    });
  return { ...real, planSplitInSteps };
});
beforeEach(() => {
  steps.n = 0;
  steps.at = null;
});

const LIST = "/api/bmo/conversations";
const C2 = { task: "import-level", level: "c2" };
const C3 = { task: "import-level", level: "c3", container: "orders" };
const PLANNING = /being planned in this project/;
const CANCELLED = { detail: "The planning was cancelled, so nothing was stored." };
const GONE = { detail: "There is no such conversation." };

/** What a model answers for C2: a container for each service its part names (the orders service is in the model). */
function answering(req: BmoRequest): string {
  const part = /<<<DATA name="part" fence="([0-9a-f]{16})">>>\n([\s\S]*?)\n<<<END DATA fence="\1">>>/.exec(req.user)?.[2] ?? "";
  const named = [...part.matchAll(/^- "([^"]+)" \(/gm)].map((m) => m[1]!);
  return JSON.stringify(
    importFile(
      "c2",
      SERVICES.filter((s) => s !== "orders" && named.includes(s)).map((s) => serviceObject(s)),
    ),
  );
}

const settings = (enabled: boolean) => JSON.stringify({ enabled, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 20_000, handoff: 20_000 } });
const setLlm = (dir: string, enabled: boolean): void => writeAll(dir, { ".dp/bmo.json": settings(enabled) });

function start(): { dir: string; c: Client; backend: FakeBackend } {
  const dir = shopDir();
  setLlm(dir, true);
  const backend = fakeBackend({ "import-level": answering });
  return { dir, backend, c: client(dir, { bmoBackend: backend }) };
}

const refused = async (r: Promise<Res>, detail: RegExp | string) => {
  const res = await r;
  expect(res.status, res.text).toBe(409);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};
async function split(c: Client, body: object = C2): Promise<BmoConversation> {
  const r = await c.post(LIST, body);
  expect(r.status, r.text).toBe(201);
  return r.json();
}
async function send(c: Client, body: object): Promise<any> {
  const { hash } = await ok(c.post("/api/bmo/preview", body));
  return ok(c.post("/api/bmo/run", { ...body, hash }));
}
const open = (c: Client, id: string): Promise<BmoConversation> => ok(c.get(`${LIST}/${id}`));
const stored = async (c: Client): Promise<any[]> => (await ok(c.get(LIST))).conversations;
const names = (conv: BmoConversation): string[] => conv.turns.flatMap((t) => (t.split?.covers ?? []).map((u) => u.name));
/** A POST whose client goes away at the first step of the planning. */
function goAway(c: Client, url: string, body: object): Response | Promise<Response> {
  const stop = new AbortController();
  steps.n = 0;
  steps.at = () => stop.abort();
  return c.app.request(url, { method: "POST", headers: { "Content-Type": "application/json", ...c.headers }, body: JSON.stringify(body), signal: stop.signal });
}

describe("a person who goes away while the parts are planned", () => {
  it("stops the planning at its next step, stores nothing, and the next plan is made", async () => {
    const { c } = start();
    expect(await (await goAway(c, LIST, C2)).json()).toEqual(CANCELLED);
    expect(steps.n).toBe(1);
    expect(await stored(c)).toEqual([]);
    steps.at = null;
    steps.n = 0;
    await split(c);
    expect(steps.n).toBeGreaterThan(1); // the planning has steps after the first one, which the given up one never reached
  });

  it("planning again keeps the parts as they were, and gives them back", async () => {
    const { c, dir } = start();
    const conv = await split(c);
    writeAll(dir, { "services/vouchers/Dockerfile": "FROM node:22-alpine\n" });
    scanShop(dir);
    expect(await (await goAway(c, `${LIST}/${conv.id}/plan`, {})).json()).toEqual(CANCELLED);
    expect(steps.n).toBe(1);
    steps.at = null;
    expect(await open(c, conv.id)).toEqual(conv);
    expect(names(await ok(c.post(`${LIST}/${conv.id}/plan`, {})))).toContain("services/vouchers");
  });
});

describe("one plan of an import at a time", () => {
  it("another import and planning again are refused meanwhile, in words, and are made after it", async () => {
    const { c } = start();
    const first = c.post(LIST, C2);
    const second = c.post(LIST, C3);
    await refused(second, PLANNING);
    expect((await first).status).toBe(201);
    const [{ id }] = await stored(c);
    const before = await open(c, id);

    const plan = c.post(LIST, C3);
    const again = c.post(`${LIST}/${id}/plan`, {});
    await refused(again, PLANNING);
    expect((await plan).status).toBe(201);
    expect(await open(c, id)).toEqual(before);
    await ok(c.post(`${LIST}/${id}/plan`, {}));
  });

  it("while the parts are planned again there is no draft of them", async () => {
    const { c } = start();
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    let draft: Promise<Res> | undefined;
    steps.at = () => (draft ??= c.post(`${LIST}/${id}/draft`, {}));
    await ok(c.post(`${LIST}/${id}/plan`, {}));
    await refused(draft!, /is being sent/);
    steps.at = null;
    expect((await c.post(`${LIST}/${id}/draft`, {})).status).toBe(200);
  });

  it("a part that is on its way is not sent a second time", async () => {
    let answer!: () => void;
    let arrived!: () => void;
    const waiting = new Promise<void>((r) => (arrived = r));
    const dir = shopDir();
    setLlm(dir, true);
    let calls = 0;
    const c = client(dir, {
      bmoBackend: {
        id: "held",
        run: (req) => {
          calls++;
          return new Promise((done) => {
            answer = () => done({ text: answering(req) });
            arrived();
          });
        },
      },
    });
    const { id } = await split(c);
    const body = { conversation: id, turn: 1 };
    const { hash } = await ok(c.post("/api/bmo/preview", body));
    const run = c.post("/api/bmo/run", { ...body, hash });
    await waiting;
    await refused(c.post("/api/bmo/run", { ...body, hash }), /This turn is being sent from another tab or window/);
    expect(calls).toBe(1);
    answer();
    expect((await ok(run)).conversation).toMatchObject({ stored: true, turn: 1 });
  });
});

describe("in a hub", () => {
  /** A hub of two shops, `alpha` and `beta`, each scanned. */
  function hub() {
    const dir = tmpDir();
    for (const id of ["alpha", "beta"]) {
      fs.cpSync(shopDir(), path.join(dir, id), { recursive: true });
    }
    setLlm(dir, true); // BMO's settings are the hub's
    writeAll(dir, {
      "hub.json": JSON.stringify({
        version: 1,
        projects: [
          { id: "alpha", path: "alpha" },
          { id: "beta", path: "beta" },
        ],
      }),
    });
    const backend = fakeBackend({ "import-level": answering });
    const base = new Client("", {}, createHubApp(dir, { bmoBackend: backend }).app);
    const on = (project: string) => base.header("X-DP-Project", project);
    return { dir, backend, alpha: on("alpha"), beta: on("beta") };
  }
  const drafts = async (c: Client): Promise<any[]> => (await ok(c.get("/api/state"))).drafts;
  const folders = (dir: string, ...rel: string[]): string[] => (fs.existsSync(path.join(dir, ...rel)) ? fs.readdirSync(path.join(dir, ...rel)) : []);

  it("the parts and the draft are in the project the request names, and no other has them", async () => {
    const { dir, alpha, beta } = hub();
    const { id, turns } = await split(beta);
    for (const t of turns) await send(beta, { conversation: id, turn: t.n });

    expect(await stored(alpha)).toEqual([]);
    for (const r of [
      alpha.get(`${LIST}/${id}`),
      alpha.post(`${LIST}/${id}/plan`, {}),
      alpha.post(`${LIST}/${id}/draft`, {}),
      alpha.post("/api/bmo/preview", { conversation: id, turn: 1, again: true }),
      alpha.delete(`${LIST}/${id}`),
    ]) {
      const res = await r;
      expect([res.status, res.json()]).toEqual([404, GONE]);
    }

    const made: ImportDraftResult = await ok(beta.post(`${LIST}/${id}/draft`, {}));
    expect((await drafts(beta)).map((d) => d.id)).toEqual([made.draftId]);
    expect(await drafts(alpha)).toEqual([]);
    expect(folders(dir, "beta", "architecture", "drafts")).toEqual([made.draftId]);
    expect(folders(dir, "alpha", "architecture", "drafts")).toEqual([]);
    expect(folders(dir, "beta", ".dp", "bmo", "conversations")).not.toEqual([]);
    expect(folders(dir, "alpha", ".dp", "bmo", "conversations")).toEqual([]);
    expect(folders(dir, ".dp", "bmo", "conversations")).toEqual([]);
    expect((await open(beta, id)).draft).toMatchObject({ id: made.draftId });
  });

  it("each project plans its own at the same time", async () => {
    const { alpha, beta } = hub();
    const both = await Promise.all([alpha.post(LIST, C2), beta.post(LIST, C2)]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect((await stored(alpha)).length).toBe(1);
    expect((await stored(beta)).length).toBe(1);
  });
});

describe('with "Use an LLM" off', () => {
  it("nothing is planned, shown or sent, and the answers that are there still make a draft", async () => {
    const { c, dir, backend } = start();
    const { id } = await split(c);
    await send(c, { conversation: id, turn: 1 });
    const waiting = { conversation: id, turn: 2 };
    const { hash } = await ok(c.post("/api/bmo/preview", waiting));
    const before = await open(c, id);
    setLlm(dir, false);

    // One after the other: two requests for one turn at once would be refused for that.
    for (const request of [
      () => c.post(LIST, C2),
      () => c.post(`${LIST}/${id}/plan`, {}),
      () => c.post("/api/bmo/preview", C2),
      () => c.post("/api/bmo/preview", waiting),
      () => c.post("/api/bmo/preview", { conversation: id, turn: 1, again: true }),
      () => c.post("/api/bmo/run", { ...waiting, hash }),
      () => c.post("/api/bmo/handoff", { ...waiting, hash }),
      () => c.post("/api/bmo/handoff/result", { ...waiting, reply: JSON.stringify(importFile("c2", [], [{ source: "orders", target: candidateOf("stock"), description: "Asks" }])) }),
    ])
      await refused(request(), LLM_OFF);
    expect(backend.calls).toHaveLength(1);
    expect(await open(c, id)).toEqual(before);
    expect(await stored(c)).toHaveLength(1);

    const made: ImportDraftResult = await ok(c.post(`${LIST}/${id}/draft`, {}));
    const drawn = await ok(c.at(`draft:${made.draftId}`).get("/api/state"));
    expect(drawn.elements.map((e: any) => e.name)).toContain("Accounts");
    expect(backend.calls).toHaveLength(1);
  });
});
