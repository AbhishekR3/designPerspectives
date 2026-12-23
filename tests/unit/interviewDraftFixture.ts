/** Plans of the interview written by hand, for the tests of its build: a code folder with an empty model, and cards with their answers and proposals. */

import fs from "node:fs";
import path from "node:path";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { buildIndex, elementSummary, relationshipSummary } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import type { Workspace } from "../../src/core/workspace.js";
import type { LoadedInterview } from "../../src/import/importStatus.js";
import { buildFromLoaded, type InterviewBuildOptions } from "../../src/import/interviewBuild.js";
import type { CardProposal, InterviewInputs, InterviewModel, InterviewPlan } from "../../src/import/interview.js";
import { familyOf, writesDraft, type ChoiceSpec, type FieldSpec, standingOf } from "../../src/import/interviewFamilies.js";
import { emptyInterview, type InterviewFile } from "../../src/import/interviewState.js";
import { ledgerPath, readLedger } from "../../src/import/lastImport.js";
import { defaultIntake, writeIntake, type Intake } from "../../src/import/intake.js";
import { setDecision } from "../../src/import/review.js";
import { scanRepo, type Evidence } from "../../src/import/scan.js";
import type { Analysis, InterviewAnswer, InterviewBuildResult, InterviewCard, InterviewCardState, InterviewField, InterviewOffer, InterviewSection, InterviewValue } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";

export const NOW = "2026-12-23T09:00:00.000Z";

/** One card with its answer. What is left out is as the plan of a new project gives it. */
export interface Asked {
  id: string;
  choice: string;
  values?: Record<string, InterviewValue>;
  taken?: Record<string, "scan">;
  note?: string;
  by?: string | null;
  all?: true;
  state?: InterviewCardState;
  modelId?: string;
  /** The name of the card. */
  name?: string;
  proposal?: Partial<CardProposal>;
  prefill?: Record<string, string>;
  offers?: Record<string, InterviewOffer[]>;
}

const fieldsOf = (specs: readonly FieldSpec[], a: Asked): InterviewField[] =>
  specs.map(
    (f) =>
      ({
        ...f,
        ...("fill" in f || f.kind === "pick" || f.kind === "ticks" ? { options: [] } : {}),
        ...(a.prefill?.[f.key] !== undefined ? { value: a.prefill[f.key] } : {}),
        ...(a.offers?.[f.key] ? { offers: a.offers[f.key] } : {}),
      }) as unknown as InterviewField,
  );

export function cardOf(a: Asked): InterviewCard {
  const q = standingOf(a.id);
  const ref = familyOf(a.id);
  if (!ref) throw new Error(`No card: ${a.id}`);
  const choices: readonly ChoiceSpec[] = q?.choices ?? ref.family.choices;
  const answer: InterviewAnswer = {
    choice: a.choice,
    ...(a.values ? { values: a.values } : {}),
    ...(a.taken ? { taken: a.taken } : {}),
    ...(a.note ? { note: a.note } : {}),
    ...(a.all ? { all: true } : {}),
    by: a.by === undefined ? "Ann" : a.by,
    at: NOW,
  };
  return {
    id: a.id,
    step: 2,
    group: "g",
    question: `About ${a.name ?? a.id}?`,
    why: "",
    ...(a.name ? { name: a.name } : {}),
    saw: [],
    basis: "person",
    choices: choices.map((c) => ({ key: c.key, label: c.label, ...(c.fields ? { fields: fieldsOf(c.fields, a) } : {}) })),
    fields: fieldsOf(ref.family.fields, a),
    backed: false,
    of: "0",
    state: a.state ?? "answered",
    answer,
    ...(a.modelId ? { modelId: a.modelId } : {}),
  };
}

export function sectionOf(id: string, asked: readonly Asked[], container?: { id: string; name: string }): InterviewSection {
  const cards = asked.map(cardOf);
  return {
    id,
    level: id === "about" ? null : (id.slice(0, 2) as "c1"),
    ...(container ? { container } : {}),
    title: id,
    state: "open",
    groups: [],
    lists: {},
    pages: [],
    cards,
    counts: { total: 0, answered: 0, unknown: 0, left: 0, standing: 0, cards: { total: 0, left: 0 } },
    ready: cards.filter((c) => c.state === "answered" && writesDraft(c.id, c.answer!.choice)).length,
  };
}

export function modelOf(ws: Workspace): InterviewModel {
  const idx = buildIndex(ws);
  return {
    elements: [...idx.elements.keys()].map((id) => {
      const e = elementSummary(idx, id);
      return {
        id,
        name: e.name,
        kind: idx.kindOf(id),
        parent: e.parentId,
        external: e.external,
        description: e.description,
        technology: e.technology,
        technologies: e.technologies,
        codePaths: e.codePaths,
        owner: e.owner,
        shownOwner: e.owner,
        archType: e.archType,
        keyCode: e.keyCode,
        linked: false,
      };
    }),
    relationships: [...idx.relationships.values()].map((r) => {
      const s = relationshipSummary(r);
      return { id: r.id, source: r.sourceId, target: r.destinationId, description: s.description, technologies: s.technologies };
    }),
  };
}

export interface Shop {
  dir: string;
  main: Project;
  drafts: Drafts;
  intake: Intake;
  evidence: Evidence;
  file: InterviewFile;
}

/** Code that is easy to ask about: two services with imports, a compose file, and packages of known services. */
export const SHOP_CODE: Record<string, string> = {
  "docker-compose.yml": 'services:\n  api:\n    build: ./api\n    ports: ["80:80"]\n    depends_on: [db]\n  worker:\n    build: ./worker\n  db:\n    image: postgres:16\n',
  "api/Dockerfile": "FROM node:22\n",
  "api/package.json": '{ "name": "shop-api", "description": "Takes the orders of the shop.", "dependencies": { "stripe": "1", "@acme/lib": "1" } }\n',
  "api/orders/index.ts": 'import { pay } from "../billing/pay";\nexport const placeOrder = () => pay();\n',
  "api/orders/util.ts": "export const a = 1;\n",
  "api/billing/pay.ts": "export function pay() { return 1; }\n",
  "api/billing/util.ts": "export const b = 1;\n",
  "api/hooks.ts": 'app.post("/webhooks/stripe", () => {});\nfetch("https://fraud.example.org/score");\n',
  "worker/Dockerfile": "FROM node:22\n",
  "worker/run.ts": "export const run = () => 1;\n",
  CODEOWNERS: "/api/ @shop/orders-team\n",
  "README.md": "# Shop\n\nSells tea to people who like tea.\n",
};

export function shop(o: { intake?: (i: Intake) => void; code?: Record<string, string> } = {}): Shop {
  const dir = tmpDir();
  for (const [rel, text] of Object.entries(o.code ?? SHOP_CODE)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  initProject(dir, { name: "Shop" });
  const intake = defaultIntake();
  intake.system.name = "Shop";
  o.intake?.(intake);
  writeIntake(dir, intake);
  const main = new Project(dir);
  return { dir, main, drafts: new Drafts(main), intake, evidence: scanRepo(new DiskCode(dir), intake), file: emptyInterview() };
}

/** What `loadInterview` would give, with these sections. `own`: null when C1 still has to make the system. */
export function loaded(s: Shop, sections: InterviewSection[], asked: readonly Asked[], own?: { id: string | null; name: string }): LoadedInterview {
  s.main.reloadIfChanged();
  const model = modelOf(s.main.workspace);
  const ours = model.elements.find((e) => e.kind === "softwareSystem" && !e.external);
  const file: InterviewFile = { ...s.file, answers: { ...s.file.answers, ...Object.fromEntries(sections.flatMap((x) => x.cards.map((c) => [c.id, c.answer!]))) } };
  const drafts = new Map(s.drafts.list().map((d) => [d.id, d.title]));
  const inputs: InterviewInputs = {
    evidence: s.evidence,
    open: s.evidence,
    analysis: { levels: [] } as unknown as Analysis,
    model,
    intake: s.intake,
    file,
    levels: { c1: false, c2: false, c3: false, c4: false },
    ignore: [],
    inputs: { base: "", roots: [], addBack: [] },
    stale: false,
    rootName: path.basename(s.dir),
    openDrafts: Object.fromEntries(Object.entries(file.drafts).flatMap(([id, d]) => (drafts.has(d.draftId) ? [[id, { draftId: d.draftId, title: drafts.get(d.draftId)! }]] : []))),
    ledger: readLedger(ledgerPath(s.main.dir)),
  };
  const plan: InterviewPlan = {
    sections,
    own: { sure: true, ...(own ?? { id: ours?.id ?? null, name: ours?.name ?? s.intake.system.name }) },
    proposals: new Map(asked.flatMap((a): [string, CardProposal][] => (a.proposal ? [[a.id, { base: "", now: {}, evidence: [], ...a.proposal }]] : []))),
    listedAs: new Map(),
    rescan: null,
    resume: null,
    dropped: [],
  };
  return { problem: null, file, inputs, plan };
}

/** The build of one section from literal cards. The answers and what was made are remembered, as interview.json does. */
export function build(
  s: Shop,
  section: string,
  asked: readonly Asked[],
  o: { others?: Record<string, Asked[]>; about?: Asked[]; own?: { id: string | null; name: string }; opts?: Partial<InterviewBuildOptions> } = {},
): InterviewBuildResult {
  const container = section.startsWith("c3:") ? modelOf(s.main.workspace).elements.find((e) => e.id === section.slice(3)) : undefined;
  const sections = [
    ...(o.about ? [sectionOf("about", o.about)] : []),
    ...Object.entries(o.others ?? {}).map(([id, list]) => sectionOf(id, list)),
    sectionOf(section, asked, container && { id: container.id, name: container.name }),
  ];
  const l = loaded(s, sections, [...(o.about ?? []), ...Object.values(o.others ?? {}).flat(), ...asked], o.own);
  const r = buildFromLoaded(s.drafts, new DiskCode(s.dir), l, { section, by: "Ann", now: NOW, ...o.opts });
  s.file = JSON.parse(fs.readFileSync(path.join(s.dir, "architecture", "import", "interview.json"), "utf-8")) as InterviewFile;
  return r;
}

/** Accepts what waits, applies the draft, and looks at main again. */
export function applyAll(s: Shop, r: InterviewBuildResult): void {
  const review = JSON.parse(fs.readFileSync(path.join(s.dir, "architecture", "import", "reviews", `${r.draftId}.json`), "utf-8")) as { items: Record<string, { decision: string }> };
  for (const [key, item] of Object.entries(review.items)) if (item.decision === "pending") setDecision(s.drafts, r.draftId, key, "accepted", "Tester");
  const out = s.drafts.apply(r.draftId);
  if (out.kept) throw new Error("The draft was kept.");
  s.main.reloadIfChanged();
}

// ---- cards that many tests need

export const facts = (s: Shop, test: (f: Evidence["facts"][number]) => boolean) => s.evidence.facts.filter(test).map((f) => ({ kind: "scan" as const, fact: f.id }));

export const stripe = (s: Shop, a: Partial<Asked> = {}): Asked => ({
  id: "c1:system:Stripe",
  choice: "yes",
  name: "Stripe",
  values: { description: "Payments service" },
  taken: { description: "scan" },
  proposal: {
    base: "Stripe",
    object: { type: "system", name: "Stripe", external: true, archType: "cloud", technologies: [], codePaths: [] },
    evidence: facts(s, (f) => f.system === "Stripe"),
  },
  ...a,
});

export const part = (s: Shop, key: string, a: Partial<Asked> = {}): Asked => ({
  id: `c2:${key}`,
  choice: "yes",
  name: key,
  values: { technology: "TypeScript", description: "" },
  taken: { technology: "scan" },
  proposal: { base: key, object: { type: "container", name: key, parent: "own", technologies: ["TypeScript"], codePaths: [key] }, evidence: facts(s, (f) => f.level === "c2" && f.name === key) },
  ...a,
});

export const component = (s: Shop, folder: string, container: string, a: Partial<Asked> = {}): Asked => {
  const name = folder.slice(folder.lastIndexOf("/") + 1);
  const title = name[0]!.toUpperCase() + name.slice(1);
  return {
    id: `c3:${folder}`,
    choice: "yes",
    name: folder,
    values: { technology: "TypeScript", description: "" },
    taken: { technology: "scan" },
    proposal: {
      base: name,
      object: { type: "component", name: title, parent: `el:${container}`, technologies: ["TypeScript"], codePaths: [folder] },
      evidence: facts(s, (f) => f.kind === "component-dir" && f.path === folder),
    },
    ...a,
  };
};
