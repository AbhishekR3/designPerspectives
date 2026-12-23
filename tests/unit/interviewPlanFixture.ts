/** Evidence, models and answers written by hand, for the tests of the interview's plan: small builders, no code folder and no scan. */

import type { InterviewInputs, InterviewModel, InterviewObject, InterviewPlan, InterviewRel } from "../../src/import/interview.js";
import { outcomesOf, planInterview } from "../../src/import/interview.js";
import { analyse, defaultState } from "../../src/import/analysis.js";
import { defaultIntake, type Intake } from "../../src/import/intake.js";
import { emptyInterview } from "../../src/import/interviewState.js";
import { openOnly } from "../../src/import/openOnly.js";
import { additionsOf, scanInputs, type Evidence, type Fact } from "../../src/import/scan.js";
import { filledCard } from "../../src/shared/interviewOptions.js";
import type { ComposeLink, ComposePart, FilledCard, InterviewAnswer, InterviewSection, InterviewTicks, InterviewValue, KeyCodeEntry } from "../../src/shared/types.js";

// ---------------------------------------------------------------- the scan

export type Piece = Partial<Omit<Evidence, "facts">> & { facts?: Omit<Fact, "id">[] };

const fact = (level: Fact["level"], kind: string, name: string, path: string, more: Partial<Fact> = {}): Piece => ({ facts: [{ level, kind, name, path, ...more } as Omit<Fact, "id">] });

/** Source files. */
export const files = (...paths: string[]): Piece => ({
  facts: paths.map((p) => ({ level: "c4", kind: "source-file", name: p.slice(p.lastIndexOf("/") + 1), path: p, detail: "100 bytes; typescript" }) as Omit<Fact, "id">),
});
/** Component folders, each with two source files. */
export const folders = (...paths: string[]): Piece => ({
  facts: paths.flatMap((p) => [{ level: "c3", kind: "component-dir", name: p.slice(p.lastIndexOf("/") + 1), path: p } as Omit<Fact, "id">, ...files(`${p}/a.ts`, `${p}/b.ts`).facts!]),
});
/** A package or an address of a service dp knows. */
export const uses = (system: string, path: string, line = 1): Piece => fact("c1", "service-dependency", system.toLowerCase(), path, { line, system });
export const host = (name: string, path: string, line = 1): Piece => fact("c1", "external-host", name, path, { line });
export const setting = (name: string, path: string, line = 1, detail?: string): Piece => fact("c1", "env-var", name, path, { line, ...(detail ? { detail } : {}) });
export const webhook = (route: string, path: string, line = 1): Piece => fact("c1", "webhook-route", route, path, { line });
export const dockerfile = (name: string, path: string): Piece => fact("c2", "dockerfile", name, path);
export const startedPackage = (name: string, path: string): Piece => fact("c2", "package-entry", name, path);
export const workload = (name: string, path: string, detail = "kind=Deployment", image?: string): Piece => ({
  ...fact("c2", "k8s-workload", name, path, { detail, line: 4 }),
  workloads: [{ path, line: 4, name, kind: detail.slice(5), ...(image ? { image } : {}) }],
});

const STORES: Record<string, [kind: string, system: string]> = {
  postgres: ["datastore", "PostgreSQL"],
  redis: ["datastore", "Redis"],
  rabbitmq: ["queue", "RabbitMQ"],
  "bitnami/kafka": ["queue", "Apache Kafka"],
};

/** A service of compose.yml. A number stands for its line. */
export function service(name: string, line: number, o: Omit<ComposePart, "name" | "line" | "path"> & { path?: string } = {}): Piece {
  const { path = "compose.yml", ...part } = o;
  const [kind, system] = STORES[o.image ?? ""] ?? ["compose-service", undefined];
  return { ...fact("c2", kind, name, path, { line, ...(system ? { system } : {}) }), composeParts: [{ path, name, line, ...part }] };
}
/** A link of compose.yml: `depends_on`, or an address in `variable`. */
export const link = (from: string, to: string, line: number, variable?: string, scheme?: string): Piece => ({
  composeLinks: [{ path: "compose.yml", line, from, to, by: variable ? "env" : "depends_on", ...(variable ? { variable } : {}), ...(scheme ? { scheme } : {}) } as ComposeLink],
});
/** Imports from one component folder to another, with the first of them. */
export const imports = (from: string, to: string, count: number): Piece => ({ imports: [[from, to, count]], importExamples: [[from, to, `${from}/a.ts`, 1]] });
export const unknown = (path: string, ...names: string[]): Piece => ({ unknownDependencies: names.map((name) => ({ ecosystem: "npm" as const, name, path })) });
export const readme = (folder: string, text: string): Piece => ({ readmes: [{ path: folder === "." ? "README.md" : `${folder}/README.md`, line: 3, text }] });
export const described = (path: string, name: string, description: string): Piece => ({ packages: [{ path, ecosystem: "npm", name, description }] });
export const owner = (pattern: string, name: string, line = 1): Piece => ({ ownerRules: [{ path: "CODEOWNERS", line, pattern, owners: [name] }] });
export const leftOut = (path: string, segment: string): Piece => ({ skippedComponents: [{ path, segment, root: ".", files: 3 }] });

/** One scan made of pieces. `inputs`: made with this intake and these container roots. */
export function scanOf(pieces: readonly Piece[], intake: Intake = defaultIntake(), roots: readonly string[] = ["."]): Evidence {
  const all = <T>(get: (p: Piece) => T[] | undefined): T[] => pieces.flatMap((p) => get(p) ?? []);
  return {
    schemaVersion: 2,
    reader: 3,
    codeRoot: ".",
    facts: all((p) => p.facts).map((f, n) => ({ id: `f${n + 1}`, ...f })),
    files: { total: 0, byLanguage: {}, notAnalysable: {}, binary: 0, skipped: [], sizes: [] },
    imports: all((p) => p.imports),
    ambiguous: { count: 0, imports: [] },
    notParsed: [],
    limits: [],
    inputs: scanInputs(intake, roots, []),
    unknownDependencies: all((p) => p.unknownDependencies),
    composeParts: all((p) => p.composeParts),
    composeLinks: all((p) => p.composeLinks),
    ownerRules: all((p) => p.ownerRules),
    packages: all((p) => p.packages),
    readmes: all((p) => p.readmes),
    skippedComponents: all((p) => p.skippedComponents),
    importExamples: all((p) => p.importExamples),
    fileImports: all((p) => p.fileImports),
    workloads: all((p) => p.workloads),
  };
}

// ---------------------------------------------------------------- the main model

type Some = Partial<Omit<InterviewObject, "id" | "kind">> & { keyCode?: KeyCodeEntry[] };

const element = (id: string, kind: InterviewObject["kind"], o: Some): InterviewObject => {
  const technologies = o.technologies ?? [];
  return {
    id,
    name: id,
    kind,
    parent: null,
    external: false,
    description: `What ${id} does.`,
    technology: technologies.join(", "),
    technologies,
    codePaths: [],
    owner: "",
    shownOwner: o.owner ?? "",
    archType: "",
    keyCode: [],
    linked: false,
    ...o,
  };
};
export const system = (id: string, o: Some = {}): InterviewObject => element(id, "softwareSystem", o);
export const outside = (id: string, o: Some = {}): InterviewObject => element(id, "softwareSystem", { external: true, ...o });
export const person = (id: string, o: Some = {}): InterviewObject => element(id, "person", o);
/** A container of `shop`. */
export const container = (id: string, codePaths: string[] = [], o: Some = {}): InterviewObject => element(id, "container", { parent: "shop", codePaths, technologies: ["TypeScript"], ...o });
export const component = (id: string, parent: string, codePaths: string[] = [], o: Some = {}): InterviewObject => element(id, "component", { parent, codePaths, technologies: ["TypeScript"], ...o });
export const line = (source: string, target: string, description = "Calls"): InterviewRel => ({ id: `${source}-${target}`, source, target, description, technologies: [] });
export const modelOf = (...parts: (InterviewObject | InterviewRel)[]): InterviewModel => ({
  elements: parts.filter((p): p is InterviewObject => "kind" in p),
  relationships: parts.filter((p): p is InterviewRel => "source" in p),
});

// ---------------------------------------------------------------- one interview

/** The time of the n-th answer. */
export const at = (n: number): string => new Date(Date.UTC(2026, 11, 23, 9, n)).toISOString();
export const ticks = (yes: string[], no: string[] = []): InterviewTicks => ({ yes, no });

export interface Options {
  intake?: (i: Intake) => void;
  model?: InterviewModel;
  answers?: Record<string, InterviewAnswer>;
  made?: Record<string, string>;
  /** The container roots of the scan. Left out: the code paths of the containers on main, as after a new scan. */
  roots?: string[];
  inputs?: Partial<InterviewInputs>;
}

/** An interview about "Shop" that can be answered and looked at again. */
export class Interview {
  readonly intake: Intake = defaultIntake();
  answers: Record<string, InterviewAnswer>;
  made: Record<string, string>;
  model: InterviewModel;
  #n = 0;

  constructor(
    private readonly pieces: readonly Piece[],
    private readonly o: Options = {},
  ) {
    this.intake.system.name = "Shop";
    this.intake.depth = "c3";
    o.intake?.(this.intake);
    this.answers = { ...o.answers };
    this.made = { ...o.made };
    this.model = o.model ?? modelOf();
  }

  inputs(): InterviewInputs {
    const onMain = this.model.elements.filter((e) => e.kind === "container").flatMap((e) => e.codePaths);
    const evidence = scanOf(this.pieces, this.intake, this.o.roots ?? (onMain.length ? onMain : ["."]));
    const open = openOnly(evidence, this.intake);
    const file = { ...emptyInterview(), answers: this.answers, made: this.made };
    const state = { ...defaultState(), ...(this.o.inputs?.ignore ? { ignore: [...this.o.inputs.ignore] } : {}), outcomes: outcomesOf(file, open, this.model) };
    return {
      evidence,
      open,
      analysis: analyse(open, this.model, this.intake, state),
      model: this.model,
      intake: this.intake,
      file,
      levels: state.levels,
      ignore: state.ignore,
      inputs: scanInputs(this.intake, onMain.length ? onMain : additionsOf(evidence).inputs.roots, []),
      stale: false,
      rootName: "shop-code",
      openDrafts: {},
      ...this.o.inputs,
    };
  }

  plan(): InterviewPlan {
    return planInterview(this.inputs());
  }

  section(id: string): InterviewSection {
    const s = this.plan().sections.find((x) => x.id === id);
    if (!s)
      throw new Error(
        `No section ${id}: ${this.plan()
          .sections.map((x) => x.id)
          .join(", ")}`,
      );
    return s;
  }

  /** The IDs of the cards of a section, in order. */
  ids(section: string): string[] {
    return this.section(section).cards.map((c) => c.id);
  }

  find(id: string): FilledCard | undefined {
    return this.plan()
      .sections.flatMap((s) => s.cards.flatMap((c) => (c.id === id ? [filledCard(c, s.lists)] : [])))
      .at(0);
  }

  card(id: string): FilledCard {
    const c = this.find(id);
    if (!c) throw new Error(`No card ${id}`);
    return c;
  }

  /** Stores an answer as a save does: with the mark the card has now, and its prefills where no value is given. */
  say(id: string, choice: string, values: Record<string, InterviewValue> = {}): this {
    const card = this.find(id);
    const all: Record<string, InterviewValue> = {};
    for (const f of [...(card?.fields ?? []), ...(card?.choices.find((c) => c.key === choice)?.fields ?? [])])
      if ((f.kind === "text" || f.kind === "pick") && f.value !== undefined) all[f.key] = f.value;
    if (choice !== "dont-know") Object.assign(all, values);
    const of = card && card.of !== "-" && !id.startsWith("about:") ? { of: card.of } : {};
    this.answers = { ...this.answers, [id]: { choice, ...(Object.keys(all).length ? { values: all } : {}), ...of, by: "Ann", at: at(this.#n++) } };
    return this;
  }

  /** Who uses it (step 1). */
  users(...yes: string[]): this {
    return this.say("about:users", "set", { who: ticks(yes) });
  }

  take(id: string): this {
    this.answers = Object.fromEntries(Object.entries(this.answers).filter(([k]) => k !== id));
    return this;
  }
}

/** A field of a card, by its key: of the card itself, or `<choice>.<key>`. */
export function field(card: FilledCard, key: string): FilledCard["fields"][number] | undefined {
  const [choice, name] = key.includes(".") ? key.split(".") : ["", key];
  const list = choice ? (card.choices.find((c) => c.key === choice)?.fields ?? []) : card.fields;
  return list.find((f) => f.key === name);
}
export const valueIn = (card: FilledCard, key: string): unknown => {
  const f = field(card, key);
  return f && "value" in f ? f.value : undefined;
};
export const optionsIn = (card: FilledCard, key: string): string[] => {
  const f = field(card, key);
  return f && "options" in f ? f.options.map((o) => o.id) : [];
};
