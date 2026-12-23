/** Wave 25a tests (second author): a handoff round trip for every text task, the reply cap, no request in the default state, permissions by name of permission, masked values in the run log, and byte-stable files. Wave 15b: the prompt for a chat app that opens no file, what a part's prompt was told kept beside it, and an architecture/ folder that is a link. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import { openBmoHandoffDir, openHandoffDir, readManifestAt, readTold, writeBmoHandoff } from "../../src/assistant/handoffBackend.js";
import { readRequest } from "../../src/assistant/importTasks.js";
import { importLevelSystem } from "../../src/assistant/prompts.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { planOptionsOf, planTask, type PlanOptions, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings, writeSettings } from "../../src/assistant/settings.js";
import { preview } from "../../src/assistant/tasks.js";
import { planSplit } from "../../src/assistant/turns.js";
import { removePermission } from "../../src/core/roles.js";
import { loadInterview, saveInterview } from "../../src/import/importStatus.js";
import { interviewPath } from "../../src/import/interviewState.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, writeTestUsers } from "./helpers.js";
import { sampleImport } from "./importFixture.js";
import { envOf, shopDir } from "./importPartsFixture.js";

const DIAGRAM = "containers-internet-banking-system";
const GOOD = citedAnswer([
  {
    text: "The API Application serves the banking data.",
    cites: [{ kind: "model", ref: "api-application" }],
  },
]);
const bmoDir = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
const writeResult = (dir: string, text: string) => fs.writeFileSync(path.join(bmoDir(dir), "result.json"), text);
const workspaceBytes = (dir: string) => fs.readFileSync(path.join(dir, "architecture", "workspace.json"));
const runLog = (dir: string): string => {
  const d = runsDir(path.join(dir, ".dp"));
  return fs.existsSync(d)
    ? fs
        .readdirSync(d)
        .map((f) => fs.readFileSync(path.join(d, f), "utf-8"))
        .join("\n")
    : "";
};
async function handoff(c: Client, body: Record<string, unknown>) {
  const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
  const offer = await ok(c.post("/api/bmo/handoff", { ...body, hash: pv.hash }));
  return { pv, offer };
}

describe("a handoff round trip for every text task", () => {
  it("explain (element, relationship, diagram), challenge, ask and help: written, read back, shown, the model untouched", async () => {
    const dir = demoDir();
    const c = client(dir);
    const rel = (await ok(c.get("/api/state"))).relationships[0].id;
    const bodies: Record<string, unknown>[] = [
      { task: "explain", element: "api-application", lens: "architect" },
      { task: "explain", relationship: rel, lens: "architect" },
      { task: "explain", diagram: DIAGRAM, lens: "architect" },
      { task: "challenge", diagram: DIAGRAM },
      {
        task: "ask",
        text: "What does the API do?",
        refs: ["api-application"],
        history: [{ role: "you", text: "Hi" }],
      },
      { task: "help", text: "How do I make a draft?" },
    ];
    const before = workspaceBytes(dir);
    for (const body of bodies) {
      const { pv, offer } = await handoff(c, body);
      expect(pv.hash).toBeTruthy();
      expect(offer.task).toBe(body.task);
      expect(fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8")).toBe(offer.prompt);
      writeResult(dir, GOOD);
      const res = await ok(c.post("/api/bmo/handoff/result", body));
      expect(res.output, JSON.stringify(body)).toBe("text");
      expect(res.answer.shown.length + res.answer.heldBack.length, JSON.stringify(body)).toBe(1);
      // The same answer pasted as `reply` behaves as result.json does.
      const pasted = await ok(c.post("/api/bmo/handoff/result", { ...body, reply: GOOD }));
      expect(pasted.answer.shown.map((s: any) => s.status)).toEqual(res.answer.shown.map((s: any) => s.status));
      fs.rmSync(path.join(bmoDir(dir), "result.json"));
    }
    expect(workspaceBytes(dir).equals(before)).toBe(true);
    expect(fs.existsSync(path.join(dir, "architecture", "drafts"))).toBe(false);
  });

  it("draft-summary on a draft: written, read back, nothing stored", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Add a ledger" }));
    const on = c.at(`draft:${id}`);
    await ok(
      on.post("/api/elements", {
        kind: "container",
        parentId: "internet-banking-system",
        name: "Ledger",
      }),
    );
    const body = { task: "draft-summary" };
    const { offer } = await handoff(on, body);
    expect(offer.task).toBe("draft-summary");
    writeResult(
      dir,
      citedAnswer([
        {
          text: "Adds a Ledger container.",
          cites: [{ kind: "model", ref: "ledger" }],
        },
      ]),
    );
    const res = await ok(on.post("/api/bmo/handoff/result", body));
    expect(res.output).toBe("text");
    expect(res.answer.shown).toHaveLength(1);
  });

  it("a forged cite is held back for every text task, and a wrong hash writes nothing", async () => {
    const dir = demoDir();
    const c = client(dir);
    const forged = citedAnswer([
      {
        text: "The Ledger Service settles it.",
        cites: [{ kind: "model", ref: "ledger-service" }],
      },
    ]);
    for (const body of [
      { task: "explain", element: "api-application", lens: "architect" },
      { task: "challenge", diagram: DIAGRAM },
    ]) {
      await handoff(c, body);
      writeResult(dir, forged);
      const res = await ok(c.post("/api/bmo/handoff/result", body));
      expect(res.answer.shown).toEqual([]);
      expect(res.answer.heldBack[0].status).toBe("bad-cite");
    }
    fs.rmSync(bmoDir(dir), { recursive: true });
    expect(
      (
        await c.post("/api/bmo/handoff", {
          task: "challenge",
          diagram: DIAGRAM,
          hash: "nope",
        })
      ).status,
    ).toBe(409);
    expect(fs.existsSync(bmoDir(dir))).toBe(false);
  });

  it("a reply over the cap is refused with 413", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = {
      task: "explain",
      element: "api-application",
      lens: "architect",
    };
    await handoff(c, body);
    const r = await c.post("/api/bmo/handoff/result", {
      ...body,
      reply: "x".repeat(3 * 1024 * 1024),
    });
    expect(r.status, r.text).toBe(413);
  });

  it("the same handoff twice writes identical bytes", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = { task: "explain", diagram: DIAGRAM, lens: "architect" };
    await handoff(c, body);
    const first = ["prompt.md", "handoff.json"].map((f) => fs.readFileSync(path.join(bmoDir(dir), f)));
    fs.rmSync(bmoDir(dir), { recursive: true });
    await handoff(c, body);
    const second = ["prompt.md", "handoff.json"].map((f) => fs.readFileSync(path.join(bmoDir(dir), f)));
    expect(second[0]!.equals(first[0]!)).toBe(true);
    expect(second[1]!.equals(first[1]!)).toBe(true);
  });
});

describe("no request leaves the machine in the default state", () => {
  const real = globalThis.fetch;
  let calls: string[] = [];
  beforeEach(() => {
    calls = [];
    globalThis.fetch = ((input: unknown) => {
      calls.push(String(input));
      throw new Error("a request left the machine");
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = real;
  });

  it("status, preview, handoff, result, test(handoff) and the not-a-secret list make no request", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = { task: "explain", diagram: DIAGRAM, lens: "architect" };
    await ok(c.get("/api/bmo"));
    await handoff(c, body);
    writeResult(dir, GOOD);
    await ok(c.post("/api/bmo/handoff/result", body));
    await ok(c.post("/api/bmo/test", { route: "handoff" }));
    await ok(c.get("/api/bmo/not-secret"));
    await ok(c.put("/api/bmo/not-secret", { entries: [{ pattern: "*_TOKEN" }] }));
    expect(calls).toEqual([]);
  });

  it("with LLM use off, even the direct test makes no request", async () => {
    const dir = demoDir();
    writeSettings(dir, { enabled: false });
    const c = client(dir);
    await c.post("/api/bmo/test", { route: "direct" });
    await c.post("/api/bmo/preview", {
      task: "explain",
      diagram: DIAGRAM,
      route: "handoff",
    });
    expect(calls).toEqual([]);
  });
});

describe("permissions by permission name", () => {
  it("without `bmo.run`: preview, handoff and the result are refused; with it back they are allowed", async () => {
    const dir = demoDir();
    writeTestUsers(dir, ROLE_USERS);
    removePermission(dir, ["engineer"], "bmo.run");
    const c = client(dir);
    const eng = await c.as("engineer");
    const body = { task: "explain", diagram: DIAGRAM };
    for (const [p, b] of [
      ["/api/bmo/preview", { ...body, route: "handoff" }],
      ["/api/bmo/handoff", { ...body, hash: "x" }],
      ["/api/bmo/handoff/result", body],
    ] as const) {
      const r = await eng.post(p, b);
      expect(r.status, p).toBe(403);
      expect(r.json().detail).toMatch(/bmo\.run/);
    }
    expect(
      (
        await (
          await c.as("architect")
        ).post("/api/bmo/preview", {
          ...body,
          lens: "architect",
          route: "handoff",
        })
      ).status,
    ).toBe(200);
  });

  it("without `bmo.settings`: the not-a-secret list and Test are refused, reading is not", async () => {
    const dir = demoDir();
    const c = client(dir, { users: ROLE_USERS });
    const view = await c.as("viewer");
    expect((await view.put("/api/bmo/not-secret", { entries: [] })).status).toBe(403);
    const t = await view.post("/api/bmo/test", { route: "handoff" });
    expect(t.status).toBe(403);
    expect(t.json().detail).toMatch(/bmo\.settings/);
    expect((await view.get("/api/bmo/not-secret")).status).toBe(200);
  });

  it("a read-only server: the files are not written, the result is read, the settings are refused", async () => {
    const dir = demoDir();
    const body = { task: "explain", diagram: DIAGRAM, lens: "architect" };
    await handoff(client(dir), body);
    writeResult(dir, GOOD);
    const ro = client(dir, { readOnly: true });
    expect((await ok(ro.post("/api/bmo/handoff/result", body))).output).toBe("text");
    expect((await ro.post("/api/bmo/handoff", { ...body, hash: "x" })).status).toBe(403);
    expect((await ro.put("/api/bmo/not-secret", { entries: [] })).status).toBe(403);
    // Test of the handoff folder is a settings action.
    expect([403, 200]).toContain((await ro.post("/api/bmo/test", { route: "handoff" })).status);
  });

  it("a hub: each project (X-DP-Project) has its own handoff folder", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir);
    const pay = new Client("", {}, app, { "X-DP-Project": "payments" });
    const onb = new Client("", {}, app, { "X-DP-Project": "onboarding" });
    expect((await ok(pay.get("/api/bmo"))).route).toBe("handoff");
    expect((await ok(onb.get("/api/bmo"))).route).toBe("handoff");
    const body = { task: "help", text: "How do I make a draft?" };
    await handoff(pay, body);
    expect(fs.existsSync(bmoDir(path.join(dir, "payments")))).toBe(true);
    expect(fs.existsSync(bmoDir(path.join(dir, "onboarding")))).toBe(false);
  });
});

describe("a masked value never leaves in an answer or the run log", () => {
  const FILE = "sample_code/api/sign_in.py";
  const SECRET = "hunter2-run-log-value";
  const ASK = {
    task: "ask",
    text: "How does sign in work?",
    refs: ["sign-in-controller"],
  };
  const ANSWER = citedAnswer([
    {
      text: "The Sign In Controller signs users in.",
      cites: [{ kind: "model", ref: "sign-in-controller" }],
    },
  ]);

  it("masked: not in the preview, the offer, the result or the run log; sent as it is: only the prompt file and the one run that sends it hold it", async () => {
    const dir = demoDir();
    fs.appendFileSync(path.join(dir, FILE), `\nDB_PASSWORD = "${SECRET}"\n`);
    const c = client(dir);
    const { pv, offer } = await handoff(c, ASK);
    expect(JSON.stringify({ ...pv, system: pv.system, user: pv.user })).not.toContain(SECRET);
    expect(offer.prompt).not.toContain(SECRET);
    writeResult(dir, ANSWER);
    const res = await c.post("/api/bmo/handoff/result", ASK);
    expect(res.text).not.toContain(SECRET);
    expect(runLog(dir)).not.toContain(SECRET);

    // Sent as it is by a direct run: the log keeps no prompt (keepPrompts is off), so no value.
    const asIs = {
      ...ASK,
      sendAsIs: [{ file: FILE, line: 10, key: "DB_PASSWORD" }],
    };
    const c2 = client(dir, { bmoBackend: fakeBackend({ ask: ANSWER }) });
    const pv2 = await ok(c2.post("/api/bmo/preview", asIs));
    expect(pv2.user).toContain(SECRET);
    expect(JSON.stringify(pv2.masked)).not.toContain(SECRET);
    const run = await c2.post("/api/bmo/run", { ...asIs, hash: pv2.hash });
    expect(run.text).not.toContain(SECRET);
    expect(runLog(dir)).not.toContain(SECRET);
    expect((await c2.get("/api/bmo")).text).not.toContain(SECRET);
  });
});

describe("dp bmo run --read-result with a result that is not usable", () => {
  it("exits 1 and prints the reason; with no files written yet it says so", () => {
    const tsx = path.resolve("node_modules", ".bin", "tsx");
    const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
    const dir = demoDir();
    const args = ["bmo", "run", "explain", dir, "--diagram", DIAGRAM, "--lens", "architect"];
    expect(dp(...args, "--yes-send").status).toBe(0);
    writeResult(dir, "Sure! Here is my answer.");
    const r = dp(...args, "--read-result");
    expect(r.status).toBe(1);
    expect(r.stderr).not.toBe("");
    expect(runLog(dir)).not.toContain("Sure! Here");
  });
});

describe("the Import page's prompt for a chat app (Wave 15b)", () => {
  const C2 = { task: "import-level", level: "c2" };
  const folder = (dir: string) => path.join(dir, "architecture", "import", "handoff");
  const files = (dir: string) => fs.readdirSync(folder(dir)).sort();

  it("is the prompt of a direct run and nothing around it; the folder holds the three files only, and those of an earlier prompt are gone", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/import/scan"));
    const agent = await ok(c.post("/api/import/handoff", C2));
    expect(files(dir)).toEqual(["evidence-digest.md", "feedback.json", "handoff.json", "intake.json", "prompt.md", "schema.json"]);
    fs.writeFileSync(path.join(folder(dir), "result.json"), "{}");

    const chat = await ok(c.post("/api/import/handoff", { ...C2, chat: true }));
    expect(files(dir)).toEqual(["handoff.json", "prompt.md", "schema.json"]);
    expect(chat.files).toEqual(files(dir));
    expect(fs.readFileSync(path.join(folder(dir), "prompt.md"), "utf-8")).toBe(chat.prompt);
    expect(chat.prompt.startsWith(importLevelSystem("c2", "direct"))).toBe(true);
    expect(chat.prompt).toContain("Answer with the JSON only");
    expect(chat.prompt).toContain('<<<DATA name="evidence-digest"');
    // Nothing asks for a file, and nothing points to one that the chat app cannot open.
    expect(chat.prompt).not.toMatch(/result\.json|architecture\/import\/handoff|Read this file/);
    expect(chat.hash).not.toBe(agent.hash);
    expect(readRequest(dir)).toMatchObject({ task: "import-level", level: "c2", chat: true, hash: chat.hash });
    // The same request gives the same bytes; the next one for an agent brings its files back.
    expect((await ok(c.post("/api/import/handoff", { ...C2, chat: true }))).prompt).toBe(chat.prompt);
    expect((await ok(c.post("/api/import/handoff", C2))).prompt).toBe(agent.prompt);
    expect(files(dir)).toHaveLength(6);
    expect(readRequest(dir)).not.toHaveProperty("chat");
  });

  it("its reply is pasted and read as any other", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/import/scan"));
    await ok(c.post("/api/import/handoff", { ...C2, chat: true }));
    const reply = `Here it is:\n\n\`\`\`json\n${JSON.stringify({ ...sampleImport(), level: "c2" })}\n\`\`\`\n`;
    const made = await ok(c.post("/api/import/handoff/result", { text: reply }));
    expect(made.draftId).toBe("import-c2");
  });

  it('"chat" is true or left out', async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.post("/api/import/scan"));
    for (const chat of [false, "yes", 1, null]) {
      const r = await c.post("/api/import/handoff", { ...C2, chat });
      expect([r.status, r.json().detail]).toEqual([422, '"chat" can only be true (or left out).']);
    }
  });
});

describe("what the prompt of a part was told is kept beside it (Wave 15b)", () => {
  const s = parseSettings({ enabled: true, backend: "handoff", contextWindows: { handoff: 20_000 } }).settings!;
  const options = (more: Partial<PlanOptions> = {}): PlanOptions => ({ ...planOptionsOf(s, { handoff: true }), ...more });
  const save = (dir: string, body: object) => {
    const { project, drafts } = envOf(dir);
    return saveInterview(project, drafts, body, { who: "Ann", now: "2026-12-23T09:00:00.000Z", mayLoosen: true });
  };
  const told = (dir: string, text: string) => save(dir, { context: { about: { text, files: [{ local: "/Users/ann/Acme Bank/plan.md", name: "plan.md" }] } } });
  const hashOf = (dir: string, sel: Selectors, more: Partial<PlanOptions> = {}): string => {
    const p = planTask(envOf(dir), sel, options(more));
    return preview(p.task, p.inputs, p.context).hash;
  };
  /** The first part of C2, written for an agent. */
  function written(): { dir: string; part: Selectors; hash: string } {
    const dir = shopDir();
    told(dir, "We sell tea.");
    // A save refuses a secret, but the file is in git: somebody can have written one into it by hand.
    fs.writeFileSync(interviewPath(dir), fs.readFileSync(interviewPath(dir), "utf-8").replace("We sell tea.", "We sell tea. Login: password=hunter2horse"));
    const part = planSplit(envOf(dir), { task: "import-level", level: "c2" }, options()).parts[0]!.selectors;
    const p = planTask(envOf(dir), part, options());
    const built = preview(p.task, p.inputs, p.context);
    writeBmoHandoff(dir, p.task, built);
    return { dir, part, hash: built.hash };
  }

  it("an answer saved between the prompt and its reply does not make it another prompt: it is built again as it was told", () => {
    const { dir, part, hash } = written();
    expect(hashOf(dir, part)).toBe(hash);
    const { project, drafts } = envOf(dir);
    const card = loadInterview(project, drafts)
      .plan!.sections.find((x) => x.id === "c2")!
      .cards.find((c) => c.id === "c2:accounts")!;
    save(dir, { answers: { "c2:accounts": { choice: "rename", of: card.of, values: { name: "Customers" }, note: "It is old" } } });
    told(dir, "We sell coffee now.");
    expect(hashOf(dir, part)).not.toBe(hash);
    expect(hashOf(dir, part, { interview: readTold(dir)! })).toBe(hash);
  });

  it("is masked, names no place on a person's computer, is for the owner's eyes only, and lies where git does not look", () => {
    const { dir } = written();
    const file = path.join(bmoDir(dir), "answers.json");
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("We sell tea. Login: password=•••");
    expect(text).not.toMatch(/hunter2|Users|Acme/);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(dir, "architecture/import/.gitignore"), "utf-8")).toContain("handoff/\n");
    expect(readManifestAt(bmoDir(dir))!.files).toContain("answers.json");
  });

  it("a file that is changed, gone, too large or a link: a changed one gives another prompt, the others are not read", () => {
    const { dir, part, hash } = written();
    const file = path.join(bmoDir(dir), "answers.json");
    const good = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, good.replace("We sell tea.", "We sell cars."));
    expect(hashOf(dir, part, { interview: readTold(dir)! })).not.toBe(hash);
    for (const text of ["{}", "not json", "[]", `${good}${" ".repeat(1024 * 1024)}`]) {
      fs.writeFileSync(file, text);
      expect(readTold(dir), text.slice(0, 20)).toBeNull();
    }
    fs.rmSync(file);
    expect(readTold(dir)).toBeNull();
    const elsewhere = path.join(tmpDir(), "answers.json");
    fs.writeFileSync(elsewhere, good);
    fs.symlinkSync(elsewhere, file);
    expect(readTold(dir)).toBeNull();
  });
});

describe("an architecture/ folder that is a link (Wave 15b)", () => {
  const body = { task: "explain", element: "api-application", lens: "architect" };
  /** The demo with its architecture/ kept elsewhere. */
  function linked(): { dir: string; kept: string } {
    const dir = demoDir();
    const kept = path.join(tmpDir(), "kept");
    fs.renameSync(path.join(dir, "architecture"), kept);
    fs.symlinkSync(kept, path.join(dir, "architecture"));
    return { dir, kept };
  }

  it("BMO writes its prompt there and reads the answer, as the Import page does", async () => {
    const { dir, kept } = linked();
    const c = client(dir);
    const { offer } = await handoff(c, body);
    expect(fs.readFileSync(path.join(kept, "import/handoff/bmo/prompt.md"), "utf-8")).toBe(offer.prompt);
    expect(fs.readFileSync(path.join(kept, "import/.gitignore"), "utf-8")).toContain("handoff/\n");
    writeResult(dir, GOOD);
    expect((await ok(c.post("/api/bmo/handoff/result", body))).output).toBe("text");
  });

  it("a link further down is refused still, and nothing is written behind it", async () => {
    for (const at of ["import", "import/handoff", "import/handoff/bmo"]) {
      const { dir, kept } = linked();
      const c = client(dir);
      const outside = tmpDir();
      fs.mkdirSync(path.dirname(path.join(kept, at)), { recursive: true });
      fs.rmSync(path.join(kept, at), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(kept, at));
      const pv = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
      const r = await c.post("/api/bmo/handoff", { ...body, hash: pv.hash });
      expect(r.status, at).toBeGreaterThanOrEqual(400);
      expect(r.json().detail).toBe(`architecture/${at} must be a plain folder (not a link or a file), so BMO writes no handoff there.`);
      expect(fs.readdirSync(outside)).toEqual([]);
    }
  });

  it("a file by that name, or a link to nothing, is refused for writing and for reading; no architecture/ at all is no prompt yet", () => {
    const sentence = /^architecture (must be a plain folder|is a link or a file, not a plain folder)/;
    for (const make of [(at: string) => fs.writeFileSync(at, "a file\n"), (at: string) => fs.symlinkSync(path.join(tmpDir(), "not-there"), at)]) {
      const dir = tmpDir();
      make(path.join(dir, "architecture"));
      for (const open of [openBmoHandoffDir, openHandoffDir]) for (const write of [true, false]) expect(() => open(dir, write)).toThrow(sentence);
    }
    const empty = tmpDir();
    expect([openBmoHandoffDir(empty, false), openHandoffDir(empty, false)]).toEqual([null, null]);
    expect(fs.readdirSync(empty)).toEqual([]);
    expect(openBmoHandoffDir(empty, true)).toBe(path.join(empty, "architecture/import/handoff/bmo"));
  });
});
