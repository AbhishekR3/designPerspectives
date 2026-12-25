/** BMO's reviews over the BMO routes: who may ask, drafts and git versions, a read-only server, LLM use off, a hub's notes, the handoff with a pasted answer, a stale preview, and that nothing of an answer is stored in the project. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend, ratingsAnswer, reviewAnswer } from "../../src/assistant/fakeBackend.js";
import { writeSettings } from "../../src/assistant/settings.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { API, CONTAINERS, SYSTEM, because, demo } from "./bmoReviewFixture.js";
import { Client, client, ok, tmpDir, writeTestUsers, ROLE_USERS } from "./helpers.js";
import { people, written, filesIn } from "./reviewFixture.js";

const BODIES = {
  "antipattern-review": { task: "antipattern-review", diagram: CONTAINERS, entries: ["list:loop", "note:entity-trap"] },
  "check-decisions": { task: "check-decisions", element: SYSTEM, decisions: ["0002"] },
  "propose-ratings": { task: "propose-ratings", element: API },
} as const;
const ANSWERS: Record<string, string> = {
  "antipattern-review": reviewAnswer([{ entry: "list:loop", verdict: "present", statements: [because("It loops.", API)] }]),
  "check-decisions": reviewAnswer([{ entry: "0002", verdict: "holds" }]),
  "propose-ratings": ratingsAnswer([{ name: "Scalability", current: 3, needed: 4, statements: [because("It keeps no state.", API)] }]),
};
const TASKS = Object.keys(BODIES) as (keyof typeof BODIES)[];
const withBmo = (dir: string, opts: { readOnly?: boolean } = {}) => client(dir, { bmoBackend: fakeBackend(ANSWERS), ...opts });

/** Every route a review goes through, in the order a person takes them. */
async function all(c: Client, task: keyof typeof BODIES) {
  const body = BODIES[task];
  const pv = await c.post("/api/bmo/preview", body);
  const direct = pv.status === 200 ? await c.post("/api/bmo/run", { ...body, hash: pv.json().hash }) : pv;
  const hv = await c.post("/api/bmo/preview", { ...body, route: "handoff" });
  const write = hv.status === 200 ? await c.post("/api/bmo/handoff", { ...body, hash: hv.json().hash }) : hv;
  const read = await c.post("/api/bmo/handoff/result", { ...body, reply: ANSWERS[task] });
  return { pv, direct, hv, write, read };
}

describe.each(TASKS)("%s", (task) => {
  it("answers on every route, and stores nothing of the answer in the project", async () => {
    const dir = demo();
    const before = filesIn(dir);
    const r = await all(withBmo(dir), task);
    for (const [name, res] of Object.entries(r)) expect(res.status, `${name}: ${res.text}`).toBe(200);
    const added = written(before, filesIn(dir));
    expect(added.filter((f) => !/^\+ (\.dp\/|architecture\/import\/(\.gitignore|handoff\/))/.test(f))).toEqual([]);
    const want = task === "propose-ratings" ? "ratings" : "review";
    expect(r.direct.json()[want].rows.length).toBeGreaterThan(0);
    expect(r.read.json()[want]).toEqual(r.direct.json()[want]);
  });

  it("needs bmo.run", async () => {
    const dir = demo();
    const who = await people(dir, { nobody: ["edit", "checklist", "comment"], asker: ["bmo.run"] });
    const body = BODIES[task];
    for (const [url, extra] of [
      ["/api/bmo/preview", {}],
      ["/api/bmo/run", { hash: "x" }],
      ["/api/bmo/handoff", { hash: "x" }],
      ["/api/bmo/handoff/result", { reply: ANSWERS[task] }],
    ] as const) {
      const r = await who.nobody.post(url, { ...body, ...extra });
      expect(r.status, `${url}: ${r.text}`).toBe(403);
      expect(r.json().detail).toContain("bmo.run");
    }
    // Without a plugged-in backend or settings the direct route is off; BMO's handoff works for someone who may run BMO.
    expect((await who.asker.post("/api/bmo/preview", { ...body, route: "handoff" })).status).toBe(200);
  });

  it("is refused with LLM use off, and on a read-only server only the handoff's files are not written", async () => {
    const dir = demo();
    const ro = await all(withBmo(dir, { readOnly: true }), task);
    expect(ro.direct.status, ro.direct.text).toBe(200);
    expect(ro.write.status).toBe(403);
    expect(fs.existsSync(path.join(dir, "architecture", "import", "handoff"))).toBe(false);

    const off = demo();
    writeSettings(off, { enabled: false });
    const r = await all(withBmo(off), task);
    for (const [name, res] of Object.entries(r)) expect(res.status, `${name}: ${res.text}`).toBe(409);
  });

  it("refuses a hash of a model that changed since, on the run and on the pasted answer", async () => {
    const dir = demo();
    const c = withBmo(dir);
    const body = BODIES[task];
    const pv = await ok(c.post("/api/bmo/preview", body));
    const hv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...body, hash: hv.hash }));
    await ok(c.patch(`/api/elements/${API}`, { description: "Another one." }));
    const run = await c.post("/api/bmo/run", { ...body, hash: pv.hash });
    expect(run.status, run.text).toBe(409);
    expect(run.json().stale).toBe(true);
    const read = await c.post("/api/bmo/handoff/result", { ...body, reply: ANSWERS[task] });
    expect(read.status, read.text).toBe(409);
    expect((await c.post("/api/bmo/handoff", { ...body, hash: hv.hash })).status).toBe(409);
  });

  it("takes a pasted answer with words around it, and says a cut-off one is cut off", async () => {
    const dir = demo();
    const c = withBmo(dir);
    const body = BODIES[task];
    const hv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
    const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: hv.hash }));
    expect(offer.prompt).toContain(task === "propose-ratings" ? '{"ratings"' : '{"results"');
    const wrapped = await c.post("/api/bmo/handoff/result", { ...body, reply: `Here is my answer:\n\n\`\`\`json\n${ANSWERS[task]}\n\`\`\`\nThat is all.` });
    expect(wrapped.status, wrapped.text).toBe(200);
    const cut = await c.post("/api/bmo/handoff/result", { ...body, reply: ANSWERS[task]!.slice(0, 40) });
    expect(cut.status).toBe(422);
    expect(cut.json()).toMatchObject({ problem: "cut-off" });
    expect(cut.json().detail).toContain("Your reply looks cut off");
    const wrong = await c.post("/api/bmo/handoff/result", { ...body, reply: '{"statements": []}' });
    expect(wrong.status).toBe(422);
    expect(wrong.json().errors.length).toBeGreaterThan(0);
    expect(wrong.json().pasteBack).toBeTruthy();
  });
});

describe("the version asked about", () => {
  it("is the draft or the git version the request names", async () => {
    const dir = demo();
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "one");
    const c = withBmo(dir);
    const body = { task: "antipattern-review", element: SYSTEM, entries: ["list:loop"] };
    const { id } = await ok(c.post("/api/drafts", { title: "Ledger" }));
    await ok(c.at(`draft:${id}`).post("/api/elements", { kind: "container", parentId: SYSTEM, name: "ZEBRALEDGER" }));
    await ok(c.patch(`/api/elements/${API}`, { description: "ZEBRAMAIN only on main" }));
    const main = await ok(c.post("/api/bmo/preview", body));
    const draft = await ok(c.at(`draft:${id}`).post("/api/bmo/preview", body));
    const ref = await ok(c.at("ref:HEAD").post("/api/bmo/preview", body));
    expect(main.user).not.toContain("ZEBRALEDGER");
    expect(draft.user).toContain("ZEBRALEDGER");
    expect(ref.user).not.toContain("ZEBRA");
    expect(new Set([main.hash, draft.hash, ref.hash]).size).toBe(3);
    const run = await c.at("ref:HEAD").post("/api/bmo/run", { ...body, hash: ref.hash });
    expect(run.status, run.text).toBe(200);
    const changes = await c.at("ref:HEAD").post("/api/bmo/preview", { task: "antipattern-review", changes: true, entries: ["list:loop"] });
    expect(changes.status).toBe(422);
    expect(changes.json().detail).toContain("Only a draft");
  });
});

describe("in a hub", () => {
  it("a note of the hub can be asked about, and a project's note of the same name takes its place", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir, ROLE_USERS);
    const { app } = createHubApp(dir, { bmoBackend: fakeBackend(ANSWERS) });
    const arch = await new Client("", {}, app).as("architect");
    const on = new Client("", {}, app, { ...arch.headers, "X-DP-Project": "payments" });
    const note = (title: string, signs: string) => ({ slug: "hub-loop", title, kind: "anti-pattern", summary: "s", signs, check: true });
    await ok(arch.post("/api/hub/reference", note("Hub loop", "- HUBSIGN")));
    const state = await ok(on.get("/api/state"));
    const element = state.elements.find((e: { kind: string }) => e.kind === "softwareSystem").id;
    const body = { task: "antipattern-review", element, entries: ["note:hub-loop"] };
    expect((await ok(on.post("/api/bmo/preview", body))).user).toContain("HUBSIGN");
    await ok(on.post("/api/reference", note("Project loop", "- PROJECTSIGN")));
    const mine = await ok(on.post("/api/bmo/preview", body));
    expect(mine.user).toContain("PROJECTSIGN");
    expect(mine.user).not.toContain("HUBSIGN");
  });
});
