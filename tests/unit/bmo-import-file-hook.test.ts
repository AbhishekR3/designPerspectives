/** Wave 15b: a run whose answer goes onto the cards of the guided import and not into a draft (`RunDeps.onImportFile`), the draft that is still made without it, the prompt that may only carry values as they are when dp can keep them out of the answer (`Planned.cards`), and the key code of an answer checked against the code. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { writeImportHandoff, checkHandoffResult } from "../../src/assistant/importTasks.js";
import { BmoInvalid, destinationOf, planOptionsOf, planTask, previewOf, runBmo, type BmoEnv, type Planned, type RunDeps, type Selectors } from "../../src/assistant/runTask.js";
import { parseSettings } from "../../src/assistant/settings.js";
import type { BmoCardsMade, FieldError, ImportFile } from "../../src/shared/types.js";
import { envOf, importFile, scanShop, serviceObject, shopDir } from "./importPartsFixture.js";

const C2: Selectors = { task: "import-level", level: "c2" };
const s = parseSettings({ enabled: true, backend: "direct", provider: "ollama", model: "m" }).settings!;
const FILE = importFile("c2", [serviceObject("accounts"), serviceObject("stock", { evidence: [] })]);
const MADE = { stored: false, section: "c2", reason: "Only a test." } as BmoCardsMade;

function deps(env: BmoEnv, answer: string, more: Partial<RunDeps> = {}): RunDeps {
  return { env, settings: s, backend: fakeBackend({ "import-level": answer }), dest: destinationOf(s, null), dpDir: path.join(env.project.root, ".dp"), who: "Ann", ...more };
}
const planned = (env: BmoEnv, sel: Selectors = C2): Planned => planTask(env, sel, planOptionsOf(s));
const hashOf = (p: Planned): string => previewOf(p, s, destinationOf(s, null)).hash;

describe("the answer of a whole level", () => {
  it("goes to the caller's hook, checked and with its warnings, and no draft is made", async () => {
    const env = envOf(shopDir());
    const got: [ImportFile, FieldError[]][] = [];
    const plan = planned(env);
    const made = await runBmo(deps(env, JSON.stringify(FILE), { onImportFile: (file, warnings) => (got.push([file, warnings]), MADE) }), plan, hashOf(plan));
    expect(made).toMatchObject({ output: "import-cards", ...MADE });
    expect(made).not.toHaveProperty("draftId");
    expect(got).toHaveLength(1);
    expect(got[0]![0].objects.map((o) => o.id)).toEqual(["accounts-service", "stock-service"]);
    expect(got[0]![1].length).toBeGreaterThan(0);
    expect(env.drafts.list()).toEqual([]);
  });

  it("an answer with a mistake never reaches the hook", async () => {
    const env = envOf(shopDir());
    let asked = 0;
    const plan = planned(env);
    const bad = JSON.stringify({ ...FILE, objects: [{ ...FILE.objects[0], codePaths: ["services/nothing-here"] }] });
    await expect(runBmo(deps(env, bad, { onImportFile: () => (asked++, MADE) }), plan, hashOf(plan))).rejects.toThrow(BmoInvalid);
    expect(asked).toBe(0);
  });

  it("without the hook a draft is made, as before", async () => {
    const env = envOf(shopDir());
    const plan = planned(env);
    const made = await runBmo(deps(env, JSON.stringify(FILE)), plan, hashOf(plan));
    expect(made).toMatchObject({ output: "import-file", draftId: "bmo-import-c2" });
    expect(env.drafts.list()).toHaveLength(1);
  });
});

describe("values that are sent as they are, for an answer that everyone in the project can open", () => {
  const SERVER = "services/accounts/src/server.ts";
  /** A shop whose accounts service has a password in it, and one more that is a plain word. */
  function shop(): { env: BmoEnv; at: (key: string) => { file: string; line: number; key: string } } {
    const dir = shopDir({ entry: 200 });
    fs.appendFileSync(path.join(dir, SERVER), '\nexport const DB_PASSWORD = "hunter2horse";\nexport const API_TOKEN = "order";\n');
    scanShop(dir);
    const env = envOf(dir);
    const { masked } = previewOf(planned(env), s, destinationOf(s, null));
    return {
      env,
      at: (key) => {
        const m = masked.find((x) => x.key === key)!;
        return { file: m.file, line: m.line, key };
      },
    };
  }
  const plan = (env: BmoEnv, sendAsIs: unknown, cards: boolean): Planned => {
    const p = planTask(env, { ...C2, sendAsIs } as Selectors, planOptionsOf(s));
    if (cards) p.cards = true;
    return p;
  };

  it("all of them at once: refused, for dp could not keep them out of the answer; for a draft it goes as before", () => {
    const { env } = shop();
    const ask = (cards: boolean) => () => previewOf(plan(env, "all", cards), s, destinationOf(s, null));
    expect(ask(true)).toThrow(
      "What BMO answers here is added to the questions of the guided import, and everyone in the project can open them, so dp has to keep the values you send as they are out of it. It cannot do that for all of them at once. Pick the items one by one, or leave them masked.",
    );
    expect(ask(false)().user).toContain("hunter2horse");
  });

  it("one that dp can tell from the text around it goes; the hash is the same with and without the cards", () => {
    const { env, at } = shop();
    const one = [at("DB_PASSWORD")];
    const cards = previewOf(plan(env, one, true), s, destinationOf(s, null));
    expect(cards.user).toContain("hunter2horse");
    expect(cards.hash).toBe(previewOf(plan(env, one, false), s, destinationOf(s, null)).hash);
  });
});

describe("the key code of an answer that an agent wrote", () => {
  it("is checked against the code: an entry that is not there is left out with a warning", () => {
    const dir = shopDir();
    const env = envOf(dir);
    writeImportHandoff(env.project, env.drafts, env.disk, C2 as { task: "import-level"; level: "c2" });
    const at = "services/accounts/src/server.ts";
    const file = importFile("c2", [serviceObject("accounts", { keyCode: [{ path: at, name: "accountsStep1" }, { path: "services/accounts/src/gone.ts" }] })]);
    const { result } = checkHandoffResult(env.project, env.drafts, env.disk, JSON.stringify(file));
    if (!result.ok || result.output !== "import-file") throw new Error(JSON.stringify(result));
    expect(result.file.objects[0]!.keyCode).toEqual([expect.objectContaining({ path: at, name: "accountsStep1" })]);
    expect(result.warnings.map((w) => w.message).join("\n")).toMatch(/Left out of the key code: services\/accounts\/src\/gone\.ts/);
    expect(result.warnings.map((w) => w.message).join("\n")).not.toContain("was not checked");
  });
});
