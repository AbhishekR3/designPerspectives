/**
 * The licences of everything that is in dp's page: one text, `ui/src/licences.txt`. The page shows it under Help, Licences, and both builds
 * of the page put it beside their script as `assets/licences.txt`, so that the package can be read without the app.
 *
 * What is in the page is not a list kept by hand: the builds tell it. `licencesPlugin` runs in both (ui/vite.config.ts and
 * ui/vite.export.config.ts), looks which packages the finished script has code of, and stops the build when the text does not fit them.
 * `npm run licences` (scripts/make-licences.ts) writes the text again; the page has to be built after it.
 *
 * The logos of technologies are in a file beside the page, not in its script: scripts/logoLicences.ts says what stands here about them.
 *
 * The text: an introduction, then the entries. An entry starts with a line `=== <names>`, then `Licence:` and `Source:`, an empty line and the
 * text of the licence (read by ui/src/common/licencesText.ts). Packages with the same words share one entry.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LicenceEntry } from "../ui/src/common/licencesText.js";
import { logoEntries } from "./logoLicences.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI = path.join(ROOT, "ui");
export const LICENCES_FILE = path.join(UI, "src/licences.txt");

/** What a package does not say by itself in its package.json and licence file. */
const MORE: Record<string, { licence: string; text(version: string): string }> = {
  // It can be had under either of two licences, and the text of the licence has no name in it (that is in the head of its script).
  elkjs: {
    licence: "EPL-2.0",
    text: (version) =>
      `Copyright (c) 2017 Kiel University and others.\nelkjs can be had under the Eclipse Public License 2.0 or the GNU General Public License 3.0 or later. dP uses it under the first, as it was published.\nIts source code can be had at the address above, for this version (${version}) too.\n\n`,
  },
};

/** One text for every computer: line feeds only, no space at the end of a line, no empty line around it. */
const tidy = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

const read = (file: string): string => tidy(fs.readFileSync(file, "utf8"));

/** The address for people that package.json names, in one of its forms: "owner/name", "git+https://….git", or an object with a `url`. */
export function sourceOf(repository: unknown): string {
  const url = typeof repository === "string" ? repository : ((repository as { url?: string } | undefined)?.url ?? "");
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}`;
  return url.replace(/^git\+/, "").replace(/\.git$/, "");
}

/**
 * The folder of the package that a module of a build belongs to; null for dp's own files. The builds add a few small helpers of their own, which
 * come with vite (its modules, and those of its reader of CommonJS).
 */
export function packageFolder(id: string): string | null {
  const file = id.replace(/^\0/, "").split("?")[0]!;
  const [folder] = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file.replaceAll("\\", "/")) ?? [];
  if (folder) return folder;
  if (id.startsWith("\0")) {
    if (/^\0(vite\/|commonjs)/.test(id)) return path.join(UI, "node_modules/vite");
    throw new Error(`The build added code that no package is known for (${file}): say in scripts/licences.ts where it comes from.`);
  }
  return null;
}

function packageEntry(folder: string): LicenceEntry {
  const pkg = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as { name: string; version: string; license?: string; repository?: unknown };
  const more = MORE[pkg.name];
  const licence = more?.licence ?? pkg.license;
  const files = fs.readdirSync(folder).sort();
  const file = files.find((f) => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(f));
  if (!licence || !file) throw new Error(`The package ${pkg.name} is in the page, and dP finds no licence in it.`);
  const notice = files.find((f) => /^notice(\.(md|txt))?$/i.test(f));
  // vite's file goes on with the licences of what vite itself is made with, which is not in the page.
  const [text] = read(path.join(folder, file)).split("\n# Licenses of bundled dependencies");
  return {
    names: [`${pkg.name} ${pkg.version}`],
    licence,
    source: sourceOf(pkg.repository),
    text: tidy(`${more?.text(pkg.version) ?? ""}${text}${notice ? `\n\n${read(path.join(folder, notice))}` : ""}`),
  };
}

/** Packages with the same licence, address and words as one entry, by name. */
function together(entries: LicenceEntry[]): LicenceEntry[] {
  const out: LicenceEntry[] = [];
  for (const e of entries.sort((a, b) => (a.names[0]! < b.names[0]! ? -1 : 1))) {
    const same = out.find((o) => o.licence === e.licence && o.text === e.text && ownerOf(o.source) === ownerOf(e.source));
    if (!same) out.push({ ...e });
    else {
      same.names.push(...e.names);
      if (same.source !== e.source) same.source = ownerOf(same.source);
    }
  }
  return out;
}
/** "https://github.com/owner" of an address of one of its repositories. */
const ownerOf = (source: string): string => /^https:\/\/[^/]+\/[^/]+/.exec(source)?.[0] ?? source;

/** The fonts that dp ships: each licence text beside them. */
function fontEntries(): LicenceEntry[] {
  const folder = path.join(UI, "src/fonts");
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((f) => f.endsWith(".txt"))
    .sort()
    .map((f) => {
      const text = read(path.join(folder, f));
      const [, name, source] = /^Copyright .*?The (.+?) Project Authors \((https:[^)\s]+)\)/m.exec(text) ?? [];
      if (!name || !source || !/SIL Open Font License,? Version 1\.1/i.test(text))
        throw new Error(`ui/src/fonts/${f} is not a licence of the kind that scripts/licences.ts knows: say there what it is.`);
      return { names: [`${name} (the font)`], licence: "OFL-1.1", source, text };
    });
}

/** dp itself, the logos of technologies, and the demo's model. */
function ownEntries(): { dp: LicenceEntry; logos: LicenceEntry[]; demo: LicenceEntry } {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { repository: unknown; license: string; devDependencies: Record<string, string> };
  const { repository, license } = pkg;
  return {
    logos: logoEntries(pkg.devDependencies),
    dp: { names: ["designPerspectives"], licence: license, source: sourceOf(repository), text: read(path.join(ROOT, "LICENSE")) },
    demo: {
      names: ["The demo model"],
      licence: "Apache-2.0",
      source: "https://github.com/structurizr/structurizr",
      text: tidy(`
The model of the demo started from the Internet Banking System ("Big Bank plc") example of the C4 model by Simon Brown, and was changed and extended for dP.
The parts taken from it stay under the Apache License 2.0. The rest of the demo is dP's own.

The text of that licence comes with dP, in the file demo/LICENSE-APACHE-2.0, and is at https://www.apache.org/licenses/LICENSE-2.0.
The part "Credits" of demo/README.md says more.`),
    },
  };
}

const HEAD = `The licences of designPerspectives and of what is in its page.
Written by "npm run licences" from what the page is built from. Do not change it by hand.
`;

/** The whole text, for a page with code of the packages in these folders. */
export function licencesText(folders: Iterable<string>): string {
  const { dp, logos, demo } = ownEntries();
  const entries = [dp, ...fontEntries(), ...together([...folders].map(packageEntry)), ...logos, demo];
  const text = `${HEAD}\n${entries.map((e) => `=== ${e.names.join(", ")}\nLicence: ${e.licence}\nSource: ${e.source}\n\n${e.text}\n`).join("\n")}`;
  // It is part of a script, which an export can have inside its page (src/export/singleFile.ts); and "=== " starts an entry.
  const odd = /<!--|<\/script|<\/style|\0/i.exec(text)?.[0] ?? (entries.some((e) => /^=== /m.test(e.text)) ? "=== at the start of a line" : null);
  if (odd) throw new Error(`A licence text holds ${JSON.stringify(odd)}, which cannot stand in the page as it is.`);
  return text;
}

/** The part of a finished build that is read here. */
type Bundle = Record<string, { type: string; modules?: Record<string, { renderedLength: number }> }>;

/** The folders of the packages that a finished build has code of. */
export function packagesIn(bundle: Bundle): Set<string> {
  const out = new Set<string>();
  for (const part of Object.values(bundle))
    for (const [id, m] of Object.entries(part.modules ?? {})) {
      const folder = m.renderedLength > 0 ? packageFolder(id) : null;
      if (folder) out.add(folder);
    }
  return out;
}

/**
 * The licences plugin of both builds of the page, which hold the same packages. `copied`: packages whose files a build copies beside the script,
 * so that it does not see them. With DP_LICENCES=write (scripts/make-licences.ts) the text is written instead of compared.
 */
export function licencesPlugin({ copied = [] }: { copied?: string[] } = {}) {
  return {
    name: "dp-licences",
    generateBundle(this: { emitFile(file: { type: "asset"; fileName: string; source: string }): string }, _options: unknown, bundle: Bundle) {
      const text = licencesText(new Set([...packagesIn(bundle), ...copied.map((name) => path.join(UI, "node_modules", name))]));
      if (process.env.DP_LICENCES === "write") fs.writeFileSync(LICENCES_FILE, text);
      else if (fs.readFileSync(LICENCES_FILE, "utf8") !== text)
        throw new Error("ui/src/licences.txt does not fit what is in the page. Run `npm run licences` at the top of the repository, then build the page again.");
      this.emitFile({ type: "asset", fileName: "assets/licences.txt", source: text });
    },
  };
}
