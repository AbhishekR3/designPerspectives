/** "About this system" on the Import page (COD-02): a text that looks like a secret is refused at its field, and every problem is told in the form's own words. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { intakeUnanswered } from "../../src/import/analysis.js";
import { defaultIntake, intakeSecrets, parseIntake, readIntake, type Intake } from "../../src/import/intake.js";
import { INTAKE_LABELS, problemText, storedProblemText, unansweredText } from "../../src/shared/intakeWords.js";
import { formRows, problemsAt, problemsElsewhere, toForm, toIntake, type IntakeForm } from "../../ui/src/pages/intakeText.js";
import { client, demoDir, ok } from "./helpers.js";
import { typeIntake } from "./importFixture.js";

const SECRET = "The password: hunter2hunter2 opens it.";
const SAID = "This looks like it holds a secret value (a password, key, token or connection string). The answers are committed with the project: remove it.";
const file = (dir: string) => path.join(dir, "architecture", "import", "intake.json");
const intake = (more: Partial<Intake> = {}): Intake => ({ ...defaultIntake(), ...more });
const form = (more: Partial<IntakeForm> = {}): IntakeForm => ({ ...toForm(defaultIntake()), ...more });
/** What the page shows under the fields after a save of `f`. */
const shown = (f: IntakeForm) => {
  const sent = toIntake(defaultIntake(), f);
  const { intake: next, errors } = parseIntake(sent);
  return (errors.length ? errors : intakeSecrets(next, defaultIntake())).map((e) => problemText(e, formRows(f)));
};

describe("a text that looks like a secret", () => {
  it("is refused at its field, for every text of the form, and the message never holds it", () => {
    const service = { match: { npm: ["stripe"] }, system: "Stripe", category: "Payments" };
    const cases: [string, Intake][] = [
      ["system.name", intake({ system: { name: SECRET, purpose: "" } })],
      ["system.purpose", intake({ system: { name: "", purpose: SECRET } })],
      ["audience", intake({ audience: SECRET })],
      ["ownership", intake({ ownership: SECRET })],
      ["runtime", intake({ runtime: SECRET })],
      ["scope.include[1]", intake({ scope: { include: ["src", SECRET], exclude: [], otherRepos: [] } })],
      ["scope.exclude[0]", intake({ scope: { include: [], exclude: [SECRET], otherRepos: [] } })],
      ["scope.otherRepos[0]", intake({ scope: { include: [], exclude: [], otherRepos: ["https://bot:hunter2hunter2@git.example.com/shop"] } })],
      ["glossary[0].term", intake({ glossary: [{ term: SECRET, means: "a word" }] })],
      [
        "glossary[1].means",
        intake({
          glossary: [
            { term: "Ledger", means: "The list." },
            { term: "Door", means: SECRET },
          ],
        }),
      ],
      // Each half passes: together they are a name and its value.
      ["glossary[0].means", intake({ glossary: [{ term: "DB_PASSWORD", means: "hunter2hunter2" }] })],
      ["mustNotOpen[0]", intake({ mustNotOpen: [SECRET] })],
      ["services[0].system", intake({ services: [{ ...service, system: SECRET }] })],
      ["services[0].category", intake({ services: [{ ...service, category: SECRET }] })],
      ["services[0].archType", intake({ services: [{ ...service, archType: SECRET }] })],
      ["services[0].match.host[0]", intake({ services: [{ ...service, match: { host: [SECRET] } }] })],
    ];
    for (const [at, next] of cases) {
      const errors = intakeSecrets(next, defaultIntake());
      expect(errors, at).toEqual([{ path: at, message: SAID }]);
      expect(JSON.stringify(errors), at).not.toContain("hunter2");
    }
    expect(intakeSecrets(intake({ mustNotOpen: ["secret:", "hunter2hunter2"] }), defaultIntake())).toEqual([{ path: "mustNotOpen", message: SAID }]);
  });

  it("leaves the usual texts alone, names of secret files included", () => {
    const usual = intake({
      system: { name: "Shop", purpose: "Sells books. The API token of a partner lives in the vault." },
      ownership: "Teams: payments, ledger",
      scope: { include: ["src"], exclude: ["old/**"], otherRepos: ["https://git.example.com/shop-2"] },
      glossary: [{ term: "Credentials", means: "login data of a partner" }],
      mustNotOpen: [".env", "secrets/**", "**/*.key", "config/credentials.json", "password*"],
    });
    expect(intakeSecrets(usual, defaultIntake())).toEqual([]);
  });

  it("a save with one is refused and writes nothing; the next one without it is saved", async () => {
    const dir = demoDir();
    const c = client(dir);
    typeIntake(dir, "An old answer.");
    const before = fs.readFileSync(file(dir), "utf-8");
    const bad = await c.put("/api/import/intake", intake({ system: { name: "Shop", purpose: SECRET }, runtime: SECRET }));
    expect(bad.status).toBe(422);
    expect(bad.json().errors).toEqual(["system.purpose", "runtime"].map((p) => ({ path: p, message: SAID })));
    expect(bad.json().detail).toContain(`system.purpose: ${SAID}`);
    expect(bad.text).not.toContain("hunter2");
    expect(fs.readFileSync(file(dir), "utf-8")).toBe(before);
    expect((await ok(c.put("/api/import/intake", intake({ system: { name: "Shop", purpose: "Sells books." } })))).intake.system.purpose).toBe("Sells books.");
  });

  it("a stored file that holds one still opens, and only what the form shows has to be mended", async () => {
    const dir = demoDir();
    const c = client(dir);
    const stored = intake({ audience: SECRET, services: [{ match: { host: ["pay.example.com"] }, system: "Pay", category: SECRET }] });
    fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
    fs.writeFileSync(file(dir), JSON.stringify(stored));
    expect(readIntake(dir)).toMatchObject({ errors: [], intake: { audience: SECRET } });
    const seen = await ok(c.get("/api/import"));
    expect(seen.intakeErrors).toEqual([]);
    expect(seen.intake.audience).toBe(SECRET);
    await ok(c.post("/api/import/scan", {}));
    // As the form sends it: everything it does not show goes back as it came.
    const bad = await c.put("/api/import/intake", { ...stored, runtime: "In the cloud." });
    expect(bad.json().errors).toEqual([{ path: "audience", message: SAID }]);
    await ok(c.put("/api/import/intake", { ...stored, audience: "New engineers.", runtime: "In the cloud." }));
    expect(readIntake(dir).intake).toMatchObject({ audience: "New engineers.", runtime: "In the cloud.", services: stored.services });
  });
});

describe("the form's own words", () => {
  it("a problem of a row names the row a person sees and the column as the form calls it", () => {
    // Empty lines and rows are not sent, so the server counts other rows than the form.
    expect(shown(form({ mustNotOpen: ".env\n\n../secret\n" }))).toEqual(['Row 3: must not contain ".."']);
    expect(shown(form({ include: "\n/etc" }))).toEqual(["Row 2: must be relative to the code root"]);
    const glossary = [
      { term: "", means: " " },
      { term: "Ledger", means: "" },
      { term: "", means: "A word." },
    ];
    expect(shown(form({ glossary }))).toEqual(["Row 2: Means is required", "Row 3: Term is required"]);
    expect(shown(form({ glossary: [{ term: "Ledger", means: "The list." }, glossary[0]!, { term: "Door", means: SECRET }] }))).toEqual([`Row 3: Means: ${SAID}`]);
    expect(shown(form({ otherRepos: `shop-2\n${SECRET}` }))).toEqual([`Row 2: ${SAID}`]);
    expect(shown(form({ purpose: SECRET }))).toEqual([SAID]);
  });

  it("a stored file with problems: its rows are the file's, and what the form does not show keeps its path", () => {
    const { errors } = parseIntake({
      depth: "c9",
      glossary: [{ term: "Ledger" }, { term: "Door", means: "A way in.", extra: 1 }],
      mustNotOpen: ["/etc"],
      scope: { other: 1 },
      settings: { maxFiles: "many" },
    });
    const at = (field: Parameters<typeof problemsAt>[1]) => problemsAt(errors, field).map((e) => problemText(e, null));
    expect(at("depth")).toEqual(["must be one of c1, c2, c3, c4"]);
    expect(at("glossary")).toEqual(["Row 1 of the file: Means is required", "Row 2 of the file: “extra” unknown field"]);
    expect(at("mustNotOpen")).toEqual(["Row 1 of the file: must be relative to the code root"]);
    expect(problemsElsewhere(errors).map((e) => e.path)).toEqual(["scope.other", "settings.maxFiles"]);
    // Where no field stands beside it (the checklist), each says which one it is about.
    expect(errors.map(storedProblemText)).toEqual([
      "scope.other unknown field",
      "“How deep should the model go?” must be one of c1, c2, c3, c4",
      "“Your words for things (glossary)”, row 1 of the file: Means is required",
      "“Your words for things (glossary)”, row 2 of the file: “extra” unknown field",
      "“Files and folders BMO and the scan must not open”, row 1 of the file: must be relative to the code root",
      "settings.maxFiles must be a whole number",
    ]);
    expect(storedProblemText({ path: "audience", message: "This looks like a secret." })).toBe("“Who are the diagrams for?”: This looks like a secret.");
    expect(storedProblemText({ path: "", message: "intake.json is not valid JSON" })).toBe("intake.json is not valid JSON");
  });

  it("what is not answered yet is listed with the questions of the form", () => {
    const open = intakeUnanswered(defaultIntake());
    expect(unansweredText(open)).toBe("“System name”, “What is it for?”, “Who are the diagrams for?”, “Who owns what”, “Where it runs”");
    // A question dp adds to that list needs a name here.
    for (const path of open) expect(Object.keys(INTAKE_LABELS)).toContain(path);
  });

  it("the form and the intake say the same both ways", () => {
    const stored = intake({ system: { name: "Shop", purpose: "Sells books." }, mustNotOpen: [".env", "old"], glossary: [{ term: "Ledger", means: "The list." }], depth: "c2" });
    expect(toIntake(stored, toForm(stored))).toEqual(stored);
  });
});
