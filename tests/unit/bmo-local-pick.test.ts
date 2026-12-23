/** BMO reads one file on the person's computer that the person picked for one run (Wave 16b, item 10): offered only where dp runs on this computer and the request came from it, read only when picked, masked, in the prompt and so in its hash, read again for the run, cited, and refused with the reason (a hub, another address, no opener, sign-in without the hub permission bmo.settings, not attached to the scope, not a text file, too large, hidden, a name dp never sends, not UTF-8, the wrong task). Also for a level of an import (Wave 15b): one that the guided import names, on a direct run only. Fake backend and a stand-in opener only. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import {
  PICK_DIRECT_ONLY,
  PICK_HIDDEN,
  PICK_MAX_BYTES,
  PICK_NOT_ATTACHED,
  PICK_NOT_HERE,
  PICK_NOT_TEXT,
  PICK_NOT_UTF8,
  PICK_SIGN_IN,
  PICK_TOO_LARGE,
  readPickedFile,
} from "../../src/assistant/packAttachments.js";
import { destinationOf, planOptionsOf, planTask, previewOf, type BmoEnv, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings } from "../../src/assistant/settings.js";
import { planSplit } from "../../src/assistant/turns.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { NO_FILE } from "../../src/core/openTypes.js";
import { Project } from "../../src/core/project.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, type Res, tmpDir } from "./helpers.js";
import { envOf, importFile, shopDir } from "./importPartsFixture.js";
import { put, stubOpener } from "./openerFixture.js";

const SECRET = "sk-demo-not-a-real-key-0000000000";
const NOTES = `# On-call notes\nPage the payments lead after 15 minutes.\ntoken: ${SECRET}\nRoll back with the release tool.\n`;
const ANSWER = citedAnswer([
  {
    text: "The Payments Service takes payments; its on-call notes say to page the payments lead.",
    cites: [
      { kind: "model", ref: "payments-service" },
      { kind: "attachment", ref: "on-call.md", quote: "Page the payments lead" },
    ],
  },
]);
const EXPLAIN = (over: Record<string, unknown> = {}) => ({ task: "explain", element: "payments-service", lens: "architect", ...over });
const CONTAINERS = "containers-internet-banking-system";

/** A demo project with the fake backend and a stand-in opener; on-call.md (with a secret) attached to the Payments Service. */
async function setup(o: { opener?: null; users?: true } = {}) {
  const dir = demoDir();
  const files = tmpDir();
  const backend = fakeBackend({ explain: ANSWER, ask: ANSWER, challenge: ANSWER });
  const base = client(dir, { bmoBackend: backend, opener: o.opener === null ? null : stubOpener(), ...(o.users ? { users: true as const } : {}) });
  const here = base.from("127.0.0.1");
  const editor = o.users ? await here.as("architect") : base;
  const attach = async (p: string, to = "payments-service") => ok(editor.post(`/api/elements/${to}/attachments`, { add: [{ local: p }] }));
  const notes = put(files, "on-call.md", NOTES);
  await attach(notes);
  return { dir, files, backend, base, here, notes, attach };
}

/** The content of one named data block of a prompt's user text. */
function block(user: string, name: string): string {
  const m = new RegExp(`<<<DATA name="${name}" fence="([0-9a-f]{16})">>>\\n([\\s\\S]*?)\\n<<<END DATA fence="\\1">>>`).exec(user);
  return m ? m[2]! : "";
}

const refused = async (r: Promise<Res>, status: number, detail: string | RegExp) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};

describe("offering a file on this computer", () => {
  it("lists the scope's text files on this computer only where BMO may read one, and reads none unless picked", async () => {
    const s = await setup();
    const sheet = put(s.files, "limits.csv", "service,limit\npayments,100\n");
    await s.attach(sheet);
    await s.attach(put(s.files, "plan.pdf", "%PDF-1.4\n"));
    await s.attach(put(s.files, "elsewhere.md", "Not in the scope.\n"), "database");
    const pv = await ok(s.here.post("/api/bmo/preview", EXPLAIN()));
    expect(pv.pickableLocalFiles).toEqual([
      { path: s.notes, name: "on-call.md" },
      { path: sheet, name: "limits.csv" },
    ]);
    expect(pv).not.toHaveProperty("localFile");
    const files = block(pv.user, "attached-files");
    expect(files).toContain(`1. "on-call.md" (a file on the person's computer, not read).`);
    for (const t of ["Page the payments lead", SECRET, "payments,100", s.files]) expect(pv.user).not.toContain(t);
    // Where BMO may not read a file on this computer, nothing is offered.
    for (const who of [s.base.from("10.0.0.5"), s.base, s.here.header("X-Forwarded-For", "203.0.113.9")])
      expect(await ok(who.post("/api/bmo/preview", EXPLAIN()))).not.toHaveProperty("pickableLocalFiles");
    const none = await setup({ opener: null });
    expect(await ok(none.here.post("/api/bmo/preview", EXPLAIN()))).not.toHaveProperty("pickableLocalFiles");
  });
});

describe("a picked file", () => {
  it("is read for this one run: masked, listed as read, in the prompt and so in its hash, read again for the run, cited", async () => {
    const s = await setup();
    const without = await ok(s.here.post("/api/bmo/preview", EXPLAIN()));
    const body = EXPLAIN({ localFile: s.notes });
    const pv = await ok(s.here.post("/api/bmo/preview", body));
    expect(pv.localFile).toEqual({ path: s.notes, name: "on-call.md", bytes: Buffer.byteLength(NOTES), redactions: 1, sent: true });
    // Its masked value counts for the prompt too.
    expect(pv.redactions).toBe(without.redactions + 1);
    expect(pv.hash).not.toBe(without.hash);
    const files = block(pv.user, "attached-files");
    expect(files).toContain(`1. "on-call.md" (a file on the person's computer, ${Buffer.byteLength(NOTES)} bytes, read for this question because the person picked it).`);
    expect(files).toContain(`### File "on-call.md" on the person's computer (read for this question; 4 lines; 1 value hidden)`);
    expect(files).toContain("2: Page the payments lead after 15 minutes.");
    expect(files).toContain("3: token: •••");
    expect(pv.user).not.toContain(SECRET);
    // The folders of the path are never sent: the file is named by its last part only.
    expect(pv.user).not.toContain(s.files);
    expect(block(pv.user, "manifest")).not.toContain("on the person's computer, not read");

    const run = await ok(s.here.post("/api/bmo/run", { ...body, hash: pv.hash }));
    expect(s.backend.calls).toHaveLength(1);
    expect(s.backend.calls[0]!.user).toContain("2: Page the payments lead after 15 minutes.");
    expect(s.backend.calls[0]!.user).not.toContain(SECRET);
    expect(run.answer.shown).toHaveLength(1);
    expect(run.answer.shown[0]).toMatchObject({ status: "cited" });
    expect(run.answer.shown[0].cites.map((c: { ok: boolean }) => c.ok)).toEqual([true, true]);

    // Nothing remembers the pick.
    expect((await ok(s.here.post("/api/bmo/preview", EXPLAIN()))).hash).toBe(without.hash);
    // The file is read again for the run: a change since the preview makes it stale.
    fs.writeFileSync(s.notes, NOTES.replace("15 minutes", "5 minutes"));
    const stale = await s.here.post("/api/bmo/run", { ...body, hash: pv.hash });
    expect(stale.status, stale.text).toBe(409);
    expect(stale.json().stale).toBe(true);
    expect(s.backend.calls).toHaveLength(1);
  });

  it("works for ask and challenge too", async () => {
    const s = await setup();
    const ask = await ok(s.here.post("/api/bmo/preview", { task: "ask", text: "Who do I page for [Payments Service]?", refs: ["payments-service"], lens: "architect", localFile: s.notes }));
    expect(ask.localFile).toMatchObject({ name: "on-call.md", redactions: 1 });
    expect(block(ask.user, "attached-files")).toContain("2: Page the payments lead after 15 minutes.");
    const challenge = await ok(s.here.post("/api/bmo/preview", { task: "challenge", diagram: CONTAINERS, localFile: s.notes }));
    expect(challenge.localFile).toMatchObject({ name: "on-call.md" });
    expect(challenge.user).toContain("2: Page the payments lead after 15 minutes.");
    expect(challenge.user).not.toContain(SECRET);
  });
});

describe("a pick is refused", () => {
  it("where BMO may not read a file on this computer (403): another address, a request made in process, no opener, a hub", async () => {
    const s = await setup();
    const body = EXPLAIN({ localFile: s.notes });
    for (const who of [s.base.from("10.0.0.5"), s.base.from("::ffff:192.168.1.4"), s.base, s.here.header("Via", "1.1 proxy")]) {
      await refused(who.post("/api/bmo/preview", body), 403, PICK_NOT_HERE);
      await refused(who.post("/api/bmo/run", { ...body, hash: "x" }), 403, PICK_NOT_HERE);
    }
    const none = await setup({ opener: null });
    await refused(none.here.post("/api/bmo/preview", EXPLAIN({ localFile: none.notes })), 403, PICK_NOT_HERE);
    const hubDir = tmpDir();
    initHub(hubDir);
    const { app } = createHubApp(hubDir, { opener: stubOpener(), bmoBackend: fakeBackend({ explain: ANSWER }) });
    const hub = new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).from("127.0.0.1");
    expect(await ok(hub.post("/api/bmo/preview", EXPLAIN()))).not.toHaveProperty("pickableLocalFiles");
    await refused(hub.post("/api/bmo/preview", EXPLAIN({ localFile: s.notes })), 403, PICK_NOT_HERE);
    expect(s.backend.calls).toHaveLength(0);
  });

  it("with sign-in on, for someone without the hub permission bmo.settings (403); someone with it may pick", async () => {
    const s = await setup({ users: true });
    const body = EXPLAIN({ localFile: s.notes });
    for (const name of ["engineer", "viewer"]) {
      const who = await s.here.as(name);
      await refused(who.post("/api/bmo/preview", body), 403, PICK_SIGN_IN);
      expect(await ok(who.post("/api/bmo/preview", EXPLAIN()))).not.toHaveProperty("pickableLocalFiles");
    }
    const architect = await s.here.as("architect");
    expect((await ok(architect.post("/api/bmo/preview", EXPLAIN()))).pickableLocalFiles).toEqual([{ path: s.notes, name: "on-call.md" }]);
    expect((await ok(architect.post("/api/bmo/preview", body))).localFile).toMatchObject({ name: "on-call.md" });
  });

  it("for a path not attached to the scope, and for a file that is not plain UTF-8 text of at most 256 KB, hidden or a name dp never sends (422)", async () => {
    const s = await setup();
    const pick = (p: string) => s.here.post("/api/bmo/preview", EXPLAIN({ localFile: p }));
    await refused(pick(path.join(s.files, "never-attached.md")), 422, PICK_NOT_ATTACHED);
    const elsewhere = put(s.files, "elsewhere.md", "x\n");
    await s.attach(elsewhere, "database");
    await refused(pick(elsewhere), 422, PICK_NOT_ATTACHED);

    const cases: [string, string | Buffer, string | RegExp][] = [
      ["plan.pdf", "%PDF-1.4\n", PICK_NOT_TEXT],
      ["notes.yaml", "a: 1\n", PICK_NOT_TEXT],
      ["big.txt", "x".repeat(PICK_MAX_BYTES + 1), PICK_TOO_LARGE],
      [".private/notes.md", "x\n", PICK_HIDDEN],
      [".notes.md", "x\n", PICK_HIDDEN],
      ["credentials.md", "x\n", 'BMO never reads this file: the name matches "credentials*" (files that usually hold secrets are never sent).'],
      ["team-secrets.txt", "x\n", /^BMO never reads this file: the name matches "\*secret\*"/],
      ["latin.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), PICK_NOT_UTF8],
      ["nul.txt", "a\u0000b\n", PICK_NOT_UTF8],
    ];
    for (const [name, bytes, why] of cases) {
      const p = put(s.files, name, bytes);
      await s.attach(p);
      await refused(pick(p), 422, why);
    }
    const exact = put(s.files, "exact.txt", "x".repeat(PICK_MAX_BYTES));
    await s.attach(exact);
    expect((await ok(pick(exact))).localFile).toMatchObject({ name: "exact.txt", bytes: PICK_MAX_BYTES });
    // A link is followed: the real file must be a text file too, and not hidden.
    const key = put(s.files, "server.pem", "-----BEGIN PRIVATE KEY-----\n");
    fs.symlinkSync(key, path.join(s.files, "key.md"));
    fs.symlinkSync(path.join(s.files, ".private", "notes.md"), path.join(s.files, "shown.md"));
    for (const n of ["key.md", "shown.md"]) await s.attach(path.join(s.files, n));
    await refused(pick(path.join(s.files, "key.md")), 422, PICK_NOT_TEXT);
    await refused(pick(path.join(s.files, "shown.md")), 422, PICK_HIDDEN);
    const gone = path.join(s.files, "gone.md");
    await s.attach(gone);
    await refused(pick(gone), 422, NO_FILE);
    expect(s.backend.calls).toHaveLength(0);
  });

  it("for a task that does not take one, and for a localFile that is not a path (422)", async () => {
    const s = await setup();
    const only = '"localFile" is only for the tasks "explain", "ask", "challenge" and "import-level".';
    await refused(s.here.post("/api/bmo/preview", { task: "help", text: "How do I attach a file?", localFile: s.notes }), 422, only);
    await refused(s.here.post("/api/bmo/preview", { task: "draft-summary", localFile: s.notes }), 422, only);
    for (const bad of [5, "", "x".repeat(5000)])
      await refused(s.here.post("/api/bmo/preview", EXPLAIN({ localFile: bad })), 422, /^"localFile" must be the path of a file on your computer as it is attached/);
  });
});

describe("the plan underneath", () => {
  function env(dir: string, readLocal?: BmoEnv["readLocal"]): BmoEnv {
    const project = new Project(dir);
    const disk = new DiskCode(project.codeRoot);
    return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk }, ...(readLocal ? { readLocal } : {}) };
  }

  it("reads only the picked file, only through readLocal, and refuses a pick without it", async () => {
    const s = await setup();
    const reads: string[] = [];
    const readLocal = (p: string) => {
      reads.push(p);
      return readPickedFile(p);
    };
    const plain = planTask(env(s.dir, readLocal), { task: "explain", element: "payments-service", lens: "architect" });
    expect(reads).toEqual([]);
    expect(plain.pickableLocalFiles).toEqual([{ path: s.notes, name: "on-call.md" }]);
    const picked = planTask(env(s.dir, readLocal), { task: "explain", element: "payments-service", lens: "architect", localFile: s.notes });
    expect(reads).toEqual([s.notes]);
    expect(picked.localFile).toEqual({ path: s.notes, name: "on-call.md", bytes: Buffer.byteLength(NOTES), redactions: 1, key: "attachment:local:on-call.md" });
    // Without readLocal (a hub, another address), nothing is offered and a pick is refused.
    expect(planTask(env(s.dir), { task: "explain", element: "payments-service", lens: "architect" })).not.toHaveProperty("pickableLocalFiles");
    expect(() => planTask(env(s.dir), { task: "explain", element: "payments-service", lens: "architect", localFile: s.notes })).toThrow(PICK_NOT_HERE);
    // A path that is not attached is refused before anything is read.
    expect(() => planTask(env(s.dir, readLocal), { task: "explain", element: "payments-service", lens: "architect", localFile: "/etc/hosts" })).toThrow(PICK_NOT_ATTACHED);
    expect(reads).toEqual([s.notes]);
  });

  it("readPickedFile: ~/ is this account's home folder; a relative path is refused", () => {
    const home = tmpDir();
    put(home, "docs/notes.md", "Hello\n");
    expect(readPickedFile("~/docs/notes.md", home)).toEqual({ text: "Hello\n", bytes: 6 });
    expect(() => readPickedFile("docs/notes.md", home)).toThrow(/must be an absolute path/);
  });

  it("a file attached in one scope cannot be picked in another", async () => {
    const s = await setup();
    expect(() => planTask(env(s.dir, readPickedFile), { task: "explain", element: "database", lens: "architect", localFile: s.notes })).toThrow(PICK_NOT_ATTACHED);
    expect(planTask(env(s.dir, readPickedFile), { task: "explain", element: "database", lens: "architect" })).not.toHaveProperty("pickableLocalFiles");
  });
});

describe("a file on this computer for a level of an import (Wave 15b)", () => {
  const C2: Selectors = { task: "import-level", level: "c2" };
  const REPLY = JSON.stringify(importFile("c2", []));

  /** A scanned shop whose general context names on-call.md (and a PDF, and a file beside them that nobody named). */
  async function named() {
    const dir = shopDir();
    const files = tmpDir();
    const notes = put(files, "on-call.md", NOTES);
    const pdf = put(files, "plan.pdf", "%PDF-1.4\n");
    const other = put(files, "other.md", "Nobody named this one.\n");
    const backend = fakeBackend({ "import-level": REPLY });
    const base = client(dir, { bmoBackend: backend, opener: stubOpener() });
    const here = base.from("127.0.0.1");
    await ok(
      here.put("/api/import/interview/answers", {
        context: {
          about: {
            text: "See the notes.",
            files: [
              { local: notes, name: "on-call.md" },
              { local: pdf, name: "plan.pdf" },
            ],
          },
        },
      }),
    );
    return { dir, files, notes, pdf, other, backend, base, here };
  }

  it("offers the text files that the guided import names, reads none of them unless picked, and puts the picked one into the block of what people wrote", async () => {
    const s = await named();
    const plain = await ok(s.here.post("/api/bmo/preview", C2));
    expect(plain.pickableLocalFiles).toEqual([{ path: s.notes, name: "on-call.md" }]);
    expect(plain).not.toHaveProperty("localFile");
    for (const t of ["Page the payments lead", SECRET, s.files]) expect(plain.user).not.toContain(t);
    expect(plain.pack.leftOut.map((l: any) => l.what)).toEqual(['the file "on-call.md"', 'the file "plan.pdf"']);

    const picked = await ok(s.here.post("/api/bmo/preview", { ...C2, localFile: s.notes }));
    expect(picked.localFile).toEqual({ path: s.notes, name: "on-call.md", bytes: Buffer.byteLength(NOTES), redactions: 1, sent: true });
    const people = block(picked.user, "person-context");
    expect(people).toContain("> See the notes.");
    expect(people).toContain("2: Page the payments lead after 15 minutes.\n3: token: •••");
    for (const t of [SECRET, s.files]) expect(picked.user).not.toContain(t);
    expect(picked.pack.leftOut.map((l: any) => l.what)).toEqual(['the file "plan.pdf"']);
    expect(picked.hash).not.toBe(plain.hash);
    expect(s.backend.calls).toHaveLength(0);
  });

  it("is read again for the run, and a file that changed since the preview is not sent", async () => {
    const s = await named();
    const body = { ...C2, localFile: s.notes };
    const { hash } = await ok(s.here.post("/api/bmo/preview", body));
    fs.appendFileSync(s.notes, "One more line.\n");
    await refused(s.here.post("/api/bmo/run", { ...body, hash }), 409, /changed since the preview/);
    expect(s.backend.calls).toHaveLength(0);
    const now = await ok(s.here.post("/api/bmo/preview", body));
    const done = await ok(s.here.post("/api/bmo/run", { ...body, hash: now.hash }));
    expect(s.backend.calls).toHaveLength(1);
    expect(s.backend.calls[0]!.user).toContain("One more line.");
    expect(JSON.stringify(done)).not.toContain(s.files);
  });

  it("one that the guided import does not name is refused before it is read; elsewhere nothing is offered and a pick is refused", async () => {
    const s = await named();
    await refused(s.here.post("/api/bmo/preview", { ...C2, localFile: s.other }), 422, PICK_NOT_ATTACHED);
    await refused(s.here.post("/api/bmo/preview", { ...C2, localFile: "/etc/hosts" }), 422, PICK_NOT_ATTACHED);
    await refused(s.here.post("/api/bmo/preview", { ...C2, localFile: s.pdf }), 422, PICK_NOT_TEXT);
    for (const who of [s.base.from("10.0.0.5"), s.base]) {
      expect(await ok(who.post("/api/bmo/preview", C2))).not.toHaveProperty("pickableLocalFiles");
      await refused(who.post("/api/bmo/preview", { ...C2, localFile: s.notes }), 403, PICK_NOT_HERE);
    }
  });

  it("goes along with no prompt that is written for an agent or a chat app: not the Import page's, and not a part's", async () => {
    const s = await named();
    for (const body of [
      { ...C2, localFile: s.notes },
      { ...C2, chat: true, localFile: s.notes },
    ])
      await refused(s.here.post("/api/import/handoff", body), 422, PICK_DIRECT_ONLY);
    expect(fs.existsSync(path.join(s.dir, "architecture/import/handoff"))).toBe(false);

    const set = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 20_000 } }).settings!;
    const reads: string[] = [];
    const env: BmoEnv = { ...envOf(s.dir), readLocal: (p) => (reads.push(p), readPickedFile(p)) };
    const part = planSplit(env, C2, planOptionsOf(set)).parts[0]!.selectors;
    expect(() => planTask(env, { ...part, localFile: s.notes }, { ...planOptionsOf(set), variant: "handoff" })).toThrow(PICK_DIRECT_ONLY);
    expect(reads).toEqual([]);
    // On a direct run a part takes it as the whole level does.
    const pv = previewOf(planTask(env, { ...part, localFile: s.notes }, planOptionsOf(set)), set, destinationOf(set, null));
    expect(reads).toEqual([s.notes]);
    expect(pv.localFile).toMatchObject({ name: "on-call.md", sent: true });
    expect(pv.template).toBe("import-level-part@2");
    expect(planTask(env, part, { ...planOptionsOf(set), variant: "handoff" })).not.toHaveProperty("pickableLocalFiles");
  });

  it("one that has no room in the prompt is named with the reason", async () => {
    const s = await named();
    fs.writeFileSync(s.notes, `${"word ".repeat(30_000)}\n`);
    const set = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m", contextWindows: { "ollama/m": 24_000 } }).settings!;
    const env: BmoEnv = { ...envOf(s.dir), readLocal: readPickedFile };
    const pv = previewOf(planTask(env, { ...C2, localFile: s.notes }, planOptionsOf(set)), set, destinationOf(set, null));
    expect(pv.localFile).toMatchObject({ sent: false, notSent: "it does not fit in this prompt's share for what people wrote and the files they named" });
    expect(pv.user).not.toContain("word word");
  });
});
