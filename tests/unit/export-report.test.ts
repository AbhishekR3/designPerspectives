/** The report of `dp export html`: counts, what commonly should not leave the team, the --without and --with choices, the content hash, and the secret refusal with the names of the fields. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { secretIn } from "../../src/assistant/redact.js";
import { formatReport, leftOutLines, noteOf, readAnswers } from "../../src/export/exportReport.js";
import type { FindingsResponse, MetricsResponse } from "../../src/shared/types.js";
import { filesWith, PLANT, richProject, runExport, smallProject, stateOf } from "./exportFixture.js";
import { client, ok, tmpDir } from "./helpers.js";

const heading = (r: Awaited<ReturnType<typeof runExport>>["report"], h: string) => r.mayNotLeave.find((m) => m.heading === h)!;

describe("the report of a small model", () => {
  it("counts what a hand count gives", async () => {
    const { dir } = await smallProject();
    const { report } = await runExport(dir);
    // 1 person, 1 system, 3 containers, 2 components; 3 lines; landscape + context + containers + components of Api = 4 diagrams
    expect(report.counts.elements).toEqual([
      { label: "person", count: 1 },
      { label: "software system", count: 1 },
      { label: "containers", count: 3 },
      { label: "components", count: 2 },
    ]);
    expect(report.counts.relationships).toBe(3);
    expect(report.counts.diagrams).toBe(4);
    expect(report.counts.flows).toBe(0);
    expect(report.counts.decisions).toEqual([]);
    expect(report.counts.notes).toBe(0);
    expect(report.counts.commentThreads).toBe(0);
    expect(report.counts.checklistItems).toBeNull();
    expect(formatReport(report)).toContain("Elements: 1 person, 1 software system, 3 containers, 2 components");
  });

  it("counts notes, comment threads and replies", async () => {
    const { dir } = await richProject();
    const { report } = await runExport(dir);
    expect(report.counts.notes).toBe(2); // the note on Web and the note on Web -> Api
    expect(report.counts.commentThreads).toBe(1);
    expect(report.counts.commentReplies).toBe(1);
  });

  it("lists a cost line, a comment author, a run address, a link and an owner e-mail under their headings", async () => {
    const { dir } = await richProject();
    const { report } = await runExport(dir);
    expect(heading(report, "Cost lines").examples.join("\n")).toContain(PLANT.cost);
    const authors = heading(report, "Comment authors");
    expect(authors.count).toBe(2);
    expect(authors.examples.join("\n")).toContain(PLANT.author);
    expect(authors.examples.join("\n")).toContain(PLANT.replier);
    expect(heading(report, "Run addresses").examples.join("\n")).toContain("localhost:4710");
    expect(heading(report, "Links").examples.join("\n")).toContain(PLANT.link);
    const owners = heading(report, "Owners");
    expect(owners.examples.join("\n")).toContain(PLANT.owner);
    expect(owners.examples.join("\n")).toContain("e-mail");
    const text = formatReport(report);
    for (const s of [PLANT.cost, PLANT.author, "localhost:4710", PLANT.link, PLANT.owner]) expect(text).toContain(s);
  });
});

describe("--without", () => {
  const cases: [string, string[], string][] = [
    ["comments", [PLANT.comment, PLANT.author, PLANT.replier], "Comment authors"],
    ["costs", [PLANT.cost], "Cost lines"],
    ["links", [PLANT.link], "Links"],
    ["owners", [PLANT.owner], "Owners"],
    ["addresses", ["localhost:4710"], "Run addresses"],
    ["notes", [PLANT.note, PLANT.relNote], ""],
  ];
  for (const [name, planted, headingName] of cases) {
    it(`${name} removes the data from every file and the report lists it as left out`, async () => {
      const { dir } = await richProject();
      const before = await runExport(dir);
      for (const s of planted) expect(filesWith(before.files, s), s).not.toEqual([]); // the data is there by default
      const after = await runExport(dir, { without: [name] });
      for (const s of planted) expect(filesWith(after.files, s), s).toEqual([]);
      expect(leftOutLines(after.report.leftOut).byChoice.join("\n")).toContain(`--without ${name}`);
      expect(formatReport(after.report)).toContain("By your choice");
      if (headingName) expect(heading(after.report, headingName).count).toBe(0);
    });
  }

  it("comments and costs are in the files by default", async () => {
    const { dir } = await richProject();
    const { files } = await runExport(dir);
    expect(filesWith(files, PLANT.comment)).toContain("data/index.js");
    expect(filesWith(files, PLANT.cost).length).toBeGreaterThan(0);
  });
});

describe("the Structurizr url of elements and lines", () => {
  const ELURL = "https://wiki.example.org/plantedurl-element";
  const RELURL = "https://wiki.example.org/plantedurl-line";
  async function withUrls() {
    const p = await richProject();
    await p.c.patch(`/api/elements/${p.ids.web}`, { url: ELURL });
    const file = path.join(p.dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf8"));
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === "object") {
        const r = o as Record<string, unknown>;
        if (r.id === p.ids.r2) r.url = RELURL;
        Object.values(r).forEach(walk);
      }
    };
    walk(ws);
    fs.writeFileSync(file, JSON.stringify(ws, null, 2));
    return p;
  }

  it("are listed under Links and removed from every file by --without links", async () => {
    const { dir } = await withUrls();
    const before = await runExport(dir);
    const links = heading(before.report, "Links").examples.join("\n");
    expect(links).toContain(ELURL);
    expect(links).toContain(RELURL);
    expect(filesWith(before.files, ELURL)).not.toEqual([]); // a line's url is in the report only: the app state does not carry it
    const after = await runExport(dir, { without: ["links"] });
    for (const s of [ELURL, RELURL, PLANT.link]) expect(filesWith(after.files, s), s).toEqual([]);
    expect(heading(after.report, "Links").count).toBe(0);
  });
});

describe("--with checklist", () => {
  it("leaves the checklist out by default and adds it with --with checklist", async () => {
    const { dir } = await richProject();
    const off = await runExport(dir);
    expect(filesWith(off.files, PLANT.checklist)).toEqual([]);
    expect(off.report.counts.checklistItems).toBeNull();
    expect(leftOutLines(off.report.leftOut).byDefault.join("\n")).toContain("the checklist");
    const on = await runExport(dir, { with: ["checklist"] });
    expect(filesWith(on.files, PLANT.checklist)).toContain("data/index.js");
    expect(on.report.counts.checklistItems).toBe(1);
    expect(leftOutLines(on.report.leftOut).byDefault.join("\n")).not.toContain("the checklist");
  });
});

describe("--with metrics", () => {
  const metricsOf = (files: ReadonlyMap<string, Buffer>) => readAnswers(files).answers.get("/metrics") as MetricsResponse | undefined;

  it("leaves the figures out by default, and the report lists the Metrics page as left out", async () => {
    const { dir } = await richProject();
    const off = await runExport(dir);
    expect(metricsOf(off.files)).toBeUndefined();
    expect(off.report.counts.measuredElements).toBeNull();
    expect(leftOutLines(off.report.leftOut).byDefault.join("\n")).toContain("the Metrics page");
    expect(formatReport(off.report)).not.toContain("Metrics: the figures of");
  });

  it("adds the figures of the model, with nothing compared, and counts the measured elements", async () => {
    const { dir, c, ids } = await richProject();
    const on = await runExport(dir, { with: ["metrics"] });
    const answer = metricsOf(on.files)!;
    expect(answer).toEqual(await ok(c.get("/api/metrics")));
    expect(answer.before).toBeNull();
    expect(answer.levels.container.rows.find((r) => r.id === ids.api)).toMatchObject({ ca: 1, ce: 1 });
    // 1 system, 3 containers, 2 components; people have no figures.
    expect(on.report.counts.measuredElements).toBe(6);
    expect(formatReport(on.report)).toContain("Metrics: the figures of 6 elements");
    expect(leftOutLines(on.report.leftOut).byDefault.join("\n")).not.toContain("the Metrics page");
  });

  it("never holds the figures of the code scan, though the project has a scan", async () => {
    const { dir } = await richProject();
    const code = tmpDir();
    fs.mkdirSync(path.join(code, "plantedscanfolder", "a"), { recursive: true });
    fs.writeFileSync(path.join(code, "plantedscanfolder", "package.json"), '{"name":"plantedscanpkg","main":"index.js"}');
    for (const n of [1, 2]) fs.writeFileSync(path.join(code, "plantedscanfolder", "a", `f${n}.ts`), "export const a = 1;\n");
    const scanner = client(dir, { codeRoot: code });
    await ok(scanner.post("/api/import/scan"));
    expect((await ok(scanner.get("/api/metrics/scan"))).containers).toHaveLength(1);
    const { files } = await runExport(dir, { with: ["metrics"] });
    expect(metricsOf(files)).toBeDefined();
    expect([...readAnswers(files).answers.keys()]).not.toContain("/metrics/scan");
    expect(filesWith(files, "plantedscan")).toEqual([]);
  });

  it("gives the same bytes for the same input", async () => {
    const { dir } = await richProject();
    const a = await runExport(dir, { with: ["metrics"] });
    const b = await runExport(dir, { with: ["metrics"] });
    expect(a.report.hash).toBe(b.report.hash);
    expect([...a.files]).toEqual([...b.files]);
  });
});

describe("the content hash", () => {
  it("is stable and is sha256 over the sorted `path\\0sha256\\n` lines of the files", async () => {
    const { dir } = await richProject();
    const a = await runExport(dir);
    const b = await runExport(dir);
    expect(a.report.hash).toBe(b.report.hash);
    const lines = [...a.files.keys()]
      .sort()
      .map((rel) => `${rel}\0${crypto.createHash("sha256").update(a.files.get(rel)!).digest("hex")}\n`)
      .join("");
    expect(a.report.hash).toBe(crypto.createHash("sha256").update(lines).digest("hex"));
    expect(a.report.files).toBe(a.files.size);
    expect(a.report.bytes).toBe([...a.files.values()].reduce((n, f) => n + f.length, 0));
  });

  it("changes when the data changes", async () => {
    const { dir } = await richProject();
    const a = await runExport(dir);
    const b = await runExport(dir, { without: ["notes"] });
    expect(a.report.hash).not.toBe(b.report.hash);
  });
});

describe("the secret check", () => {
  const TOKEN = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

  it("refuses a token-shaped note, names the field, and never prints or writes the value", async () => {
    const { dir, c, ids } = await smallProject();
    const r = await c.patch(`/api/elements/${ids.web}`, { notes: `Deploy with ${TOKEN} please` });
    expect(r.status, r.text).toBe(200);
    const { report, files } = await runExport(dir);
    expect(report.secrets.refused.map((h) => h.field)).toContain("element:web.dp.notes");
    const text = formatReport(report);
    expect(text).toContain("element:web.dp.notes");
    expect(text).not.toContain(TOKEN);
    expect(JSON.stringify(report)).not.toContain(TOKEN);
    // the files are built in memory, never written by exportHtml; the refusal is the caller's: the CLI test checks nothing is written
    expect(files.size).toBeGreaterThan(0);
  });

  it("goes ahead when the field is named with --allow-secret-looking", async () => {
    const { dir, c, ids } = await smallProject();
    await c.patch(`/api/elements/${ids.web}`, { notes: `Deploy with ${TOKEN} please` });
    const { report } = await runExport(dir, { allowSecretLooking: ["element:web.dp.notes"] });
    expect(report.secrets.refused).toEqual([]);
    expect(report.secrets.allowed.map((h) => h.field)).toContain("element:web.dp.notes");
    expect(formatReport(report)).not.toContain(TOKEN);
  });

  it("takes the names of data for names (OQ-COD-2), and still refuses a value beside a secret's name", async () => {
    const { dir, c, ids } = await smallProject();
    const data = [{ name: "credentials", kind: "table", description: "Hashed sign-in details.", owner: "", sensitive: true }];
    await ok(c.patch(`/api/elements/${ids.db}`, { data }));
    await ok(c.patch(`/api/relationships/${ids.r3}`, { dataAccess: [{ asset: "credentials", ops: "CU" }] }));
    expect((await runExport(dir)).report.secrets.refused).toEqual([]);
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: '{"name": "DB_PASSWORD", "description": "The app\'s {env} one", "value": "quartz-pepper"}' }));
    expect((await runExport(dir)).report.secrets.refused.map((h) => h.field)).toEqual(["element:web.dp.notes"]);
  });

  it("asks for each of two texts that share a name: two steps side by side in a file of another tool", async () => {
    const { dir, ids } = await smallProject();
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf8")) as { views: Record<string, unknown> };
    const step = (id: string, order: string, description: string) => ({ id, order, description });
    const [one, two] = [TOKEN, TOKEN.replace("a1B2", "z9Y8")];
    ws.views.dynamicViews = [{ key: "flow-side", title: "Side by side", relationships: [step(ids.r1!, "1", "Asks"), step(ids.r2!, "2", `First with ${one}`), step(ids.r3!, "2", `Then with ${two}`)] }];
    fs.writeFileSync(file, JSON.stringify(ws));
    const fields = (await runExport(dir)).report.secrets.refused.map((h) => h.field);
    expect(fields).toEqual(["view:flow-side.step2.description", "view:flow-side.step2.description#2"]);
    const { secrets } = (await runExport(dir, { allowSecretLooking: [fields[0]!] })).report;
    expect(secrets.refused.map((h) => h.field)).toEqual([fields[1]]);
  });

  it("never prints a name that looks like a secret in front of what a row says", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(
      c.patch(`/api/elements/${ids.web}`, {
        name: `Vault ${TOKEN}`,
        owner: "Payments team",
        url: "https://wiki.example.org/vault",
        links: [{ label: "Runbook", url: "https://wiki.example.org/runbook" }],
        cost: [{ item: "Hosting", monthly: 5 }],
        runUrl: "http://localhost:4710",
        data: [{ name: "Orders", kind: "table", description: "", owner: "", sensitive: false }],
        sensitive: [{ item: "Card numbers", level: "restricted" }],
      }),
    );
    await ok(c.patch(`/api/relationships/${ids.r2}`, { sensitive: [{ item: "Card numbers", level: "restricted" }] }));
    const { report } = await runExport(dir);
    const rows = report.mayNotLeave.flatMap((m) => m.examples);
    for (const h of ["Cost lines", "Sensitive-data markers", "Data and its owners", "Run addresses", "Links", "Owners"])
      expect(heading(report, h).examples.join(), h).toContain("(hidden: it looks like a secret)");
    expect(rows.length).toBeGreaterThan(6);
    expect(JSON.stringify(report)).not.toContain(TOKEN);
    expect(formatReport(report)).not.toContain(TOKEN);
  });

  it("names a field by a part of a hash when the ID in it is a secret, and lets it go by that name", async () => {
    const { dir, c } = await smallProject();
    const secret = "xoxb-" + "123456789012-123456789012-abcdefghijklmnopqrstuvwx";
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: secret, description: `Asks with ${secret}` }));
    const fields = (await runExport(dir)).report.secrets.refused.map((h) => h.field).sort();
    expect(fields).toEqual([expect.stringMatching(/^element:hidden-[0-9a-f]{12}\.description$/), expect.stringMatching(/^element:hidden-[0-9a-f]{12}\.name$/)]);
    expect(fields[0]!.replace(".description", ".name")).toBe(fields[1]);
    const { secrets } = (await runExport(dir, { allowSecretLooking: fields })).report;
    expect([secrets.refused, secrets.allowNotFound]).toEqual([[], []]);
  });

  it("does not say an ID, a key or a file name that was made from a name that looks like a secret", async () => {
    const { dir, c, ids } = await smallProject();
    const secret = "password: " + "hunter2correct";
    const el = await ok(c.post("/api/elements", { kind: "softwareSystem", name: secret, description: `Asks with ${secret}` }));
    expect(el.id).toBe("password-hunter2correct");
    await ok(c.post("/api/relationships", { sourceId: ids.api, destinationId: el.id, description: `Sends ${secret}` }));
    await ok(c.post("/api/decisions", { title: `The team uses ${secret} for every call that goes out to a partner`, status: "accepted" }));
    const fields = (await runExport(dir)).report.secrets.refused.map((h) => h.field);
    expect(fields.length).toBeGreaterThan(3);
    expect(fields.filter((f) => /hunter2|password/.test(f))).toEqual([]);
    for (const kind of ["element", "relationship", "decision"])
      expect(
        fields.some((f) => new RegExp(`^${kind}:hidden-[0-9a-f]{12}\\.`).test(f)),
        kind,
      ).toBe(true);
    const { secrets } = (await runExport(dir, { allowSecretLooking: fields })).report;
    expect([secrets.refused, secrets.allowNotFound]).toEqual([[], []]);
  });

  it.each([
    ["a decision", "/api/decisions", (secret: string) => ({ title: `The team uses ${secret} for every call that goes out to a partner`, status: "accepted" }), /^decision:hidden-[0-9a-f]{12}\.md$/],
    ["a reference note", "/api/reference", (secret: string) => ({ title: secret, topic: "pattern", intro: "What it is." }), /^reference:hidden-[0-9a-f]{12}\.md$/],
    ["a lens", "/api/lenses", (secret: string) => ({ name: secret, visibleLevels: ["container"] }), /^sidecar\.lenses\.hidden-[0-9a-f]{12}\.name$/],
  ])("does not say the ID of %s that is the only thing named like a secret", async (_what, url, body, said) => {
    const { dir, c } = await smallProject();
    await ok(c.post(url, body("password: " + "hunter2correct")));
    const { refused } = (await runExport(dir)).report.secrets;
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.filter((h) => /hunter2|password-/.test(`${h.field} ${h.reason}`))).toEqual([]);
    expect(refused.map((h) => h.field)).toContainEqual(expect.stringMatching(said));
  });

  it("does not say the ID of an element that is the cut start of a name like a secret", async () => {
    const { dir, c } = await smallProject();
    const el = await ok(c.post("/api/elements", { kind: "softwareSystem", name: `password: ${"hunter2correct"} for the payment gateway of the partner bank that sends its statements` }));
    // As the guided import makes the ID of a second one like it: cut at 78 characters, and a number behind it.
    const cut = `${el.id.slice(0, 78)}-2`;
    expect(el.id.length).toBeGreaterThan(80);
    const file = path.join(dir, "architecture", "workspace.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll(el.id, cut));
    const fields = (await runExport(dir)).report.secrets.refused.map((h) => h.field);
    expect(fields).toEqual([expect.stringMatching(/^element:hidden-[0-9a-f]{12}\.name$/)]);
  });

  it("says when an allowed name matches nothing", async () => {
    const { dir } = await smallProject();
    const { report } = await runExport(dir, { allowSecretLooking: ["element:nothing.dp.notes"] });
    expect(report.secrets.allowNotFound).toEqual(["element:nothing.dp.notes"]);
  });

  it("is clean for a model with no secret-looking value", async () => {
    const { dir } = await richProject();
    const { report } = await runExport(dir);
    expect(report.secrets.refused).toEqual([]);
    expect(stateOf((await runExport(dir)).files).elements.length).toBe(7);
  });
});

describe("findings in an export", () => {
  async function withAcknowledgement(): Promise<{ dir: string; reason: string }> {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.api}`, { data: [{ name: "orders", kind: "table" }] }));
    await ok(c.patch(`/api/relationships/${ids.r3}`, { dataAccess: [{ asset: "orders", mode: "read", ops: "R" }] }));
    const { findings } = await ok(c.get("/api/findings"));
    const reason = "Plantedreason: filled by a nightly job";
    await ok(c.post("/api/findings/acknowledge", { finding: findings[0].id, reason }));
    return { dir, reason };
  }

  it("holds the findings and names who acknowledged and why, with no stale list and what was not checked", async () => {
    const { dir, reason } = await withAcknowledgement();
    const run = await runExport(dir);
    const answer = readAnswers(run.files).answers.get("/findings") as FindingsResponse;
    expect(answer.findings.map((f) => f.acknowledged?.reason)).toContain(reason);
    expect(answer.stale).toEqual([]);
    expect(answer.notChecked.length).toBeGreaterThan(0);
    const acks = heading(run.report, "Acknowledgements");
    expect(acks.count).toBe(1);
    expect(acks.examples[0]).toContain("Plantedreason");
    expect(noteOf(acks)).toBe("Leave them out with --without findings.");
    expect(run.report.secrets.refused).toEqual([]);
  });

  it("names what was acknowledged by its title, a flow as well", async () => {
    const { dir, c, ids } = await smallProject();
    const { key } = await ok(c.post("/api/flows", { title: "Place an order" }));
    await ok(c.put(`/api/flows/${key}`, { steps: [{ relationshipId: ids.r2, example: "short" }] }));
    // A sample over the limit, as a file written by hand can hold.
    const file = path.join(dir, "architecture", "workspace.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("short", "x".repeat(1200)));
    const { findings } = (await ok(c.get("/api/findings"))) as FindingsResponse;
    const f = findings.find((x) => x.rule === "sample/too-long")!;
    expect(f.target).toEqual({ type: "diagram", id: key });
    await ok(c.post("/api/findings/acknowledge", { finding: f.id, reason: "A real order." }));
    expect(heading((await runExport(dir)).report, "Acknowledgements").examples[0]).toMatch(/^Place an order: .*A real order\.$/);
  });

  it("lists the findings about security, and hides one that names a value which looks like a secret only at its start", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch("/api/rules-settings", { presets: { "security-basics": true } }));
    const SECRET = "ENV DB_PASSWORD hunter2hunter2";
    const listed = async (item: string) => {
      await ok(c.patch(`/api/relationships/${ids.r3}`, { technology: "HTTP", sensitive: [{ item, level: "restricted" }] }));
      const { report } = await runExport(dir);
      return { report, rows: heading(report, "Findings about security and sensitive data").examples };
    };
    const { findings } = (await ok(c.get("/api/findings"))) as FindingsResponse;
    expect(findings.map((f) => f.rule)).not.toContain("security/unencrypted-sensitive");
    expect((await listed("card numbers")).rows).toEqual([expect.stringContaining('"card numbers" goes over HTTP')]);

    const { report, rows } = await listed(SECRET);
    const title = ((await ok(c.get("/api/findings"))) as FindingsResponse).findings.find((f) => f.rule === "security/unencrypted-sensitive")!.title;
    expect(title).toContain(SECRET);
    expect([secretIn(SECRET) !== null, secretIn(title)]).toEqual([true, null]);
    expect(rows).toEqual(["(hidden: it looks like a secret)"]);
    for (const text of [JSON.stringify(report), formatReport(report)]) expect(text).not.toContain("hunter2");
    // Quotes of its own do not take it apart.
    const quoted = await listed('ENV DB_PASSWORD "hunter2hunter2"');
    expect(quoted.rows).toEqual(["(hidden: it looks like a secret)"]);
    expect(formatReport(quoted.report)).not.toContain("hunter2");
  });

  it("--without findings leaves out the answer and the acknowledgements", async () => {
    const { dir, reason } = await withAcknowledgement();
    const run = await runExport(dir, { without: ["findings"] });
    expect(readAnswers(run.files).answers.has("/findings")).toBe(false);
    expect([...run.files.values()].some((b) => b.toString("utf8").includes(reason))).toBe(false);
    expect(heading(run.report, "Acknowledgements").count).toBe(0);
    expect(leftOutLines(run.report.leftOut).byChoice).toEqual(["--without findings: findings and acknowledgements left out"]);
  });
});

describe("the names of the fields that look like a secret", () => {
  it("say where each stands, by ID or key where there is one, and come in the order of the file, lists in their order", async () => {
    const { dir } = await smallProject();
    // Keys that differ, so that none explains another. In two pieces: whole, a push of this file would be refused.
    const key = (n: number) => "sk_live_" + `${n}`.padStart(4, "0") + "aB3dE5fG7hJ2";
    const file = path.join(dir, "architecture", "designperspectives.json");
    const sidecar = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    sidecar.tagGroups = [
      {
        name: "Plain",
        values: [
          { name: "One", color: "#aabbcc" },
          { name: key(1), color: "#aabbcc" },
        ],
        description: key(2),
      },
      {
        name: key(3),
        values: [
          { name: key(4), color: "#aabbcc" },
          { name: key(5), color: "#aabbcc" },
        ],
      },
    ];
    sidecar.characteristics = [
      { name: "Speed", description: key(6) },
      { name: "Safety", description: "", measure: key(7) },
    ];
    const lens = { visibleLevels: ["container"], defaultOverlay: null, hiddenTagGroups: [], visibleSections: [], showTechnology: true, showDescriptions: true };
    sidecar.lenses = [
      { id: "ours", name: key(8), ...lens },
      { id: "theirs", name: "Theirs", ...lens, hiddenTagGroups: ["Plain", key(9)] },
    ];
    fs.writeFileSync(file, JSON.stringify(sidecar, null, 2));
    const { refused } = (await runExport(dir)).report.secrets;
    expect(refused.map((h) => h.field)).toEqual([
      "sidecar.tagGroups[0].values[1].name",
      "sidecar.tagGroups[0].description",
      "sidecar.tagGroups[1].name",
      "sidecar.tagGroups[1].values[0].name",
      "sidecar.tagGroups[1].values[1].name",
      "sidecar.characteristics[0].description",
      "sidecar.characteristics[1].measure",
      "sidecar.lenses[ours].name",
      "sidecar.lenses[theirs].hiddenTagGroups[1]",
    ]);
  });
});
