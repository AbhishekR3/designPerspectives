/** The import interview over days (COD-17, Wave 15a): drafts applied, main edited by hand in between, the repository changed and scanned again. What a person changed or deleted stays that way, nothing is made twice, and a new scan reopens only what changed. */

import { beforeEach, describe, expect, it } from "vitest";
import { tmpDir } from "./helpers.js";
import { REPOS, Walk, type Repo } from "./interviewWalkFixture.js";
import { levelSetup } from "../../src/assistant/importTasks.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { deleteElement, deleteRelationship, moveElement, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { currentAnalysis } from "../../src/import/importStatus.js";
import { readIntake } from "../../src/import/intake.js";
import { TEXTS } from "../../src/import/interviewTexts.js";

const SHOP = REPOS["services from one build"]!;
const start = (repo: Repo = SHOP): Walk => new Walk(tmpDir(), repo).begin();

/** Why a build is refused, with what it says of each answer. */
function refused(w: Walk, section: string): InterviewBuildRefused {
  try {
    w.build(section);
  } catch (e) {
    if (e instanceof InterviewBuildRefused) return e;
    throw e;
  }
  throw new Error(`The draft of ${section} was made.`);
}
const ready = (w: Walk, section: string): number => w.section(section).ready;
const outside = (...rows: Record<string, string>[]) => ({ rows: rows.map((r) => ({ way: "out", ...r })) });
/** Answers one more question that has nothing to do with the rest, so that there is something to build. */
const addStatusPage = (w: Walk): Walk => w.say("c1:ask:support", "some", { rows: [{ name: "Status page", what: "Reports outages to" }] });

describe("main edited by hand after a draft was applied", () => {
  let w: Walk;
  beforeEach(() => {
    w = start();
    w.approve("c1");
    w.approve("c1"); // the lines and what else the systems opened
    w.say("c1:ask:outside", "some", outside({ name: "Bank", what: "Sends money to" }, { name: "Tax office", what: "Files taxes with" }));
    w.bring("c1");
  });

  it("a deleted system does not come back, its card says so, and an answer given again brings it back once", () => {
    w.edit((ws) => deleteElement(ws, "stripe"));
    expect(w.card("c1:system:Stripe")).toMatchObject({ state: "changed", answer: { choice: "yes" } });
    expect(w.card("c1:system:Stripe").note).toContain("Stripe");
    expect(ready(w, "c1")).toBe(0);
    expect(refused(w, "c1").message).toBe(TEXTS.nothingNew);
    w.scan();
    expect(ready(w, "c1")).toBe(0);
    expect(w.names()).not.toContain("Stripe");

    w.say("c1:system:Stripe", "yes");
    expect(w.card("c1:system:Stripe").state).toBe("answered");
    // Its line went with it, and comes back with it.
    expect(ready(w, "c1")).toBe(2);
    const r = w.bring("c1");
    expect(r.report.created.map((x) => x.name)).toEqual(["Stripe", "Shop → Stripe: Sends payment requests to"]);
    expect(w.names()).toEqual(["Bank", "Shop", "Stripe", "Tax office"]);
    expect(ready(w, "c1")).toBe(0);
  });

  it("answers given for other things meanwhile do not bring it back", () => {
    w.edit((ws) => deleteElement(ws, "stripe"));
    addStatusPage(w).bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop", "Status page", "Tax office"]);
    expect(w.card("c1:system:Stripe").state).toBe("changed");
  });

  it("while the next draft is open, the question of a deleted system is open too, and the draft counts it as not in it", () => {
    w.edit((ws) => deleteElement(ws, "stripe"));
    const cards = () => w.section("c1").cards.map((c) => [c.id, c.state]);
    addStatusPage(w);
    const before = { card: w.card("c1:system:Stripe"), cards: cards(), ready: ready(w, "c1") };
    expect(before.card.state).toBe("changed");
    const r = w.build("c1");
    expect(w.section("c1").draft?.draftId).toBe(r.draftId);
    expect(w.importFile(r.draftId).objects.map((o) => o.name)).not.toContain("Stripe");
    // Main is as it was, so a draft that waits changes nothing in what is asked.
    expect({ card: w.card("c1:system:Stripe"), cards: cards(), ready: ready(w, "c1") }).toEqual(before);

    // Answered again while the draft is open: it waits for the next draft.
    w.say("c1:system:Stripe", "yes");
    expect(w.card("c1:system:Stripe").state).toBe("answered");
    w.apply(r.draftId).scan();
    // That answer is newer than the draft, which did not hold it.
    expect(w.card("c1:system:Stripe").state).toBe("answered");
    expect(w.bring("c1").report.created.map((x) => x.name)).toContain("Stripe");
    expect(w.names()).toEqual(["Bank", "Shop", "Status page", "Stripe", "Tax office"]);
  });

  it("a system deleted while a draft is open is asked again at once, whatever becomes of the draft", () => {
    const r = addStatusPage(w).build("c1");
    expect(w.card("c1:system:Stripe").state).toBe("inModel");
    w.edit((ws) => deleteElement(ws, "stripe"));
    expect(w.card("c1:system:Stripe").state).toBe("changed");
    w.drafts.remove(r.draftId);
    expect(w.card("c1:system:Stripe").state).toBe("changed");
    const names = w.importFile(w.build("c1").draftId).objects.map((o) => o.name);
    expect(names).toContain("Status page");
    expect(names).not.toContain("Stripe");
  });

  it("the first draft of a section says nothing of main while it is open, and the file remembers the one before", () => {
    const first = w.file.drafts.c1!;
    expect(first).toEqual({ draftId: first.draftId, at: first.at });
    const second = addStatusPage(w).build("c1");
    expect(w.file.drafts.c1).toEqual({ draftId: second.draftId, at: w.file.drafts.c1!.at, before: first.at });
    expect(w.file.drafts.c1!.at > first.at).toBe(true);
    w.approve("c2");
    w.build("c2");
    expect(w.file.drafts.c2).not.toHaveProperty("before");
    expect(w.section("c2").cards.filter((c) => c.state === "changed")).toEqual([]);
  });

  it("a deleted line does not come back, and answering its card again draws it again", () => {
    w.edit((ws) => deleteRelationship(ws, "shop--stripe"));
    expect(w.card("c1:system:Stripe~line").state).toBe("changed");
    expect(ready(w, "c1")).toBe(0);
    w.say("c1:system:Stripe~line", "yes");
    w.bring("c1");
    expect(w.lines()).toContain("Shop -> Stripe: Sends payment requests to");
    expect(w.lines()).toHaveLength(3);
  });

  it("a row whose thing was deleted is not made again by the rows beside it", () => {
    w.edit((ws) => deleteElement(ws, "bank"));
    expect(w.card("c1:ask:outside")).toMatchObject({ state: "changed", answer: { values: { rows: [{ name: "Bank" }, { name: "Tax office" }] } } });
    expect(w.card("c1:ask:outside").note).toContain("Bank");
    expect(ready(w, "c1")).toBe(0);
    // Without the row it is done.
    w.say("c1:ask:outside", "some", outside({ name: "Tax office", what: "Files taxes with" }));
    expect(w.card("c1:ask:outside").state).toBe("answered");
    expect(ready(w, "c1")).toBe(0);
    addStatusPage(w).bring("c1");
    expect(w.names()).toEqual(["Shop", "Status page", "Stripe", "Tax office"]);
  });

  it("a row whose line was deleted is asked again, and draws it once it is saved again as it is", () => {
    w.edit((ws) => deleteRelationship(ws, "shop--tax-office"));
    expect(w.card("c1:ask:outside").state).toBe("changed");
    expect(ready(w, "c1")).toBe(0);
    w.save({ answers: { "c1:ask:outside": { choice: "some", of: "-", values: w.answer("c1:ask:outside")!.values! } } }, "Ben");
    expect(w.answer("c1:ask:outside")!.by).toBe("Ben");
    w.bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop", "Stripe", "Tax office"]);
    expect(w.lines()).toContain("Shop -> Tax office: Files taxes with");
  });

  it("a line with another label by hand is that line, of a card and of a row", () => {
    w.edit((ws) => {
      updateRelationship(ws, "shop--bank", { description: "Pays out through" });
      updateRelationship(ws, "shop--stripe", { description: "Charges cards with" });
    });
    expect(ready(w, "c1")).toBe(0);
    addStatusPage(w).bring("c1");
    expect(w.lines()).toEqual(["Shop -> Bank: Pays out through", "Shop -> Stripe: Charges cards with", "Shop -> Tax office: Files taxes with", "Status page -> Shop: Reports outages to"]);
  });

  it("a renamed thing is still what the answer made, in any alphabet", () => {
    const [bank, tax] = w.answer("c1:ask:outside")!.values!.rows as Record<string, string>[] as [Record<string, string>, Record<string, string>];
    w.say("c1:ask:outside", "some", outside(bank, tax, { name: "支払い", what: "Asks" }, { name: "倉庫", what: "Tells" }));
    w.bring("c1");
    const id = w.element("支払い").id;
    w.edit((ws, sc) => {
      updateElement(ws, sc, id, { name: "Payments desk" });
      updateElement(ws, sc, "bank", { name: "House bank", description: "By hand" });
      updateElement(ws, sc, "stripe", { name: "Card payments" });
      updateElement(ws, sc, "shop", { name: "Web shop" });
    });
    expect(ready(w, "c1")).toBe(0);
    addStatusPage(w).bring("c1");
    expect(w.names()).toEqual(["Card payments", "House bank", "Payments desk", "Status page", "Tax office", "Web shop", "倉庫"]);
    expect(w.element("House bank").description).toBe("By hand");
    expect(w.lines()).toHaveLength(6);
  });

  it("a deleted thing whose name makes no ID is not taken for the next one of that kind", () => {
    const [bank, tax] = w.answer("c1:ask:outside")!.values!.rows as Record<string, string>[];
    const all = outside(bank!, tax!, { name: "支払い", what: "Asks" });
    w.say("c1:ask:outside", "some", all).bring("c1");
    w.edit((ws) => deleteElement(ws, w.element("支払い").id));
    w.say("c1:ask:support", "some", { rows: [{ name: "倉庫", what: "Tells" }] }).bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop", "Stripe", "Tax office", "倉庫"]);
    expect(w.card("c1:ask:outside").state).toBe("changed");
    w.say("c1:ask:outside", "some", all).bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop", "Stripe", "Tax office", "倉庫", "支払い"].sort());
    expect(w.lines()).toEqual(expect.arrayContaining(["Shop -> 支払い: Asks", "倉庫 -> Shop: Tells"]));
  });

  it("our own system deleted: C1 makes it again with its lines, since nothing can be built without it", () => {
    const lines = w.lines();
    w.edit((ws) => {
      deleteElement(ws, "shop");
      deleteElement(ws, "stripe");
    });
    expect(w.section("c2")).toMatchObject({ state: "waiting" });
    w.bring("c1");
    expect(w.names()).toEqual(["Bank", "Shop", "Tax office"]);
    expect(w.lines()).toEqual(lines.filter((l) => !l.includes("Stripe")));
    expect(w.section("c2").state).toBe("open");
  });
});

describe("values of a part edited by hand", () => {
  let w: Walk;
  beforeEach(() => {
    w = start();
    w.bring("c1");
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    w.approve("c2");
    w.say("c2:site", "yes").say("c2:site~owner", "yes");
    w.say("c2:site~about", "set", { description: "The page people open" });
    w.bring("c2");
  });

  it("an owner a person changed stays, until the card is answered again", () => {
    expect(w.card("c2:site~owner").state).toBe("inModel");
    w.edit((ws, sc) => updateElement(ws, sc, "site", { owner: "Marta" }));
    expect(w.card("c2:site~owner").state).toBe("changed");
    expect(ready(w, "c2")).toBe(0);
    w.say("c2:site~owner", "yes");
    expect(ready(w, "c2")).toBe(1);
    expect(w.bring("c2").report.updated).toMatchObject([{ id: "site", fields: ["owner"] }]);
    expect(w.element("site").properties?.["dp.owner"]).toBe("@shop/web");
    expect(ready(w, "c2")).toBe(0);
  });

  it("a description a person emptied stays empty, until the card is answered again", () => {
    w.edit((ws, sc) => updateElement(ws, sc, "site", { description: "" }));
    expect(w.card("c2:site~about").state).toBe("changed");
    expect(ready(w, "c2")).toBe(0);
    w.say("c2:site~about", "set", { description: "The page people open" });
    expect(ready(w, "c2")).toBe(1);
    w.bring("c2");
    expect(w.element("site").description).toBe("The page people open");
  });

  it("a description a person wrote stays, whatever else is built", () => {
    w.edit((ws, sc) => updateElement(ws, sc, "site", { description: "Mine", technology: "Rust" }));
    w.say("c2:ask:stores", "some", { rows: [{ name: "Exports", kind: "storage", by: "card:c2:api", what: "Writes the nightly export to" }] });
    w.bring("c2");
    expect(w.element("site")).toMatchObject({ description: "Mine", technology: "Rust" });
    expect(w.names()).toContain("Exports");
  });

  it("a deleted container stays deleted, with its lines", () => {
    w.edit((ws) => deleteElement(ws, "cache"));
    expect(w.card("c2:cache").state).toBe("changed");
    expect(ready(w, "c2")).toBe(0);
  });

  it("what was said of a deleted container waits for nothing, and comes back with it", () => {
    w.edit((ws) => deleteElement(ws, "site"));
    expect(w.card("c2:site").state).toBe("changed");
    // Its owner and its description were answered too: no draft is offered for them alone.
    expect(ready(w, "c2")).toBe(0);
    expect(refused(w, "c2").message).toBe(TEXTS.nothingNew);
    w.say("c2:site", "yes");
    w.bring("c2");
    expect(w.element("site")).toMatchObject({ description: "The page people open", properties: { "dp.owner": "@shop/web" } });
    expect(ready(w, "c2")).toBe(0);
  });

  it("a component moved to another container is not made again where it was", () => {
    w.say("c3:ask:choose", "set", { containers: { yes: ["el:api"], no: [] } });
    w.scan();
    w.say("c3:ask:api:missing", "some", { rows: [{ name: "Rules", path: "app/orders/rules.py" }] });
    w.approve("c3:api");
    w.bring("c3:api");
    w.edit((ws) => {
      moveElement(ws, "rules", "site");
      moveElement(ws, "billing", "site");
    });
    expect(ready(w, "c3:api")).toBe(0);
    w.say("c3:ask:api:missing", "some", {
      rows: [
        { name: "Rules", path: "app/orders/rules.py" },
        { name: "Entry", path: "app/main.py" },
      ],
    });
    expect(w.bring("c3:api").report.created.map((x) => x.name)).toEqual(["Entry"]);
    expect(w.names().filter((n) => n === "Rules" || n === "Billing")).toEqual(["Billing", "Rules"]);
    expect(w.element("Rules").parent).toBe("site");
  });
});

/** What the cards of some sections say, without what a new line number may change. */
const states = (w: Walk, ...sections: string[]): Record<string, string> =>
  Object.fromEntries(
    w
      .plan()
      .sections.filter((s) => sections.includes(s.id))
      .flatMap((s) => s.cards.map((c) => [c.id, c.state])),
  );
/** The candidates with this status in the readiness analysis, and the ones BMO's level setup takes for rejected. */
const analysed = (w: Walk): Record<string, string> =>
  Object.fromEntries(currentAnalysis(w.main, w.drafts, readIntake(w.dir).intake)!.analysis.levels.flatMap((l) => l.items.map((c) => [c.id, c.status])));
const forBmo = (w: Walk, level: "c1" | "c2" | "c3", container?: string): string[] => levelSetup(w.main, new DiskCode(w.dir), { level, ...(container ? { container } : {}) }).rejected;

/** Every text file with two lines on top, so that nothing stands on the line it stood on, and one file more. */
function movedDown(repo: Repo): Repo {
  const comment = (f: string): string | null => (/\.(yml|yaml|txt|example)$|CODEOWNERS$/.test(f) ? "# note\n\n" : /\.py$/.test(f) ? "# note\n\n" : /\.js$/.test(f) ? "// note\n\n" : null);
  return { ...Object.fromEntries(Object.entries(repo).flatMap(([f, text]) => (comment(f) === null ? [] : [[f, comment(f)! + text]]))), "app/orders/more.py": "MORE = 1\n" };
}

/** Which containers to look inside, asked where several have code. */
const lookInside = (w: Walk, ...ids: string[]): Walk => w.say("c3:ask:choose", "set", { containers: { yes: ids.map((id) => `el:${id}`), no: [] } });

describe("a new scan", () => {
  it("leaves what was rejected rejected: in the interview, in the analysis and in what BMO is asked", () => {
    const w = start();
    w.say("c1:system:Stripe", "no");
    w.say("c1:ask:outside", "some", outside({ name: "Bank", what: "Sends money to" }));
    w.bring("c1");
    w.say("c2:shared:app", "one", { keep: "card:c2:api" }); // the worker and the scheduler are no parts of their own
    w.say("c2:db", "no").say("c2:mail", "no");
    w.approve("c2");
    w.bring("c2");
    lookInside(w, "api").say("c3:app/billing", "no");
    w.approve("c3:api");
    w.bring("c3:api");

    const said = ["c1:system:Stripe", "c2:worker", "c2:scheduler", "c2:db", "c2:mail", "c3:app/billing"];
    const all = (): void => {
      expect(said.map((id) => analysed(w)[id])).toEqual(said.map(() => "rejected"));
      expect(forBmo(w, "c1").sort()).toEqual([...said].sort());
      expect(forBmo(w, "c3", "api")).toContain("c3:app/billing");
      expect(states(w, "c1", "c2", "c3:api")).toMatchObject({ "c1:system:Stripe": "answered", "c2:shared:app": "answered", "c2:db": "answered", "c2:mail": "answered", "c3:app/billing": "answered" });
      // Nothing is asked about a thing that is not there, and no line leads to it.
      const ids = [...w.ids("c1"), ...w.ids("c2"), ...w.ids("c3:api")];
      expect(ids.filter((id) => /~|line:/.test(id) && /Stripe|worker|scheduler|db|billing/.test(id))).toEqual([]);
      expect(w.names()).toEqual(["Bank", "Orders", "Shop", "api", "cache", "site"]);
    };
    all();
    w.scan();
    all();
    w.change(movedDown(SHOP));
    all();
    // Taken back, it is open and BMO is asked about it again.
    w.save({ answers: { "c2:db": null } });
    expect(w.card("c2:db").state).toBe("open");
    expect(analysed(w)["c2:db"]).toBe("left");
    expect(forBmo(w, "c2")).not.toContain("c2:db");
  });

  it("opens nothing for a line that moved, a newer version of a package or an image, or one more file", () => {
    const w = start();
    const settle = (section: string): void => {
      for (let left = 1; left;) {
        for (let n = 0; n < 4; n++) w.approve(section);
        const open = w.section(section).cards.filter((c) => c.state === "open");
        for (const c of open) if (w.find(c.id)?.state === "open") w.say(c.id, "dont-know");
        left = open.length;
      }
    };
    settle("c1");
    w.bring("c1");
    w.say("c2:shared:app", "each");
    settle("c2");
    w.bring("c2");
    lookInside(w, "api");
    settle("c3:api");
    settle("c1"); // what our system does is asked once it is there
    const before = states(w, "c1", "c2", "c3:api");
    expect(Object.entries(before).filter(([, state]) => state === "open")).toEqual([]);
    const ready = w.plan().sections.map((s) => s.ready);

    const repo = { ...SHOP, ...movedDown(SHOP) };
    w.change({
      ...movedDown(SHOP),
      "app/requirements.txt": "# newer\nredis==5.1\nfastapi>=0.115\nacme-tax-client==3\nstripe==11\n",
      "compose.yml": (repo["compose.yml"] ?? "").replace("postgres:16", "postgres:17").replace("redis:7", "redis:8"),
    });
    expect(states(w, "c1", "c2", "c3:api")).toEqual(before);
    expect(w.plan().sections.map((s) => s.ready)).toEqual(ready);
  });

  it("asks again about a part whose folder changed, and builds the others without it", () => {
    const w = start();
    w.approve("c1");
    w.bring("c1");
    w.say("c2:site", "rename", { name: "Front" }).say("c2:db", "yes");
    w.change({
      "compose.yml": SHOP["compose.yml"]!.replace("build: ./site", "build: ./web"),
      "web/package.json": SHOP["site/package.json"]!,
      "web/server.js": "1;\n",
      "site/package.json": null,
      "site/server.js": null,
    });
    expect(w.card("c2:site")).toMatchObject({ state: "changed", note: TEXTS.proposalChanged, answer: { choice: "rename", values: { name: "Front" } } });
    expect(ready(w, "c2")).toBe(1);
    expect(w.bring("c2").report.created.map((x) => x.name)).toEqual(["db"]);
    // The name they gave is still offered, so saying it again is one click.
    w.say("c2:site", "rename", { name: "Front" });
    w.bring("c2");
    expect(w.element("Front").properties?.["dp.code.paths"]).toBe('["web"]');
  });

  it("does not ask a second time about packages whose folder became a container", () => {
    const w = start(REPOS["a .NET solution"]);
    w.say("c1:deps:.", "some", { items: { yes: ["nuget:Azure.Storage.Blobs"], no: [] } });
    w.say("c1:dep:nuget:Azure.Storage.Blobs", "system", { name: "File store" });
    w.bring("c1");
    w.say("c2:ask:root", "several", { rows: [{ name: "Web", path: "Desk.Web" }] });
    w.bring("c2");
    // One card for each container now. Both of its packages were decided on the card of the whole repository.
    expect(w.ids("c1")).toContain("c1:deps:Desk.Web");
    expect(w.card("c1:deps:Desk.Web").state).toBe("answered");
    expect(w.card("c1:dep:nuget:Azure.Storage.Blobs").state).toBe("inModel");
    w.change({
      "Desk.Web/Desk.Web.csproj": REPOS["a .NET solution"]!["Desk.Web/Desk.Web.csproj"]!.replace("</ItemGroup>", '<PackageReference Include="Acme.Fax.Client" Version="1.0.0" /></ItemGroup>'),
    });
    expect(w.card("c1:deps:Desk.Web").state).toBe("open");
  });

  describe("folders left out by their name", () => {
    const LEFT_OUT = "about:folders";
    const repo: Repo = Object.fromEntries(
      ["src/a.py", "src/b.py", "scripts/build.py", "scripts/check.py", "tests/run.py", "tests/unit/a.py", "tests/unit/b.py", "tests/browser/a.py", "tests/browser/b.py", "tools/x.py"].map((f) => [
        f,
        "x = 1\n",
      ]),
    );
    const FOLDERS = ["scripts", "tests/browser", "tests/unit"];
    const keep = { folders: Object.fromEntries(FOLDERS.map((f) => [f, "keep"])) };
    const listed = (w: Walk): string[] => w.card(LEFT_OUT).fields.flatMap((f) => (f.kind === "each" ? f.items.map((x) => x.id) : []));
    const asked = (w: Walk): string[] => w.ids("c2").filter((id) => id.startsWith("c2:folder:"));
    /** The program in src is a container of main, and the code was scanned again. */
    const withProgram = (w: Walk): Walk => {
      w.bring("c1");
      w.say("c2:ask:root", "several", { rows: [{ name: "Program", path: "src" }] }).bring("c2");
      return w;
    };

    it("the answer stays once there is a container, and nobody is asked what such a folder is", () => {
      const w = withProgram(start(repo).say(LEFT_OUT, "set", keep));
      expect(w.element("Program").properties?.["dp.code.paths"]).toBe('["src"]');
      expect(listed(w)).toEqual(FOLDERS);
      expect(w.card(LEFT_OUT)).toMatchObject({ state: "answered", answer: { values: keep } });
      // tests/run.py is one file in a folder that is kept out: it says no more than the folders beside it.
      expect(asked(w)).toEqual(["c2:folder:tools"]);
      expect(w.plan().dropped).toEqual([]);
    });

    it("without an answer it stays the question of step 1, and one added back is asked about as a part", () => {
      const w = withProgram(start(repo));
      expect(listed(w)).toEqual(FOLDERS);
      expect(w.card(LEFT_OUT).state).toBe("open");
      expect(asked(w)).toEqual(["c2:folder:tools"]);
      w.say(LEFT_OUT, "set", { folders: { ...keep.folders, scripts: "back" } }).scan();
      expect(listed(w)).toEqual(FOLDERS);
      expect(asked(w)).toEqual(["c2:folder:scripts", "c2:folder:tools"]);
      // The answer given there is kept, whatever step 1 says later.
      w.say("c2:folder:scripts", "no").say(LEFT_OUT, "set", keep).scan();
      expect(asked(w)).toEqual(["c2:folder:scripts", "c2:folder:tools"]);
      expect(w.card("c2:folder:scripts").state).toBe("answered");
    });

    it("a folder's question counts the same files before and after its answer", () => {
      const w = withProgram(start({ ...repo, "tools/scripts/a.py": "x = 1\n", "tools/scripts/b.py": "x = 1\n" }));
      const asks = w.card("c2:folder:tools").question;
      expect(asks).toContain("tools has 1 source file");
      expect(w.say("c2:folder:tools", "no").card("c2:folder:tools").question).toBe(asks);
    });

    it("a folder a person kept out stays in sight where the last scan does not list it", () => {
      // Two folders below the Dockerfile, three below the code folder.
      const w = start({ ...repo, "apps/shop/Dockerfile": "FROM python\nCMD python main.py\n", "apps/shop/main.py": "x = 1\n", "apps/shop/tests/a.py": "x = 1\n", "apps/shop/tests/b.py": "x = 1\n" });
      expect(listed(w)).toEqual(["apps/shop/tests", ...FOLDERS]);
      const all = { folders: { ...keep.folders, "apps/shop/tests": "keep" } };
      w.say(LEFT_OUT, "set", all).bring("c1");
      w.say("c2:apps-shop", "library")
        .say("c2:ask:root", "several", { rows: [{ name: "Program", path: "src" }] })
        .bring("c2");
      expect(listed(w)).toEqual(["apps/shop/tests", ...FOLDERS]);
      expect(w.card(LEFT_OUT)).toMatchObject({ state: "answered", answer: { values: all } });
      // Gone from the code: nothing is left to keep out.
      w.change({ "apps/shop/tests/a.py": null, "apps/shop/tests/b.py": null });
      expect(listed(w)).toEqual(FOLDERS);
    });
  });

  it("asks again for the files to open first when their folder went to another part", () => {
    const w = start();
    w.approve("c1");
    w.bring("c1");
    w.say("c2:shared:app", "one", { keep: "card:c2:api" });
    w.approve("c2");
    w.bring("c2");
    lookInside(w, "api").say("c3:app/billing", "yes").say("c3:app/orders", "part", { which: "card:c3:app/billing" });
    w.say("c3:app/billing~files", "set", { code: [{ path: "app/billing/tax.py" }, { path: "app/orders/api.py" }] });
    expect(w.card("c3:app/billing~files").state).toBe("answered");
    w.say("c3:app/orders", "yes").say("c3:app/orders~files", "set", { code: [{ path: "app/orders/rules.py" }] });
    expect(w.card("c3:app/billing~files")).toMatchObject({ state: "changed", note: "app/orders/api.py is not in the folders of Billing. Answer it again without that file." });
    // The rest of the section is not held up by it.
    const r = w.build("c3:api");
    expect(r.report.created.map((x) => x.name)).toEqual(expect.arrayContaining(["Billing", "Orders"]));
    expect(w.importFile(r.draftId).objects.map((o) => [o.name, o.keyCode])).toEqual([
      ["Billing", undefined],
      ["Orders", [{ path: "app/orders/rules.py" }]],
    ]);
  });
});
