/** The main README and the user guide: links, pictures and versions are right, the README stays short and in plain words, and each closed wave says what it changed there. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), "utf8");
const VERSION = (JSON.parse(read("package.json")) as { version: string }).version;
const PAGES = ["README.md", "docs/user-guide.md"];
/** The most lines, and words on the page (no link targets, no text of a picture), the README may have. What does not fit belongs in the user guide. */
const MAX_LINES = 200;
const MAX_WORDS = 1500;

/** The text without fenced code, whose brackets are no links. */
const prose = (md: string): string => md.replace(/^```[\s\S]*?^```$/gm, "");
const visible = (md: string): string =>
  prose(md)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\]\([^)]*\)/g, "]");
/** The id a heading gets on the hosting page: lower case, no punctuation, spaces as hyphens. */
const slug = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
const headings = (md: string): string[] => [...prose(md).matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1]!));
/** Every target of a link or a picture, Markdown or HTML. */
const targets = (md: string): string[] => [...prose(md).matchAll(/\]\(([^)\s]+)\)|(?:src|href)="([^"]+)"/g)].map((m) => (m[1] ?? m[2])!);
/** The pictures: where each lies and its text for people who cannot see it. */
const pictures = (md: string): { src: string; alt: string }[] => [
  ...[...prose(md).matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map((m) => ({ alt: m[1]!, src: m[2]! })),
  ...[...prose(md).matchAll(/<img\b[^>]*>/g)].map((m) => ({ alt: /alt="([^"]*)"/.exec(m[0])?.[1] ?? "", src: /src="([^"]*)"/.exec(m[0])?.[1] ?? "" })),
];

describe.each(PAGES)("%s", (page) => {
  it("every link and picture leads to a file, and to a heading of it", () => {
    const broken = targets(read(page)).filter((t) => {
      if (/^(https?:|mailto:)/.test(t)) return false;
      const [file, id] = t.split("#") as [string, string?];
      const at = file ? path.join(path.dirname(page), file) : page;
      if (!fs.existsSync(path.join(ROOT, at))) return true;
      return id !== undefined && at.endsWith(".md") && !headings(read(at)).includes(id);
    });
    expect(broken).toEqual([]);
  });

  it("installs the version of the package", () => {
    const links = [...read(page).matchAll(/releases\/download\/v([^/\s]+)\/designperspectives-([^\s]+?)\.tgz/g)];
    expect(links.length).toBeGreaterThan(0);
    for (const m of links) expect([m[1], m[2]]).toEqual([VERSION, VERSION]);
  });
});

it("the demo tour, the template for agents and the example build files install the version of the package", () => {
  const examples = fs.readdirSync(path.join(ROOT, "demo/ci-examples")).map((name) => `demo/ci-examples/${name}`);
  expect(examples.length).toBeGreaterThanOrEqual(4);
  for (const file of ["demo/README.md", "docs/agents-template/AGENTS.md", ...examples]) {
    const links = [...read(file).matchAll(/releases\/download\/v([^/\s]+)\/designperspectives-([^\s]+?)\.tgz/g)];
    expect(links.length, file).toBeGreaterThan(0);
    for (const m of links) expect([m[1], m[2]], file).toEqual([VERSION, VERSION]);
    expect(read(file), file).not.toMatch(/npm install -g github:/);
  }
});

describe("the README, for everyone", () => {
  const md = read("README.md");

  it("names the version once, as the release steps expect it", () => {
    expect([...md.matchAll(/Version \*\*([^*]+)\*\*/g)].map((m) => m[1])).toEqual([VERSION]);
  });

  it("is short", () => {
    expect(md.split("\n").length).toBeLessThanOrEqual(MAX_LINES);
    expect(visible(md).trim().split(/\s+/).length).toBeLessThanOrEqual(MAX_WORDS);
  });

  it("shows the app, and each picture has words for people who cannot see it", () => {
    const shown = pictures(md);
    expect(shown.length).toBeGreaterThanOrEqual(5);
    for (const p of shown) expect(p.alt.split(/\s+/).length, `alt text of ${p.src}`).toBeGreaterThanOrEqual(5);
  });

  it("uses every picture in docs/images", () => {
    const used = new Set(pictures(md).map((p) => path.basename(p.src)));
    expect(fs.readdirSync(path.join(ROOT, "docs/images")).filter((f) => f.endsWith(".png") && !used.has(f))).toEqual([]);
  });

  it("keeps the credits of the demo model", () => {
    expect(md).toContain("Simon Brown");
    expect(md).toContain("demo/LICENSE-APACHE-2.0");
  });
});

/** Review files written before the README became a step of closing a wave (0.10.0). */
const BEFORE = new Set(["01", "02", "03", "04", "05", "15", "16", "23", "24", "25", "26", "27", "30", "33", "34"]);

it("the review file of each closed wave says what the wave changed in the README, or why nothing had to", () => {
  const dir = path.join(ROOT, "docs/waves");
  if (!fs.existsSync(dir)) return; // the planning files go before 1.0.0
  const silent = fs
    .readdirSync(dir)
    .filter((f) => /^wave-\d+[a-z]?-review\.md$/.test(f) && !BEFORE.has(/\d+/.exec(f)![0]))
    .filter((f) => !/\*\*README:\*\*\s+\S/.test(read(path.join("docs/waves", f))));
  expect(silent).toEqual([]);
});
