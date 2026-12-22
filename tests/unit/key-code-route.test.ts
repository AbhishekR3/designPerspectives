/** GET /api/code/key (Wave 5a, COD-15): an element's key code checked against the version shown (main, a draft), dp's hints only when asked (hints=1), a closed file not checked and given no hint, the gate's problem in words, 404 for an unknown element, a code path that is not text, a Viewer, a read-only server and a project of a hub. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildIndex, CODE_KEY, setJson } from "../../src/core/modelEdits.js";
import { initProject } from "../../src/core/project.js";
import { atomicWrite } from "../../src/core/util.js";
import { dumpWorkspace, readWorkspace } from "../../src/core/workspace.js";
import { writeIntake } from "../../src/import/intake.js";
import { createHubApp } from "../../src/server/hub.js";
import type { KeyCodeResponse } from "../../src/shared/types.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";

const put = (dir: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const key = async (c: Client, owner: string, hints = false): Promise<KeyCodeResponse> => ok(c.get("/api/code/key", hints ? { owner, hints: "1" } : { owner }));

/** The demo with a small code folder `kc/` mapped to the ATM, a closed folder in it, and key code on the ATM. */
async function project(): Promise<{ dir: string; c: Client }> {
  const dir = demoDir();
  put(dir, "kc/atm.ts", "export function withdraw() {}\n");
  put(dir, "kc/convert.ts", "// rates\n\nexport function convert() {}\n");
  put(dir, "kc/private/keys.ts", "export const k = 1;\n");
  writeIntake(dir, { mustNotOpen: ["kc/private/**"] });
  const c = client(dir);
  await ok(c.patch("/api/elements/atm", { codePaths: ["kc"], keyCode: [{ path: "kc/convert.ts", name: "convert", line: 3 }, { path: "kc/private/keys.ts" }] }));
  return { dir, c };
}

describe("GET /api/code/key", () => {
  it("checks each entry and gives the hints when asked; a closed file is not checked and gets no hint", async () => {
    const { c } = await project();
    const r = await key(c, "atm", true);
    expect(r.owner).toBe("atm");
    expect(r.entries.map((e) => [e.entry.path, e.status, e.line ?? null])).toEqual([
      ["kc/convert.ts", "ok", 3],
      ["kc/private/keys.ts", "not-checked", null],
    ]);
    expect(r.entries[1]!.text).toMatch(/^Not checked: /);
    // "atm.ts" is named like the element; the closed file is never a hint.
    expect(r.hints.map((h) => [h.path, h.signal])).toContainEqual(["kc/atm.ts", "name"]);
    expect(r.hints.map((h) => h.path)).not.toContain("kc/private/keys.ts");
    expect(r.hintsCut).toBeNull();
    // The closed file is not counted.
    expect([r.languages, r.languagesCut]).toEqual([[{ language: "TypeScript", files: 2 }], null]);
    expect(r.entries[0]!.def).toBe(true);
    expect(await key(c, "atm", true)).toEqual(r); // the same answer twice
  });

  it("gives no hints unless asked: the checks alone read only the pinned files", async () => {
    const { c } = await project();
    const asked = await key(c, "atm", true);
    expect(asked.hints.length).toBeGreaterThan(0);
    const plain = await key(c, "atm");
    expect(plain).toEqual({ ...asked, hints: [], hintsCut: null });
    for (const hints of ["0", "true", ""]) expect((await ok(c.get("/api/code/key", { owner: "atm", hints }))).hints, hints).toEqual([]);
  });

  it("answers for the version shown: a draft that removes the name reads name-missing, main is unchanged", async () => {
    const { c } = await project();
    const { id } = await ok(c.post("/api/drafts", { title: "Rename" }));
    await ok(c.at(`draft:${id}`).put("/api/code/file", { path: "kc/convert.ts", content: "export function exchange() {}\n" }));
    expect((await key(c.at(`draft:${id}`), "atm")).entries[0]!.status).toBe("name-missing");
    expect((await key(c, "atm")).entries[0]!.status).toBe("ok");
  });

  it("is 404 for an unknown element; an element with no key code answers no entries", async () => {
    const { c } = await project();
    const r = await c.get("/api/code/key", { owner: "no-such-element" });
    expect([r.status, r.json().detail]).toEqual([404, "No element no-such-element"]);
    expect((await key(c, "personal-banking-customer")).entries).toEqual([]);
  });

  it("a code path that is not text (a hand-edited file) breaks neither the checks nor a scoped search", async () => {
    const { dir, c } = await project();
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = readWorkspace(file);
    setJson(buildIndex(ws).elements.get("atm")!, CODE_KEY, ["kc", 42, null, { path: "kc" }]);
    atomicWrite(file, dumpWorkspace(ws));
    expect((await key(c, "atm", true)).entries.map((e) => e.status)).toEqual(["ok", "not-checked"]);
    const found = await ok(c.get("/api/code/search", { q: "convert", scope: "atm" }));
    expect(found.files.map((f: { path: string }) => f.path)).toEqual(["kc/convert.ts"]);
    expect((await ok(c.get("/api/state"))).elements.find((e: { id: string }) => e.id === "atm").codePaths).toEqual(["kc"]);
  });

  it("with an intake that cannot be read, every entry is not checked with the reason, and there are no hints", async () => {
    const { dir, c } = await project();
    fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), "{ not json");
    const r = await key(c, "atm", true);
    expect(r.entries.every((e) => e.status === "not-checked" && /cannot tell which files are closed/.test(e.text))).toBe(true);
    expect(r.hints).toEqual([]);
  });

  it("a Viewer with sign-in can read it, and so can anyone on a read-only server", async () => {
    const { dir } = await project();
    const viewer = await client(dir, { users: true }).as("viewer");
    expect((await key(viewer, "atm")).entries).toHaveLength(2);
    const other = (await project()).dir; // no users file there, so no sign-in
    expect((await key(client(other, { readOnly: true }), "atm")).entries).toHaveLength(2);
  });

  it("a project of a hub answers it, with the project's code folder", async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ version: 1, name: "Hub", projects: [{ id: "alpha", path: "alpha" }] }));
    initProject(path.join(dir, "alpha"), { name: "alpha" });
    put(path.join(dir, "alpha"), "src/thing.ts", "export function zebraMarker() {}\n");
    const c = new Client("", {}, createHubApp(dir, {}).app, { "X-DP-Project": "alpha" });
    const { id } = await ok(c.post("/api/elements", { kind: "softwareSystem", name: "Thing" }));
    await ok(c.patch(`/api/elements/${id}`, { codePaths: ["src"], keyCode: [{ path: "src/thing.ts", name: "zebraMarker" }] }));
    expect((await key(c, id)).entries.map((e) => [e.status, e.line ?? null])).toEqual([["ok", 1]]);
  });
});
