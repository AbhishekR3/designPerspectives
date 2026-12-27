/** "Consumers to tell" (Wave 13): in the compare answer, the apply and update previews of a draft and `dp diff`, also when only a contract file differs, and never with a hidden consumer. */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as fileGate from "../../src/assistant/fileGate.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { diffMarkdown } from "../../src/core/cliReports.js";
import { consumersOfChange } from "../../src/core/consumersOfChange.js";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { CONSUMERS_CUT } from "../../src/shared/contractText.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { ApplyPreview, ChangesResponse, ConsumersToTell, RebasePreview, WhoToTell } from "../../src/shared/types.js";
import { git } from "./commitFixture.js";
import { openApi, PAYMENTS, payShop, put, write } from "./contractFixture.js";
import { client, ok, type Client } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const diff = (dir: string, ...args: string[]) => spawnSync(tsx, ["src/cli.ts", "diff", dir, "--base", "HEAD", ...args], { encoding: "utf-8" });

const without = openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } });
/** Who is told of what, one line each. */
const told = (rows: ConsumersToTell[] | undefined): string[] => (rows ?? []).map((r) => `${r.producer}, ${r.what}, ${r.why}: ${r.consumers.map((c) => c.name).join(", ")}`);
const FILE_CHANGED = "Payments, POST /api/payments, api/payments.json says something else about it: App, Web";

function committed(): string {
  const dir = payShop();
  git(dir, "init", "-q", "-b", "main", "--template=");
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start");
  return dir;
}

const compare = async (c: Client, ref: string, against: string): Promise<ChangesResponse> => ok(c.at(ref, against).get("/api/changes"));
const newDraft = async (c: Client): Promise<{ id: string; at: Client }> => {
  const id = (await ok(c.post("/api/drafts", { title: "Try" }))).id as string;
  return { id, at: c.at(`draft:${id}`) };
};
/** Plan the change of the contract file in a draft. */
const plan = async (draft: Client, dir: string): Promise<void> => {
  const { content } = await ok(draft.get("/api/code/file", { path: "api/payments.json" }));
  expect(content).toBeTruthy();
  await ok(draft.put("/api/code/file", { path: "api/payments.json", content: without, previous: content }));
  expect(new Project(dir).loadErrors).toEqual([]);
};

describe("the compare answer", () => {
  it("names them when only the contract file differs from a git version", async () => {
    const dir = committed();
    const c = client(dir);
    expect((await compare(c, "main", "ref:HEAD")).consumersToTell).toBeUndefined();
    write(dir, "api/payments.json", without);
    const answer = await compare(c, "main", "ref:HEAD");
    expect(told(answer.consumersToTell)).toEqual([FILE_CHANGED]);
    expect(answer.summary.changed).toBe(0);
    expect((await ok(c.at("main", "ref:HEAD").get("/api/state"))).compare.summary).not.toHaveProperty("consumersToTell");
  });

  it("names them for a draft's planned edit of the file, and in the apply preview", async () => {
    const dir = payShop();
    const c = client(dir);
    const { id, at } = await newDraft(c);
    expect((await compare(c, `draft:${id}`, "base")).consumersToTell).toBeUndefined();
    await plan(at, dir);
    expect(told((await compare(c, `draft:${id}`, "main")).consumersToTell)).toEqual([FILE_CHANGED]);
    expect(told((await compare(c, `draft:${id}`, "base")).consumersToTell)).toEqual([FILE_CHANGED]);
    const preview: ApplyPreview = await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(told(preview.consumersToTell)).toEqual([FILE_CHANGED]);
    // Without the code, the file is not written, so nobody is to be told.
    expect((await ok(c.get(`/api/drafts/${id}/apply-preview`, { code: "0" }))).consumersToTell).toBeUndefined();
  });

  it("names them in the update preview of a draft, against the new main", async () => {
    const dir = payShop();
    const c = client(dir);
    const { id, at } = await newDraft(c);
    await ok(at.patch("/api/relationships/web--payments", { endpoints: [{ method: "GET", path: "/api/payments/{id}" }] }));
    await plan(at, dir);
    await ok(c.patch("/api/elements/stats", { description: "Counts." }));
    const preview: RebasePreview = await ok(c.post(`/api/drafts/${id}/rebase-preview`, {}));
    expect(preview.open).toBe(0);
    expect(told(preview.consumersToTell)).toContain("Payments, POST /api/payments, api/payments.json says something else about it: App");
  });

  it("opens no file and asks git nothing where the model has no contract", async () => {
    const dir = payShop();
    for (const id of ["web--payments", "orders--events"]) put(dir, id, CONTRACT_KEY, null);
    const c = client(dir);
    const { id } = await newDraft(c);
    await ok(c.at(`draft:${id}`).patch("/api/elements/payments", { description: "Another." }));
    // No gate is made, so no contract file can be opened.
    const gate = vi.spyOn(fileGate, "projectCodeGate");
    await ok(c.at(`draft:${id}`, "main").get("/api/changes"));
    await ok(c.get(`/api/drafts/${id}/apply-preview`));
    expect(gate).not.toHaveBeenCalled();
    gate.mockRestore();
  });

  it("never names a consumer the person cannot see", async () => {
    const dir = committed();
    new Project(dir).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
      updateElement(ws, sc, "app", { tags: { Access: "Secret" } });
    });
    const guest: RoleDef = { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };
    saveRoles(dir, [...presetRoles(), guest], null);
    write(dir, "api/payments.json", without);
    const c = client(dir, {
      users: [
        { name: "ada", role: "architect" },
        { name: "gina", role: "guest" as never },
      ],
    });
    const [ada, gina] = [await c.as("ada"), await c.as("gina")];
    expect(told((await compare(ada, "main", "ref:HEAD")).consumersToTell)).toEqual([FILE_CHANGED]);
    const seen = await compare(gina, "main", "ref:HEAD");
    expect(told(seen.consumersToTell)).toEqual(["Payments, POST /api/payments, api/payments.json says something else about it: Web"]);
    expect(JSON.stringify(seen)).not.toMatch(/\bApp\b|app--payments/);
  });
});

describe("dp diff", () => {
  it("has the section when only a contract file changed, in Markdown and JSON", () => {
    const dir = committed();
    expect(diff(dir).stdout).not.toContain("Consumers to tell");
    write(dir, "api/payments.json", without);
    const md = diff(dir);
    expect(md.status, md.stderr).toBe(0);
    expect(md.stdout).toContain("No architecture changes.\n\n### Consumers to tell\n");
    expect(md.stdout).toContain("| Payments | POST /api/payments | api/payments.json says something else about it | App (App → Payments), Web (Web → Payments) | 1 more relationship |\n");
    const json = JSON.parse(diff(dir, "--format", "json").stdout) as ChangesResponse;
    expect(told(json.consumersToTell)).toEqual([FILE_CHANGED]);
    expect(diff(dir, "--no-code").stdout).not.toContain("Consumers to tell");
  });

  it("has it after the other sections when the model changed too", () => {
    const dir = committed();
    write(dir, "api/payments.json", without);
    new Project(dir).edit((ws, sc) => updateElement(ws, sc, "stats", { description: "Counts." }));
    const out = diff(dir).stdout;
    expect(out).toContain("### Elements");
    expect(out.indexOf("### Consumers to tell")).toBeGreaterThan(out.indexOf("### Elements"));
  });
});

describe("a file that only one side may open", () => {
  it("is not told of as gone", () => {
    const dir = payShop();
    const project = new Project(dir);
    const at = projectCodeGate(project);
    if ("problem" in at) throw new Error(at.problem);
    const shut = { ...at, gate: { ...at.gate, closed: () => "it is closed" } };
    expect(consumersOfChange(project, project, () => ({ before: at, after: shut }))).toEqual({});
    expect(consumersOfChange(project, project, () => ({ before: at, after: { problem: "No code." } }))).toEqual({});
  });
});

describe("dp diff when dp stopped before the end", () => {
  it("says it, with and without a list", () => {
    const one: Snapshot = new Project(payShop());
    const md = (who: WhoToTell): string => diffMarkdown(diffModels(one, one, "base"), one, one, "main", "head", undefined, who);
    expect(md({})).not.toContain("Consumers to tell");
    expect(md({ consumersCut: true })).toContain(`### Consumers to tell\n\n${CONSUMERS_CUT}\n`);
    const row = { producerId: "payments", producer: "Payments", what: "POST /x", why: "it changed", consumers: [{ id: "web", name: "Web", relationshipId: "web--payments" }] };
    expect(md({ consumersToTell: [row], consumersCut: true })).toMatch(/\| Payments \| POST \/x \|.*\n\ndp stopped before/);
  });
});
