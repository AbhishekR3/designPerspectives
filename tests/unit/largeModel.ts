/** Deterministic generators for the scale tests: a large Structurizr model, a project folder that holds it, and a large code tree. */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomicWrite, initProject } from "../../src/core/project.js";
import { emptySidecar, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { stableJson } from "../../src/core/util.js";
import { dumpWorkspace, tagsFor, toWorkspace, type Element, type Relationship, type Workspace } from "../../src/core/workspace.js";

export interface LargeModelOptions {
  people: number;
  systems: number;
  containersPerSystem: number;
  componentsPerContainer: number;
  /** How many relationships between components of different containers (people add a few more). */
  relationships: number;
}

/** M: 5 systems, 100 containers, 1,000 components, 5,000 relationships. */
export const SIZE_M: LargeModelOptions = { people: 5, systems: 5, containersPerSystem: 20, componentsPerContainer: 10, relationships: 5000 };
/** L: about 5,000 elements and 20,000 relationships (for the metrics wave). */
export const SIZE_L: LargeModelOptions = { people: 10, systems: 10, containersPerSystem: 20, componentsPerContainer: 24, relationships: 20000 };

/** The item at `i` (the generators only ask for items that exist). */
function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`No item ${i}`);
  return v;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** A workspace built from the options; the same options always give the same workspace. */
export function largeWorkspace(opts: LargeModelOptions): Workspace {
  const people: Element[] = [];
  const systems: Element[] = [];
  const components: Element[] = [];
  const rels = new Set<string>();
  const addRel = (src: Element, dst: Element, n: number) => {
    const r: Relationship = { id: `${src.id}--${dst.id}`, sourceId: src.id, destinationId: dst.id, description: `Calls operation ${n} of`, tags: "Relationship" };
    src.relationships.push(r);
  };
  for (let p = 1; p <= opts.people; p++) {
    people.push({ id: `person-${pad(p)}`, name: `Person ${pad(p)}`, description: `Person number ${p}.`, tags: tagsFor("person"), relationships: [] });
  }
  for (let s = 1; s <= opts.systems; s++) {
    const containers: Element[] = [];
    for (let c = 1; c <= opts.containersPerSystem; c++) {
      const comps: Element[] = [];
      for (let k = 1; k <= opts.componentsPerContainer; k++) {
        const el: Element = {
          id: `s${pad(s)}-c${pad(c)}-k${pad(k)}`,
          name: `Component ${pad(s)}.${pad(c)}.${pad(k)}`,
          description: `Component ${k} of container ${c} in system ${s}.`,
          tags: tagsFor("component"),
          technology: k % 2 ? "TypeScript" : "Python",
          relationships: [],
        };
        comps.push(el);
        components.push(el);
      }
      containers.push({
        id: `s${pad(s)}-c${pad(c)}`,
        name: `Container ${pad(s)}.${pad(c)}`,
        description: `Container ${c} of system ${s}.`,
        tags: tagsFor("container"),
        technology: "Node.js",
        relationships: [],
        components: comps,
      });
    }
    systems.push({ id: `system-${pad(s)}`, name: `System ${pad(s)}`, description: `Software system ${s}.`, tags: tagsFor("softwareSystem"), relationships: [], containers });
  }
  // Relationships between components of different containers: a fixed walk through the components, no repeated pair.
  const per = opts.componentsPerContainer;
  const n = components.length;
  let made = 0;
  for (let i = 0; made < opts.relationships && i < opts.relationships * 4; i++) {
    const a = (i * 7919) % n;
    let b = (a * 31 + 17 + Math.floor(i / n) * 101 + i) % n;
    if (Math.floor(a / per) === Math.floor(b / per)) b = (b + per) % n;
    const key = `${a}>${b}`;
    if (Math.floor(a / per) === Math.floor(b / per) || rels.has(key)) continue;
    rels.add(key);
    addRel(at(components, a), at(components, b), made);
    made++;
  }
  // A few people use the first container of each system.
  for (let p = 0; p < people.length; p++) {
    const s = at(systems, p % systems.length);
    const person = at(people, p);
    person.relationships.push({ id: `${person.id}--${s.id}`, sourceId: person.id, destinationId: s.id, description: "Uses", tags: "Relationship" });
  }
  return toWorkspace({ name: "Large model", description: "Generated for the scale tests.", model: { people, softwareSystems: systems }, views: {} });
}

/** Write the workspace into `<root>/architecture/` with the real writers, so `new Project(root)` opens it. */
export function writeLargeProject(root: string, opts: LargeModelOptions): void {
  initProject(root);
  const arch = path.join(root, "architecture");
  atomicWrite(path.join(arch, "workspace.json"), dumpWorkspace(largeWorkspace(opts)));
  atomicWrite(path.join(arch, "designperspectives.json"), stableJson(sidecarData(emptySidecar())));
}

export interface LargeCodeOptions {
  folders: number;
  files: number;
}
export const CODE_SIZE: LargeCodeOptions = { folders: 200, files: 5000 };

/** A code tree under `root`: `folders` folders and `files` files in Python, TypeScript and Java, each importing a few others. Returns the file list. */
export function largeCodeTree(root: string, opts: LargeCodeOptions): string[] {
  const dirs = Array.from({ length: opts.folders }, (_, d) => `pkg${pad(Math.floor(d / 10))}/mod${pad(d % 10)}`);
  for (const d of dirs) fs.mkdirSync(path.join(root, d), { recursive: true });
  const kinds = ["py", "ts", "java"] as const;
  const names = Array.from({ length: opts.files }, (_, i) => ({ dir: at(dirs, i % dirs.length), base: `unit${pad(Math.floor(i / dirs.length), 3)}`, kind: at(kinds, i % 3), i }));
  const files: string[] = [];
  for (const f of names) {
    // Imports go to files of the same language: the next and the one a few folders on.
    const targets = [at(names, (f.i + 3) % names.length), at(names, (f.i + 3 * 41) % names.length)];
    const first = at(targets, 0);
    const cls = `Unit${f.i}`;
    let text: string;
    if (f.kind === "py") {
      const imports = targets.map((t) => `from ${t.dir.replace(/\//g, ".")}.${t.base} import run_${t.i}`).join("\n");
      text = `${imports}\n\n\ndef run_${f.i}(x):\n    return run_${first.i}(x) + ${f.i}\n`;
    } else if (f.kind === "ts") {
      const imports = targets.map((t) => `import { run${t.i} } from "../../${t.dir}/${t.base}";`).join("\n");
      text = `${imports}\n\nexport function run${f.i}(x: number): number {\n  return run${first.i}(x) + ${f.i};\n}\n`;
    } else {
      const imports = targets.map((t) => `import ${t.dir.replace(/\//g, ".")}.${t.base}.Unit${t.i};`).join("\n");
      text = `package ${f.dir.replace(/\//g, ".")}.${f.base};\n\n${imports}\n\npublic class ${cls} {\n  public int run(int x) { return x + ${f.i}; }\n}\n`;
    }
    const rel = `${f.dir}/${f.base}.${f.kind}`;
    fs.writeFileSync(path.join(root, rel), text);
    files.push(rel);
  }
  return files;
}

/** A hash of every file under `root` (names and bytes), for "the same arguments give the same bytes". */
export function hashFolder(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else h.update(path.relative(root, p)).update(fs.readFileSync(p));
    }
  };
  walk(root);
  return h.digest("hex");
}

/** Multiplies every time budget: `DP_SCALE_FACTOR`, a positive number (default 1 = the reference machine). */
function parseScaleFactor(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`DP_SCALE_FACTOR must be a positive number, got "${raw}".`);
  return n;
}
export const scaleFactor = parseScaleFactor(process.env.DP_SCALE_FACTOR);
