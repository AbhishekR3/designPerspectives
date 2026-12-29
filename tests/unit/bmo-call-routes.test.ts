/** "Send this call to BMO" over the HTTP API (Wave 29): where a secret of a call never shows, its pieces on the hand-off route, two people on one folder, rights that go meanwhile, where it is refused, and what a command run leaves behind. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BmoError } from "../../src/assistant/backend.js";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { cutCall, observedCall, shownOf, STALE_PIECES, CALL_MAIN_ONLY, type CallSeen } from "../../src/assistant/observedCall.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { maskMessage } from "../../src/core/testing.js";
import { READ_ONLY_SERVER } from "../../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import type { ProjectPermission } from "../../src/shared/permissions.js";
import { MASK } from "../../src/shared/secretFields.js";
import { agentAnswers, ANSWER, CALL, callPlace, filesIn, OTHER, OTHER_ANSWER, PAY, textIn, writtenBy, type Sent } from "./observedCallFixture.js";
import { Client, ok, tmpDir, type Res } from "./helpers.js";

/** Nothing but the name of its field says that this is a secret. */
const NAMED = "Zq7hunter2Zq7";
/** This one shows it by its shape, in a field with an ordinary name. */
const SHAPED = "sk_live_" + "4242abcdefABCDEF4242abcd";
/** What an ordinary field holds is not hidden: in a form a "+" stands for the space. */
const ORDINARY = /Jo[ +]Example/;
const JSON_TYPE = { "Content-Type": "application/json" };
const HANDED = ["call.json", "handoff.json", "prompt.md", "schema.json"];

const DIRECT = { enabled: true, backend: "direct", provider: "ollama", model: "m" };

describe("a secret of a call", () => {
  const places: [string, Sent][] = [
    [
      "in a JSON body, also deep in it, in the query and in headers",
      {
        query: `?api_key=${NAMED}&note=${SHAPED}`,
        headers: { ...JSON_TYPE, Authorization: `Bearer ${NAMED}`, "X-Client-Key": NAMED, "X-Came-From": `https://shop.example/?from=a&token=${NAMED}` },
        body: JSON.stringify({ customer: "Jo Example", password: NAMED, parts: [{ auth: { apiKey: NAMED, tokens: [NAMED] } }, { name: "db_password", value: NAMED }], note: SHAPED }),
      },
    ],
    ["in a form", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `customer=Jo+Example&password=${NAMED}&note=${SHAPED}` }],
    ["in a plain text", { headers: { "Content-Type": "text/plain" }, body: `Jo Example\npassword: ${NAMED}\nnote ${SHAPED}\nuser=a&token=${NAMED}` }],
    ["in XML", { headers: { "Content-Type": "application/xml" }, body: `<login><name>Jo Example</name><password>${NAMED}</password><note>${SHAPED}</note></login>` }],
    ["in JSON that cannot be read", { path: "/events", headers: JSON_TYPE, body: `{"customer": "Jo Example", "password": "${NAMED}", "note": "${SHAPED}"` }],
  ];

  it.each(places)("%s, shows in no preview, no file, no record of a run and no error", async (_where, first) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // The second run fails, and the provider repeats of the prompt what is no secret but real data all the same.
    const backend = fakeBackend({
      explain: (req) => {
        if (backend.calls.length > 1) throw new BmoError("backend", `The provider said: ${ORDINARY.exec(req.user)![0]}. ${req.user}`);
        return ANSWER;
      },
    });
    const { c, folder, target, runs } = await callPlace({ first, bmo: { enabled: true, keepPrompts: true }, app: { bmoBackend: backend } });
    const got = target.received[0]!;
    for (const secret of [NAMED, SHAPED]) expect(JSON.stringify(got)).toContain(secret);

    const said: Res[] = [];
    const ask = async (url: string, body: Record<string, unknown>, status: number): Promise<any> => {
      const r = await c.post(url, body);
      expect(r.status, `${url}: ${r.text.slice(0, 400)}`).toBe(status);
      said.push(r);
      return r.json();
    };
    const p = await ask("/api/bmo/preview", CALL, 200);
    expect(p.user).toMatch(ORDINARY);
    await ask("/api/bmo/preview", { ...CALL, callPart: "no-bodies", sendAsIs: "all" }, 200);
    await ask("/api/bmo/run", { ...CALL, hash: p.hash }, 200);
    await ask("/api/bmo/run", { ...CALL, hash: p.hash }, 502);
    await ask("/api/bmo/run", { ...CALL, hash: "0".repeat(40) }, 409);
    const { hash } = await ask("/api/bmo/preview", { ...CALL, route: "handoff" }, 200);
    await ask("/api/bmo/handoff", { ...CALL, hash }, 200);
    expect(filesIn(folder)).toEqual(HANDED);
    const written = textIn(folder);
    fs.writeFileSync(path.join(folder, "result.json"), '{"statements": 3}');
    await ask("/api/bmo/handoff/result", CALL, 422);

    const kept = runs();
    expect(kept.match(/"call": ?"c1"/g)).toHaveLength(3);
    for (const [where, text] of Object.entries({
      answers: said.map((r) => r.text).join("\n"),
      sent: backend.calls.map((r) => r.system + r.user).join("\n"),
      written,
      kept,
      log: errors.mock.calls.flat().join("\n"),
    })) {
      expect(text, where).not.toContain(NAMED);
      expect(text, where).not.toContain(SHAPED);
    }
    // Nor does the record have what an ordinary field held, which the provider's error repeated.
    expect(kept).not.toMatch(ORDINARY);
  });
});

describe("where a call is cut", () => {
  const seen = (body: string, type = "application/json"): CallSeen => {
    const request = maskMessage({ method: "POST", path: "/api/payments", headers: [["Content-Type", type]], body: Buffer.from(body) });
    return { id: "c1", relationshipId: PAY, request, response: null };
  };
  const inPieces = (call: CallSeen, room: number): string[][] => {
    const o = observedCall(call);
    const pieces = cutCall(o, room)!;
    return pieces.map((_, i) => shownOf(o, { n: i + 1, of: pieces.length }, pieces).request!.lines);
  };

  it("no piece has a part of a secret, wherever in a long line it stands", () => {
    const ROOM = 1_000;
    const LINE = 3_000;
    const at = (from: number): CallSeen => seen(JSON.stringify({ note: `${"word ".repeat(LINE / 5).slice(0, from)} ${SHAPED} ${"word ".repeat(LINE / 5)}` }));
    // The first cut falls somewhere behind the 900th character: the secret goes over it, and over the places before and behind it.
    let cutThrough = 0;
    for (let from = 880; from <= 1_010; from += 5) {
      const call = at(from);
      const pieces = inPieces(call, ROOM);
      expect(pieces.length).toBeGreaterThan(3);
      for (const lines of pieces) for (let i = 0; i + 8 <= SHAPED.length; i++) expect(lines.join("\n"), `at ${from}`).not.toContain(SHAPED.slice(i, i + 8));
      // Where the same cuts would fall if nothing were hidden before.
      const line = call.request.body!.split("\n")[1]!;
      const end = ROOM - "5: \n".length;
      if (line.indexOf(SHAPED) < end && line.indexOf(SHAPED) + SHAPED.length > end) cutThrough++;
    }
    expect(cutThrough).toBeGreaterThan(2);
  });

  it("nor of one in a long header, which no body rule looks at", () => {
    const ROOM = 1_000;
    let cutThrough = 0;
    for (let from = 860; from <= 1_000; from += 5) {
      const value = `${"word ".repeat(300).slice(0, from)} ${SHAPED} ${"word ".repeat(300)}`;
      const request = maskMessage({ method: "GET", path: "/api/payments", headers: [["X-Note", value]], body: Buffer.alloc(0) });
      expect(request.headers[0]![1], "the field name hides nothing here").toContain(SHAPED);
      const pieces = inPieces({ id: "c1", relationshipId: PAY, request, response: null }, ROOM);
      expect(pieces.length).toBeGreaterThan(2);
      for (const lines of pieces) for (let i = 0; i + 8 <= SHAPED.length; i++) expect(lines.join("\n"), `at ${from}`).not.toContain(SHAPED.slice(i, i + 8));
      const start = "X-Note: ".length + from + 1;
      const end = ROOM - "2: \n".length;
      if (start < end && start + SHAPED.length > end) cutThrough++;
    }
    expect(cutThrough).toBeGreaterThan(2);
  });

  it("no piece has a line of a key that goes over the cut", () => {
    const row = (i: number): string => `${"MIIEvQIBADANBgkqhkiG9w0".slice(0, 20)}${String(i).padStart(4, "0")}`;
    const rows = Array.from({ length: 40 }, (_, i) => row(i));
    const text = [...Array.from({ length: 30 }, (_, i) => `line ${i} of the text`), "-----BEGIN " + "PRIVATE KEY-----", ...rows, "-----END " + "PRIVATE KEY-----", "the end of it"].join("\n");
    const pieces = inPieces(seen(text, "text/plain"), 1_000);
    const holds = pieces.map((lines) => lines.filter((l) => l === MASK).length);
    expect(holds.filter((n) => n > 0).length, "the key goes over a cut").toBeGreaterThan(1);
    expect(pieces.flat().at(-1)).toBe("the end of it");
    for (const lines of pieces) for (const r of rows) expect(lines.join("\n")).not.toContain(r);
  });
});

describe("a call in pieces on the hand-off route", () => {
  const long: Sent = { headers: JSON_TYPE, body: JSON.stringify(Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`field${i}`, `value number ${i} of this call`]))) };

  it("each is written, read back and cleared by itself, one is not read back as another, and nothing is stored", async () => {
    const { c, dir, folder, runs } = await callPlace({ first: long, bmo: { enabled: true, contextWindows: { handoff: 12_000 } } });
    const whole = await ok(c.post("/api/bmo/preview", { ...CALL, route: "handoff" }));
    expect(whole.tooLarge).toContain("one piece at a time");
    const of = whole.call.pieces as number;
    expect(of).toBeGreaterThan(1);
    // Too large as a whole, so that is not written.
    expect((await c.post("/api/bmo/handoff", { ...CALL, hash: whole.hash })).status).toBe(413);
    expect(filesIn(folder)).toEqual([]);

    const piece = (n: number) => ({ ...CALL, callPart: { n, of } });
    for (let n = 1; n <= of; n++) {
      const p = await writtenBy(c, piece(n));
      expect(filesIn(folder)).toEqual(HANDED);
      const prompt = fs.readFileSync(path.join(folder, "prompt.md"), "utf-8");
      expect(prompt).toContain(`This is piece ${n} of ${of} of one observed call.`);
      expect(prompt).toContain(p.user.trimEnd());
      const cite = { kind: "call" as const, ref: prompt.includes("\n### request: ") ? "request" : "reply" };
      agentAnswers(folder, JSON.stringify({ statements: [{ text: `Piece ${n} was read.`, cites: [cite] }], unknowns: [] }));

      const held = textIn(folder);
      const other = await c.post("/api/bmo/handoff/result", piece(n === 1 ? 2 : 1));
      expect([other.status, other.json().stale], other.text).toEqual([409, true]);
      const all = await c.post("/api/bmo/handoff/result", CALL);
      expect(all.status, all.text).toBe(409);
      expect(textIn(folder)).toBe(held);

      const r = await ok(c.post("/api/bmo/handoff/result", piece(n)));
      expect(r.answer.shown.map((s: { text: string }) => s.text)).toEqual([`Piece ${n} was read.`]);
      expect(r.conversation).toBeUndefined();
      expect(filesIn(folder)).toEqual([]);
    }
    expect(fs.existsSync(path.join(dir, ".dp", "bmo", "conversations"))).toBe(false);
    expect(runs()).not.toContain("value number");
  });

  it("a piece of a cut that is another one by now is not made any more, and its answer waits until the cut is that one again", async () => {
    const { c, folder } = await callPlace({ first: long, bmo: { enabled: true, contextWindows: { handoff: 12_000 } } });
    const { pieces: of } = (await ok(c.post("/api/bmo/preview", { ...CALL, route: "handoff" }))).call as { pieces: number };
    const second = { ...CALL, callPart: { n: 2, of } };
    await writtenBy(c, second);
    agentAnswers(folder, JSON.stringify({ statements: [{ text: "Read.", cites: [{ kind: "call", ref: "request" }] }], unknowns: [] }));
    const held = textIn(folder);
    const windowOf = (tokens: number) => ok(c.put("/api/bmo/settings", { enabled: true, contextWindows: { handoff: tokens } }));
    await windowOf(9_000);
    for (const [url, body] of [
      ["preview", { ...second, route: "handoff" }],
      ["handoff", { ...second, hash: "x" }],
    ] as const) {
      const r = await c.post(`/api/bmo/${url}`, body);
      expect([r.status, r.json()], url).toEqual([409, { detail: STALE_PIECES, stale: true }]);
    }
    expect((await c.post("/api/bmo/handoff/result", second)).status).toBe(409);
    expect(textIn(folder)).toBe(held);
    await windowOf(12_000);
    expect((await ok(c.post("/api/bmo/handoff/result", second))).answer.counts).toMatchObject({ cited: 1 });
    expect(filesIn(folder)).toEqual([]);
  });
});

/** Two people with what a call takes and nothing else, and one who manages the roles. */
const TESTER: ProjectPermission[] = ["open", "bmo.run", "testing"];
const PEOPLE = [
  { name: "ann", role: "architect" },
  { name: "tom", role: "tester" },
  { name: "bea", role: "tester" },
];
/** The role of tom and bea from now on. */
const may = (dir: string, permissions: ProjectPermission[], cannotSee: string[] = []): void => {
  saveRoles(dir, [...presetRoles(), { id: "tester", name: "Tester", permissions, defaultLens: "architect", cannotSee }], null);
};

async function people(o: Parameters<typeof callPlace>[0] = {}) {
  const place = await callPlace({ users: PEOPLE, ...o });
  may(place.dir, TESTER);
  return { ...place, tom: await place.c.as("tom"), bea: await place.c.as("bea") };
}

describe("two people", () => {
  it("one cannot read back what the other wrote, not from the folder and not with the reply in hand", async () => {
    const { tom, bea, folder } = await people();
    await writtenBy(tom);
    agentAnswers(folder);
    const held = textIn(folder);
    for (const more of [{}, { reply: fs.readFileSync(path.join(folder, "result.json"), "utf-8") }, { reply: ANSWER }]) {
      const r = await bea.post("/api/bmo/handoff/result", { ...CALL, ...more });
      expect([r.status, r.json().stale], r.text).toEqual([409, true]);
      expect(r.text).not.toContain("The reply was a success.");
    }
    expect(textIn(folder)).toBe(held);
    expect((await ok(tom.post("/api/bmo/handoff/result", CALL))).answer.counts).toMatchObject({ cited: 1 });
    expect(filesIn(folder)).toEqual([]);
  });

  it("an answer that waits for one is not written over by the other, until they say so; without a name it is not taken", async () => {
    const { tom, bea, folder } = await people();
    await writtenBy(tom);
    agentAnswers(folder);
    const held = textIn(folder);
    const { hash } = await ok(bea.post("/api/bmo/preview", { ...CALL, route: "handoff" }));
    for (const more of [{}, { keep: true }]) {
      const kept = await bea.post("/api/bmo/handoff", { ...CALL, hash, ...more });
      expect([kept.status, kept.json().unread, kept.json().same], kept.text).toEqual([409, true, undefined]);
    }
    expect(textIn(folder)).toBe(held);

    await ok(bea.post("/api/bmo/handoff", { ...CALL, hash, replace: true }));
    expect(filesIn(folder)).toEqual(HANDED);
    expect((await tom.post("/api/bmo/handoff/result", CALL)).status).toBe(409);
    // tom's agent comes late: its answer has no tag, or that of tom's prompt.
    fs.writeFileSync(path.join(folder, "result.json"), ANSWER);
    const r = await bea.post("/api/bmo/handoff/result", CALL);
    expect([r.status, r.json().detail], r.text).toEqual([409, expect.stringContaining("does not say which prompt it is for")]);
  });
});

describe("rights that go meanwhile", () => {
  const without = (gone: ProjectPermission): ProjectPermission[] => TESTER.filter((p) => p !== gone);

  it.each(["testing", "bmo.run"] as const)("without %s since the preview nothing is sent, written or read back", async (gone) => {
    const backend = fakeBackend({ explain: ANSWER });
    const { tom, dir, folder } = await people({ app: { bmoBackend: backend } });
    const direct = await ok(tom.post("/api/bmo/preview", CALL));
    const handed = await writtenBy(tom);
    agentAnswers(folder);
    const held = textIn(folder);
    may(dir, without(gone));
    for (const [url, more] of [
      ["preview", {}],
      ["run", { hash: direct.hash }],
      ["handoff", { hash: handed.hash }],
      ["handoff/result", {}],
      ["handoff/result", { reply: ANSWER }],
    ] as const) {
      const r = await tom.post(`/api/bmo/${url}`, { ...CALL, ...more });
      expect([r.status, r.json().detail], url).toEqual([403, expect.stringContaining(gone)]);
    }
    expect(backend.calls).toEqual([]);
    expect(textIn(folder)).toBe(held);
    // Given back, it goes on where it was.
    may(dir, TESTER);
    await ok(tom.post("/api/bmo/run", { ...CALL, hash: direct.hash }));
    await ok(tom.post("/api/bmo/handoff/result", CALL));
  });

  it("also while dp waits for the model server's word on its window", async () => {
    const lose: { now?: () => void } = {};
    const asked: string[] = [];
    const fetch = (url: string) => {
      asked.push(url);
      lose.now?.();
      return Promise.resolve(new Response(JSON.stringify({ message: { content: ANSWER }, done: true, model_info: { "x.context_length": 100_000 } }), { status: 200 }));
    };
    const { tom, dir } = await people({ bmo: DIRECT, app: { fetch } });
    const { hash } = await ok(tom.post("/api/bmo/preview", CALL));
    expect(asked.length).toBeGreaterThan(0);
    asked.length = 0;
    lose.now = () => may(dir, without("testing"));
    const r = await tom.post("/api/bmo/run", { ...CALL, hash });
    expect([r.status, r.json().detail], r.text).toEqual([403, expect.stringContaining("testing")]);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((u) => u.endsWith("/api/chat"))).toEqual([]);
  });
});

/** Every route that takes a call, each with what it needs besides. */
const ROUTES: [string, Record<string, unknown>][] = [
  ["preview", {}],
  ["preview", { route: "handoff" }],
  ["run", { hash: "x" }],
  ["handoff", { hash: "x" }],
  ["handoff/result", {}],
];

describe("where a call is not sent", () => {
  /** Every route refuses with this status, and the detail says why. */
  async function refused(c: Client, status: number, why: string): Promise<void> {
    for (const [url, more] of ROUTES) {
      const r = await c.post(`/api/bmo/${url}`, { ...CALL, ...more });
      expect([r.status, r.json().detail], `${url} ${JSON.stringify(more)}`).toEqual([status, why]);
    }
  }

  it("the shared catalog of a hub, which has no running system", async () => {
    const dir = path.join(tmpDir(), "hub");
    copyDemoHub(dir);
    const { app, hub } = createHubApp(dir, { bmoBackend: fakeBackend({ explain: ANSWER }) });
    const c = new Client("", {}, app, { "X-DP-Project": "catalog" });
    const { projects } = await ok(c.get("/api/hub"));
    expect(projects.length).toBeGreaterThan(0);
    await refused(c, 409, "The shared catalog has no running system to test. Open a project.");
    // In a project of the same hub it is only that there is no such call.
    expect((await c.header("X-DP-Project", projects[0].id).post("/api/bmo/preview", CALL)).status).toBe(404);
    await hub.close();
  });

  it("a person whose role cannot see everything, whatever else it says they may do", async () => {
    const { tom, dir } = await people({ app: { bmoBackend: fakeBackend({ explain: ANSWER }) } });
    await ok(tom.post("/api/bmo/preview", CALL));
    may(dir, TESTER, ["Audience: Internal"]);
    for (const [url, more] of ROUTES) expect((await tom.post(`/api/bmo/${url}`, { ...CALL, ...more })).status, url).toBe(403);
    expect((await tom.get("/api/testing/calls/c1")).status).toBe(403);
  });

  it("with a draft shown, or main compared with one", async () => {
    const { c } = await callPlace({ app: { bmoBackend: fakeBackend({ explain: ANSWER }) } });
    const { id } = await ok(c.post("/api/drafts", { title: "Later" }));
    await refused(c.at(`draft:${id}`), 409, CALL_MAIN_ONLY);
    await refused(c.at("main", "main"), 409, CALL_MAIN_ONLY);
    await ok(c.post("/api/bmo/preview", CALL));
  });

  it("a server that changes nothing: the run log is closed there too, so not even a direct run", async () => {
    const backend = fakeBackend({ explain: ANSWER });
    const { c } = await callPlace({ app: { readOnly: true, bmoBackend: backend } });
    await refused(c, 403, READ_ONLY_SERVER);
    expect((await c.get("/api/testing/calls/c1")).status).toBe(403);
    // Any other question is still answered there.
    const { hash } = await ok(c.post("/api/bmo/preview", OTHER));
    await c.post("/api/bmo/run", { ...OTHER, hash });
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0]!.user).not.toContain("Jo Example");
  });

  it("a browser on another computer", async () => {
    const { c } = await callPlace({ app: { allowedHosts: null, bmoBackend: fakeBackend({ explain: ANSWER }) } });
    await refused(c.header("Host", "dp.example.com"), 403, "A call is sent to BMO only from a browser on the machine that runs dp serve.");
  });
});

describe("the command backend", () => {
  const program = (js: string) => ({ enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } });
  const answers = (answer = ANSWER): string => `require("fs").writeFileSync("result.json", ${JSON.stringify(answer)});`;
  /** Writes down what lies in the folder, then goes on when the test says so. */
  function waiter(then = answers()) {
    const at = tmpDir();
    const [began, go] = [path.join(at, "began"), path.join(at, "go")];
    const js = `const fs=require("fs");fs.writeFileSync(${JSON.stringify(began + ".part")},fs.readdirSync(".").sort().join());fs.renameSync(${JSON.stringify(began + ".part")},${JSON.stringify(began)});const t=setInterval(()=>{if(!fs.existsSync(${JSON.stringify(go)}))return;clearInterval(t);${then}},20);`;
    return {
      js,
      /** What the program found in the folder. */
      began: async (): Promise<string[]> => (await vi.waitUntil(() => fs.existsSync(began), { timeout: 10_000 }), fs.readFileSync(began, "utf-8").split(",")),
      go: () => fs.writeFileSync(go, ""),
    };
  }

  it("leaves nothing in the folder when it takes too long", async () => {
    const w = waiter();
    const { c, folder, runs } = await callPlace({ bmo: program(w.js), app: { bmoCommand: { timeoutMs: 1_500 } } });
    const { hash } = await ok(c.post("/api/bmo/preview", CALL));
    const run = c.post("/api/bmo/run", { ...CALL, hash });
    expect(await w.began()).toEqual(["handoff.json", "prompt.md", "schema.json"]);
    const r = await run;
    expect([r.status, r.json().detail]).toEqual([502, "The command did not answer within 1.5 s."]);
    expect(filesIn(folder)).toEqual([]);
    expect(runs()).not.toContain("Jo Example");
  });

  it("leaves nothing in the folder when the person cancels", async () => {
    const w = waiter();
    const { c, folder } = await callPlace({ bmo: program(w.js) });
    const { hash } = await ok(c.post("/api/bmo/preview", CALL));
    const stop = new AbortController();
    const run = c.app.request("/api/bmo/run", { method: "POST", headers: JSON_TYPE, body: JSON.stringify({ ...CALL, hash }), signal: stop.signal });
    expect(await w.began()).toContain("prompt.md");
    stop.abort();
    expect((await run).status).toBe(502);
    expect(filesIn(folder)).toEqual([]);
  });

  it("keeps its files while it runs, also when the run log is cleared, and takes them away itself", async () => {
    const w = waiter();
    const { c, folder, testing } = await callPlace({ bmo: program(w.js) });
    const { hash } = await ok(c.post("/api/bmo/preview", CALL));
    const run = c.post("/api/bmo/run", { ...CALL, hash });
    const there = await w.began();
    await ok(c.delete("/api/testing/calls"));
    expect(testing.state().calls).toEqual([]);
    expect(filesIn(folder)).toEqual(there);
    // Nothing else is written there meanwhile.
    const other = await ok(c.post("/api/bmo/preview", { ...OTHER, route: "handoff" }));
    expect((await c.post("/api/bmo/handoff", { ...OTHER, hash: other.hash })).status).toBe(409);
    w.go();
    expect((await ok(run)).answer.counts).toMatchObject({ cited: 1 });
    expect(filesIn(folder)).toEqual([]);
  });

  it("does to the prompt of another task that waits there what every run of the command does, and nothing to the Import page's", async () => {
    const js = `const p=require("fs").readFileSync("prompt.md","utf-8");require("fs").writeFileSync("result.json",p.includes("explain-call@")?${JSON.stringify(ANSWER)}:${JSON.stringify(OTHER_ANSWER)});`;
    const { c, folder } = await callPlace({ bmo: program(js) });
    const importPage = path.join(path.dirname(folder), "prompt.md");
    const waiting = { ...OTHER, element: "api-application" };
    const left: Record<string, { files: string[]; waiting: boolean }> = {};
    for (const [name, body] of Object.entries({ call: CALL, other: OTHER })) {
      await writtenBy(c, waiting);
      agentAnswers(folder, OTHER_ANSWER);
      fs.writeFileSync(importPage, "The prompt of an import.");
      const { hash } = await ok(c.post("/api/bmo/preview", body));
      await ok(c.post("/api/bmo/run", { ...body, hash }));
      left[name] = { files: filesIn(folder), waiting: textIn(folder).includes("Element: api-application") };
      expect(fs.readFileSync(importPage, "utf-8")).toBe("The prompt of an import.");
      fs.rmSync(folder, { recursive: true, force: true });
    }
    // The command takes the folder without asking, so what waited is gone in both. Only the files of the call go after the run.
    expect(left).toEqual({ call: { files: [], waiting: false }, other: { files: ["handoff.json", "prompt.md", "result.json", "schema.json"], waiting: false } });
  });
});

describe("clearing the run log while the prompt of a call waits", () => {
  it("asks about an answer that is still being written, which can be read first", async () => {
    const { c, folder } = await callPlace();
    await writtenBy(c);
    const result = path.join(folder, "result.json");
    fs.writeFileSync(result, ANSWER.slice(0, 40));
    const r = await c.delete("/api/testing/calls");
    expect([r.status, r.json()]).toEqual([409, { detail: expect.stringContaining("nobody has read it"), unread: true }]);
    agentAnswers(folder);
    expect((await c.delete("/api/testing/calls?discard=0")).status).toBe(409);
    await ok(c.post("/api/bmo/handoff/result", CALL));
    await ok(c.delete("/api/testing/calls"));
  });

  it("does not ask about one that dp read and could not use", async () => {
    const { c, folder, testing } = await callPlace();
    await writtenBy(c);
    fs.writeFileSync(path.join(folder, "result.json"), "{}");
    expect((await c.post("/api/bmo/handoff/result", CALL)).status).toBe(422);
    await ok(c.delete("/api/testing/calls"));
    expect([filesIn(folder), testing.state().calls]).toEqual([[], []]);
  });

  it("needs the permission testing, also to discard: nothing goes without it", async () => {
    const { tom, dir, folder, testing } = await people();
    await writtenBy(tom);
    agentAnswers(folder);
    may(dir, ["open", "bmo.run"]);
    for (const url of ["/api/testing/calls", "/api/testing/calls?discard=1"]) expect((await tom.delete(url)).status, url).toBe(403);
    expect(filesIn(folder)).toEqual([...HANDED, "result.json"].sort());
    expect(testing.state().calls).toHaveLength(1);
  });

  it("the prompt of another task takes the place of a call's with nothing of the call left", async () => {
    const { c, folder } = await callPlace();
    await writtenBy(c);
    expect(textIn(folder)).toContain("Jo Example");
    await writtenBy(c, OTHER);
    expect(filesIn(folder)).toEqual(["handoff.json", "prompt.md", "schema.json"]);
    expect(textIn(folder)).not.toContain("Jo Example");
  });
});
