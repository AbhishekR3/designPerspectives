/** Where the logos of technologies show (MOD-23): the form for the ground a logo stands on, the room for it in the label of a line, what of it goes into a downloaded picture, and the drawings in an export: those that its technologies need, and of no part that a role cannot see. */
import { describe, expect, it } from "vitest";
import { updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { drawingsOf, logosNamed } from "../../src/export/logosNamed.js";
import { readAnswers } from "../../src/export/exportReport.js";
import { lazyFile, readLazy } from "../../src/export/snapshot.js";
import { LOGOS_ANSWER, type LogoDrawing, type LogoDrawings } from "../../src/shared/logos.js";
import { composeSvg } from "../../ui/src/canvas/picture.js";
import { estimateLabelSize, withLogos } from "../../ui/src/canvas/labelSize.js";
import { COLOURS } from "../../ui/src/colours.js";
import { logoAddress, logoForm, logoSvg, TILE } from "../../ui/src/common/logoPicture.js";
import { filesWith, readOnePage, runExport, runOneFile } from "./exportFixture.js";
import { SECRET, shop } from "./visibleFixture.js";

describe("the form of a logo on the ground it stands on", () => {
  it("is the logo itself where it can be seen, and a tile on a colour that is set by hand or by an overlay", () => {
    expect(logoForm({}, "dark")).toEqual({ tone: "dark", tile: false });
    expect(logoForm({}, "light")).toEqual({ tone: "light", tile: false });
    expect(logoForm({}, "dark", true)).toEqual({ tone: "dark", tile: true });
  });

  it("has a tile of the other tone where it cannot be seen in one of the themes, on every ground", () => {
    for (const onFill of [false, true]) {
      expect(logoForm({ dark: "tile" }, "dark", onFill)).toEqual({ tone: "light", tile: true });
      expect(logoForm({ light: "tile" }, "light", onFill)).toEqual({ tone: "dark", tile: true });
    }
    expect(logoForm({ dark: "tile" }, "light")).toEqual({ tone: "light", tile: false });
    // Drawn in white it needs no tile.
    expect(logoForm({ dark: "white" }, "dark")).toEqual({ tone: "dark", tile: false });
  });

  const wide: LogoDrawing = { box: "0 0 100 40", art: '<path d="M0 0h100v40z"/>', dark: '<path d="M0 0h100v40z" fill="#fff"/>' };
  it("is a square picture with the logo in its middle, in the drawing for its tone", () => {
    expect(logoSvg(wide, { tone: "light", tile: false })).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 -30 100 100"><path d="M0 0h100v40z"/></svg>');
    expect(logoSvg(wide, { tone: "dark", tile: false })).toContain('viewBox="0 -30 100 100"><path d="M0 0h100v40z" fill="#fff"/></svg>');
  });

  it("has the tile behind the logo, larger than it", () => {
    const svg = logoSvg(wide, { tone: "dark", tile: true });
    expect(svg).toContain(`viewBox="-12.5 -42.5 125 125"><rect x="-12.5" y="-42.5" width="125" height="125" rx="25" fill="${TILE.dark}"/><path`);
  });

  it("is an address that holds the whole picture, with nothing in it that ends an attribute", () => {
    const address = logoAddress(wide, { tone: "dark", tile: true });
    expect(address).toMatch(/^data:image\/svg\+xml,[^"<>\s]+$/);
    expect(decodeURIComponent(address.slice("data:image/svg+xml,".length))).toBe(logoSvg(wide, { tone: "dark", tile: true }));
  });
});

describe("the room for a logo in the label of a line", () => {
  const label = (...technologies: string[]) => estimateLabelSize({ text: "Uses", technologies, badges: [] });

  it("is kept for each technology that has one, and for no other", () => {
    expect(withLogos(["Kafka", "MQ", "JSON"]).length).toBe("Kafka, MQ, JSON".length + 2);
    expect(label("Kafka and more", "Redis").w).toBeGreaterThan(label("Kafka and more", "Redas").w);
    // At the beginning the logo stands in the place of the sign for a technology.
    expect(label("Redis", "Our own store").w).toBeLessThan(label("Our own store", "Redis").w);
    expect(label("Kafka stream").w).toBe(label("Kafko stream").w);
  });

  it("makes a line of technologies break where it would not without them", () => {
    const names = ["Java", "Go", "PHP", "R", "Rust", "C#"];
    const without = names.map((n) => `${n.slice(0, -1)}x`);
    expect(label(...names).h).toBeGreaterThan(label(...without).h);
  });
});

describe("a downloaded picture", () => {
  const part = (inner: string): string => {
    const capture = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject>${inner}</foreignObject></svg>`)}`;
    const svg = composeSvg({ capture, title: "x", defs: "", before: "", after: "", colours: COLOURS.dark });
    return /<foreignObject>(.*)<\/foreignObject>/s.exec(svg)![1]!;
  };

  it("holds the logo whole and says that it is no more than its name", () => {
    const src = logoAddress({ box: "0 0 9 9", art: '<path fill="#fff" d="M0 0h9z"/>' }, { tone: "dark", tile: false });
    expect(part(`<img class="tech-logo" src="${src}" alt="" draggable="false" style="width: 14px;"/>`)).toBe(`<img src="${src}" alt="" style="width: 14px;"/>`);
  });

  it("holds no other address and no other words, on a picture or on anything else", () => {
    const src = "data:image/svg+xml,%3Csvg%3E";
    for (const other of ["https://example.com/a.svg", "/api/attachments/x", "data:text/html,x", "data:image/png;base64,AAAA", "javascript:alert(1)", ` ${src}`])
      expect(part(`<img src="${other}" alt="The board"/>`), other).toBe("<img/>");
    expect(part(`<iframe src="${src}" alt=""/>`)).toBe("<iframe/>");
  });
});

describe("the drawings in an export", () => {
  /** The logos that the files of an export hold; null when there is no such file. */
  const held = (files: ReadonlyMap<string, Buffer>): LogoDrawings | null => {
    const file = files.get(lazyFile(LOGOS_ANSWER));
    return file ? (JSON.parse(readLazy(file)!.json.toString("utf8")) as LogoDrawings) : null;
  };
  /** The vault, which is tagged Secret, is made with something that nothing else is made with. */
  const project = () =>
    shop((ws, sc) => {
      updateElement(ws, sc, "api", { technology: ["Java 21", "Our own thing"] });
      updateElement(ws, sc, "vault", { technology: ["Vault"] });
      updateRelationship(ws, "page--orders", { technology: ["JSON", "Kafka"] });
      updateRelationship(ws, "page--orders", { stages: [{ name: "Check", technologies: ["Python"] }] });
    });

  it("are those of the technologies that its answers name, in the order of their IDs", () => {
    const ids = new Set<string>();
    logosNamed({ elements: [{ technologies: ["Postgres 16", "Go live"] }, { name: "Redis", technologies: [] }], deep: [[{ technologies: ["Azure Functions", 3] }]] }, ids);
    expect(Object.keys(drawingsOf(ids))).toEqual(["azure", "postgresql"]);
    expect(drawingsOf(new Set())).toEqual({});
  });

  it("are in both forms, and none of what dp only suggests to somebody who types", async () => {
    const { root } = project();
    const folder = await runExport(root);
    const logos = held(folder.files)!;
    expect(Object.keys(logos)).toEqual(["apachekafka", "hashicorpvault", "java", "json", "python"]);
    for (const l of Object.values(logos)) expect(l.art).toMatch(/^<.+>$/s);
    const one = readOnePage((await runOneFile(root)).single!.page);
    expect(JSON.parse(one.scripts.find((s) => s.id === lazyFile(LOGOS_ANSWER))!.text)).toEqual(logos);
    expect(one.data.lazy[LOGOS_ANSWER]).toBe(lazyFile(LOGOS_ANSWER));
    // They are dp's own and no text of the project: no check reads them, and the report counts nothing in them.
    expect(readAnswers(folder.files).answers.has(LOGOS_ANSWER)).toBe(false);
  });

  it("hold no address", async () => {
    const files = (await runExport(project().root)).files;
    expect(filesWith(new Map([[lazyFile(LOGOS_ANSWER), files.get(lazyFile(LOGOS_ANSWER))!]]), "//")).toEqual([]);
  });

  it("are not there when no technology has one", async () => {
    const files = (await runExport(shop().root)).files;
    expect(held(files)).toBeNull();
    expect(filesWith(files, `"${LOGOS_ANSWER}"`)).toEqual(["assets/app.js"]);
  });

  it("say nothing of a part that the role of the export cannot see", async () => {
    const { root } = project();
    saveRoles(root, [...presetRoles(), { id: "guest", name: "Outside guest", permissions: ["open"], defaultLens: "architect", cannotSee: [...SECRET.cannotSee] }], null);
    const logos = held((await runExport(root, { as: "guest" })).files)!;
    expect(Object.keys(logos)).toEqual(["apachekafka", "java", "json", "python"]);
  });
});
