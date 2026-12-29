/** Compatibility: models written by an older dp release (tests/fixtures/compat/<release>/<name>/) open, check, save byte for byte, keep unknown fields through an edit and compare empty with themselves; their drafts open and keep `changed` when their details are saved. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { diffModels } from "../../src/core/diff.js";
import { Project } from "../../src/core/project.js";
import { client, ok, tmpDir } from "./helpers.js";

const FIXTURES = path.join(__dirname, "..", "fixtures", "compat");

/**
 * What the preset "C4 basics" says about the fixtures since Wave 8, which is on in every project, an old one too: they have
 * lines that say only "Uses" and fields nobody filled in, so `dp check` warns where it did not before. The fixtures are never
 * edited, so these lines are recorded here.
 */
const GAPS_OF_DEMO = [
  '7 lines have no label or only "Uses": Customer Service Staff → Mainframe Banking System, Back Office Staff → Mainframe Banking System, Sign In Controller → Security Component and 4 more. The Findings page and `dp check --json` list them all.',
  "1 line between containers has no technology: Web Application → Single-Page Application.",
];
const GAPS_OF_SMALL = ["1 element has no description: Web App.", '1 line has no label or only "Uses": Shopper → Web App.'];

/** The recorded `dp check` result of each fixture ("<release>/<name>"), computed once with the code at the time the fixture was made. */
/** `missingCodePaths`: warnings that a mapped code path is not in the folder (the fixtures hold the model only, not the sample code), counted and not listed. */
const EXPECTED_CHECK: Record<string, { errors: string[]; warnings: string[]; missingCodePaths: number }> = {
  "0.6.0/demo": { errors: [], warnings: GAPS_OF_DEMO, missingCodePaths: 57 },
  "0.6.0/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.6.1/demo": { errors: [], warnings: GAPS_OF_DEMO, missingCodePaths: 57 },
  "0.6.1/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.7.0/demo": { errors: [], warnings: GAPS_OF_DEMO, missingCodePaths: 57 },
  "0.7.0/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.8.0/demo": { errors: [], warnings: GAPS_OF_DEMO, missingCodePaths: 57 },
  "0.8.0/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.9.0/demo": {
    errors: [],
    // The fixture holds the model files only: not the checklist the decision cites, nor the attached file.
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
      ...GAPS_OF_DEMO,
    ],
    missingCodePaths: 58,
  },
  "0.9.0/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.10.0/demo": {
    errors: [],
    // The fixture holds the model files only: not the checklist the decision cites, nor the attached file.
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
      ...GAPS_OF_DEMO,
    ],
    missingCodePaths: 58,
  },
  "0.10.0/small": { errors: [], warnings: GAPS_OF_SMALL, missingCodePaths: 0 },
  "0.11.0/demo": {
    errors: [],
    // As in 0.10.0. Its two findings are acknowledged (dp.acks), and it has the preset Structure on (Wave 8).
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
    ],
    missingCodePaths: 58,
  },
  // One empty field is acknowledged, and the rule about labels is only a hint in this project, so nothing is a warning.
  "0.11.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.12.0/demo": {
    errors: [],
    // As in 0.11.0. It has needed stars, expected impacts and a decision that names a rule (Waves 9 and 11).
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
    ],
    missingCodePaths: 58,
  },
  "0.12.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.13.0/demo": {
    errors: [],
    // As in 0.12.0.
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
    ],
    missingCodePaths: 58,
  },
  // It has contracts, one of them marked as checked, a digest of the code and the context file (Waves 13 and 22). The files they name are beside the model.
  "0.13.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.14.0/demo": {
    errors: [],
    // As in 0.13.0.
    warnings: [
      "Decision 0006 cites an assumption that is not in the checklist (k-0de0000001).",
      'The attached file "payments-runbook.md" (ed1f7739364f2173e3ed9ea3905b237ab08a165a8c088349ded66e3e306b0e50) is not in architecture/attachments/ (not pulled yet, or removed by hand), but "Payments Service" refers to it. Attach the file again, or take it off there.',
    ],
    missingCodePaths: 58,
  },
  // It has a box with no line whose finding is acknowledged (Wave 37), and a draft that a coding agent made, with its mark (Wave 36).
  "0.14.0/small": { errors: [], warnings: ["1 container or component has no technology: Report Archive."], missingCodePaths: 0 },
};

/** Text that must stay in the files: unknown fields and properties, and the section name of the removed linked work. */
const KEPT = ['"xCompatNote"', '"xUnknownElementField"', '"x.custom.property"', '"xUnknownSidecarField"', '"dp.work"', '"work"'];

function listFiles(dir: string, prefix = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]))
    .sort();
}

function hashTree(dir: string): string {
  const h = crypto.createHash("sha256");
  for (const f of listFiles(dir)) h.update(f).update(fs.readFileSync(path.join(dir, f)));
  return h.digest("hex");
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

const folders: string[] = [];
for (const release of fs.existsSync(FIXTURES) ? fs.readdirSync(FIXTURES).sort() : []) {
  for (const name of fs.readdirSync(path.join(FIXTURES, release)).sort()) {
    if (fs.existsSync(path.join(FIXTURES, release, name, "architecture", "workspace.json"))) folders.push(`${release}/${name}`);
  }
}

test("there is at least one compatibility fixture, and each has a recorded check result", () => {
  expect(folders.length).toBeGreaterThan(0);
  for (const f of folders) expect(EXPECTED_CHECK[f], `record the dp check result of ${f} in EXPECTED_CHECK`).toBeDefined();
});

describe.each(folders)("fixture %s", (folder) => {
  const fixtureRoot = path.join(FIXTURES, folder);
  const fixtureArch = path.join(fixtureRoot, "architecture");
  const before = hashTree(fixtureRoot);

  function copy(): string {
    const root = tmpDir();
    fs.cpSync(fixtureRoot, root, { recursive: true });
    return root;
  }

  test("opens, in the project and through the API", async () => {
    const root = copy();
    const p = new Project(root);
    expect(p.loadErrors).toEqual(EXPECTED_CHECK[folder]!.errors);
    const state = await ok(client(root).get("/api/state"));
    expect(state.elements.length).toBeGreaterThan(0);
  });

  test("dp check gives the recorded result", () => {
    const root = copy();
    const r = checkProject(new Project(root));
    expect(r.errors).toEqual(EXPECTED_CHECK[folder]!.errors);
    const warnings = r.warnings.map((w) => w.split(root).join("<root>"));
    const missing = warnings.filter((w) => w.endsWith(", which does not exist in <root>."));
    expect(missing).toHaveLength(EXPECTED_CHECK[folder]!.missingCodePaths);
    expect(warnings.filter((w) => !missing.includes(w))).toEqual(EXPECTED_CHECK[folder]!.warnings);
  });

  test("a save with no change writes the same bytes", () => {
    const root = copy();
    const p = new Project(root);
    p.write(p.workspace, p.sidecar);
    const arch = path.join(root, "architecture");
    const files = listFiles(fixtureArch);
    expect(listFiles(arch)).toEqual(files);
    for (const f of files) {
      expect(Buffer.from(fs.readFileSync(path.join(arch, f))).equals(fs.readFileSync(path.join(fixtureArch, f))), f).toBe(true);
    }
  });

  test("unknown fields and properties survive an edit through the API", async () => {
    const root = copy();
    const c = client(root);
    const state = await ok(c.get("/api/state"));
    await ok(
      c.patch(`/api/elements/${state.elements[0].id}`, {
        description: "Edited by the compatibility test",
      }),
    );
    const arch = path.join(root, "architecture");
    expect(fs.readFileSync(path.join(arch, "workspace.json"), "utf8")).toContain("Edited by the compatibility test");
    for (const f of ["workspace.json", "designperspectives.json"]) {
      const was = fs.readFileSync(path.join(fixtureArch, f), "utf8");
      const now = fs.readFileSync(path.join(arch, f), "utf8");
      for (const k of KEPT) expect(count(now, k), `${k} in ${f}`).toBe(count(was, k));
    }
  });

  test("a comparison of the model with itself shows no change", () => {
    const p = new Project(copy());
    const snap = {
      workspace: p.workspace,
      sidecar: p.sidecar,
      decisions: p.decisions,
    };
    const cs = diffModels(snap, snap, "base");
    expect(cs.summary).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect([cs.elements, cs.relationships].flat()).toEqual([]);
  });

  test("the fixture folder is unchanged at the end", () => {
    expect(hashTree(fixtureRoot)).toBe(before);
  });
});

/** Fixtures that hold drafts (from 0.9.0: a draft with `changed`, DRF-03). An older dp dropped `changed` when it saved a draft's details. */
const draftFolders = folders.filter((f) => fs.existsSync(path.join(FIXTURES, f, "architecture", "drafts")));

describe.each(draftFolders)("drafts of fixture %s", (folder) => {
  const draftsDir = path.join(FIXTURES, folder, "architecture", "drafts");
  const ids = fs
    .readdirSync(draftsDir)
    .filter((d) => fs.existsSync(path.join(draftsDir, d, "draft.json")))
    .sort();

  test("each draft opens, and saving its details keeps `changed` and every other key", async () => {
    expect(ids.length).toBeGreaterThan(0);
    const root = tmpDir();
    fs.cpSync(path.join(FIXTURES, folder), root, { recursive: true });
    const c = client(root);
    const state = await ok(c.get("/api/state"));
    expect(state.drafts.map((d: { id: string }) => d.id).sort()).toEqual(ids);
    for (const id of ids) {
      const file = path.join(root, "architecture", "drafts", id, "draft.json");
      const was = JSON.parse(fs.readFileSync(file, "utf8"));
      const listed = state.drafts.find((d: { id: string }) => d.id === id);
      if (was.changed) expect(listed.changed, id).toEqual(was.changed);
      await ok(c.patch(`/api/drafts/${id}`, { title: `${was.title} (edited)` }));
      expect(JSON.parse(fs.readFileSync(file, "utf8")), id).toEqual({ ...was, title: `${was.title} (edited)` });
    }
  });
});

/** Fixtures that hold digests of the code (from 0.13.0), with the code and the contract files that the model names beside `architecture/`. */
const digestFolders = folders.filter((f) => fs.existsSync(path.join(FIXTURES, f, "architecture", "import", "digests")));

describe.each(digestFolders)("files beside the model of fixture %s", (folder) => {
  test("digests are up to date, marks still match their contracts, and neither the digests nor CONTEXT.md change", async () => {
    const root = tmpDir();
    fs.cpSync(path.join(FIXTURES, folder), root, { recursive: true });
    const arch = path.join(root, "architecture");
    const beside = () => [hashTree(path.join(arch, "import")), fs.readFileSync(path.join(arch, "CONTEXT.md"), "utf8")];
    const was = beside();
    const c = client(root);

    const digests = await ok(c.get("/api/digests"));
    const built = digests.rows.filter((r: { state: string }) => r.state !== "none");
    expect(built.map((r: { state: string }) => r.state)).toEqual(["current"]);
    expect(digests.map.state).toBe("current");

    const { contracts } = await ok(c.get("/api/contracts"));
    const marked = contracts.flatMap((x: { items: { checked: unknown; state: string }[] }) => x.items).filter((i: { checked: unknown }) => i.checked);
    expect(marked.map((i: { state: string }) => i.state)).toEqual(["same"]);

    const state = await ok(c.get("/api/state"));
    await ok(c.patch(`/api/elements/${state.elements[0].id}`, { description: "Edited by the compatibility test" }));
    expect(beside()).toEqual(was);
  });
});
