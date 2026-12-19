/** Decision links, Compliance, assumptions and front matter `#` lines (Wave 3): round trips, input checks, numbers across drafts, renumbering reported. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { blankDecision, createDecision, parseDecision, serializeDecision, updateDecision } from "../../src/core/decisions.js";
import { FrontMatterError, joinFrontMatter, splitFrontMatter } from "../../src/core/frontMatter.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { decisionItem } from "../../src/assistant/contextPack.js";
import type { Decision } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const decDir = (dir: string) => path.join(dir, "architecture", "decisions");

const NOTES = `---
# Written by hand; keep this comment.
status: accepted
kind: choice
date: 2026-11-15

# The team that signed it off
deciders: [Platform team]
# why a review date
review-by: 2027-05-01
---

# Keep the cache

## Context

## Decision

Keep it.
`;

const LINKS = `---
status: proposed
kind: choice
date: 2026-11-15
assumptions: [k-0123456789]
---

# Use Postgres

## Context

We need joins.

## Decision

Postgres.

## Consequences

Migrations.

## Compliance

A test checks that every table has a primary key.

## Links

- [Postgres docs](https://www.postgresql.org/docs/) — the isolation levels
- [Schema](code:db/schema.sql#L10-L20)
- [Entry](code:src/main.ts#L7)
- [Wiki](https://en.wikipedia.org/wiki/ACID_(computing))
- [Workshop notes](local:~/specs/design notes.pdf) — on my computer
- [Spec](local:/Users/me/spec.pdf)

## Revisit triggers

- [ ] Writes exceed 10k per second
`;

const PLAIN = `---
status: accepted
kind: choice
date: 2026-01-01
tags: [data]
---

# Plain

## Context

Some context.

## Decision

A decision.

## Runbook

See the wiki.
`;

describe("front matter", () => {
  it("keeps # lines and blank lines, byte for byte", () => {
    const d = parseDecision("0001-keep-the-cache.md", NOTES);
    expect(d.error).toBeUndefined();
    expect(d.metaNotes.map((n) => [n.after, n.text])).toEqual([
      [null, "# Written by hand; keep this comment."],
      ["date", ""],
      ["date", "# The team that signed it off"],
      ["deciders", "# why a review date"],
    ]);
    expect(serializeDecision(d)).toBe(NOTES);
    // A second round trip compares equal, so a diff shows no change.
    expect(parseDecision(d.file, serializeDecision(d))).toEqual(d);
  });

  it("moves a note to the nearest earlier key that is still written", () => {
    const d = parseDecision("0001-keep-the-cache.md", NOTES);
    d.deciders = [];
    d.reviewBy = "";
    const out = serializeDecision(d);
    expect(out.startsWith("---\n# Written by hand; keep this comment.\nstatus: accepted\nkind: choice\ndate: 2026-11-15\n\n# The team that signed it off\n# why a review date\n---\n")).toBe(true);
  });

  it("splits and joins with the shared API; errors carry the line", () => {
    const src = '---\na: 1\n# note\nb:\n  - x\n  - "y, z"\n---\nbody\n';
    const fm = splitFrontMatter(src);
    expect(fm.entries).toEqual([
      ["a", "1"],
      ["b", '[x, "y, z"]'],
    ]);
    expect(fm.body).toBe("body\n");
    expect(joinFrontMatter(fm.entries, fm.notes, fm.body)).toBe('---\na: 1\n# note\nb: [x, "y, z"]\n---\nbody\n');
    expect(() => splitFrontMatter("---\na: 1\nnot a key\n---\n")).toThrow(FrontMatterError);
    try {
      splitFrontMatter("---\na: 1\na: 2\n---\n");
    } catch (e) {
      expect((e as FrontMatterError).line).toBe(3);
      expect((e as Error).message).toMatch(/appears twice/);
    }
  });
});

describe("links and compliance", () => {
  it("parse and write back byte for byte", () => {
    const d = parseDecision("0002-use-postgres.md", LINKS);
    expect(d.error).toBeUndefined();
    expect(d.compliance).toBe("A test checks that every table has a primary key.");
    expect(d.assumptions).toEqual(["k-0123456789"]);
    expect(d.links).toEqual([
      { title: "Postgres docs", kind: "web", target: "https://www.postgresql.org/docs/", note: "the isolation levels" },
      { title: "Schema", kind: "code", target: "db/schema.sql", lines: { from: 10, to: 20 }, note: "" },
      { title: "Entry", kind: "code", target: "src/main.ts", lines: { from: 7, to: 7 }, note: "" },
      { title: "Wiki", kind: "web", target: "https://en.wikipedia.org/wiki/ACID_(computing)", note: "" },
      { title: "Workshop notes", kind: "local", target: "~/specs/design notes.pdf", note: "on my computer" },
      { title: "Spec", kind: "local", target: "/Users/me/spec.pdf", note: "" },
    ]);
    expect(d.extra).toEqual([]);
    expect(serializeDecision(d)).toBe(LINKS);
  });

  it("a file without links is written back unchanged", () => {
    const d = parseDecision("0003-plain.md", PLAIN);
    expect(d.links).toEqual([]);
    expect(serializeDecision(d)).toBe(PLAIN);
  });

  it("a Links section with a line that does not parse is kept as written", () => {
    const text = LINKS.replace("- [Spec](local:/Users/me/spec.pdf)", "- [Spec](javascript:alert(1))\nSee also the wiki.");
    const d = parseDecision("0002-use-postgres.md", text);
    expect(d.links).toEqual([]);
    const extra = d.extra.find((s) => s.heading === "Links");
    expect(extra?.body).toContain("javascript:alert(1)");
    // Kept as another section (written after the triggers), nothing lost.
    expect(serializeDecision(d)).toContain("## Links\n\n- [Postgres docs]");
    expect(parseDecision(d.file, serializeDecision(d)).extra).toEqual(d.extra);
  });

  it("the BMO text drops the query, fragment and credentials of a web link", () => {
    const d = parseDecision("0002-use-postgres.md", LINKS);
    d.links = [{ title: "Doc", kind: "web", target: "https://user:pw@example.com/a/b?token=SECRET#frag", note: "" }];
    const t = decisionItem(d).text;
    expect(t).toContain("- Doc (web: https://example.com/a/b)");
    expect(t).not.toMatch(/SECRET|user:pw|frag/);
  });

  it("the BMO text names links by path only", () => {
    const d = parseDecision("0002-use-postgres.md", LINKS);
    const t = decisionItem(d).text;
    expect(t).toContain("Compliance: A test checks");
    expect(t).toContain("- Schema (code: db/schema.sql#L10-L20)");
    expect(t).toContain("- Workshop notes (local: ~/specs/design notes.pdf): on my computer");
  });
});

describe("link input checks", () => {
  const fresh = (): Decision[] => [blankDecision("0001", "0001-a.md", "A")];
  const put = (links: unknown) => updateDecision(fresh(), "0001", { links });
  const link = (kind: string, target: string, extra: object = {}) => [{ title: "T", kind, target, ...extra }];

  it("accepts the three kinds and strips a typed prefix", () => {
    const decs = fresh();
    updateDecision(decs, "0001", {
      links: [
        { title: " Docs ", kind: "web", target: "https://example.com/a", note: " why " },
        { title: "File", kind: "code", target: "code:src/a.ts", lines: { from: 3 } },
        { title: "Mine", kind: "local", target: "local:~/x.pdf" },
      ],
      compliance: "Checked by hand.",
      assumptions: ["k-0123456789", "k-0123456789"],
    } as never);
    expect(decs[0]!.links).toEqual([
      { title: "Docs", kind: "web", target: "https://example.com/a", note: "why" },
      { title: "File", kind: "code", target: "src/a.ts", lines: { from: 3, to: 3 }, note: "" },
      { title: "Mine", kind: "local", target: "~/x.pdf", note: "" },
    ]);
    expect(decs[0]!.assumptions).toEqual(["k-0123456789"]);
    expect(parseDecision("0001-a.md", serializeDecision(decs[0]!)).links).toEqual(decs[0]!.links);
  });

  it.each([
    ["javascript:", link("web", "javascript:alert(1)")],
    ["data:", link("web", "data:text/html,hi")],
    ["a space in a URL", link("web", "https://exa mple.com")],
    ["../", link("code", "../secret.txt")],
    ["an absolute code path", link("code", "/etc/passwd")],
    [".env", link("code", ".env")],
    ["a hidden folder", link("code", "src/.git/config")],
    ["bad lines", link("code", "a.ts", { lines: { from: 5, to: 2 } })],
    ["zero line", link("code", "a.ts", { lines: { from: 0, to: 2 } })],
    ["a relative local path", link("local", "specs/design.pdf")],
    ["a control character", link("local", "~/a\u0007b.pdf")],
    ["a newline in a local path", link("local", "~/a\nb.pdf")],
    ["a 501-character local path", link("local", `/${"a".repeat(500)}`)],
    ["a ] in the title", [{ title: "a]b", kind: "web", target: "https://example.com" }]],
    ["a newline in the title", [{ title: "a\nb", kind: "web", target: "https://example.com" }]],
    ["an empty title", [{ title: "", kind: "web", target: "https://example.com" }]],
    ["a long title", [{ title: "x".repeat(201), kind: "web", target: "https://example.com" }]],
    ["a newline in the note", link("web", "https://example.com", { note: "a\nb" })],
    ["a long note", link("web", "https://example.com", { note: "x".repeat(501) })],
    ["an unknown kind", link("file", "/x")],
    ["more than 50 links", Array.from({ length: 51 }, (_, i) => ({ title: `L${i}`, kind: "web", target: "https://example.com" }))],
  ])("refuses %s", (_what, links) => {
    expect(() => put(links)).toThrow();
  });

  it("refuses assumptions that are not checklist item IDs", () => {
    expect(() => updateDecision(fresh(), "0001", { assumptions: ["chk-1"] })).toThrow(/checklist item/);
  });

  it("a 500-character local path is accepted", () => {
    expect(() => put(link("local", `/${"a".repeat(499)}`))).not.toThrow();
  });

  it("proposed-by is set by the server only", () => {
    const decs: Decision[] = [];
    const id = createDecision(decs, { title: "X", proposedBy: "mallory" }, { proposedBy: "alice" });
    expect(decs.find((d) => d.id === id)!.proposedBy).toBe("alice");
    updateDecision(decs, id, { proposedBy: "mallory" } as never);
    expect(decs[0]!.proposedBy).toBe("alice");
    expect(serializeDecision(decs[0]!)).toContain("\nproposed-by: alice\n");
  });
});

describe("decision numbers across main and drafts", () => {
  it("a new decision avoids the numbers of every open draft", async () => {
    const dir = demoDir();
    const c = client(dir);
    const { id: one } = await ok(c.post("/api/drafts", { title: "One" }));
    const { id: two } = await ok(c.post("/api/drafts", { title: "Two" }));
    const { id: a } = await ok(c.at(`draft:${one}`).post("/api/decisions", { title: "In draft one" }));
    const { id: b } = await ok(c.at(`draft:${two}`).post("/api/decisions", { title: "In draft two" }));
    const { id: m } = await ok(c.post("/api/decisions", { title: "On main" }));
    expect(Number(b)).toBe(Number(a) + 1);
    expect(Number(m)).toBe(Number(b) + 1);
    const drafts = new Drafts(new Project(dir));
    expect([...drafts.decisionNumbers()]).toEqual(expect.arrayContaining([a, b, m]));
    expect(drafts.decisionNumbers(one).has(a)).toBe(false);
  });

  it("apply reports a renumbering before and after", () => {
    const dir = demoDir();
    const main = new Project(dir);
    const drafts = new Drafts(main);
    const id = drafts.create("Plan");
    const n = drafts.get(id).edit((_ws, _sc, decs) => createDecision(decs, { title: "From the draft" }));
    // The same number reaches main another way (a git pull).
    fs.writeFileSync(path.join(decDir(dir), `${n}-pulled.md`), "---\nstatus: proposed\nkind: choice\ndate: 2026-01-01\n---\n\n# Pulled\n");
    const to = String(Number(n) + 1).padStart(4, "0");
    expect(drafts.preview(id).renumbered).toEqual([{ from: n, to, title: "From the draft" }]);
    expect(drafts.apply(id).renumbered).toEqual([{ from: n, to, title: "From the draft" }]);
    expect(fs.readdirSync(decDir(dir))).toContain(`${to}-from-the-draft.md`);
  });
});
