/** Compatibility: models written by an older dp release (tests/fixtures/compat/<release>/<name>/) open, check, save byte for byte, keep unknown fields through an edit and compare empty with themselves. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { diffModels } from "../../src/core/diff.js";
import { Project } from "../../src/core/project.js";
import { client, ok, tmpDir } from "./helpers.js";

const FIXTURES = path.join(__dirname, "..", "fixtures", "compat");

/** The recorded `dp check` result of each fixture ("<release>/<name>"), computed once with the code at the time the fixture was made. */
/** `missingCodePaths`: warnings that a mapped code path is not in the folder (the fixtures hold the model only, not the sample code), counted and not listed. */
const EXPECTED_CHECK: Record<string, { errors: string[]; warnings: string[]; missingCodePaths: number }> = {
  "0.6.0/demo": { errors: [], warnings: [], missingCodePaths: 57 },
  "0.6.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.6.1/demo": { errors: [], warnings: [], missingCodePaths: 57 },
  "0.6.1/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.7.0/demo": { errors: [], warnings: [], missingCodePaths: 57 },
  "0.7.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
  "0.8.0/demo": { errors: [], warnings: [], missingCodePaths: 57 },
  "0.8.0/small": { errors: [], warnings: [], missingCodePaths: 0 },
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
