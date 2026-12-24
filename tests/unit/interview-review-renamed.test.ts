/** A part that is on main under another name than BMO's is not asked for again by BMO's stored answer (COD-17, Wave 15b): on C1, C2 and C3, by its folder or by what BMO points to. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { cardIds } from "../../src/import/interviewFamilies.js";
import type { ImportEvidence, ImportFile, ImportObject, ImportRelationship } from "../../src/shared/types.js";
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
  "package.json": JSON.stringify({ name: "shop", dependencies: { stripe: "1.0.0" } }, null, 2),
  "compose.yml": "services:\n  web:\n    build: ./web\n    depends_on: [api, db]\n  api:\n    build: ./api\n  db:\n    image: postgres:16\n",
  "web/Dockerfile": "FROM node:20\n",
  "web/src/index.ts": "import Stripe from 'stripe';\nexport function start(): void { new Stripe('x'); }\n",
  "api/Dockerfile": "FROM node:20\n",
  "api/src/prices.ts": "export function price(): number {\n  return 3;\n}\n",
  "api/src/orders/a.ts": "import { b } from '../stock/b.js';\nexport function a() { return b(); }\n",
  "api/src/orders/c.ts": "export function c() { return 1; }\n",
  "api/src/stock/b.ts": "export function b() { return 1; }\n",
  "api/src/stock/d.ts": "export function d() { return 1; }\n",
  "tools/night.ts": "export const night = 1;\n",
  "tools/day.ts": "export const day = 1;\n",
};
const thing = (type: ImportObject["type"], name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type, name, ...o });
const part = (name: string, ...codePaths: string[]): ImportObject => thing("container", name, { codePaths });
const rel = (source: string, target: string, description: string): ImportRelationship => ({ source, target, description });
const lines = (path: string, from: number, to = from): ImportEvidence => ({ kind: "file", path, lines: [from, to] });

function keep(w: Walk, level: "c1" | "c2" | "c3", objects: ImportObject[], relationships: ImportRelationship[] = []): void {
  const file: ImportFile = { schemaVersion: 1, level, objects, relationships };
  const run = { task: "import-level", level, by: "Ann", template: "import-level@4.0.0", backend: "api", model: "a model", ...(level === "c3" ? { container: "api" } : {}) } as const;
  const made = keepForCards({ project: w.main, drafts: w.drafts, disk: new DiskCode(w.dir) }, run, file, [], { values: [], complete: true });
  if (!made.stored) throw new Error(made.reason);
}
/** A project whose C1, and for C3 also C2, is on main. */
function at(level: "c2" | "c3", repo: Record<string, string> = REPO): Walk {
  const w = new Walk(tmpDir(), repo).begin();
  w.approve("c1");
  w.bring("c1");
  if (level === "c2") return w;
  w.approve("c2");
  w.bring("c2");
  return w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
}
/** What only BMO found, and nobody has answered. */
const open = (w: Walk, section: string): string[] => w.section(section).cards.flatMap((c) => (c.id.startsWith("bmo:") && c.state === "open" ? [c.id] : []));

describe("a part of BMO's answer that is on main under another name", () => {
  const said = [part("Price API", "api"), part("Web shop", "web")] as const;
  const line = rel("web-shop", "price-api", "Asks for prices");

  it("is not asked for again when a person took dp's names, nor is the line between the two", () => {
    const w = at("c2");
    keep(w, "c2", [...said], [line]);
    expect(open(w, "c2")).toEqual([]);
    w.approve("c2");
    w.bring("c2");
    expect(w.names()).toEqual(expect.arrayContaining(["api", "web"]));
    expect(open(w, "c2")).toEqual([]);
  });

  it("is not asked for again when a person typed another", () => {
    const w = at("c2");
    keep(w, "c2", [...said], [line]);
    w.say("c2:api", "rename", { name: "Backend" }).say("c2:web", "rename", { name: "Shop front" }).say("c2:line:web>api", "yes", { label: "Reads the prices from" });
    w.bring("c2");
    expect(w.names()).toEqual(expect.arrayContaining(["Backend", "Shop front"]));
    expect(open(w, "c2")).toEqual([]);
  });

  it("is known by what BMO points to, where it has no folder", () => {
    const w = at("c2");
    keep(w, "c2", [thing("container", "Order store", { evidence: [lines("compose.yml", 7, 8)] })]);
    w.approve("c2");
    w.bring("c2");
    expect(w.names()).toContain("db");
    expect(open(w, "c2")).toEqual([]);
  });

  it("is known on C3", () => {
    const w = at("c3");
    const parts = [thing("component", "Order desk", { parent: "api", codePaths: ["api/src/orders"] }), thing("component", "Stock room", { parent: "api", codePaths: ["api/src/stock"] })];
    keep(w, "c3", parts, [rel("order-desk", "stock-room", "Looks up stock in")]);
    expect(open(w, "c3:api")).toEqual([]);
    w.approve("c3:api");
    w.bring("c3:api");
    expect(w.names()).toEqual(expect.arrayContaining(["Orders", "Stock"]));
    expect(open(w, "c3:api")).toEqual([]);
  });

  it("is known on C1", () => {
    const w = new Walk(tmpDir(), REPO).begin();
    keep(w, "c1", [thing("system", "Shop"), thing("system", "Payment provider", { external: true, evidence: [lines("package.json", 4)] })], [rel("shop", "payment-provider", "Takes payments with")]);
    expect(open(w, "c1")).toEqual([]);
    w.approve("c1");
    w.bring("c1");
    expect(w.names()).toContain("Stripe");
    expect(open(w, "c1")).toEqual([]);
  });

  it("is known when it is a folder that belonged to nothing, or all the code there is", () => {
    const w = at("c2");
    keep(w, "c2", [part("Nightly tools", "tools")]);
    expect(open(w, "c2")).toEqual([]);
    w.say(cardIds.folder("tools"), "own", { name: "Clean up" });
    w.bring("c2");
    expect(w.names()).toContain("Clean up");
    expect(open(w, "c2")).toEqual([]);

    const root = at("c2", { "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 1;\n" });
    keep(root, "c2", [part("Tea machine", ".")]);
    expect(open(root, "c2")).toEqual([]);
    root.say(cardIds.root, "one", { name: "Kettle" });
    root.bring("c2");
    expect(root.names()).toContain("Kettle");
    expect(open(root, "c2")).toEqual([]);
  });

  it("takes with it a line that a person said no to", () => {
    const w = at("c2");
    keep(w, "c2", [part("Price API", "api"), thing("container", "Order store", { evidence: [lines("compose.yml", 7, 8)] })], [rel("price-api", "order-store", "Keeps the prices in")]);
    const line = "bmo:c2:line:price-api>order-store";
    expect(open(w, "c2")).toEqual([line]);
    w.say(line, "no");
    w.approve("c2");
    w.bring("c2");
    expect(open(w, "c2")).toEqual([]);
  });

  it("is still asked for when it is another part in the same folder", () => {
    const w = at("c2");
    keep(w, "c2", [part("Price API", "api"), part("Price worker", "api")]);
    expect(open(w, "c2")).toEqual(["bmo:c2:object:price-worker"]);
    w.approve("c2");
    w.bring("c2");
    expect(open(w, "c2")).toEqual(["bmo:c2:object:price-worker"]);
    // BMO says that the part of main is there, so the other is not that one.
    keep(w, "c2", [part("Price API", "api"), { ...part("api", "api"), description: "Has the prices." }]);
    expect(open(w, "c2")).toEqual(["bmo:c2:object:price-api"]);
  });
});
