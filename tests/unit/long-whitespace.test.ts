/** Stored one-line values with long runs of white space (security review of Wave 4): conditions and variant labels are read in linear time through /api/state, an old commit and dp check, the reading matches the old pattern, and a long flow name or label is refused before it is cleaned. */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { lineBreaksAsSpaces } from "../../src/core/util.js";
import { client, ok, type Client } from "./helpers.js";
import { rewrite, setRaw, shop, type Shop } from "./accessFixture.js";
import { scaleFactor } from "./largeModel.js";

/** Each read, check and request below takes a few milliseconds; the quadratic pattern took seconds to minutes on the same values. */
const BUDGET_MS = 300 * scaleFactor;
/** "a", a run of white space with no line break, "b": the shape that made the old pattern backtrack. */
const SPACES = "a" + " ".repeat(100_000) + "b";
const BOMS = "a" + "\uFEFF".repeat(40_000) + "b";

async function timed<T>(what: string, fn: () => T | Promise<T>): Promise<T> {
  const t0 = performance.now();
  const out = await fn();
  const ms = performance.now() - t0;
  expect(ms, `${what}: ${ms.toFixed(0)} ms`).toBeLessThan(BUDGET_MS);
  return out;
}

const git = (dir: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: dir, stdio: "pipe" })
    .toString()
    .trim();

/** The shop with a flow "Checkout" whose dp.variant holds `label` as stored text (and a group, so it reads as a variant). */
async function withVariant(label: string): Promise<{ s: Shop; key: string }> {
  const s = shop();
  const { key } = await ok(client(s.dir).post("/api/flows", { title: "Checkout" }));
  rewrite(s.dir, (ws) => {
    const v = ws.views.dynamicViews.find((x) => x.key === key)!;
    v.properties = { ...(v.properties ?? {}), "dp.variant": label, "dp.variantOf": "Paths" };
  });
  return { s, key };
}

describe("reading a value on one line", () => {
  /** The pattern the reads used before: the same result, in quadratic time on a long run of white space. */
  const oldRead = (s: string) => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

  it("turns a run of white space that holds a line break into one space, keeps other runs, and trims", () => {
    expect(lineBreaksAsSpaces("  checkout \r\n\t v2  ")).toBe("checkout v2");
    expect(lineBreaksAsSpaces("a  \t b")).toBe("a  \t b");
    expect(lineBreaksAsSpaces("a\u00A0\u2028b")).toBe("a\u00A0\u2028b");
    expect(lineBreaksAsSpaces("a\u00A0\n\uFEFFb")).toBe("a b");
    expect(lineBreaksAsSpaces("\n\n")).toBe("");
  });

  it("gives what the old pattern gave, on 50,000 random strings of letters and white space", () => {
    const alphabet = ["a", "b", " ", "\t", "\n", "\r", "\u00A0", "\uFEFF", "\u2028", "\u3000", "\v"];
    let seed = 42;
    const next = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed % n);
    const differ: string[] = [];
    for (let i = 0; i < 50_000; i++) {
      let s = "";
      for (let k = next(12); k > 0; k--) s += alphabet[next(alphabet.length)];
      if (lineBreaksAsSpaces(s) !== oldRead(s)) differ.push(JSON.stringify(s));
    }
    expect(differ).toEqual([]);
  });
});

describe("a stored condition with a long run of white space", () => {
  for (const [what, text] of [
    ["100,000 spaces", SPACES],
    ["40,000 byte order marks (U+FEFF)", BOMS],
  ] as const) {
    it(`is read through /api/state and dp check quickly: ${what}`, async () => {
      const s = shop();
      setRaw(s.dir, s.rel.webApi, "dp.condition", JSON.stringify({ text }));
      const c = await timed("load", () => client(s.dir));
      const state = await timed("GET /api/state", () => ok(c.get("/api/state")));
      // Read leniently: kept whole (the run has no line break), and dp check names the limit.
      expect(state.relationships.find((r: { id: string }) => r.id === s.rel.webApi).condition).toEqual({ text });
      const check = await timed("dp check", () => checkProject(new Project(s.dir)));
      expect(check.errors.join("\n")).toContain(`its condition's text is ${text.length} characters; the limit is 200.`);
    });
  }

  it("is read quickly from an old commit, on a read-only server", async () => {
    const s = shop();
    git(s.dir, "init", "-q");
    git(s.dir, "add", "-A");
    git(s.dir, "commit", "-qm", "clean");
    setRaw(s.dir, s.rel.webApi, "dp.condition", JSON.stringify({ text: BOMS }));
    git(s.dir, "commit", "-qam", "long condition");
    const old = git(s.dir, "rev-parse", "HEAD");
    setRaw(s.dir, s.rel.webApi, "dp.condition", null);
    git(s.dir, "commit", "-qam", "fixed");
    const c = client(s.dir, { readOnly: true });
    const state = await timed("GET /api/state at the old commit", () => ok(c.at(`ref:${old}`).get("/api/state")));
    expect(state.relationships.find((r: { id: string }) => r.id === s.rel.webApi).condition).toEqual({ text: BOMS });
  });
});

describe("a stored variant label with a long run of white space", () => {
  for (const [what, label] of [
    ["100,000 spaces", SPACES],
    ["40,000 byte order marks (U+FEFF)", BOMS],
  ] as const) {
    it(`is read through /api/state and dp check quickly: ${what}`, async () => {
      const { s, key } = await withVariant(label);
      const c = await timed("load", () => client(s.dir));
      const state = await timed("GET /api/state", () => ok(c.get("/api/state")));
      expect(state.flows.find((f: { key: string }) => f.key === key)).toMatchObject({ variant: label, variantOf: "Paths" });
      const check = await timed("dp check", () => checkProject(new Project(s.dir)));
      expect(check.errors.join("\n")).toContain(`its variant label (dp.variant) is ${label.length} characters; the limit is 40.`);
    });
  }
});

describe("a long flow name or label in a request", () => {
  async function flow(): Promise<{ c: Client; key: string }> {
    const c = client(shop().dir);
    const { key } = await ok(c.post("/api/flows", { title: "Checkout" }));
    return { c, key };
  }

  it("a flow named with a long run of spaces cannot start a group by its name, and the refusal is quick", async () => {
    const { c, key } = await flow();
    await ok(c.put(`/api/flows/${key}`, { title: SPACES }));
    const r = await timed("POST variants", () => c.post(`/api/flows/${key}/variants`, { label: "B" }));
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("The flow's name is longer than 80 characters: give the variant group a shorter name.");
    // A group given by name works.
    expect((await c.post(`/api/flows/${key}/variants`, { label: "B", group: "Checkout paths" })).status).toBe(200);
  });

  it("a label, a group or a first label longer than its limit is refused as sent, before it is cleaned", async () => {
    const { c, key } = await flow();
    for (const [body, words] of [
      [{ label: " ".repeat(100_000) + "B" }, "A variant label is at most 40 characters."],
      [{ label: "B", group: "g" + "\uFEFF".repeat(40_000) }, "A variant group is at most 80 characters."],
      [{ label: "B", sourceLabel: "A" + " ".repeat(40) }, "A variant label is at most 40 characters."],
    ] as const) {
      const r = await timed(JSON.stringify(body).slice(0, 40), () => c.post(`/api/flows/${key}/variants`, body));
      expect(r.status).toBe(422);
      expect(r.json().detail).toBe(words);
    }
    // The same on an edit of the flow's own label and group.
    const r = await timed("PUT variant", () => c.put(`/api/flows/${key}`, { variant: "A" + " ".repeat(100_000), variantOf: "Paths" }));
    expect(r.status).toBe(422);
    expect(r.json().detail).toBe("A variant label is at most 40 characters.");
  });
});
