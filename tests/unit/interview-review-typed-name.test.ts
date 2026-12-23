/** A part only BMO found, approved under a name the person typed, when BMO's next answer calls it by that name (COD-17, Wave 15b): neither it nor its lines are asked about again. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { DONT_KNOW, type ImportFile, type ImportObject, type ImportRelationship } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Walk } from "./interviewWalkFixture.js";

beforeEach(() => {
  // The key of the suggestions is made in the settings folder of the account.
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  // Each answer of a person comes after BMO's: the clock of the walk starts a day later.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T09:00:00Z") });
  return () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  };
});

const REPO = {
  "compose.yml": "services:\n  web:\n    build: ./web\n  api:\n    build: ./api\n",
  "web/Dockerfile": "FROM node:20\n",
  "web/src/index.ts": "export function start(): void {}\n",
  "api/Dockerfile": "FROM node:20\n",
  "api/src/mail.ts": "export const mail = 1;\n",
  "api/src/orders/a.ts": "import { b } from '../stock/b.js';\nexport function a() { return b(); }\n",
  "api/src/orders/c.ts": "export function c() { return 1; }\n",
  "api/src/stock/b.ts": "export function b() { return 1; }\n",
  "api/src/stock/d.ts": "export function d() { return 1; }\n",
};
const thing = (type: ImportObject["type"], name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type, name, ...o });
const rel = (source: string, target: string, description: string): ImportRelationship => ({ source, target, description });

type Level = "c1" | "c2" | "c3";
function keep(w: Walk, level: Level, objects: ImportObject[], relationships: ImportRelationship[]): void {
  const file: ImportFile = { schemaVersion: 1, level, objects, relationships };
  const run = { task: "import-level", level, by: "Ann", template: "import-level@4.0.0", backend: "api", model: "a model", ...(level === "c3" ? { container: "api" } : {}) } as const;
  const made = keepForCards({ project: w.main, drafts: w.drafts, disk: new DiskCode(w.dir) }, run, file, [], { values: [], complete: true });
  if (!made.stored) throw new Error(made.reason);
}
function at(level: Level): Walk {
  const w = new Walk(tmpDir(), REPO).begin();
  if (level === "c1") return w;
  w.approve("c1");
  w.bring("c1");
  if (level === "c2") return w;
  w.approve("c2");
  w.bring("c2");
  return w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
}
/** BMO's cards of a section, with how each stands. */
const cards = (w: Walk, section: string): string[] => w.section(section).cards.flatMap((c) => (c.id.startsWith("bmo:") ? [`${c.id} ${c.state}`] : []));

/** What each level needs to tell the same story: the other end of the line, and the part only BMO found. */
const LEVELS = [
  { level: "c1", section: "c1", end: thing("system", "Shop"), slug: "own", found: (name: string) => thing("system", name, { external: true }) },
  { level: "c2", section: "c2", end: thing("container", "api", { codePaths: ["api"] }), slug: "api", found: (name: string) => thing("container", name) },
  {
    level: "c3",
    section: "c3:api",
    end: thing("component", "Orders", { parent: "api", codePaths: ["api/src/orders"] }),
    slug: "orders",
    found: (name: string) => thing("component", name, { parent: "api", evidence: [{ kind: "file", path: "api/src/mail.ts" }] }),
  },
] as const;

describe.each(LEVELS)("a part of BMO's that a person approved under a name of their own ($level)", ({ level, section, end, slug, found }) => {
  const [part, line] = [`bmo:${section}:object:mailer`, `bmo:${section}:line:${slug}>mailer`];
  const says = (name: string): [ImportObject[], ImportRelationship[]] => [[end, found(name)], [rel(end.id, found(name).id, `Sends letters with ${name}`)]];

  it("is known by it also after it was rejected in the review of the draft", () => {
    const w = at(level);
    keep(w, level, ...says("Mailer"));
    w.say(part, "yes", { name: "Mail sender" }).say(line, "yes").approve(section);
    const { draftId } = w.build(section);
    w.reject(draftId, Object.entries(w.review(draftId)).find(([, i]) => i.name === "Mail sender")![0]);
    keep(w, level, ...says("Mail sender"));
    expect(cards(w, section)).toEqual([`${part} changed`, `${line} changed`]);
  });

  it("is known by that name in BMO's next answer, and so is its line", () => {
    const w = at(level);
    keep(w, level, ...says("Mailer"));
    expect(cards(w, section)).toEqual([`${part} open`, `${line} open`]);
    w.say(part, "yes", { name: "Mail sender" }).say(line, "yes");
    keep(w, level, ...says("Mail sender"));
    expect(cards(w, section)).toEqual([`${part} answered`, `${line} answered`]);
    w.approve(section);
    const { draftId, held } = w.build(section);
    expect(held).toEqual([]);
    const { objects, relationships } = w.importFile(draftId);
    const { id } = objects.find((o) => o.name === "Mail sender")!;
    expect(relationships.filter((r) => r.target === id).map((r) => r.description)).toEqual(["Sends letters with Mailer"]);
    // The same once both are on main, whatever BMO calls it.
    w.apply(draftId).scan();
    for (const name of ["Mail sender", "Mailer"]) {
      keep(w, level, ...says(name));
      expect(cards(w, section), name).toEqual([`${part} inModel`, `${line} inModel`]);
    }
  });

  it("takes with it what a person said no to, or does not know", () => {
    for (const choice of ["no", DONT_KNOW]) {
      const w = at(level);
      keep(w, level, ...says("Mailer"));
      w.say(part, "yes", { name: "Mail sender" }).say(line, choice);
      const stays = cards(w, section)[1];
      expect(stays).not.toMatch(/open/);
      keep(w, level, ...says("Mail sender"));
      expect(cards(w, section)).toEqual([`${part} answered`, stays]);
      w.bring(section);
      for (const name of ["Mail sender", "Mailer"]) {
        keep(w, level, ...says(name));
        expect(cards(w, section), name).toEqual([`${part} inModel`, stays]);
      }
    }
  });

  it("is another one when it is of another kind or has another name", () => {
    const w = at(level);
    keep(w, level, ...says("Mailer"));
    w.say(part, "yes", { name: "Mail sender" }).say(line, "yes");
    keep(w, level, ...says("Letter box"));
    expect(cards(w, section)).toEqual([`bmo:${section}:object:letter-box open`, `${part} answered`, `bmo:${section}:line:${slug}>letter-box open`, `${line} answered`]);
  });
});
