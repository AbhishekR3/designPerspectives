/** What is new in dp (Wave 38c, `GET /api/help/news`): the section of the running version put together again from the cut changelog, for made-up lists and for the real one, and who gets it: one project, a hub, a person who may only look. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCorpus, loadCorpus, newsOf, type HelpSection } from "../../src/assistant/help.js";
import { version } from "../../src/core/project.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { helpBlocks } from "../../src/shared/helpText.js";
import { snapshotOfFolder } from "./exportFixture.js";
import { client, Client, demoDir, ok, testPassword, tmpDir, writeTestUsers } from "./helpers.js";

const CHANGELOG = "docs/CHANGELOG.md";
/** The help of a dp whose list of changes is this text. */
const corpusOf = (changelog: string | null, readme = "# dP\nA tool.\n"): HelpSection[] => buildCorpus((f) => (f === CHANGELOG ? changelog : f === "README.md" ? readme : null), []);

const LIST = `# Changelog

Every version is \`## [x.y.z]\`.

## [1.2.0] - March - 05 - 2027

### Added
- A thing (ABC-1).
- **Another** thing.

### Fixed
- A fault.

## [1.1.0] - February - 9 - 2027

Only the words of this version, with no heading below.

## [1.0.0] - The day it was ready

### Changed
- The last one of the list.
  It has two lines.
`;

describe("what the changelog says of a version", () => {
  const corpus = corpusOf(LIST);

  it("is all of its headings with what stands below them, and nothing of the next version", () => {
    expect(newsOf(corpus, "1.2.0")).toEqual({ version: "1.2.0", date: "2027-03-05", text: "### Added\n- A thing (ABC-1).\n- **Another** thing.\n\n### Fixed\n- A fault." });
  });

  it("is the text under its own heading where it has no other", () => {
    expect(newsOf(corpus, "1.1.0")).toEqual({ version: "1.1.0", date: "2027-02-09", text: "Only the words of this version, with no heading below." });
  });

  it("goes to the end of the list for the last version", () => {
    expect(newsOf(corpus, "1.0.0")).toEqual({ version: "1.0.0", date: null, text: "### Changed\n- The last one of the list.\n  It has two lines." });
  });

  it("has the words under its own heading before the others", () => {
    const both = corpusOf("## [2.0.0] - May - 01 - 2027\nRead this first.\n\n### Added\n- One.\n");
    expect(newsOf(both, "2.0.0")!.text).toBe("Read this first.\n\n### Added\n- One.");
  });

  it("is that of the newest version when the one that runs is not in the list, or only looks like one that is", () => {
    for (const other of ["1.3.0", "1.1", "1.2.0-dev", "11.1.0", ""]) expect(newsOf(corpus, other)!.version, other).toBe("1.2.0");
  });

  it("knows the day only when the heading says it as every version does", () => {
    const day = (rest: string) => newsOf(corpusOf(`## [1.0.0]${rest}\n### Added\n- One.\n`), "1.0.0")!.date;
    expect(day(" - December - 31 - 2026")).toBe("2026-12-31");
    expect(day(" - January - 5 - 2027")).toBe("2027-01-05");
    for (const odd of ["", " - Unreleased", " - 2026-12-31", " - Dec - 31 - 2026", " - december - 31 - 2026", " (December - 31 - 2026)", " - December - 31 - 26"]) expect(day(odd), odd).toBeNull();
  });

  it("is nothing where there is no version: no list, an empty one, one without a version, and a version named in another file", () => {
    for (const none of [null, "", "# Changelog\nNothing yet.\n", "# Changelog\n## Unreleased\n### Added\n- Soon.\n"]) expect(newsOf(corpusOf(none), "1.0.0"), String(none)).toBeNull();
    expect(newsOf(corpusOf(null, "# dP\n## [1.0.0] - March - 05 - 2027\n### Added\n- Not a list of changes.\n"), "1.0.0")).toBeNull();
    expect(newsOf([], "1.0.0")).toBeNull();
  });
});

describe("the real changelog", () => {
  const md = fs.readFileSync(CHANGELOG, "utf-8");
  const corpus = loadCorpus();
  /** The versions of the file read a second way: each heading and the lines up to the next one. */
  const cut = md
    .split(/^## /m)
    .slice(1)
    .map((part) => ({ version: /^\[(.+?)\]/.exec(part)![1]!, text: part.slice(part.indexOf("\n")) }));
  const lines = (text: string) => text.split("\n").flatMap((l) => (l.trim() ? [l.trimEnd()] : []));

  it("gives every version word for word, with its day", () => {
    expect(cut.length).toBeGreaterThan(10);
    for (const { version: v, text } of cut) {
      const news = newsOf(corpus, v)!;
      expect(news.version).toBe(v);
      expect(news.date, v).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(lines(news.text), v).toEqual(lines(text));
      expect(lines(text).length, v).toBeGreaterThan(1);
    }
  });

  it("is all Markdown for the card, which shows nothing else", () => {
    for (const { version: v } of cut) expect(new Set(helpBlocks(CHANGELOG, newsOf(corpus, v)!.text).map((b) => b.type)), v).toEqual(new Set(["md"]));
  });

  it("for the version that runs, or else for the newest one", () => {
    const there = cut.some((v) => v.version === version());
    expect(newsOf(corpus, version())!.version).toBe(there ? version() : cut[0]!.version);
  });
});

describe("GET /api/help/news", () => {
  const expected = newsOf(loadCorpus(), version());

  it("answers in one project, also on a read-only server, and writes nothing", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.get("/api/state"));
    const before = snapshotOfFolder(dir);
    expect(await ok(c.get("/api/help/news"))).toEqual(expected);
    expect(snapshotOfFolder(dir)).toEqual(before);
    expect(await ok(client(dir, { readOnly: true }).get("/api/help/news"))).toEqual(expected);
  });

  it("answers in a hub, which has no project then, and in one of its projects, and writes nothing", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const hub = new Client("", {}, createHubApp(dir).app);
    await ok(hub.get("/api/hub"));
    const before = snapshotOfFolder(dir);
    expect(await ok(hub.get("/api/help/news"))).toEqual(expected);
    expect(await ok(hub.header("X-DP-Project", "payments").get("/api/help/news"))).toEqual(expected);
    expect(snapshotOfFolder(dir)).toEqual(before);
  });

  it("answers a person who may only look, and nobody who is not signed in", async () => {
    const c = client(demoDir(), { users: true });
    expect(await ok((await c.as("viewer")).get("/api/help/news"))).toEqual(expected);
    expect((await c.get("/api/help/news")).status).toBe(401);
    const dir = tmpDir();
    copyDemoHub(dir);
    writeTestUsers(dir);
    const hub = new Client("", {}, createHubApp(dir).app);
    expect((await hub.get("/api/help/news")).status).toBe(401);
    expect(await ok((await hub.as("viewer", testPassword("viewer"))).get("/api/help/news"))).toEqual(expected);
  });

  describe("in a dP without a list", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.resetModules();
    });
    it("says so with a 404", async () => {
      // The help is read once for each process: dp is loaded anew, and its changelog cannot be read.
      vi.resetModules();
      const read = fs.readFileSync;
      vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: [never]) => {
        if (String(file).endsWith(path.normalize(CHANGELOG))) throw new Error("ENOENT");
        return read(file, ...rest);
      }) as typeof fs.readFileSync);
      const { createApp } = await import("../../src/server/app.js");
      const c = new Client("", {}, createApp(demoDir()) as Client["app"]);
      const r = await c.get("/api/help/news");
      expect(r.status).toBe(404);
      expect(r.json().detail).toBe("This dP has no list of what is new in it.");
      await ok(c.get("/api/help/search?q=draft")); // the rest of the help is there
    });
  });
});
