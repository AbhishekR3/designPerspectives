/** Deterministic generators for the scale tests: a large Structurizr model, a project folder that holds it, many decisions, a long git history, and large code trees, one of them with the words of real code. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createDecision, serializeDecision, updateDecision } from "../../src/core/decisions.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { atomicWrite, initProject, Project } from "../../src/core/project.js";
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

/** Add `n` decisions with texts of a real length to the project in `root`, each about two elements of its model. */
export function writeDecisions(root: string, n: number): void {
  const text = (i: number, what: string) =>
    `Paragraph about ${what} number ${i}. The team weighed cost, speed and safety, and **${what}** came out ahead.\n\n- one point about [a page](https://example.com/${i})\n- another point\n\nMore words follow here so that the text has the length of a real one.`;
  new Project(root).edit((ws, _sc, decisions) => {
    const ids = [...buildIndex(ws).elements.keys()];
    for (let i = 1; i <= n; i++) {
      const affects = [at(ids, (i * 37) % ids.length), at(ids, (i * 91) % ids.length)];
      const id = createDecision(decisions, { title: `Decision about topic ${i}`, status: "accepted", kind: "choice", affects, context: text(i, "context"), consequences: text(i, "consequences") });
      updateDecision(decisions, id, { decision: text(i, "decision"), alternatives: [{ name: "Another way", pros: "Cheap", cons: "Slow" }] });
    }
  });
}

/** One commit of a made history: its subject, and the whole text of each file it writes, by its path in the repository. */
export interface MadeCommit {
  subject: string;
  files: Record<string, string>;
}

/**
 * Make `root` a repository on the branch main: a first commit with its architecture/, then `commits`, an hour apart. All in one run of git, which writes a
 * thousand in the time that `git commit` needs for ten. The folder is left with the files of the last one, and nothing in it is uncommitted.
 */
export function largeHistory(root: string, commits: readonly MadeCommit[]): void {
  const git = (args: string[], input?: Buffer) =>
    execFileSync("git", args, { cwd: root, input, maxBuffer: 1 << 28, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdio: ["pipe", "ignore", "pipe"] });
  const first: Record<string, string> = { ".gitignore": ".dp/\n" };
  for (const e of fs.readdirSync(path.join(root, "architecture"), { recursive: true, withFileTypes: true })) {
    const file = path.join(e.parentPath, e.name);
    if (e.isFile()) first[path.relative(root, file)] = fs.readFileSync(file, "utf-8");
  }
  const parts: Buffer[] = [];
  let time = Date.UTC(2026, 5, 1) / 1000;
  for (const { subject, files } of [{ subject: "First", files: first }, ...commits]) {
    parts.push(Buffer.from(`commit refs/heads/main\ncommitter Ann Example <ann@example.com> ${(time += 3600)} +0000\ndata ${Buffer.byteLength(subject)}\n${subject}\n`));
    for (const [file, text] of Object.entries(files)) {
      parts.push(Buffer.from(`M 100644 inline ${file}\ndata ${Buffer.byteLength(text)}\n${text}\n`));
      fs.writeFileSync(path.join(root, file), text);
    }
  }
  git(["init", "-q", "-b", "main", "--template="]);
  git(["fast-import", "--quiet"], Buffer.concat(parts));
  git(["reset", "-q"]);
}

/** `n` commits of the model in `root`, each with a new description for 100 of its elements, and for every third a new technology. */
export function changesOf(root: string, n: number): MadeCommit[] {
  const ws = structuredClone(new Project(root).workspace);
  const elements = [...buildIndex(ws).elements.values()];
  return Array.from({ length: n }, (_, k) => {
    for (let j = 0; j < 100; j++) {
      const e = at(elements, (k * 100 + j) % elements.length);
      e.description = `Changed in commit ${k + 1}, place ${j}.`;
      if (j % 3 === 0 && e.technology !== undefined) e.technology = `Technology ${k % 9}`;
    }
    return { subject: `Change number ${k + 1}`, files: { "architecture/workspace.json": dumpWorkspace(ws) } };
  });
}

/** `n` commits after a project with decisions was made, of which every 33rd changes the first decision and the others something beside the model. */
export function decisionChangesOf(root: string, n: number): MadeCommit[] {
  const d = structuredClone(at(new Project(root).decisions, 0));
  return Array.from({ length: n }, (_, k) => {
    if (k % 33 !== 5) return { subject: `Other, change ${k}`, files: { "architecture/notes.txt": `line ${k}\n` } };
    d.context = `The context as it was after commit ${k}.`;
    return { subject: `Decision, change ${k}`, files: { [`architecture/decisions/${d.file}`]: serializeDecision(d) } };
  });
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

/** The words that the names of `wordyCodeTree` are made of. */
const VERBS = "load save parse prepare check read write send fetch merge split count apply reject close open index render update delete create resolve collect schedule retry".split(" ");
const THINGS =
  "order invoice payment customer account ledger parcel stock price refund session token report message queue batch policy region address currency discount shipment supplier contract warehouse receipt voucher balance statement calendar".split(
    " ",
  );
const ROLES = "Id List Total Date State Rate Index Limit Name Key Count Result Error Request Handler Service Store Cache Filter Reader".split(" ");

export interface WordyCodeOptions {
  files: number;
  /** About how many characters a file has: from a third of it to one and a half times as many, and one file in nine three times as many. */
  size: number;
}

/**
 * A code folder with the words of a real one, for the word index (Wave 14b): TypeScript, Python and Java files of functions whose names are
 * put together from a common stock, with comments in plain words and some names that no other file has. The same options give the same bytes.
 * 23 MB of it (`size` 12,000) next to this repository's 23.5 MB of code and docs: 14.2 KB a file (16.1), 7.8 pieces a file (10.7), 1,528
 * different words for each MB (1,227), and 165 ms to index a MB (193). Returns the file list.
 */
export function wordyCodeTree(root: string, opts: WordyCodeOptions): string[] {
  let seed = 20261226;
  const below = (n: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const pick = (list: readonly string[]): string => at(list, below(list.length));
  const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);
  const kinds = ["ts", "py", "java"] as const;
  const dirs = Array.from({ length: Math.ceil(opts.files / 40) }, (_, d) => `src/${THINGS[d % THINGS.length]}${pad(d, 3)}/${VERBS[d % VERBS.length]}`);
  for (const d of dirs) fs.mkdirSync(path.join(root, d), { recursive: true });
  return Array.from({ length: opts.files }, (_, i) => {
    const kind = at(kinds, i % 3);
    const mark = kind === "py" ? "#" : "//";
    const end = kind === "py" ? "" : ";";
    // The names this file speaks of: most of them of two or three common words, a few of its own.
    const own = Array.from({ length: 5 }, (_, k) => `${pick(THINGS)}${(i * 5 + k).toString(36)}q`);
    const names = [...own, ...Array.from({ length: 70 }, () => `${pick(THINGS)}${cap(pick(THINGS))}${pick(ROLES)}`), ...Array.from({ length: 25 }, () => `${pick(VERBS)}${cap(pick(THINGS))}`)];
    const most = Math.round(opts.size * at([0.3, 0.5, 0.7, 0.8, 1, 1, 1.2, 1.5, 3], i % 9));
    const out: string[] = [];
    let length = 0;
    const say = (line: string): void => {
      out.push(line);
      length += line.length + 1;
    };
    while (length < most) {
      const name = `${pick(VERBS)}${cap(pick(THINGS))}${pick(ROLES)}`;
      say(`${mark} ${cap(pick(VERBS))} the ${pick(THINGS)} of a ${pick(THINGS)} before its ${pick(THINGS)} is ${pick(VERBS)}ed, or the ${pick(THINGS)} stays as it was.`);
      if (kind === "py") say(`def ${name}(${pick(names)}, ${pick(names)}):`);
      else
        say(
          kind === "ts"
            ? `export function ${name}(${pick(names)}: ${cap(pick(THINGS))}, ${pick(names)}: string): ${cap(pick(THINGS))} {`
            : `  public ${cap(pick(THINGS))} ${name}(${cap(pick(THINGS))} ${pick(names)}) {`,
        );
      for (let l = below(40) + 6; l > 0; l--) {
        const what = below(4);
        if (what === 0) say(`    ${pick(names)} = ${pick(names)}.${pick(names)}(${pick(names)}, ${below(100)})${end}`);
        else if (what === 1) say(`    ${kind === "py" ? `if ${pick(names)} > ${pick(names)}: ` : `if (${pick(names)} > ${pick(names)}) `}return ${pick(names)}${end}`);
        else if (what === 2) say(`    ${pick(names)}.${pick(VERBS)}("${pick(THINGS)} ${pick(THINGS)}", ${pick(names)})${end}`);
        else say(`    ${pick(names)}[${pick(names)}] = ${pick(names)} + ${pick(names)}${end}`);
      }
      say(kind === "py" ? "" : "}");
      say("");
    }
    const rel = `${dirs[Math.floor(i / 40)]}/${pick(VERBS)}${cap(pick(THINGS))}${i}.${kind}`;
    fs.writeFileSync(path.join(root, rel), out.join("\n"));
    return rel;
  });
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
