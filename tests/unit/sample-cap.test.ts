/** The sample cap (Wave 27, RUN-01): 1,000 characters on a relationship, a stage and a flow step, only a new or changed sample refused, a stored long one kept byte for byte and not copyable, and the `dp check` warning. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject, longSampleWarnings } from "../../src/core/cliReports.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { SAMPLE_MAX, sampleTooLong } from "../../src/shared/samples.js";
import { client, demoDir, ok } from "./helpers.js";
import { readFolder, smallProject } from "./exportFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const wsFile = (dir: string) => path.join(dir, "architecture", "workspace.json");
const msg = (what: string, n: number) => `The sample for ${what} is too long: 1,000 characters at most (yours is ${n.toLocaleString("en-US")}).`;
const detail = (r: { json: () => any }) => r.json().detail as string;
const filesOf = (dir: string) => JSON.stringify([...readFolder(dir)].map(([k, v]) => [k, v.toString("base64")]));

/** Replace a short marker, planted through the API, with `n` characters in the workspace file: a sample "written by hand" or by an older dp. */
function lengthen(dir: string, marker: string, n: number): string {
  const long = marker + "L".repeat(n - marker.length);
  const text = fs.readFileSync(wsFile(dir), "utf-8");
  expect(text.split(marker).length - 1, `${marker} appears once`).toBe(1);
  fs.writeFileSync(wsFile(dir), text.replace(marker, long));
  return long;
}

describe("the limit", () => {
  it("is 1,000 characters, and the message is exact", () => {
    expect(SAMPLE_MAX).toBe(1000);
    expect(sampleTooLong("this relationship", 1001)).toBe(msg("this relationship", 1001));
  });

  it("a relationship: 1,000 accepted, 1,001 refused with the exact message and nothing written", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "x".repeat(1000) }));
    const before = filesOf(dir);
    const r = await c.patch(`/api/relationships/${ids.r1}`, { example: "y".repeat(1001) });
    expect(r.status).toBe(422);
    expect(detail(r)).toBe(msg("this relationship", 1001));
    expect(filesOf(dir)).toBe(before);
    const rel = (await ok(c.get("/api/state"))).relationships.find((x: any) => x.id === ids.r1);
    expect(rel.example).toBe("x".repeat(1000));
  });

  it("a stage: 1,000 accepted, 1,001 refused", async () => {
    const { c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r2}`, { stages: [{ name: "Parse", example: "x".repeat(1000) }] }));
    const r = await c.patch(`/api/relationships/${ids.r2}`, { stages: [{ name: "Parse", example: "y".repeat(1001) }] });
    expect(r.status).toBe(422);
    expect(detail(r)).toBe(msg('stage "Parse"', 1001));
  });

  it("a flow step: 1,000 accepted, 1,001 refused, and the step is named by its number", async () => {
    const { c, ids } = await smallProject();
    const { key } = await ok(c.post("/api/flows", { title: "Buy" }));
    await ok(c.put(`/api/flows/${key}`, { steps: [{ relationshipId: ids.r1, example: "x".repeat(1000) }] }));
    const r = await c.put(`/api/flows/${key}`, {
      steps: [
        { relationshipId: ids.r1, example: "x" },
        { relationshipId: ids.r2, example: "y".repeat(1001) },
      ],
    });
    expect(r.status).toBe(422);
    expect(detail(r)).toBe(msg("step 2", 1001));
  });

  it("counts the cleaned text: blank lines at the ends do not count, and a character is a UTF-16 unit", async () => {
    const { c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: `\n\n${"x".repeat(1000)}\n\n  ` }));
    expect((await ok(c.get("/api/state"))).relationships.find((x: any) => x.id === ids.r1).example).toBe("x".repeat(1000));
    // 500 characters outside the basic plane are 1,000 units; one more is 1,002.
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "😀".repeat(500) }));
    const r = await c.patch(`/api/relationships/${ids.r1}`, { example: "😀".repeat(501) });
    expect(detail(r)).toBe(msg("this relationship", 1002));
    const { key } = await ok(c.post("/api/flows", { title: "Pay" }));
    await ok(c.put(`/api/flows/${key}`, { steps: [{ relationshipId: ids.r1, example: `\n${"x".repeat(1000)}\n\n` }] }));
    expect((await c.put(`/api/flows/${key}`, { steps: [{ relationshipId: ids.r1, example: "x".repeat(1001) }] })).status).toBe(422);
  });

  it("a text that is not text is refused or empty, as before, and never cut", async () => {
    const { c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "x".repeat(900) }));
    expect((await c.patch(`/api/relationships/${ids.r1}`, { example: "x".repeat(1100) })).status).toBe(422);
    expect((await ok(c.get("/api/state"))).relationships.find((x: any) => x.id === ids.r1).example).toHaveLength(900);
  });
});

describe("a stored long sample", () => {
  async function stored() {
    const { dir, ids } = await smallProject();
    const c0 = client(dir);
    await ok(
      c0.patch(`/api/relationships/${ids.r1}`, {
        example: "OWNMARK",
        stages: [
          { name: "Short", example: "ok" },
          { name: "Parse", example: "STAGEMARK" },
        ],
      }),
    );
    const { key } = await ok(c0.post("/api/flows", { title: "Buy" }));
    await ok(
      c0.put(`/api/flows/${key}`, {
        steps: [
          { relationshipId: ids.r1, example: "STEPMARK", format: "JSON" },
          { relationshipId: ids.r2, example: "small" },
        ],
      }),
    );
    const own = lengthen(dir, "OWNMARK", 2000);
    const stage = lengthen(dir, "STAGEMARK", 1500);
    const step = lengthen(dir, "STEPMARK", 1200);
    const c = client(dir); // a fresh server reads what is on disk
    const rel = async () => (await ok(c.get("/api/state"))).relationships.find((x: any) => x.id === ids.r1);
    return { dir, c, ids, key, own, stage, step, rel };
  }

  it("is read as it is, and survives an edit that sends it back unchanged, byte for byte", async () => {
    const { dir, c, ids, own, stage, rel } = await stored();
    const r0 = await rel();
    expect(r0.example).toBe(own);
    expect(r0.stages[1].example).toBe(stage);
    // The page sends the whole stage list and the sample back on every edit: other edits go through.
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: r0.example, stages: r0.stages.map((s: any) => (s.name === "Short" ? { ...s, name: "Quick" } : s)) }));
    const r1 = await rel();
    expect(r1.example).toBe(own);
    expect(r1.stages.map((s: any) => s.name)).toEqual(["Quick", "Parse"]);
    expect(r1.stages[1].example).toBe(stage);
    const text = fs.readFileSync(wsFile(dir), "utf-8");
    expect(text).toContain(own);
    expect(text).toContain(stage);
    // An edit of something else, with no sample sent, leaves both alone.
    await ok(c.patch(`/api/relationships/${ids.r1}`, { description: "Uses it" }));
    expect(fs.readFileSync(wsFile(dir), "utf-8")).toContain(own);
  });

  it("a trailing line break on what is sent back is still the same sample", async () => {
    const { c, ids, own, rel } = await stored();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: own + "\n\n" }));
    expect((await rel()).example).toBe(own);
  });

  it("an edited one is refused with its new length, and a short one replaces it for good", async () => {
    const { c, ids, own, stage, rel } = await stored();
    const r = await c.patch(`/api/relationships/${ids.r1}`, { example: own + "!" });
    expect(r.status).toBe(422);
    expect(detail(r)).toBe(msg("this relationship", 2001));
    const s = await c.patch(`/api/relationships/${ids.r1}`, { stages: [{ name: "Parse", example: stage.slice(0, -1) + "?" }] });
    expect(s.status).toBe(422);
    expect(detail(s)).toBe(msg('stage "Parse"', 1500));
    // A shorter text goes through, and once it replaced the long one the long one is no longer stored: it is refused like a new one.
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "short" }));
    expect((await rel()).example).toBe("short");
    expect(detail(await c.patch(`/api/relationships/${ids.r1}`, { example: own }))).toBe(msg("this relationship", 2000));
  });

  it("stages reordered keep it", async () => {
    const { c, ids, stage, rel } = await stored();
    const stages = (await rel()).stages;
    await ok(c.patch(`/api/relationships/${ids.r1}`, { stages: [...stages].reverse() }));
    const after = (await rel()).stages;
    expect(after.map((s: any) => s.name)).toEqual(["Parse", "Short"]);
    expect(after[0].example).toBe(stage);
  });

  it("is not copied into a new stage: one stored, one use", async () => {
    const { c, ids, stage, rel } = await stored();
    const stages = (await rel()).stages;
    const r = await c.patch(`/api/relationships/${ids.r1}`, { stages: [...stages, { name: "Copy", example: stage }] });
    expect(r.status).toBe(422);
    expect(detail(r)).toBe(msg('stage "Copy"', 1500));
    expect((await rel()).stages).toHaveLength(2);
  });

  it("the relationship's own long sample cannot move into a stage, nor a stage's into the relationship", async () => {
    const { c, ids, own, stage, rel } = await stored();
    const stages = (await rel()).stages;
    const intoStage = await c.patch(`/api/relationships/${ids.r1}`, { stages: [{ name: "Moved", example: own }] });
    expect(intoStage.status).toBe(422);
    expect(detail(intoStage)).toBe(msg('stage "Moved"', 2000));
    const intoRel = await c.patch(`/api/relationships/${ids.r1}`, { example: stage });
    expect(intoRel.status).toBe(422);
    expect(detail(intoRel)).toBe(msg("this relationship", 1500));
    expect((await rel()).stages).toEqual(stages);
  });

  it("another relationship does not hold it for a copy", async () => {
    const { c, ids, own } = await stored();
    const r = await c.patch(`/api/relationships/${ids.r2}`, { example: own });
    expect(r.status).toBe(422);
  });

  it("a flow step: kept when sent back, with another change; reordered; refused when edited or copied into another step", async () => {
    const { c, ids, key, step } = await stored();
    const stepsOf = async () => (await ok(c.get("/api/state"))).flows.find((f: any) => f.key === key).steps;
    const s0 = await stepsOf();
    expect(s0[0].example).toBe(step);
    const send = (steps: any[]) =>
      c.put(`/api/flows/${key}`, { steps: steps.map((s) => ({ relationshipId: s.relationshipId, description: s.description, example: s.example, format: s.format, response: s.response })) });
    expect((await send(s0.map((s: any, i: number) => (i === 1 ? { ...s, description: "Another words" } : s)))).status).toBe(200);
    expect((await stepsOf())[0].example).toBe(step);
    // Reordered: the long step is second now, and still there.
    expect((await send([...s0].reverse())).status).toBe(200);
    expect((await stepsOf())[1].example).toBe(step);
    // Edited: refused with the step's number.
    const edited = await send([{ ...s0[1], example: step + "!" }, s0[0]]);
    expect(edited.status).toBe(422);
    expect(detail(edited)).toBe(msg("step 1", 1201));
    // Copied into a second step: refused at the second.
    const copied = await send([s0[0], { ...s0[1], example: step }]);
    expect(copied.status).toBe(422);
    expect(detail(copied)).toBe(msg("step 2", 1200));
    // A step added with a long sample of its own is refused.
    expect(detail(await send([...(await stepsOf()), { relationshipId: ids.r3, example: "z".repeat(1001) }]))).toBe(msg("step 3", 1001));
  });
});

describe("dp check", () => {
  async function longModel() {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "OWNMARK" }));
    await ok(
      c.patch(`/api/relationships/${ids.r2}`, {
        stages: [
          { name: "Parse", example: "STAGEMARK" },
          { name: "Load", example: "LOADMARK" },
        ],
      }),
    );
    const { key } = await ok(c.post("/api/flows", { title: "Buy" }));
    await ok(
      c.put(`/api/flows/${key}`, {
        steps: [
          { relationshipId: ids.r1, example: "STEPMARK" },
          { relationshipId: ids.r2, example: "fine" },
        ],
      }),
    );
    lengthen(dir, "OWNMARK", 2000);
    lengthen(dir, "STAGEMARK", 1001);
    lengthen(dir, "LOADMARK", 1000); // exactly the limit: no warning
    lengthen(dir, "STEPMARK", 1234);
    return { dir };
  }
  const sentence = (holder: string, n: string) => `${holder}: its sample is ${n} characters; dp takes 1,000 at most. Nothing was changed.`;

  it("warns once per long sample, with the exact sentence, and changes nothing on disk", async () => {
    const { dir } = await longModel();
    const before = filesOf(dir);
    const res = checkProject(new Project(dir));
    expect(res.errors).toEqual([]);
    expect(res.warnings.filter((w) => w.includes("dp takes"))).toEqual([
      sentence('Relationship "Ana → Web"', "2,000"),
      sentence('Relationship "Web → Api", stage "Parse"', "1,001"),
      sentence('Flow "Buy", step 1', "1,234"),
    ]);
    expect(filesOf(dir)).toBe(before);
  });

  it("is what the command prints, with exit 0, and again the same the second time", async () => {
    const { dir } = await longModel();
    const before = filesOf(dir);
    const run = () => spawnSync(tsx, ["src/cli.ts", "check", dir], { encoding: "utf-8" });
    const r = run();
    expect(r.status, r.stderr + r.stdout).toBe(0);
    for (const s of [sentence('Relationship "Ana → Web"', "2,000"), sentence('Flow "Buy", step 1', "1,234")]) expect(r.stdout + r.stderr).toContain(s);
    expect(run().stdout).toBe(r.stdout);
    expect(filesOf(dir)).toBe(before);
  });

  it("measures a sample as an edit does: cleaned, so blank lines at the ends do not count", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/relationships/${ids.r1}`, { example: "OWNMARK" }));
    const long = lengthen(dir, "OWNMARK", 1000);
    // 1,000 characters and two blank lines after them: still 1,000 once cleaned.
    fs.writeFileSync(wsFile(dir), fs.readFileSync(wsFile(dir), "utf-8").replace(long, `${long}\\n\\n  `));
    let p = new Project(dir);
    expect(longSampleWarnings(buildIndex(p.workspace), p.workspace)).toEqual([]);
    fs.writeFileSync(wsFile(dir), fs.readFileSync(wsFile(dir), "utf-8").replace(`${long}\\n\\n  `, `${long}L\\n`));
    p = new Project(dir);
    expect(longSampleWarnings(buildIndex(p.workspace), p.workspace)).toEqual([sentence('Relationship "Ana → Web"', "1,001")]);
  });

  it("the demo gives no such warning, and none in a draft's own check beyond main", async () => {
    const dir = demoDir();
    const res = checkProject(new Project(dir));
    expect(res.warnings.filter((w) => w.includes("dp takes"))).toEqual([]);
    const withDraft = checkProject(new Project(demoDir({ withSampleDraft: true })));
    expect(withDraft.warnings.filter((w) => w.includes("dp takes"))).toEqual([]);
  });

  it("warns on the main model only: a long sample that is only in a draft is not named", async () => {
    const { dir, c, ids } = await smallProject();
    const { id } = await ok(c.post("/api/drafts", { title: "Long in a draft" }));
    await ok(c.at(`draft:${id}`).patch(`/api/relationships/${ids.r1}`, { example: "DRAFTMARK" }));
    const file = path.join(dir, "architecture", "drafts", id, "workspace.json");
    const text = fs.readFileSync(file, "utf-8");
    expect(text).toContain("DRAFTMARK");
    fs.writeFileSync(file, text.replace("DRAFTMARK", "D".repeat(3000)));
    const res = checkProject(new Project(dir));
    expect(res.warnings.filter((w) => w.includes("dp takes"))).toEqual([]);
  });
});
