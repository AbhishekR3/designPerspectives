/** The version of dp that runs (Wave 38c): read once, at the start; in every answer about a project and the hub and in no export; and a page says once that the server has another one than the page came with (`serverVersion.ts`; what Reload does is in the browser tests). */

import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportCsv } from "../../src/core/exportCsv.js";
import { version } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { readOnePage, runExport, runOneFile } from "./exportFixture.js";
import { client, Client, demoDir, ok, tmpDir } from "./helpers.js";

const inPackage = (JSON.parse(fs.readFileSync("package.json", "utf-8")) as { version: string }).version;

/** After an update on disk: package.json holds a newer version than the one that was read at the start. */
function updateOnDisk(): void {
  const read = fs.readFileSync;
  vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: [never]) =>
    /package\.json$/.test(String(file)) ? JSON.stringify({ version: "99.0.0" }) : read(file, ...rest)) as typeof fs.readFileSync);
}

afterEach(() => vi.restoreAllMocks());

describe("the version of the dP that runs", () => {
  it("is the one of package.json when it started, also after an update on disk", async () => {
    expect(version()).toBe(inPackage);
    const c = client(demoDir());
    updateOnDisk();
    expect((JSON.parse(fs.readFileSync("package.json", "utf-8")) as { version: string }).version).toBe("99.0.0");
    expect(version()).toBe(inPackage);
    expect((await ok(c.get("/api/state"))).dp).toBe(inPackage);
    expect((await ok(c.get("/api/health"))).version).toBe(inPackage);
  });

  it("is in the state of a project, of a draft of it and in the answer about the hub, in one project and in a hub", async () => {
    const c = client(demoDir());
    expect((await ok(c.get("/api/state"))).dp).toBe(inPackage);
    expect((await ok(c.get("/api/hub"))).dp).toBe(inPackage);
    const { id } = await ok(c.post("/api/drafts", { title: "A plan" }));
    expect((await ok(c.at(`draft:${id}`).get("/api/state"))).dp).toBe(inPackage);
    const dir = tmpDir();
    copyDemoHub(dir);
    const hub = new Client("", {}, createHubApp(dir).app);
    expect((await ok(hub.get("/api/hub"))).dp).toBe(inPackage);
    expect((await ok(hub.header("X-DP-Project", "payments").get("/api/state"))).dp).toBe(inPackage);
  });

  it("is not something that a change of the model changes: `version` in the state is another thing", async () => {
    const c = client(demoDir());
    const before = await ok(c.get("/api/state"));
    await ok(c.patch("/api/elements/atm", { description: "Another one" }));
    const after = await ok(c.get("/api/state"));
    expect(after.version).not.toBe(before.version);
    expect(after.dp).toBe(before.dp);
  });

  it("is in no export, in a folder, as one file or as CSV", async () => {
    const root = demoDir();
    const [folder, one] = await Promise.all([runExport(root), runOneFile(root)]);
    const data = [...folder.files].filter(([name]) => !name.startsWith("assets/")).map(([name, bytes]) => [name, bytes.toString("utf-8")] as const);
    expect(data.length).toBeGreaterThan(3);
    for (const [name, text] of data) {
      expect(text, name).not.toMatch(/"dp":\s*"/);
      expect(text, name).not.toContain(`"${inPackage}"`);
    }
    const { data: held } = readOnePage(one.single!.page);
    expect(Object.keys(held.answers)).toEqual(expect.arrayContaining(["/state", "/hub"]));
    expect(JSON.stringify(held)).not.toMatch(/"dp":"/);
    expect(JSON.stringify(exportCsv({ root }))).not.toContain(inPackage);
  });
});

/* ---------------------------------------------------------------- what the page says of it */

interface Note {
  text: string;
  label: string;
}
const notes: Note[] = [];
let inExport = false;
// The page's own parts are stand-ins: this file runs without the packages of the page.
vi.mock("../../ui/src/api", () => ({ changesOnTheirWay: () => false }));
vi.mock("../../ui/src/exportMode", () => ({ isExport: () => inExport }));
vi.mock("../../ui/src/common/leaveField", () => ({ saveByLeaving: () => undefined }));
vi.mock("../../ui/src/common/unsavedRegistry", () => ({ askDiscard: async () => false, confirmReload: async () => false }));
vi.mock("../../ui/src/common/notify", () => ({ notify: { standing: (text: string, action: { label: string }) => notes.push({ text, label: action.label }) } }));

describe("a server with another version than the page", () => {
  let says: (now: string | undefined) => void;
  let text: (now: string) => string;
  let newer: (first: string | undefined, now: string | undefined) => boolean;
  beforeEach(async () => {
    notes.length = 0;
    inExport = false;
    vi.resetModules(); // a page that was loaded now
    // By a path held in a variable: the page's modules are not written for the typecheck of the tests.
    const module = "../../ui/src/common/serverVersion.js";
    ({ serverSays: says, otherVersionText: text, newerThanPage: newer } = await import(module));
  });

  it("is any other one, an older one too, once both are known", () => {
    expect(newer("1.2.0", "1.3.0")).toBe(true);
    expect(newer("1.3.0", "1.2.0")).toBe(true);
    expect(newer("1.2.0", "1.2.0")).toBe(false);
    expect(newer(undefined, "1.2.0")).toBe(false);
    expect(newer("1.2.0", undefined)).toBe(false);
  });

  it("nothing is said while it is the same one, or not known", () => {
    for (const v of ["1.2.0", "1.2.0", undefined, "1.2.0"]) says(v);
    expect(notes).toEqual([]);
  });

  it("is told once, with Reload, however many answers name it", () => {
    says("1.2.0");
    for (let i = 0; i < 5; i++) says("1.3.0");
    expect(notes).toEqual([{ text: text("1.3.0"), label: "Reload" }]);
    expect(text("1.3.0")).toBe("The server now runs dP 1.3.0. Reload the page to use it.");
  });

  it("is told again for a third one, and not when it goes back and forth between two", () => {
    for (const v of ["1.2.0", "1.3.0", "1.2.0", "1.3.0", "1.4.0", "1.3.0"]) says(v);
    expect(notes.map((n) => n.text)).toEqual([text("1.3.0"), text("1.4.0")]);
  });

  it("is counted from the first answer that names one: an answer without it comes first", () => {
    for (const v of [undefined, "1.2.0", "1.2.0"]) says(v);
    expect(notes).toEqual([]);
    says("1.3.0");
    expect(notes).toHaveLength(1);
  });

  it("is never told in a static export", () => {
    inExport = true;
    for (const v of ["1.2.0", "1.3.0"]) says(v);
    expect(notes).toEqual([]);
  });
});
