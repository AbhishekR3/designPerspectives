/** What the interview takes from the project around it, and what `dp scan` counts (Wave 15a, COD-17, COD-02): the name a person gave the project, the main file of a package as the first suggestion, and the candidates without the questions about the system. */

import path from "node:path";
import { describe, expect, it } from "vitest";
import { Drafts } from "../../src/core/drafts.js";
import { initProject, Project } from "../../src/core/project.js";
import { analysisTable, loadInterview } from "../../src/import/importStatus.js";
import type { Analysis, InterviewFilesAnswer } from "../../src/shared/types.js";
import { client, ok, tmpDir } from "./helpers.js";
import { put, Walk, type Repo } from "./interviewWalkFixture.js";

const CODE: Repo = {
  "docker-compose.yml": "services:\n  api:\n    build: ./api\n",
  "api/package.json": '{ "name": "tea-api", "main": "./server/start.ts" }\n',
  "api/server/start.ts": "export const listen = () => 1;\n",
  "api/server/longest.ts": "export const a = 1;\n".repeat(40),
  "api/server/other.ts": "export const b = 2;\n",
};

describe("the name of the project", () => {
  const nameOf = async (folder: string, name: string | null): Promise<string | undefined> => {
    const dir = path.join(tmpDir(), folder);
    put(dir, CODE);
    initProject(dir, { name });
    await ok(client(dir).post("/api/import/scan", {}));
    const main = new Project(dir);
    return loadInterview(main, new Drafts(main)).inputs!.projectName;
  };

  it("is taken when a person gave one, not when it is the folder's in another spelling", async () => {
    expect(await nameOf("tea-shop", "Leaf and Cup")).toBe("Leaf and Cup");
    expect(await nameOf("tea-shop", "注文")).toBe("注文");
    for (const same of [null, "tea-shop", "Tea Shop", " tea_shop "]) expect(await nameOf("tea-shop", same), String(same)).toBeUndefined();
  });

  it("fills the first question", () => {
    const w = new Walk(tmpDir(), CODE, { name: "Leaf and Cup" });
    expect(w.card("about:name").fields).toContainEqual(expect.objectContaining({ key: "name", value: "Leaf and Cup" }));
  });
});

describe("the suggested files of 'where does a run start'", () => {
  it("begin with the main file of the package, when it is there and open", async () => {
    const w = new Walk(tmpDir(), CODE).begin();
    w.say("c1:ask:outside", "some", { rows: [{ name: "Post", what: "Sends parcels with", way: "out" }] });
    w.bring("c1");
    w.say("c2:api", "yes", { description: "Takes the orders.", technology: "TypeScript" });
    w.bring("c2");
    if (w.find("c3:ask:choose")) w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
    const hints = async (card: string) => ((await ok(client(w.dir).get("/api/import/interview/files", { card }))) as InterviewFilesAnswer).hints;
    const [first, ...others] = await hints("c3:ask:api:start");
    expect(first).toEqual({ path: "api/server/start.ts", signal: "entry", why: "Named as the main file in api/package.json." });
    expect(others.map((h) => h.path)).toContain("api/server/longest.ts");
    expect(others.map((h) => h.path)).not.toContain("api/server/start.ts");
    // It is not first for any other question.
    expect((await hints("c3:api/server~files"))[0]!.path).toBe("api/server/longest.ts");
    put(w.dir, { "architecture/import/intake.json": JSON.stringify({ schemaVersion: 1, mustNotOpen: ["api/server/start.ts"] }) });
    expect((await hints("c3:ask:api:start")).map((h) => h.path)).not.toContain("api/server/start.ts");
  });
});

describe("the table of dp scan", () => {
  const level = (id: "c1" | "c2" | "c3" | "c4", candidates: number, undecided: number, inScope = true) => ({
    level: id,
    candidates,
    undecided,
    decided: candidates - undecided,
    left: undecided,
    state: "in progress",
    inScope,
  });
  const table = (levels: ReturnType<typeof level>[], unanswered: string[]): string =>
    analysisTable({
      depth: "c3",
      levels,
      totals: { candidates: levels.reduce((n, l) => n + l.candidates, 5), decided: 0, left: 0, effortItems: 0, tokens: 0, passes: 0, intakeUnanswered: unanswered, unmappedFiles: 0 },
      recommendation: { mode: "one-go", rules: [] },
      cannotSee: ["what is not in the code"],
      broken: [],
    } as unknown as Analysis);

  it("says that all candidates are decided by what the scan found, and names the open questions apart", () => {
    const open = ["system.purpose"];
    expect(table([level("c1", 2, 0), level("c2", 3, 0), level("c4", 9, 9)], open)).toContain("\nAll 5 candidates decided; 1 kind of thing not counted.\n");
    expect(table([level("c1", 2, 0), level("c2", 3, 0)], open)).toContain("Intake questions not answered: system.purpose");
    expect(table([level("c1", 1, 0), level("c2", 0, 0), level("c3", 7, 7, false)], [])).toContain("\nThe one candidate is decided;");
    for (const t of [table([level("c1", 2, 1), level("c2", 3, 0)], []), table([level("c1", 0, 0), level("c2", 0, 0)], [])]) expect(t).not.toMatch(/decided; /);
  });
});
