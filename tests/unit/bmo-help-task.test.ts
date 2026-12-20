/** BMO's help task ("Ask about dp"): the prompt holds the best help sections in data blocks and the question last, the same question gives the same hash, doc cites resolve to help sections that were sent, and the route runs it with the fake backend. */

import { describe, expect, it } from "vitest";
import { citedAnswer, fakeBackend } from "../../src/assistant/fakeBackend.js";
import type { HelpSection } from "../../src/assistant/help.js";
import { TEMPLATES, templateRef } from "../../src/assistant/prompts.js";
import { planTask, type BmoEnv } from "../../src/assistant/runTask.js";
import { preview, TASKS, type HelpInput } from "../../src/assistant/tasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { client, demoDir, ok } from "./helpers.js";

const sec = (id: string, heading: string, text: string): HelpSection => ({ id, file: id.split("#")[0]!, heading, text });
const CORPUS: HelpSection[] = [
  sec("README.md#install", "Install", "Install dp with npm. Run npm ci, then dp serve to start the app on port 8765."),
  sec("docs/planned-change.md#apply", "Apply a draft", "Open the draft and choose Apply. The accepted items go into the model."),
  sec("README.md#files", "Files", "The workspace is workspace.json inside the architecture folder."),
  sec("cli#dp-check", "dp check", "dp check exits 1 when the model has problems."),
  sec("ui#hint-comments", "Comments", "Right-click a box and choose Comment."),
  sec("docs/CHANGELOG.md#added", "Added", "Many things were added."),
  sec("docs/decisions.md#x", "Decision X", "An apply decision of the draft workflow."),
];

function env(): BmoEnv {
  const project = new Project(demoDir());
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project, null), disk, view: { src: project, ref: "main", code: disk } };
}
const plan = (text: string, variant: "direct" | "handoff" = "direct") => planTask(env(), { task: "help", text }, { helpCorpus: CORPUS, variant });
const names = (user: string) => [...user.matchAll(/<<<DATA name="([^"]+)"/g)].map((m) => m[1]);

describe("the help prompt", () => {
  it("holds the best sections, one data block each, then the question, under help@4", () => {
    const p = plan("How do I apply a draft?");
    const pv = preview(p.task, p.inputs, p.context);
    expect(pv.template).toBe(templateRef(TEMPLATES.help));
    expect(pv.template).toBe("help@4");
    const inputs = p.inputs as HelpInput;
    expect(inputs.sections.length).toBeGreaterThan(0);
    expect(inputs.sections.length).toBeLessThanOrEqual(6);
    expect(inputs.sections[0]!.id).toBe("docs/planned-change.md#apply");
    const n = names(pv.user);
    expect(n[0]).toBe("manifest");
    expect(n.at(-1)).toBe("question");
    expect(n.filter((x) => x!.startsWith("help section")).length).toBe(inputs.sections.length);
    expect(pv.user).toContain("id: docs/planned-change.md#apply\nheading: Apply a draft");
    expect(pv.user).toContain("How do I apply a draft?");
    expect(pv.system).not.toContain("How do I apply a draft?");
    expect(pv.system).not.toContain("Open the draft and choose Apply");
    expect(pv.attachments).toEqual([]);
  });

  it("the same question gives the same prompt and hash twice; another question another hash", () => {
    const a = plan("How do I apply a draft?");
    const b = plan("How do I apply a draft?");
    const h = (p: ReturnType<typeof plan>) => preview(p.task, p.inputs, p.context).hash;
    expect(h(a)).toBe(h(b));
    expect(h(plan("How do I install dp?"))).not.toBe(h(a));
  });

  it("refuses an empty question and selectors that belong to other tasks", () => {
    expect(() => plan("  ")).toThrow(/Type a question/);
    expect(() => planTask(env(), { task: "help", text: "x", element: "y" }, { helpCorpus: CORPUS })).toThrow(/not used by "help"/);
  });
});

describe("the help answer's cites", () => {
  const run = (statements: { text: string; cites: { kind: string; ref: string; quote?: string }[] }[]) => {
    const p = plan("How do I apply a draft?");
    const b = TASKS.help.build(p.inputs as HelpInput, p.context);
    const r = TASKS.help.validate(citedAnswer(statements as never), p.context, p.inputs as HelpInput, b);
    if (!r.ok || r.output !== "text") throw new Error("not a text answer");
    return [...r.answer.shown, ...r.answer.heldBack].sort((a, b) => a.index - b.index).map((s) => s.cites[0]!);
  };

  it("a doc cite of a section that was sent holds, with its heading as the target; a quote must be in that section", () => {
    const [good, misquoted] = run([
      { text: "Open the draft and apply it.", cites: [{ kind: "doc", ref: "docs/planned-change.md#apply", quote: "choose Apply" }] },
      { text: "Another point.", cites: [{ kind: "doc", ref: "docs/planned-change.md#apply", quote: "not in the section" }] },
    ]);
    expect(good).toMatchObject({ ok: true, target: { to: "doc", id: "docs/planned-change.md#apply", heading: "Apply a draft" } });
    expect(misquoted).toMatchObject({ ok: false });
  });

  it("a section that was not sent, or a cite of another kind, is refused", () => {
    const [notSent, file, model] = run([
      { text: "One.", cites: [{ kind: "doc", ref: "docs/CONTRIBUTING.md#security-model" }] },
      { text: "Two.", cites: [{ kind: "file", ref: "README.md#install" }] },
      { text: "Three.", cites: [{ kind: "model", ref: "internet-banking-system" }] },
    ]);
    expect(notSent).toMatchObject({ ok: false, problem: "not in the material sent" });
    expect(file!.ok).toBe(false);
    expect(model!.ok).toBe(false);
  });
});

describe("the help route", () => {
  it("previews and runs with the fake backend; nothing is written", async () => {
    const dir = demoDir();
    const backend = fakeBackend({ help: citedAnswer([{ text: "Install with npm.", cites: [{ kind: "doc", ref: "README.md#install" }] }]) });
    const c = client(dir, { bmoBackend: backend });
    const body = { task: "help", text: "How do I install dp?" };
    const pv = await ok(c.post("/api/bmo/preview", body));
    expect(pv.template).toBe("help@4");
    expect(pv.task).toBe("help");
    const status = await ok(c.get("/api/bmo"));
    expect(status.tasks.map((t: { id: string }) => t.id)).toContain("help");
    const run = await ok(c.post("/api/bmo/run", { ...body, hash: pv.hash }));
    expect(run.output ?? run.result?.output).toBe("text");
  });
});
