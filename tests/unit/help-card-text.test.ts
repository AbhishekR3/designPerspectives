/** The words and rules of the help card (Wave 38c, `helpCardText.ts`): which entries there are at each place, the tour and its command, and that a report of a problem holds dp's version and the kind of browser and nothing else. */

import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { program } from "../../src/cli.js";
import { initProject } from "../../src/core/project.js";
import { REPOSITORY } from "../../src/shared/repository.js";
import type { AppState } from "../../src/shared/types.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

// Loaded by a path held in a variable: the module is written for the page's build (imports with no file extension), which the typecheck of the tests
// does not accept when it reads it. The shapes below are what these tests use.
type Lines = { version: string; environment: string };
let helpEntries: (place: "project" | "server" | "export", dp?: string) => { id: string; label: string; line: string }[];
let newsAbout: (news: { version: string; date: string | null }, dp?: string) => string;
let tourAddress: (dp?: string) => string;
let tourCommand: (port: string) => string;
let tourStops: (state: Pick<AppState, "workspace" | "diagrams" | "flows"> | null) => readonly { key: string; label: string; line: string }[];
let browserWords: (agent: string) => string;
let reportLines: (dp: string | undefined, agent: string) => Lines;
let issueAddress: (lines: Lines) => string;
let SECURITY_ADDRESS: string;
beforeAll(async () => {
  const words = "../../ui/src/common/helpCardText.js";
  ({ helpEntries, newsAbout, tourAddress, tourCommand, tourStops, browserWords, reportLines, issueAddress, SECURITY_ADDRESS } = await import(words));
});

const read = (file: string) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf-8");

describe("the entries of the first screen", () => {
  const ids = (place: Parameters<typeof helpEntries>[0]) => helpEntries(place, "1.2.3").map((e) => e.id);

  it("are all six in a project; without the hints and the keys of a diagram on a page of the server; and only what needs no server in an export", () => {
    expect(ids("project")).toEqual(["work", "tour", "keys", "news", "licences", "report"]);
    expect(ids("server")).toEqual(["tour", "news", "licences", "report"]);
    expect(ids("export")).toEqual(["work", "keys", "licences"]);
  });

  it("have a name and a line each, and What is new names the version where it is known", () => {
    for (const place of ["project", "server", "export"] as const)
      for (const e of helpEntries(place, "1.2.3")) {
        expect(e.label, e.id).not.toBe("");
        expect(e.line, e.id).toMatch(/\.$/);
      }
    const news = (dp?: string) => helpEntries("server", dp).find((e) => e.id === "news")!.label;
    expect(news("1.2.3")).toBe("What is new in 1.2.3");
    expect(news()).toBe("What is new");
  });
});

describe("what stands above the list of changes", () => {
  const news = { version: "1.2.3", date: "2027-01-05" };
  it("says the version and the day, and leaves out a day that is not known", () => {
    expect(newsAbout(news, "1.2.3")).toBe("Version 1.2.3, released on 2027-01-05.");
    expect(newsAbout({ ...news, date: null }, "1.2.3")).toBe("Version 1.2.3.");
    expect(newsAbout(news)).toBe("Version 1.2.3, released on 2027-01-05.");
  });
  it("says so when the list is of another version than the server's", () => {
    expect(newsAbout(news, "1.3.0")).toBe("There is no list for dp 1.3.0. This is the newest one, of version 1.2.3, released on 2027-01-05.");
    expect(newsAbout({ ...news, date: null }, "1.3.0")).toBe("There is no list for dp 1.3.0. This is the newest one, of version 1.2.3.");
  });
});

describe("the tour", () => {
  it("the command is one that dp has, in a folder of its own, and never on the port of the page", () => {
    const serve = program().commands.find((c) => c.name() === "serve")!;
    for (const port of ["", "80", "8765", "8766", "8767", "5173"]) {
      const words = tourCommand(port).split(" ");
      expect(words.slice(0, 3)).toEqual(["dp", "serve", "bank-demo"]);
      for (const flag of words.filter((w) => w.startsWith("--")))
        expect(
          serve.options.map((o) => o.long),
          flag,
        ).toContain(flag);
      const chosen = words[words.indexOf("--port") + 1]!;
      expect(chosen).toMatch(/^\d+$/);
      expect(chosen).not.toBe(port);
    }
  });

  it("the whole of it is the file of the same version of dp", () => {
    expect(tourAddress("1.2.3")).toBe(`${REPOSITORY}/blob/v1.2.3/demo/README.md`);
    expect(tourAddress()).toBe(`${REPOSITORY}/blob/main/demo/README.md`);
    expect(fs.existsSync(new URL("../../demo/README.md", import.meta.url))).toBe(true);
  });

  it("has its stops in the demo, and each of them is a diagram there", async () => {
    const c = client(demoDir());
    const state = (await ok(c.get("/api/state"))) as AppState;
    const stops = tourStops(state);
    expect(stops.map((s) => s.key)).toEqual(["landscape", "containers-internet-banking-system", "components-payments-service", "flow-make-a-payment"]);
    for (const { key } of stops) await ok(c.get(`/api/diagrams/${key}`));
  });

  it("has none in another project, before the state is there, and where one of its diagrams is gone or hidden", async () => {
    const state = (await ok(client(demoDir()).get("/api/state"))) as AppState;
    expect(tourStops(null)).toEqual([]);
    expect(tourStops({ ...state, workspace: { ...state.workspace, name: "Another bank" } })).toEqual([]);
    const empty = tmpDir();
    initProject(empty);
    expect(tourStops((await ok(client(empty).get("/api/state"))) as AppState)).toEqual([]);
    for (const { key } of tourStops(state)) {
      const without = <T extends { key: string }>(all: T[]) => all.filter((d) => d.key !== key);
      expect(tourStops({ ...state, diagrams: without(state.diagrams), flows: without(state.flows) }), key).toEqual([]);
    }
  });
});

describe("the kind of browser in words", () => {
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
  const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
  const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";
  const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";

  it.each([
    ["Chrome on macOS", `${MAC} ${CHROME}`],
    ["Chrome on Windows", `${WIN} ${CHROME}`],
    ["Chrome on Linux", `${LINUX} ${CHROME}`],
    ["Chrome on ChromeOS", `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`],
    ["Chrome on Android", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36"],
    ["Chrome on iOS", `${IPHONE} CriOS/141.0.7390.41 Mobile/15E148 Safari/604.1`],
    ["Chrome on Linux", `${LINUX} AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36`],
    ["Edge on Windows", `${WIN} ${CHROME} Edg/141.0.0.0`],
    ["Edge on macOS", `${MAC} ${CHROME} Edg/141.0.0.0`],
    ["Edge on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19042"],
    ["Edge on Android", "Mozilla/5.0 (Linux; Android 10; HD1913) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 EdgA/140.0.0.0"],
    ["Edge on iOS", `${IPHONE} Version/18.0 EdgiOS/140.0.3485.94 Mobile/15E148 Safari/605.1.15`],
    ["Opera on Windows", `${WIN} ${CHROME} OPR/122.0.0.0`],
    ["Firefox on macOS", "Mozilla/5.0 (Macintosh; Intel Mac OS X 15.7; rv:143.0) Gecko/20100101 Firefox/143.0"],
    ["Firefox on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0"],
    ["Firefox on Linux", "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0"],
    ["Firefox on Android", "Mozilla/5.0 (Android 15; Mobile; rv:143.0) Gecko/143.0 Firefox/143.0"],
    ["Firefox on iOS", `${IPHONE} FxiOS/143.0 Mobile/15E148 Safari/605.1.15`],
    ["Safari on macOS", `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`],
    ["Safari on iOS", `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`],
    ["Safari on iOS", "Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1"],
    ["Another browser on Linux", "Mozilla/5.0 (X11; Linux x86_64) Somebody's own/1.0"],
    ["Another browser on another system", "zebra"],
    ["Another browser on another system", ""],
  ])("%s", (words, userAgent) => expect(browserWords(userAgent)).toBe(words));

  it("never holds anything of what the browser says of itself but the two words", () => {
    const odd = "Mozilla/5.0 (Windows NT 10.0; anna@example.com; https://dp.internal/#/d/landscape?pr=secret) Chrome/141.0.0.0 Safari/537.36";
    expect(browserWords(odd)).toBe("Chrome on Windows");
  });
});

describe("a report of a problem", () => {
  let lines: Lines;
  beforeAll(() => void (lines = reportLines("1.2.3", "Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0")));

  it("has two lines: dp's version, or that it is not known, and the kind of browser", () => {
    expect(lines).toEqual({ version: "dp 1.2.3", environment: "Firefox on Linux" });
    expect(reportLines(undefined, "").version).toBe("dp, version not known");
  });

  it("the address opens a new issue of dp's own repository and holds the headings and those two lines, and nothing else", () => {
    const at = new URL(issueAddress(lines));
    expect(`${at.origin}${at.pathname}`).toBe(`${REPOSITORY}/issues/new`);
    expect([...at.searchParams.keys()]).toEqual(["body"]);
    const body = at.searchParams.get("body")!;
    expect(body.split("\n").filter(Boolean)).toEqual(["## What happened", "## What you expected", "## Steps to reproduce", "1.", "## Version", "dp 1.2.3", "## Environment", "Firefox on Linux"]);
  });

  it("the headings are those of the template for a bug, in its order", () => {
    const headings = (md: string) => [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    const template = headings(read(".github/ISSUE_TEMPLATE/bug_report.md"));
    expect(headings(new URL(issueAddress(lines)).searchParams.get("body")!)).toEqual(template.filter((h) => !/if relevant/.test(h!)));
  });

  it("the repository is the one of package.json, and a security problem goes to its private report", () => {
    const { url } = (JSON.parse(read("package.json")) as { repository: { url: string } }).repository;
    expect(url).toBe(`git+${REPOSITORY}.git`);
    expect(SECURITY_ADDRESS).toBe(`${REPOSITORY}/security/advisories/new`);
  });
});
