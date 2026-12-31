/** The demo is full: every system that the bank runs opens to containers, every container to components, and every component to code that exists; no sample file belongs to nothing, and the demo hub's containers open too. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildIndex, CODE_KEY, getJson, STAGES_KEY } from "../../src/core/modelEdits.js";
import { DEMO_DIR } from "../../src/core/project.js";
import { readWorkspace } from "../../src/core/workspace.js";

const ws = readWorkspace(path.join(DEMO_DIR, "workspace.json"));
const idx = buildIndex(ws);
const systems = ws.model.softwareSystems;
const containers = systems.flatMap((s) => s.containers ?? []);
const components = containers.flatMap((c) => c.components ?? []);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const codeOf = (el: Parameters<typeof getJson>[0]) => getJson(el, CODE_KEY) as string[];

/** What others build and run: C4 does not draw the inside of those. */
const OUTSIDE = ["payment-network", "sms-gateway", "push-notification-service", "monitoring-platform"];
/** Sample files that no component stands for: how the demo is started and set up, packages, and the contract that a line names (MOD-21). */
const NOBODYS = [
  /(^|\/)openapi\.json$/,
  /(^|\/)docker-compose\.yml$/,
  /(^|\/)config\.example\.env$/,
  /(^|\/)__init__\.py$/,
  /(^|\/)Dockerfile$/,
  /(^|\/)requirements\.txt$/,
  /(^|\/)package\.json$/,
  /(^|\/)pom\.xml$/,
];

const filesIn = (dir: string, at = ""): string[] =>
  fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.name === "__pycache__" ? [] : e.isDirectory() ? filesIn(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));

describe("the demo bank", () => {
  it("every system opens to containers, but for the four that others run", () => {
    expect(
      systems
        .filter((s) => !s.containers?.length)
        .map((s) => s.id)
        .sort(),
    ).toEqual([...OUTSIDE].sort());
  });

  it("every container opens to at least two components", () => {
    expect(containers.filter((c) => (c.components?.length ?? 0) < 2).map((c) => c.id)).toEqual([]);
  });

  it("every container and component says what it does and with what; every container has an owner of its own or of its system", () => {
    expect([...containers, ...components].filter((e) => !text(e.description) || !text(e.technology)).map((e) => e.id)).toEqual([]);
    const owned = (e: { properties?: Record<string, unknown> | null }) => Boolean(text(e.properties?.["dp.owner"]));
    expect(systems.flatMap((s) => (s.containers ?? []).filter((c) => !owned(c) && !owned(s))).map((c) => c.id)).toEqual([]);
  });

  it("every component has a line to something, or is a step inside a line", () => {
    const ends = new Set([...idx.relationships.values()].flatMap((r) => [r.sourceId, r.destinationId]));
    const stages = JSON.stringify([...idx.relationships.values()].map((r) => getJson(r, STAGES_KEY)));
    expect(components.filter((c) => !ends.has(c.id) && !stages.includes(`"${c.id}"`)).map((c) => c.id)).toEqual([]);
  });

  it("every component has code, and every code path is there", () => {
    expect(components.filter((c) => !codeOf(c).length).map((c) => c.id)).toEqual([]);
    const paths = [...idx.elements.values(), ...idx.relationships.values()].flatMap((e) => codeOf(e));
    expect(paths.filter((p) => !fs.existsSync(path.join(DEMO_DIR, p)))).toEqual([]);
  });

  it("every sample file belongs to a part of the model", () => {
    const paths = [...idx.elements.values(), ...idx.relationships.values()].flatMap((e) => codeOf(e));
    const mine = (f: string) => paths.some((p) => f === p || f.startsWith(`${p}/`));
    const files = filesIn(path.join(DEMO_DIR, "sample_code")).map((f) => `sample_code/${f}`);
    expect(files.filter((f) => !mine(f) && !NOBODYS.some((n) => n.test(f)))).toEqual([]);
  });

  it("shows code in many languages, so that a visitor finds their own", () => {
    const ends = new Set(filesIn(path.join(DEMO_DIR, "sample_code")).map((f) => path.extname(f)));
    for (const e of [".py", ".ts", ".java", ".cs", ".kt", ".sql", ".cbl", ".tf"]) expect(ends, e).toContain(e);
  });
});

describe("the demo hub", () => {
  it.each(["onboarding", "payments"])("each container of %s opens to components; the shared catalog's copies stay closed", (id) => {
    const model = readWorkspace(path.join(DEMO_DIR, "hub", id, "architecture", "workspace.json")).model;
    const own = model.softwareSystems.find((s) => s.id === id)!;
    expect(own.containers!.length).toBe(2);
    for (const c of own.containers!) expect(c.components?.length ?? 0, c.id).toBeGreaterThanOrEqual(3);
  });
});
