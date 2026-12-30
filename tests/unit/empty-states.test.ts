/** What a page or a list says when it has nothing to show (Wave 32b): every page has its sentence, there is one component for it, and Data access gives the true reason. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AccessColumn, AccessRow } from "../../src/shared/dataAccess.js";
import { accessEmpty } from "../../ui/src/common/emptyText.js";

const UI = path.resolve(import.meta.dirname, "../../ui/src");
const read = (file: string) => fs.readFileSync(path.join(UI, file), "utf-8");
const files = (dir: string): string[] =>
  fs.readdirSync(path.join(UI, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".tsx") ? [path.join(dir, e.name)] : []));

/** Each page, with the test ID of what it shows when it is empty and the file that holds it. null: the page always has something, and why. */
const PAGES: Record<string, { file: string; testId: string }[] | null> = {
  "AccessPage.tsx": [{ file: "pages/AccessPage.tsx", testId: "access-empty" }],
  "CatalogPage.tsx": [
    { file: "pages/CatalogPage.tsx", testId: "catalog-no-data" },
    { file: "pages/CatalogPage.tsx", testId: "catalog-no-match" },
  ],
  "CharacteristicsPage.tsx": [{ file: "pages/CharacteristicsPage.tsx", testId: "characteristics-empty" }],
  "CredentialsPage.tsx": [{ file: "pages/CredentialsPage.tsx", testId: "credentials-empty" }],
  "DecisionsPage.tsx": [{ file: "pages/DecisionsPage.tsx", testId: "decisions-empty" }],
  "DependenciesPage.tsx": [{ file: "pages/DependenciesPage.tsx", testId: "dependencies-empty" }],
  "FindingsPage.tsx": [{ file: "common/Findings.tsx", testId: "findings-none" }],
  "HistoryPage.tsx": [{ file: "pages/HistoryPage.tsx", testId: "history-no-git" }],
  "HomePage.tsx": [
    { file: "pages/HomePage.tsx", testId: "home-empty" },
    { file: "pages/HomePage.tsx", testId: "home-no-match" },
  ],
  "ImportPage.tsx": [{ file: "pages/ImportPage.tsx", testId: "import-drafts-empty" }],
  "MetricsPage.tsx": [
    { file: "pages/MetricsPage.tsx", testId: "metrics-empty" },
    { file: "pages/MetricsPage.tsx", testId: "metrics-no-scan" },
  ],
  "ModelPage.tsx": [{ file: "pages/ModelPage.tsx", testId: "model-empty" }],
  "NotesPage.tsx": [{ file: "pages/NotesPage.tsx", testId: "notes-empty" }],
  // The roles are always there, and the people table has whoever looks at it.
  "PeoplePage.tsx": null,
  "ReferencePage.tsx": [{ file: "pages/ReferencePage.tsx", testId: "reference-empty" }],
  "ReviewPage.tsx": [{ file: "pages/ReviewPage.tsx", testId: "review-none" }],
  // dp's own rules are always there.
  "RulesPage.tsx": null,
  "TalkPage.tsx": [{ file: "pages/TalkPage.tsx", testId: "talk-empty" }],
};

describe("an empty place", () => {
  it("is thought of on every page", () => {
    const pages = fs.readdirSync(path.join(UI, "pages")).filter((f) => f.endsWith("Page.tsx"));
    expect(Object.keys(PAGES).sort()).toEqual(pages.sort());
    for (const { file, testId } of Object.values(PAGES).flatMap((p) => p ?? [])) expect(read(file), `${file} has ${testId}`).toMatch(new RegExp(`testI?d="${testId}"`, "i"));
  });

  it("has one component, so that a new one looks like the others", () => {
    const own = files("").filter((f) => f !== path.join("common", "Empty.tsx") && /className="(?:[^"]* )?empty-(?:note|page)\b/.test(read(f)));
    expect(own).toEqual([]);
  });

  it("is never a bare None", () => {
    const bare = files("").filter((f) => /<(?:p|div|li|span)(?: [^<>]*)?>\s*(?:None|none)(?: yet)?\.?\s*<\/(?:p|div|li|span)>/.test(read(f)));
    expect(bare).toEqual([]);
  });
});

describe("the picture above an empty page (Wave 38c)", () => {
  const drawing = read("common/EmptyPicture.tsx");
  const css = read("styles/base.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const kinds = [...drawing.slice(drawing.indexOf("const PICTURES")).matchAll(/^ {2}(\w+): \w+,$/gm)].map((m) => m[1]!);
  /** What the rules for a class of the drawing say of its colours. */
  const colours = (name: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, of]) => new RegExp(`\\.${name}(?![\\w-])`).test(of!))
      .flatMap(([, , body]) => [...body!.matchAll(/(?:^|\s)(fill|stroke): ([^;]+);/g)].map((m) => m[2]!));

  it("is on every page that can be empty, and each kind is on one", () => {
    const uses = files("").flatMap((f) => [...read(f).matchAll(/<EmptyPage\b[\s\S]*?testId=/g)].map((m) => ({ f, kind: /picture=(?:"(\w+)"|\{[^}]*"(\w+)"\})/.exec(m[0])?.slice(1).find(Boolean) })));
    expect(uses.length).toBeGreaterThan(10);
    expect(uses.filter((u) => !u.kind)).toEqual([]);
    expect(kinds.length).toBeGreaterThan(8);
    expect([...new Set(uses.map((u) => u.kind))].sort()).toEqual([...kinds].sort());
  });

  it("has no colour of its own and no text: its classes give it the colours of the theme", () => {
    expect(drawing).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:fill|stroke|color|style|filter|opacity)=|<(?:text|title|desc|image|use|a)\b|\bid=/i);
    // The tone of a bar is the end of its class.
    const tones = [...drawing.matchAll(/type Tone = (.+);/g)][0]![1]!.match(/\w+/g)!;
    const names = [...new Set([...tones.map((t) => `ep-${t}`), ...[...drawing.matchAll(/ep-[a-z]+(?:-[a-z]+)*/g)].map((m) => m[0])])];
    expect(names.length).toBeGreaterThan(12);
    for (const name of names) {
      expect(colours(name).length, `${name} has a rule`).toBeGreaterThan(0);
      for (const c of colours(name)) expect(c, name).toMatch(/^(?:none|var\(--[\w-]+\))$/);
    }
  });
});

describe("why Data access shows no grid", () => {
  const rows = (...kinds: AccessRow["kind"][]) => kinds.map((kind) => ({ kind }) as AccessRow);
  const columns = [{ key: "db/orders" } as AccessColumn];

  it("no data in the model: how to list some, whatever tab is open", () => {
    expect(accessEmpty("person", { rows: [], columns: [] }, false)).toEqual({
      title: "No data in this model",
      next: "List the data of a database, topic or bucket under Details, then tick C, R, U or D on the lines that use it.",
    });
    expect(accessEmpty("container", { rows: rows("container"), columns: [] }, false).title).toBe("No data in this model");
  });

  it("data and no row of the tab: what to add", () => {
    expect(accessEmpty("person", { rows: rows("container"), columns }, false)).toEqual({ title: "No people in this model", next: "Add a person on a landscape or context diagram." });
    expect(accessEmpty("container", { rows: rows("person"), columns }, false)).toEqual({ title: "No containers in this model", next: "Add a container on the diagram of a system." });
  });

  it("rows and data, and still nothing: the filters, never that the model has none", () => {
    expect(accessEmpty("person", { rows: rows("person"), columns }, false)).toEqual({ title: "No data matches the filters", next: "Clear a filter to see the rest." });
  });

  it("for a role that cannot see everything, it does not say that the model has none", () => {
    expect(accessEmpty("person", { rows: rows("container"), columns }, true).title).toBe("No people that you can see");
    expect(accessEmpty("person", { rows: [], columns: [] }, true).title).toBe("No data that you can see");
  });
});
