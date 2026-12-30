/** What changes while an export is made in the app (Wave 38b): the model, the commit a version names, the roles, the person. Each change is made between the end of the process that makes the page and dp's next look at the project, so nothing here depends on time. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChildCall, ChildOutcome } from "../../src/core/childRun.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { SIGN_IN } from "../../src/server/auth.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { gitCommit, richProject, smallProject } from "./exportFixture.js";
import { detailOf, fetched, made, ownTmp, served } from "./exportPageFixture.js";
import { ok, type Client } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

/** The process that makes the page, seen from its start to its end. `after`: done when it has ended (the first is 1), before dp goes on. `instead`: an answer in place of the process. */
const run = vi.hoisted(() => ({ times: 0, after: null as null | ((time: number) => unknown), instead: null as null | ((call: ChildCall) => ChildOutcome) }));
vi.mock("../../src/core/childRun.js", async (original) => {
  const real = await original<typeof import("../../src/core/childRun.js")>();
  const runChild = async (call: ChildCall): Promise<ChildOutcome> => {
    run.times += 1;
    const out = run.instead ? run.instead(call) : await real.runChild(call);
    await run.after?.(run.times);
    return out;
  };
  return { ...real, runChild };
});

let tmp: ReturnType<typeof ownTmp>;
beforeEach(() => {
  Object.assign(run, { times: 0, after: null, instead: null });
  tmp = ownTmp();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ROLE_NEEDED = "Some role of this project, now or in the version you chose, cannot see everything. Choose the role that this export is for.";
const TWICE = "The model was changed while dp made the export, two times in a row. Try again when nobody is changing it.";

/** No export came of it, for this reason, and nothing is left of it. */
async function notMade(c: Client, ask: object, status: number, detail: string): Promise<void> {
  const r = await c.post("/api/export", ask);
  expect([r.status, detailOf(r)]).toEqual([status, detail]);
  expect(tmp.left()).toEqual([]);
}

/** The shop with a hidden vault and the role GUEST, which cannot see it. */
function vault(): string {
  const { root } = shop();
  saveRoles(root, [...presetRoles(), GUEST], null);
  return root;
}
const withGuest = (change: Partial<RoleDef>): RoleDef[] => [...presetRoles(), { ...GUEST, ...change }];

describe("the model changes while the export is made", () => {
  it("once: it is made again, and the page has what is there now", async () => {
    const { dir, c, ids } = await smallProject();
    run.after = (time) => time === 1 && ok(c.patch(`/api/elements/${ids.web}`, { description: "Written meanwhile" }));
    const app = served(dir);
    const { hash } = await made(app);
    expect(run.times).toBe(2);
    expect(tmp.left()).toHaveLength(1); // that of the first try is gone
    expect((await fetched(app, hash)).bytes.toString("utf-8")).toContain("Written meanwhile");
  });

  it("each time: after the second try dp gives up", async () => {
    const { dir, c, ids } = await smallProject();
    run.after = (time) => ok(c.patch(`/api/elements/${ids.web}`, { description: `Written meanwhile, ${time}` }));
    await notMade(served(dir), {}, 409, TWICE);
    expect(run.times).toBe(2);
  });

  it("so that it cannot be read for a moment: what the second try made counts, not the failure of the first", async () => {
    const { dir } = await smallProject();
    const file = path.join(dir, "architecture", "workspace.json");
    const good = fs.readFileSync(file);
    run.instead = () => {
      run.instead = null;
      return { ok: true, stdout: Buffer.from(JSON.stringify({ ok: false, why: "model-broken", detail: "half a file" })), stderr: Buffer.alloc(0) };
    };
    run.after = (time) => time === 1 && fs.writeFileSync(file, good);
    await made(served(dir));
    expect(run.times).toBe(2);
  });

  /** An answer that dp takes, without the process: these tests ask only whether dp looks a second time. */
  const answer =
    (commit: string | null = null) =>
    (): ChildOutcome => {
      const facts = { project: "Shop", commit, date: null, refused: [], hash: "0".repeat(64) };
      return { ok: true, stdout: Buffer.from(JSON.stringify({ ok: true, facts })), stderr: Buffer.alloc(0) };
    };
  /** How many times the export is made when `change` is made during the first try. */
  async function times(root: string, ask: object, change: () => void, commit?: string): Promise<number> {
    Object.assign(run, { times: 0, instead: answer(commit), after: (time: number) => time === 1 && change() });
    const r = await served(root).post("/api/export", ask);
    expect(r.status, r.text).toBe(200);
    return run.times;
  }

  it("every file that an export reads counts, and none that it does not", async () => {
    const { dir, c } = await richProject();
    await ok(c.post("/api/decisions", { title: "Keep it small" }));
    await ok(c.upload("The runbook", "runbook.md"));
    const arch = path.join(dir, "architecture");
    const write = (rel: string) => () => {
      const file = path.join(arch, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, " ");
    };
    const first = (folder: string): string => path.join(folder, fs.readdirSync(path.join(arch, folder))[0]!);
    const read = ["workspace.json", "designperspectives.json", first("decisions"), first("comments"), first("checklist"), "reference/new.md", "comments/new.json"];
    for (const rel of read) expect(await times(dir, {}, write(rel)), rel).toBe(2);
    expect(await times(dir, {}, () => saveRoles(dir, presetRoles(), null)), "the roles").toBe(2);
    expect(await times(dir, {}, () => fs.rmSync(path.join(arch, first("comments")))), "a removed comment").toBe(2);

    for (const rel of ["drafts/d1/draft.json", "import/evidence.json", "CONTEXT.md"]) expect(await times(dir, {}, write(rel)), rel).toBe(1);
    // The attached files are read only when they are in the export.
    expect(await times(dir, {}, write(first("attachments")))).toBe(1);
    expect(await times(dir, { with: ["attachments"] }, write(first("attachments")))).toBe(2);
  });

  it("a version of git is made again when its branch moved, not when the disk changed; for a role the main model says what is hidden, so that counts", async () => {
    const root = vault();
    const [a, b] = ["2026-11-05T10:00:00Z", "2026-11-06T10:00:00Z"];
    const commit = gitCommit(root, "One", a);
    const file = path.join(root, "architecture", "workspace.json");
    const edit = (): void => fs.appendFileSync(file, "\n");
    expect(await times(root, { version: `ref:${commit}`, role: GUEST.id }, edit, commit)).toBe(2);
    expect(await times(root, { version: `ref:${commit}`, role: GUEST.id }, () => fs.mkdirSync(path.join(root, "architecture", "comments")), commit)).toBe(1);

    let second = "";
    Object.assign(run, { times: 0, instead: null, after: (time: number) => time === 1 && (edit(), (second = gitCommit(root, "Two", b))) });
    const { report } = await made(served(root), { version: "ref:main", role: GUEST.id });
    expect(second).toMatch(/^[0-9a-f]{40}$/);
    expect(report.commit).toBe(second);
    expect(run.times).toBe(2);
  });

  it("of a git version, for no role, the disk does not count", async () => {
    const { dir } = await smallProject();
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    expect(await times(dir, { version: `ref:${commit}` }, () => fs.appendFileSync(path.join(dir, "architecture", "workspace.json"), "\n"), commit)).toBe(1);
  });

  it("a page of another commit than the one that dp reads is not taken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir } = await smallProject();
    gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    run.instead = answer("f".repeat(40));
    await notMade(served(dir), { version: "ref:main" }, 422, "dp cannot read this version from git. Choose another one.");
  });
});

describe("the roles or the person change while it is made", () => {
  it("a list that a role is given meanwhile: a role has to be named, and the page of the first try is not kept", async () => {
    const { dir } = await smallProject();
    run.after = () => saveRoles(dir, withGuest({}), null);
    await notMade(served(dir), {}, 422, ROLE_NEEDED);
    expect(run.times).toBe(1);
  });

  it("the role that it is for reads differently: it is made again, with the new list", async () => {
    const root = vault();
    run.after = (time) => time === 1 && saveRoles(root, withGuest({ cannotSee: ["Access: Open"] }), null);
    const c = served(root);
    const { hash } = await made(c, { role: GUEST.id });
    expect(run.times).toBe(2);
    // The vault is not on the new list, and the first page had left it out.
    expect((await fetched(c, hash)).bytes.toString("utf-8")).toContain("The vault's own words");
  });

  it("the person signs out, loses the role or may no longer see everything: nothing is made for them", async () => {
    const { dir } = await smallProject();
    const looks: RoleDef = { id: "looks", name: "Looks", permissions: ["open"], defaultLens: "architect", cannotSee: [] };
    saveRoles(dir, [...presetRoles(), looks], null);
    const app = served(dir, {
      users: [
        { name: "manager", role: "architect" },
        { name: "ann", role: looks.id },
      ],
    });
    const ann = await app.as("ann");
    // The list of the role that is given meanwhile is one of the project too, so this export is for a role.
    const part = [...presetRoles(), { ...looks, cannotSee: ["Access: Secret"] }];
    run.after = (time) => time === 1 && saveRoles(dir, part, null);
    await notMade(ann, { role: "architect" }, 403, NEEDS_WHOLE);
    saveRoles(dir, [...presetRoles(), looks], null);
    Object.assign(run, { times: 0, after: (time: number) => time === 1 && saveRoles(dir, presetRoles(), null) });
    await notMade(ann, { role: "architect" }, 403, "You have no access to this project. Ask someone who manages it for access.");
    saveRoles(dir, [...presetRoles(), looks], null);
    run.after = () => ok(ann.post("/api/logout"));
    await notMade(ann, {}, 401, SIGN_IN);
  });
});
