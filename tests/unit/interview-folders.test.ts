/** Two readings of a folder in the import interview (COD-17, Wave 15a): a package inside another part gets a question of its own, one page for many of them, and its answers in the import file; and a folder called "src" is named after the one above it. */

import { describe, expect, it } from "vitest";
import { cardsToBuild, importFileFrom } from "../../src/import/fromInterview.js";
import type { InterviewInputs } from "../../src/import/interview.js";
import type { ImportFile, InterviewSection } from "../../src/shared/types.js";
import {
  component,
  container,
  described,
  dockerfile,
  field,
  files,
  folders,
  imports,
  Interview,
  modelOf,
  optionsIn,
  service,
  startedPackage,
  system,
  valueIn,
  type Options,
  type Piece,
} from "./interviewPlanFixture.js";

/** A package that says nothing of how it is started. */
const pack = (dir: string, name = `@shop/${dir.replaceAll("/", "-")}`): Piece => described(`${dir}/package.json`, name, "");
const packs = (i: Interview): string[] => i.ids("c2").filter((id) => /^c2:folder:[^~]*$/.test(id));
const own = (o: Options = {}): Options => ({ model: modelOf(system("shop", { name: "Shop" })), ...o });
/** What a build of the section would write. */
const fileOf = (i: Interview, section = "c2"): { file: ImportFile; held: { card: string }[]; toBuild: string[] } => {
  const [plan, inputs] = [i.plan(), i.inputs()];
  const b = importFileFrom(plan, inputs, section, null);
  return { file: b.file, held: b.held, toBuild: [...cardsToBuild(plan, inputs, section).cards].sort() };
};
const objects = (i: Interview): Record<string, string[] | undefined> => Object.fromEntries(fileOf(i).file.objects.map((o) => [o.id!, o.codePaths]));

describe("a package inside another part", () => {
  /** The whole code is one started package, with a page of its own in `ui`. */
  const app: Piece[] = [startedPackage("shop", "package.json"), described("package.json", "shop", "The shop"), pack("ui"), files("src/a.ts", "ui/main.ts", "ui/src/b.ts")];

  it("is asked about, with its build file, and never taken for approved", () => {
    const i = new Interview(app, own());
    expect(packs(i)).toEqual(["c2:folder:ui"]);
    const c = i.card("c2:folder:ui");
    expect([c.question, c.why, c.name, c.backed]).toEqual([
      "ui has its own build file inside shop. What is it?",
      "dp found ui/package.json, and nothing there says that it runs on its own. Until you say so, it counts as a piece of shop.",
      "ui",
      false,
    ]);
    expect(c.choices.map((x) => [x.key, x.label, x.fields?.map((f) => f.key)])).toEqual([
      ["part", "A piece of shop", undefined],
      ["own", "A part of its own", ["name", "technology", "description"]],
      ["no", "Not part of the system", undefined],
    ]);
    expect(c.saw).toEqual([
      { text: "The build file of @shop/ui", path: "ui/package.json" },
      { text: "main.ts", path: "ui/main.ts" },
      { text: "b.ts", path: "ui/src/b.ts" },
    ]);
    expect(i.plan().proposals.get(c.id)).toMatchObject({
      base: "ui",
      on: "card:c2:shop",
      object: { type: "container", name: "ui", codePaths: ["ui"] },
      evidence: [{ kind: "file", path: "ui/package.json" }],
    });
  });

  it("is asked about in a container of main as well, and after that container was brought in", () => {
    const inMain = new Interview([pack("ui"), files("src/a.ts", "ui/main.ts")], { model: modelOf(system("shop"), container("dp", ["."])) });
    expect(inMain.card("c2:folder:ui").question).toBe("ui has its own build file inside dp. What is it?");
    expect(inMain.plan().proposals.get("c2:folder:ui")!.on).toBe("el:dp");

    const i = new Interview(app, own());
    const before = i.card("c2:folder:ui").of;
    i.say("c2:shop", "yes").say("c2:folder:ui", "part");
    expect([i.card("c2:folder:ui").of, i.card("c2:folder:ui").state]).toEqual([before, "answered"]);
    // C2 is on main now, under the ID the build gave it.
    i.made = { "c2:shop": "shop-2" };
    i.model = modelOf(system("shop"), container("shop-2", ["."], { name: "shop" }));
    expect([i.card("c2:folder:ui").of, i.card("c2:folder:ui").state]).toEqual([before, "answered"]);
  });

  it("is not asked about without code, with a part or a container of its own, or as a test or an example", () => {
    const none = (...pieces: Piece[]) => packs(new Interview([startedPackage("shop", "package.json"), files("src/a.ts"), ...pieces], own()));
    expect(none(pack("ui"))).toEqual([]);
    expect(none(pack("ui"), files("ui/a.test.ts"))).toEqual([]);
    // With a part below it, the top part has only its own files, so the rest is asked about folder by folder.
    expect(none(pack("ui"), files("ui/a.ts"), dockerfile("web", "ui/Dockerfile"))).toEqual(["c2:folder:src"]);
    expect(none(pack("examples/ui"), files("examples/ui/a.ts"))).toEqual([]);
    expect(none(pack("tools/generated"), files("tools/generated/a.ts"))).toEqual([]);
    // The top package is the part itself.
    expect(none(pack(".", "shop"))).toEqual([]);
    const main = new Interview([pack("ui"), files("src/a.ts", "ui/a.ts")], { model: modelOf(system("shop"), container("dp", ["."]), container("web", ["ui/"])) });
    expect(packs(main)).toEqual([]);
  });

  it("is asked about in a left-out folder a person added back", () => {
    const pieces = [startedPackage("shop", "package.json"), files("src/a.ts", "examples/ui/a.ts"), pack("examples/ui")];
    const back = (...addBack: string[]) => packs(new Interview(pieces, own({ inputs: { inputs: { base: "", roots: [], addBack } } })));
    expect([back(), back("src"), back("examples"), back(".")]).toEqual([[], [], ["c2:folder:examples/ui"], ["c2:folder:examples/ui"]]);
  });

  it("is only the outermost, and the inner ones follow when that one is a part of its own", () => {
    const i = new Interview([...app, pack("ui/kit"), pack("ui/kit/icons"), files("ui/kit/c.ts", "ui/kit/icons/d.ts")], own());
    expect(packs(i)).toEqual(["c2:folder:ui"]);
    i.say("c2:folder:ui", "part");
    expect(packs(i)).toEqual(["c2:folder:ui"]);
    i.say("c2:folder:ui", "own", { name: "Web page" });
    expect(packs(i)).toEqual(["c2:folder:ui", "c2:folder:ui/kit"]);
    const inner = i.card("c2:folder:ui/kit");
    expect([inner.question, inner.after]).toEqual(["ui/kit has its own build file inside Web page. What is it?", "c2:folder:ui"]);
    i.say("c2:folder:ui", "no");
    expect(packs(i)).toEqual(["c2:folder:ui"]);
  });

  it("waits for the question about parts with the same code, and names the one that stays", () => {
    const i = new Interview([service("api", 1, { folder: "back" }), service("worker", 9, { folder: "back" }), pack("back/kit"), files("back/a.ts", "back/kit/b.ts")], own());
    expect(packs(i)).toEqual([]);
    i.say("c2:shared:back", "one", { keep: "card:c2:worker" });
    const c = i.card("c2:folder:back/kit");
    expect([c.question, c.after]).toEqual(["back/kit has its own build file inside worker. What is it?", "c2:shared:back"]);
    const { of } = c;
    i.say("c2:shared:back", "one", { keep: "card:c2:api" });
    expect(i.card("c2:folder:back/kit").of).not.toBe(of);
  });

  it("asks which part it belongs to when the part around it is none", () => {
    const i = new Interview(
      [startedPackage("shop", "apps/shop/package.json"), dockerfile("api", "api/Dockerfile"), pack("apps/shop/kit"), files("apps/shop/a.ts", "apps/shop/kit/b.ts", "api/c.ts")],
      own(),
    );
    const of = i.card("c2:folder:apps/shop/kit").of;
    i.say("c2:shop", "no");
    const c = i.card("c2:folder:apps/shop/kit");
    expect(c.question).toBe("apps/shop/kit has 1 source file and belongs to no part. What is it?");
    expect(optionsIn(c, "part.which")).toEqual(["card:c2:api"]);
    expect(c.of).not.toBe(of);
  });

  it("is one page for many of them, whatever is answered", () => {
    const all = [..."abcdefghijklmnopqrstuvwxyz"].map((x) => `packages/${x}`);
    const i = new Interview([startedPackage("shop", "package.json"), files("src/a.ts", ...all.map((x) => `${x}/index.ts`)), ...all.map((x) => pack(x))], own());
    const page = (s: InterviewSection) => s.pages.filter((p) => p.cards.some((id) => /^c2:folder:[^~]*$/.test(id))).map((p) => [p.title, p.rows, p.cards.length]);
    const was = [["What is each of these folders?", true, 26]];
    expect(page(i.section("c2"))).toEqual(was);
    expect(new Set(i.section("c2").cards.map((c) => c.question)).size).toBe(i.section("c2").cards.length);
    for (const x of all.slice(0, 20)) i.say(`c2:folder:${x}`, "part");
    expect(page(i.section("c2"))).toEqual(was);
    // The questions about the whole folder come first where nothing starts at the top.
    const loose = new Interview([files(...all.map((x) => `${x}/index.ts`)), ...all.map((x) => pack(x)), dockerfile("api", "api/Dockerfile"), files("api/a.ts")], own());
    expect(packs(loose)).toEqual(["c2:folder:packages"]);
    loose.say("c2:folder:packages", "own");
    expect(page(loose.section("c2"))).toEqual([["What is each of these folders?", true, 27]]);
  });

  it("is proposed under its folder's name, or its whole path when that name says nothing or is another's", () => {
    const i = new Interview([startedPackage("shop", "package.json"), files("a.ts"), ...["a/ui", "b/ui", "c/kit", "d/app", "e/shop"].flatMap((x) => [pack(x), files(`${x}/a.ts`)])], own());
    expect(packs(i).map((id) => valueIn(i.card(id), "own.name"))).toEqual(["a/ui", "b/ui", "kit", "d/app", "e/shop"]);
  });

  it("writes nothing as a piece, and is settled by the answer", () => {
    const i = new Interview(app, own()).say("c2:shop", "yes").say("c2:folder:ui", "part");
    expect(objects(i)).toEqual({ "shop-2": ["."] });
    expect(fileOf(i).held).toEqual([]);
    expect(fileOf(i).toBuild).toEqual(["c2:shop"]);
    // Nor before anybody answered for the part around it.
    i.take("c2:shop");
    expect(fileOf(i)).toMatchObject({ file: { objects: [] }, held: [], toBuild: [] });
    expect(i.section("c2").ready).toBe(0);
  });

  it("is a container as a part of its own, and nothing once it is no part of the system", () => {
    const i = new Interview(app, own()).say("c2:shop", "yes").say("c2:folder:ui", "own", { name: "Web page" });
    expect(objects(i)).toEqual({ "shop-2": ["."], ui: ["ui"] });
    i.say("c2:folder:ui", "no");
    expect(objects(i)).toEqual({ "shop-2": ["."] });
    // On main: the question keeps its card, and the inner parts have an outer one with an element.
    i.say("c2:folder:ui", "own", { name: "Web page" });
    i.made = { "c2:shop": "shop-2", "c2:folder:ui": "web-page" };
    i.model = modelOf(system("shop"), container("shop-2", ["."], { name: "shop" }), container("web-page", ["ui"], { name: "Web page" }));
    expect(i.card("c2:folder:ui")).toMatchObject({ state: "inModel", modelId: "web-page" });
  });

  it("gives its folder to a part whose code paths do not reach it", () => {
    const i = new Interview([pack("ui"), files("src/a.ts", "ui/a.ts")], { model: modelOf(system("shop"), container("dp", ["."])) }).say("c2:folder:ui", "part");
    expect(objects(i)).toEqual({});
    const inputs: InterviewInputs = i.inputs();
    const plan = i.plan();
    // Main changed between the plan and the build.
    const model = modelOf(system("shop"), container("dp", ["src"]));
    expect(importFileFrom(plan, { ...inputs, model }, "c2", null).file.objects).toMatchObject([{ id: "dp", codePaths: ["src", "ui"] }]);
  });

  it("keeps an answered card when containers of main have the folder, or all that is in it", () => {
    const answers = new Interview(app, own()).say("c2:folder:ui", "own").answers;
    const main = (...more: ReturnType<typeof container>[]) => new Interview(app, { answers, model: modelOf(system("shop"), container("dp", ["."]), ...more) });
    expect(main().card("c2:folder:ui").state).toBe("changed");
    expect(main(container("web", ["ui"])).card("c2:folder:ui")).toMatchObject({ state: "inModel" });
    expect(main(container("src", ["ui/src"]), container("top", ["ui/main.ts"])).card("c2:folder:ui")).toMatchObject({ state: "inModel" });
    const open = new Interview(app, { model: modelOf(system("shop"), container("dp", ["."]), container("src", ["ui/src"])) });
    expect(open.card("c2:folder:ui").saw.map((x) => x.path)).toEqual(["ui/package.json", "ui/main.ts"]);
  });

  it("stays when no file starts anything any more, and is dropped with its build file", () => {
    const i = new Interview(app, own()).say("c2:folder:ui", "own").say("c2:shop", "library");
    // Without the answer about "ui" the first question would be what the code as a whole is.
    expect(i.ids("c2")).toContain("c2:folder:ui");
    expect(i.ids("c2")).not.toContain("c2:ask:root");
    expect(i.plan().dropped).toEqual([]);
    const { answers } = i;
    const without = (pieces: Piece[]) => new Interview(pieces, own({ answers })).plan();
    // Now "shop" at the top starts what is in "ui" too, and no answer brings the question back.
    const lost = without([startedPackage("shop", "package.json"), files("src/a.ts", "ui/main.ts")]);
    expect(lost.sections.flatMap((s) => s.cards.map((c) => c.id))).not.toContain("c2:folder:ui");
    expect(lost.dropped.map((d) => d.id)).toEqual(["c2:folder:ui"]);
    const deep = new Interview([...app, pack("web/kit"), files("web/kit/a.ts")], own()).say("c2:folder:web/kit", "own");
    const gone = new Interview([...app, files("web/kit/a.ts")], own({ answers: deep.answers }));
    expect(gone.plan().dropped.map((d) => d.id)).toEqual(["c2:folder:web/kit"]);
    // The package around it is gone, the inner one is still a part of its own.
    const alone = new Interview([dockerfile("api", "api/Dockerfile"), files("api/a.ts", "web/kit/a.ts"), pack("web/kit")], own({ answers: deep.answers }));
    expect(packs(alone)).toEqual(["c2:folder:web", "c2:folder:web/kit"]);
    expect(alone.card("c2:folder:web/kit").state).toBe("changed");
  });

  it("does not depend on the order of the scan", () => {
    const pieces = [...app, pack("web/kit"), files("web/kit/a.ts"), pack("a/kit"), files("a/kit/a.ts")];
    const [there, back] = [new Interview(pieces, own()), new Interview([...pieces].reverse(), own())].map((i) => i.section("c2").cards.map((c) => [c.id, c.of, c.question]));
    expect(back).toEqual(there);
  });
});

describe("the name of a folder that says nothing", () => {
  const inApp = (codePath: string, pieces: Piece[], ...more: Parameters<typeof modelOf>) => new Interview(pieces, { model: modelOf(system("shop"), container("app", [codePath]), ...more) });
  const names = (i: Interview): Record<string, [name: string, base: string]> =>
    Object.fromEntries(
      i.ids("c3:app").flatMap((id) => {
        const p = /^c3:(?!ask:|line:|layers:)[^~]*$/.test(id) && i.plan().proposals.get(id);
        return p ? [[id.slice(3), [p.object!.name, p.base]]] : [];
      }),
    );

  it("is the folder above, when that one is inside the container", () => {
    expect(names(inApp(".", [folders("ui/src", "server/src/main", "order_items/lib", "src", "billing")]))).toEqual({
      "ui/src": ["Ui", "ui"],
      "server/src/main": ["Server", "server"],
      "order_items/lib": ["Order items", "order_items"],
      src: ["Src", "src"],
      billing: ["Billing", "billing"],
    });
    // The folder of the container itself is the container.
    expect(names(inApp("ui", [folders("ui/src", "ui/src/lib")]))).toEqual({ "ui/src": ["Src", "src"], "ui/src/lib": ["Lib", "lib"] });
  });

  it("has its own behind it where the folder above has more, or its name is taken", () => {
    expect(names(inApp(".", [folders("ui", "ui/src", "packages/lib", "packages/core", "a/web/src", "b/web/src")]))).toEqual({
      ui: ["Ui", "ui"],
      "ui/src": ["Ui (src)", "ui-src"],
      "packages/lib": ["Packages (lib)", "packages-lib"],
      "packages/core": ["Core", "core"],
      "a/web/src": ["Web (a/web/src)", "web-src"],
      "b/web/src": ["Web (b/web/src)", "web-src"],
    });
    const i = inApp(".", [folders("ui/src")], component("ui", "app", ["pages"], { name: "Ui" }));
    expect(names(i)["ui/src"]).toEqual(["Ui (src)", "ui-src"]);
  });

  it("changes no name and no mark of another folder", () => {
    const others = ["billing", "a/orders", "b/orders", "ui"];
    const [without, with_] = [[], ["ui/src", "a/lib"]].map((more) => inApp(".", [folders(...others, ...more)]));
    for (const f of others) expect([with_!.card(`c3:${f}`).of, names(with_!)[f]]).toEqual([without!.card(`c3:${f}`).of, names(without!)[f]]);
  });

  it("is in the interview only: the analysis and its IDs keep the folder's own name", () => {
    const i = inApp(".", [folders("ui/src")]);
    expect(
      i
        .inputs()
        .analysis.levels.find((l) => l.level === "c3")!
        .items.map((c) => [c.id, c.name]),
    ).toEqual([["c3:ui/src", "src"]]);
    i.say("c3:ui/src", "yes");
    expect(fileOf(i, "c3:app").file.objects).toMatchObject([{ id: "ui", name: "Ui", codePaths: ["ui/src"] }]);
  });

  it("is in the lines and the questions about it too", () => {
    const i = inApp(".", [folders("ui/src", "billing"), imports("ui/src", "billing", 2)]);
    expect(i.card("c3:line:ui/src>billing").question).toBe("Does Ui call Billing?");
    expect(field(i.card("c3:ui/src"), "rename.name")).toBeDefined();
  });
});
