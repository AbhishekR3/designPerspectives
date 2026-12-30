/** The licences of what is in dp's page (Wave 38c, PRO-01), and what is said about the logos of technologies (MOD-23): every package of the page has its text with a copyright line, a build with one that is missing stops, the package ships the list, and the card shows the same words that the file has (`scripts/licences.ts`, `licencesText.ts`). */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REQUIRED_FILES } from "../../scripts/check-package.js";
import { LICENCES_FILE, licencesPlugin, licencesText, packageFolder, packagesIn, sourceOf } from "../../scripts/licences.js";
import { logoEntries, NAMED_LOGOS } from "../../scripts/logoLicences.js";
import { LOGO_ROWS } from "../../src/shared/logoTable.js";
import { REPOSITORY } from "../../src/shared/repository.js";
import { flowing, licenceEntries, licenceTitle, type LicenceEntry } from "../../ui/src/common/licencesText.js";
import { tmpDir } from "./helpers.js";

const file = fs.readFileSync(LICENCES_FILE, "utf-8");
const entries = licenceEntries(file);
/** The entry of a part, by its name without the version. */
const entryOf = (name: string): LicenceEntry | undefined => entries.find((e) => e.names.some((n) => n === name || n.replace(/ \d\S*$/, "") === name));
/** The entries about the logos of technologies, which are no code. */
const ofLogos = (e: LicenceEntry): boolean => /logos/.test(e.names[0]!);
const words = (text: string) => text.split(/\s+/).filter(Boolean);
/** Line breaks, with the spaces beside them, as one space: what `flowing` may change. */
const asOneLine = (text: string) => text.replace(/[^\S\n]*\n\s*/g, " ").trim();

/** Every package that the page is built with, from the lock file: what ui/package.json asks for and all that these bring along. Types are no code. */
function packagesOfThePage(): string[] {
  const { packages } = JSON.parse(fs.readFileSync("ui/package-lock.json", "utf-8")) as { packages: Record<string, { version?: string; dependencies?: Record<string, string> }> };
  const out = new Map<string, string>();
  const add = (name: string, from: string) => {
    const own = `${from}/node_modules/${name}`;
    const at = from && own in packages ? own : `node_modules/${name}`;
    if (name.startsWith("@types/") || out.has(at)) return;
    out.set(at, `${name} ${packages[at]!.version}`);
    for (const next of Object.keys(packages[at]!.dependencies ?? {})) add(next, at);
  };
  for (const name of Object.keys(packages[""]!.dependencies ?? {})) add(name, "");
  return [...out.values()].sort();
}

describe("the list of licences", () => {
  it("has every package that the page is built with, in its version, and the helpers of the build", () => {
    const listed = entries.flatMap((e) => e.names).filter((n) => / \d+\.\d+\.\d+/.test(n));
    const vite = listed.filter((n) => n.startsWith("vite "));
    expect(vite).toHaveLength(1);
    expect(listed.filter((n) => !vite.includes(n)).sort()).toEqual(packagesOfThePage());
  });

  it("gives each one its text with a copyright line, a short name of the licence and where its source is", () => {
    for (const e of entries.filter((e) => !ofLogos(e))) {
      const name = e.names.join(", ");
      expect(e.licence, name).toMatch(/^(MIT|ISC|BSD-3-Clause|EPL-2\.0|OFL-1\.1|Apache-2\.0)$/);
      expect(e.source, name).toMatch(/^https:\/\/github\.com\/[\w.-]+(\/[\w.-]+)?$/);
      expect(words(e.text).length, name).toBeGreaterThan(50);
      if (name !== "The demo model") expect(e.text, name).toMatch(/^Copyright (\(c\)|©|\d{4}) ?\S/m);
    }
  });

  it("begins with dp itself, under the licence of the repository, and ends with the demo's model", () => {
    expect(entries[0]).toMatchObject({ names: ["designPerspectives"], licence: "MIT", source: REPOSITORY });
    expect(words(entries[0]!.text)).toEqual(words(fs.readFileSync("LICENSE", "utf-8")));
    expect(entries.at(-1)).toMatchObject({ names: ["The demo model"], licence: "Apache-2.0" });
    expect(entries.at(-1)!.text).toContain("demo/LICENSE-APACHE-2.0");
    expect(fs.existsSync("demo/LICENSE-APACHE-2.0")).toBe(true);
  });

  it("elkjs: whose it is, the licence that dp chose of the two, and where the source of this version is", () => {
    const elk = entryOf("elkjs")!;
    expect(elk).toMatchObject({ licence: "EPL-2.0", source: "https://github.com/kieler/elkjs" });
    const version = elk.names[0]!.split(" ")[1]!;
    expect(elk.text).toMatch(/^Copyright \(c\) 2017 Kiel University and others\./);
    expect(elk.text).toContain("Eclipse Public License 2.0 or the GNU General Public License 3.0 or later");
    expect(elk.text).toContain(`Its source code can be had at the address above, for this version (${version}) too.`);
    expect(elk.text).toContain("Eclipse Public License - v 2.0");
  });

  it("Inter: the text that lies beside the font, word for word", () => {
    const inter = entryOf("Inter (the font)")!;
    expect(inter).toMatchObject({ licence: "OFL-1.1", source: "https://github.com/rsms/inter" });
    expect(words(inter.text)).toEqual(words(fs.readFileSync("ui/src/fonts/OFL.txt", "utf-8")));
  });

  it("is beside the script of both builds, with the same bytes, and in both scripts, and the package cannot go out without it", () => {
    for (const at of ["static/assets", "static-export/assets"]) {
      expect(fs.readFileSync(`${at}/licences.txt`, "utf-8") === file, at).toBe(true);
      expect(REQUIRED_FILES).toContain(`${at}/licences.txt`);
      const script = fs.readFileSync(`${at}/app.js`, "utf-8");
      for (const e of entries) expect(script.includes(`=== ${e.names.join(", ")}`), `${at}: ${e.names[0]}`).toBe(true);
    }
  });
});

describe("the logos of technologies (MOD-23)", () => {
  const { devDependencies } = JSON.parse(fs.readFileSync("package.json", "utf-8")) as { devDependencies: Record<string, string> };
  const [logos, ...collections] = entries.filter(ofLogos);

  it("says whose they are and why dp shows them, and how an owner has one taken out", () => {
    expect(logos).toMatchObject({ names: ["The logos of technologies"], licence: "Of their owners", source: `${REPOSITORY}/issues` });
    expect(logos!.text).toMatch(
      /^All product names, logos and brands belong to their owners\. dp shows them only to name the technologies a diagram uses\. This does not mean that their owners support dp\.\n/,
    );
    expect(logos!.text).toContain(`Open an issue at ${REPOSITORY}/issues and say which one.`);
  });

  it("names the owner and the licence of each logo that comes under one that asks for it, and has what an owner wants to be said", () => {
    for (const line of [
      "- Angular: the Angular team at Google. CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. From https://angular.dev/press-kit",
      "- Ruby: Copyright (c) 2006 Yukihiro Matsumoto. CC BY-SA 2.5, https://creativecommons.org/licenses/by-sa/2.5/.",
      "- JavaScript: Copyright (c) 2011 Christopher Williams",
      "Kotlin and the Kotlin logo are trademarks of the Kotlin Foundation.",
      '"Python" and the Python Logo are trademarks of the Python Software Foundation (PSF).',
      "Redis is a registered trademark of Redis Ltd.",
      "Apache Kafka, ",
      "Permission is hereby granted, free of charge,",
      "- Java: Duke, the mascot of Java. Copyright (c) Sun Microsystems Inc. From https://github.com/openjdk/duke\n\nRedistribution and use in source and binary forms",
    ])
      expect(logos!.text).toContain(line);
    // A name that is spelled in another way than in the table would be left out without a word.
    const names = new Set(LOGO_ROWS.map(([name]) => name));
    expect(NAMED_LOGOS.filter((n) => !names.has(n))).toEqual([]);
  });

  it("names the three collections with their licence and the version that the drawings are from, and counts every logo", () => {
    expect(collections.map((e) => [e.names[0], e.licence])).toEqual([
      ["SVG Logos (drawings of logos)", "CC0-1.0"],
      ["Simple Icons (drawings of logos)", "CC0-1.0"],
      ["Devicon (drawings of logos)", "MIT"],
    ]);
    ["@iconify-json/logos", "simple-icons", "@iconify-json/devicon"].forEach((name, i) => expect(collections[i]!.text).toContain(`version ${devDependencies[name]}.`));
    expect(collections.reduce((sum, e) => sum + Number(/^\d+/.exec(e.text)![0]), 0)).toBe(LOGO_ROWS.length);
    expect(collections[2]!.text).toContain("Copyright (c) 2015 konpa");
  });

  it("goes with the table: a logo that is taken out is not named here any more", () => {
    const [without] = logoEntries(
      devDependencies,
      LOGO_ROWS.filter(([name]) => !["Angular", "Python", "Deno", "Apache Kafka", "Fluentd"].includes(name)),
    );
    expect(without!.text).not.toMatch(/Angular|Python|Deno|Kafka|Fluentd/);
    expect(without!.text).toMatch(/- Git: .*\n[^]*Apache Pulsar, [^]*- JavaScript: /);
    expect(() => logoEntries({})).toThrow("package.json has no @iconify-json/logos");
  });
});

describe("a build whose packages do not fit the list", () => {
  /** A package of its own, as npm installs one. Returns a module of it. */
  function made(name: string, given: { licence?: string; file?: string; notice?: string } = {}): string {
    const dir = path.join(tmpDir(), "node_modules", name);
    fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
    const { licence = "MIT", file: text = "MIT License\n\nCopyright (c) 2027 Somebody\n\nDo as you like.\n", notice } = given;
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", ...(licence ? { license: licence } : {}), repository: `somebody/${path.basename(name)}` }));
    if (text) fs.writeFileSync(path.join(dir, "LICENSE"), text);
    if (notice) fs.writeFileSync(path.join(dir, "NOTICE"), notice);
    return path.join(dir, "lib/index.js");
  }
  const bundle = (modules: Record<string, number>) => ({
    "assets/app.js": { type: "chunk", modules: Object.fromEntries(Object.entries(modules).map(([id, renderedLength]) => [id, { renderedLength }])) },
    "assets/app.css": { type: "asset" },
  });
  const build = (modules: Record<string, number>, copied: string[] = []) => {
    const sent: { fileName: string; source: string }[] = [];
    licencesPlugin({ copied }).generateBundle.call({ emitFile: (f) => (sent.push(f), f.fileName) }, {}, bundle(modules));
    return sent;
  };

  it("stops, and says what to run: one more package, or none of those that are listed", () => {
    expect(() => build({ [made("one-more")]: 10 })).toThrow("ui/src/licences.txt does not fit what is in the page. Run `npm run licences`");
    expect(() => build({ [path.resolve("ui/src/main.tsx")]: 10 })).toThrow("does not fit what is in the page");
    expect(fs.readFileSync(LICENCES_FILE, "utf-8")).toBe(file); // it only looked
  });

  it("stops for a package without a licence, without its text, and for code that nobody can say the package of", () => {
    expect(() => build({ [made("no-name", { licence: "" })]: 10 })).toThrow("The package no-name is in the page, and dp finds no licence in it.");
    expect(() => build({ [made("@some/no-text", { file: "" })]: 10 })).toThrow("The package @some/no-text is in the page, and dp finds no licence in it.");
    expect(() => build({ "\0somebody-elses-helper": 10 })).toThrow("say in scripts/licences.ts where it comes from");
  });

  it("stops for a text that would end the script of the page, or that reads as another entry", () => {
    for (const text of ["MIT\n</script>\n", "MIT <!-- x\n", "MIT\n=== Another\n"]) expect(() => build({ [made("odd", { file: text })]: 10 }), text).toThrow("cannot stand in the page as it is");
  });

  it("counts a package by the code of it that is in the page, wherever it is installed, and dp's own files as none", () => {
    const [here, there] = [made("here"), made("@some/there")];
    const own = path.resolve("ui/src/main.tsx");
    expect([...packagesIn(bundle({ [here]: 10, [`\0${there}?commonjs-module`]: 3, [made("unused")]: 0, [own]: 9 }))]).toEqual([path.dirname(path.dirname(here)), path.dirname(path.dirname(there))]);
    const inner = path.join(path.dirname(path.dirname(here)), "node_modules/inner/x.js");
    expect(packageFolder(inner)).toBe(path.dirname(inner));
    for (const helper of ["\0vite/preload-helper.js", "\0commonjsHelpers.js"]) expect(packageFolder(helper)).toBe(path.resolve("ui/node_modules/vite"));
  });

  it("takes the notice of a package along, and puts packages with the same words into one entry, those of another owner not", () => {
    const [a, b, c] = [made("a"), made("b"), made("c", { notice: "Made by somebody.\n" })].map((m) => path.dirname(path.dirname(m)));
    const list = licenceEntries(licencesText([c!, b!, a!]));
    const own = list.filter((e) => e.source.startsWith("https://github.com/somebody"));
    expect(own.map((e) => [e.names, e.source])).toEqual([
      [["a 1.0.0", "b 1.0.0"], "https://github.com/somebody"],
      [["c 1.0.0"], "https://github.com/somebody/c"],
    ]);
    expect(own[1]!.text).toMatch(/Do as you like\.\n\nMade by somebody\.$/);
  });

  // The packages of the page are there where the page is built (CI builds it after these tests).
  it.skipIf(!fs.existsSync("ui/node_modules/react/package.json"))("goes on with the packages that are listed, and puts the list beside the script", () => {
    const modules = Object.fromEntries([...packagesOfThePage(), "vite "].map((n) => [path.resolve("ui/node_modules", n.split(" ")[0]!, "index.js"), 10]));
    expect(build(modules)).toEqual([{ type: "asset", fileName: "assets/licences.txt", source: file }]);
    // The export copies the layout engine: it is not in the modules of that build.
    const elk = path.resolve("ui/node_modules/elkjs/index.js");
    const { [elk]: _elk, ...others } = modules;
    expect(() => build(others)).toThrow("does not fit");
    expect(build(others, ["elkjs"])).toHaveLength(1);
  });

  it("knows the address of a package in each way that it is written", () => {
    for (const given of ["somebody/thing", "https://github.com/somebody/thing", "git+https://github.com/somebody/thing.git", { url: "https://github.com/somebody/thing.git" }])
      expect(sourceOf(given), JSON.stringify(given)).toBe("https://github.com/somebody/thing");
    expect(sourceOf(undefined)).toBe("");
  });
});

describe("what the card reads", () => {
  it("is the whole file: put together again it is the same text", () => {
    const head = file.slice(0, file.indexOf("=== "));
    expect(entries).toHaveLength((file.match(/^=== /gm) ?? []).length);
    expect(head + entries.map((e) => `=== ${e.names.join(", ")}\nLicence: ${e.licence}\nSource: ${e.source}\n\n${e.text}\n`).join("\n")).toBe(file);
    expect(licenceEntries("")).toEqual([]);
  });

  it("each text in the card has the words of the file, in their order, and only line breaks are others", () => {
    for (const e of entries) {
      expect(words(flowing(e.text)), e.names[0]).toEqual(words(e.text));
      expect(asOneLine(flowing(e.text)), e.names[0]).toBe(asOneLine(e.text));
    }
  });

  it("so it is for any text", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const parts = ["a", "of", "(b)", "1.", "*", "--", "a)", "copyright", "warranties,", "  ", " ", "\n", "\n", "\n\n", "\n   ", "\t", "\u2022", "long-word-".repeat(7), "\u00a0", "SHALL"];
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: next(60) }, () => parts[next(parts.length)] + (next(3) ? " " : "")).join("");
      expect(words(flowing(text)), JSON.stringify(text)).toEqual(words(text));
      expect(flowing(text).replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    }
  });

  it("joins the lines that were broken by hand, and keeps lists, headings and empty lines", () => {
    const long = "Permission is hereby granted, free of charge, to any person obtaining a copy";
    expect(flowing(`${long}\nof this software.`)).toBe(`${long} of this software.`);
    expect(flowing(`MIT License\n\n${long}\n   of it\n\nEnd`)).toBe(`MIT License\n\n${long} of it\n\nEnd`);
    for (const item of ["a) one", "1. one", "* one", "(ii) one", "- one", "====="]) expect(flowing(`${long}\n${item}`), item).toBe(`${long}\n${item}`);
  });

  it("names an entry by its first two parts and how many more there are", () => {
    const title = (...names: string[]) => licenceTitle({ names, licence: "MIT", source: "", text: "" });
    expect(title("react 19.3.1")).toBe("react");
    expect(title("react 19.3.1", "react-dom 19.3.1")).toBe("react, react-dom");
    expect(title("d3-color 3.1.1", "d3-drag 3.0.1", "d3-zoom 3.0.1")).toBe("d3-color, d3-drag and 1 more");
    expect(title("Inter (the font)")).toBe("Inter (the font)");
  });
});
