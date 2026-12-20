/** The limits of BMO's pick of a file on this computer and of opening one (Wave 16b code review): only a listed file can be picked, its text goes first in the attached-files block, the preview says whether it went into the prompt and why not, it is read through one handle that must be the file checked, and opening checks again that the file is the one checked just before the opener starts. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { attachedFiles, MAX_LISTED, PICK_NOT_ATTACHED, readPickedFile } from "../../src/assistant/packAttachments.js";
import { destinationOf, planTask, previewOf, type BmoEnv } from "../../src/assistant/runTask.js";
import { readSettings } from "../../src/assistant/settings.js";
import { attachTo } from "../../src/core/attachmentRefs.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { CHANGED_WHILE_CHECKED, stillSameFile } from "../../src/core/openTypes.js";
import { Project } from "../../src/core/project.js";
import { readWorkspace } from "../../src/core/workspace.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";

const AT = { by: "Ana", at: "2026-01-01T00:00:00.000Z", lookup: () => null };
const NOTES = "# On-call notes\nPage the payments lead after 15 minutes.\ntoken: sk-demo-not-a-real-key-0000000000\n";

function env(dir: string, readLocal?: BmoEnv["readLocal"]): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk }, ...(readLocal ? { readLocal } : {}) };
}

const scopeOf = (objects: string[]) => ({ objects, notes: [], stickies: [], decisions: [], threads: [] });

describe("picking a file on this computer", () => {
  it("offers and takes only a file the list holds: one past the first files listed would be read and then not sent", () => {
    const dir = demoDir();
    const ws = readWorkspace(path.join(dir, "architecture", "workspace.json"));
    const files = tmpDir();
    // 50 files on each of two objects fill the list; the text file on the third object is past it.
    for (const [id, prefix] of [
      ["payments-service", "a"],
      ["api-application", "b"],
    ] as const) {
      const add = Array.from({ length: 50 }, (_, i) => ({ local: path.join(files, `${prefix}-${i}.pdf`) }));
      attachTo(ws, { type: "element", id }, { add }, AT);
    }
    const late = put(files, "late.md", NOTES);
    attachTo(ws, { type: "element", id: "mainframe-banking-system" }, { add: [{ local: late }] }, AT);
    const objects = ["payments-service", "api-application", "mainframe-banking-system"];
    const out = attachedFiles(ws, scopeOf(objects), null);
    expect(MAX_LISTED).toBe(100);
    expect(out.pickable.map((p) => p.path)).not.toContain(late);
    let reads = 0;
    expect(() => attachedFiles(ws, scopeOf(objects), null, { path: late, read: (p) => (reads++, readPickedFile(p)) })).toThrow(PICK_NOT_ATTACHED);
    expect(reads).toBe(0);
    // With one fewer file before it, it is listed, offered and read.
    attachTo(ws, { type: "element", id: "api-application" }, { remove: [path.join(files, "b-49.pdf")] }, AT);
    const now = attachedFiles(ws, scopeOf(objects), null, { path: late, read: (p) => (reads++, readPickedFile(p)) });
    expect(now.pickable.map((p) => p.path)).toContain(late);
    expect(reads).toBe(1);
    expect(now.picked).toMatchObject({ path: late, name: "late.md", key: "attachment:local:late.md" });
  });

  it("puts the picked file's text right after the list, before the stored text files", async () => {
    const dir = demoDir({ withSampleAttachments: true });
    const files = tmpDir();
    const notes = put(files, "on-call.md", NOTES);
    await ok(client(dir).post("/api/elements/payments-service/attachments", { add: [{ local: notes }] }));
    const plan = planTask(env(dir, readPickedFile), { task: "explain", element: "payments-service", lens: "architect", localFile: notes });
    const items = (plan.inputs as { extras: { attachedFiles: { key: string }[] } }).extras.attachedFiles.map((i) => i.key);
    expect(items[0]).toBe("attached-files");
    expect(items[1]).toBe("attachment:local:on-call.md");
    expect(items.slice(2)).toEqual([expect.stringMatching(/^attachment:[0-9a-f]{64}$/)]); // the demo's runbook comes after
  });

  it("the preview says whether the picked file went into the prompt, and why not", async () => {
    const dir = demoDir();
    const files = tmpDir();
    const notes = put(files, "on-call.md", NOTES + "More notes.\n".repeat(400));
    await ok(client(dir).post("/api/elements/payments-service/attachments", { add: [{ local: notes }] }));
    const s = readSettings(dir);
    const dest = destinationOf(s, null);
    const sel = { task: "explain" as const, element: "payments-service", lens: "architect", localFile: notes };
    const roomy = previewOf(planTask(env(dir, readPickedFile), sel, { passBudgetTokens: s.passBudgetTokens }), s, dest);
    expect(roomy.localFile).toMatchObject({ name: "on-call.md", sent: true });
    expect(roomy.localFile).not.toHaveProperty("notSent");
    expect(roomy.user).toContain('### File "on-call.md" on the person\'s computer');
    // A budget whose share for attached files holds the list but not the file's text.
    const tight = previewOf(planTask(env(dir, readPickedFile), sel, { passBudgetTokens: 4000 }), s, dest);
    expect(tight.localFile).toMatchObject({ name: "on-call.md", sent: false, notSent: "it does not fit in this prompt's share for attached files" });
    expect(tight.user).not.toContain('### File "on-call.md" on the person\'s computer');
  });

  it("is read through one handle, and only if it is still the file that was checked", () => {
    const files = tmpDir();
    const notes = put(files, "on-call.md", NOTES);
    expect(readPickedFile(notes).text).toBe(NOTES);
    // stillSameFile: the same file, then another file at the same path, then a link there.
    const real = fs.realpathSync.native(notes);
    const stat = fs.statSync(real);
    expect(stillSameFile(notes, real, stat)).toBe(true);
    // Another file renamed over it (made first, so it cannot take the old file's inode).
    fs.renameSync(put(files, "next.md", NOTES), notes);
    expect(stillSameFile(notes, real, stat)).toBe(false);
    // A link put in its place.
    const other = put(files, "other.md", "other\n");
    fs.rmSync(notes);
    fs.symlinkSync(other, notes);
    expect(stillSameFile(notes, real, fs.statSync(other))).toBe(false);
  });
});

describe("opening a file on this computer", () => {
  it("does not start the opener when the file was swapped while dp checked it", async () => {
    const dir = demoDir();
    const files = tmpDir();
    const pdf = put(files, "report.pdf", "%PDF-1.4\n%%EOF\n");
    const opener = stubOpener("darwin", {
      // The check of the file (macOS) is the last step before the start: swap the file for another one there.
      inspect: async () => {
        fs.renameSync(put(files, "next.pdf", "%PDF-1.4\n% another file\n%%EOF\n"), pdf);
        return null;
      },
    });
    const c = client(dir, { opener }).from("127.0.0.1").header("X-DP-Open", "1");
    await ok(c.post("/api/elements/payments-service/attachments", { add: [{ local: pdf }] }));
    const r = await c.post("/api/open-local", { path: pdf });
    expect(r.status, r.text).toBe(422);
    expect(r.json().detail).toBe(CHANGED_WHILE_CHECKED);
    expect(opener.calls).toEqual([]);
  });
});
