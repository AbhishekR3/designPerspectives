/** A new draft under a name that was used before, or while another dp program makes one: it starts without a trace of the other, and takes nothing away from it (Wave 36, DRF-03). */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hiddenName } from "../../src/core/draftFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, elementSummary, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { element, newDraft, place } from "./agentDraftFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";
import { allow, connect, deskOf } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

const servers: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const s of servers.splice(0)) await s.close();
  };
});

const AUDITOR = [element("person", "Auditor")];

describe("a draft that another dp took away, made again under its name", () => {
  it.each([
    ["another dp discarded it", async (dir: string, id: string) => void (await ok(new Client(dir).delete(`/api/drafts/${id}`)))],
    ["somebody deleted its folder", async (dir: string, id: string) => fs.rmSync(path.join(dir, "architecture/drafts", id), { recursive: true })],
  ])("%s: the new one is main as it is, and has nothing to undo", async (_what, takeAway) => {
    const at = place();
    const id = await newDraft(at.person, "Books");
    const draft = at.person.at(`draft:${id}`);
    await ok(draft.patch("/api/elements/web", { description: "Of the first draft" }));
    await ok(draft.patch("/api/elements/web", { description: "Of the first draft, again" }));
    await takeAway(at.dir, id);

    expect(await newDraft(at.person, "Books")).toBe(id);
    expect((await ok(draft.get("/api/state"))).canUndo).toBe(false);
    await draft.post("/api/undo", {});
    const text = (file: string): string => fs.readFileSync(path.join(at.folder(id), file), "utf-8");
    expect(text("workspace.json")).toBe(text("base/workspace.json"));
  });

  it("a person makes it with changes in one request", async () => {
    const at = place();
    const id = await newDraft(at.person, "Books");
    await ok(at.person.at(`draft:${id}`).get("/api/state"));
    fs.rmSync(at.folder(id), { recursive: true });
    expect((await ok(at.person.post("/api/drafts", { title: "Books", operations: AUDITOR }))).id).toBe(id);
  });

  it.each([
    ["discarded", (person: Client) => person.delete("/api/drafts/books")],
    ["applied", (person: Client) => person.post("/api/drafts/books/apply", {})],
  ])("an agent proposes under the title again after a person %s the draft in the app", async (_what, takeAway) => {
    const at = place();
    const { call, close } = connect(allow(deskOf(at.dir, { as: "every" })));
    servers.push({ close });
    expect((await call("propose_draft", { title: "Books", operations: AUDITOR })).isError).toBe(false);
    expect((await call("get_plan", { draft: "books" })).isError).toBe(false); // `dp mcp` has read it now
    await ok(takeAway(at.person));

    const again = await call("propose_draft", { title: "Books", operations: [element("person", "Reviewer")] });
    expect([again.isError, again.text]).toEqual([false, expect.stringContaining("reviewer (element, operation 1)")]);
  });
});

describe("where there can be no lock, because .dp is a link", () => {
  const world = () => {
    const main = shop();
    fs.rmSync(path.join(main.root, ".dp"), { recursive: true, force: true });
    fs.symlinkSync(tmpDir(), path.join(main.root, ".dp"));
    const dir = path.join(main.dir, "drafts");
    const textOf = (d: Drafts, id: string): string | undefined => elementSummary(buildIndex(d.get(id).workspace), "web").description;
    return { mine: new Drafts(main), theirs: new Drafts(new Project(main.root)), dir, textOf };
  };

  it("two dp programs that make a draft at the same time both get theirs, whole", () => {
    const { mine, theirs, dir, textOf } = world();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = mine.createAnd("Mine", "", "Ann", null, (id) => {
      theirs.create("Theirs", "", "Bob");
      mine.get(id).edit((ws, sc) => updateElement(ws, sc, "web", { description: "Of mine" }));
      return id;
    });
    expect([id, textOf(mine, id)]).toEqual(["mine", "Of mine"]);
    expect(fs.readdirSync(dir).sort()).toEqual(["mine", "theirs"]);
    for (const of of ["mine", "theirs"]) expect(fs.readdirSync(path.join(dir, of)).sort(), of).toEqual(["base", "decisions", "designperspectives.json", "draft.json", "workspace.json"]);
  });

  it("what a stopped dp left stays, in no list, and dp says so in its log", () => {
    const { mine, dir } = world();
    const left = path.join(dir, hiddenName("half", "new"));
    fs.mkdirSync(left, { recursive: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(mine.create("Mine", "", "Ann")).toBe("mine");
    expect(fs.existsSync(left)).toBe(true);
    expect(mine.list().map((d) => d.id)).toEqual(["mine"]);
    expect(log.mock.calls.flat().join(" ")).toContain("Could not delete what a stopped dp left");
  });
});
