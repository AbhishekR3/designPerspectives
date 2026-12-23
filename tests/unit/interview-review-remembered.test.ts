/** A line only BMO found that ends at a package, once every scan knows that package as a system (COD-17, Wave 15b): it follows the system to its new card and is built. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepForCards } from "../../src/assistant/interviewKeep.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { updateElement } from "../../src/core/modelEdits.js";
import { cardIds } from "../../src/import/interviewFamilies.js";
import type { ImportFile, ImportObject, ImportRelationship } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Walk } from "./interviewWalkFixture.js";

beforeEach(() => {
  // The key of the suggestions is made in the settings folder of the account.
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const DEP = cardIds.package("npm", "acme-crm");
const CRM = cardIds.system("Acme CRM");
const CUSTOMER = cardIds.person("customers");
const LINE = "bmo:c1:line:customer>acme-crm";
const BACK = "bmo:c1:line:acme-crm>customer";

const thing = (type: ImportObject["type"], name: string, o: Partial<ImportObject> = {}): ImportObject => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), type, name, ...o });
const rel = (source: string, target: string, description: string): ImportRelationship => ({ source, target, description });

/** A package a person calls "Acme CRM" and has known in every scan, and a line each way between it and the customers that only BMO found. */
function answered(): Walk {
  const w = new Walk(tmpDir(), { "package.json": '{"name":"shop","dependencies":{"acme-crm":"1.0.0"}}', "a.js": "1\n" }).begin({ who: ["customers"] });
  w.say(cardIds.packages("."), "some", { items: { yes: ["npm:acme-crm"], no: [] } });
  w.say(DEP, "system", { name: "Acme CRM", remember: { yes: ["yes"], no: [] } });
  w.say(cardIds.line(DEP), "yes", { label: "Reads complaints from", way: "out" });
  w.say(CUSTOMER, "yes", { label: "Orders tea in" });
  const file: ImportFile = {
    schemaVersion: 1,
    level: "c1",
    objects: [thing("system", "Shop"), thing("person", "Customer"), thing("system", "Acme CRM", { external: true })],
    relationships: [rel("customer", "acme-crm", "Writes complaints in"), rel("acme-crm", "customer", "Sends answers to")],
  };
  const asked = { task: "import-level", level: "c1", by: "Ann", template: "import-level@4.0.0", backend: "api", model: "a model" } as const;
  keepForCards({ project: w.main, drafts: w.drafts, disk: new DiskCode(w.dir) }, asked, file, [], { values: [], complete: true });
  expect(w.ids("c1").filter((id) => id.startsWith("bmo:"))).toEqual([BACK, LINE]);
  return w.say(LINE, "yes").say(BACK, "yes");
}
const linesOf = (w: Walk, draftId: string): string[] => w.importFile(draftId).relationships.map((r) => `${r.source} > ${r.target}: ${r.description}`);

describe("a line of BMO's whose package becomes a system", () => {
  it("ends at the card of the system after the next scan, is called by its name, and is built", () => {
    const w = answered();
    expect(w.answer(LINE)!.bmo).toMatchObject({ to: `card:${DEP}` });
    const first = w.build("c1");
    const lines = linesOf(w, first.draftId);
    expect(first.held).toEqual([]);
    expect(lines).toContain("customer > acme-crm: Writes complaints in");
    w.drafts.remove(first.draftId);

    w.scan();
    expect(w.answer(LINE)!.bmo).toMatchObject({ from: `card:${CUSTOMER}`, to: `card:${CRM}` });
    expect(w.answer(BACK)!.bmo).toMatchObject({ from: `card:${CRM}`, to: `card:${CUSTOMER}` });
    expect(w.card(LINE)).toMatchObject({ state: "answered", question: 'BMO found a line from "Customer" to "Acme CRM". Is it right?' });
    // What BMO said is still there, and is not asked a second time.
    expect(w.ids("c1").filter((id) => id.startsWith("bmo:"))).toEqual([BACK, LINE]);
    const again = w.build("c1");
    expect(again.held).toEqual([]);
    expect(linesOf(w, again.draftId)).toEqual(lines);
  });

  it("goes on by what is on main, whatever that is called by now", () => {
    const w = answered();
    w.apply(w.build("c1").draftId);
    const { id } = w.element("Acme CRM");
    w.edit((ws, sidecar) => updateElement(ws, sidecar, id, { name: "Our CRM" })).scan();
    expect(w.answer(LINE)!.bmo).toMatchObject({ to: `card:${DEP}` });
    expect([LINE, BACK].map((x) => w.card(x).state)).toEqual(["inModel", "inModel"]);
  });
});
