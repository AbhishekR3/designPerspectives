/** Digests against what a repository can bring or hold (COD-13): planted files and links, IDs that are no file names, and names that try to break the texts. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintOf, parseRecord, recordText, stemOf, type DigestRecord } from "../../src/import/digestFacts.js";
import { digestFile } from "../../src/import/digestStore.js";
import { mapText, partLines, partMarkdown, readPartDigest } from "../../src/import/digests.js";
import * as words from "../../src/shared/digestWords.js";
import { build, built, digestsDir, holds, look, recordFile, shop, write } from "./digestFixture.js";
import { tmpDir } from "./helpers.js";

/** A folder beside the project, which nothing may read into a digest or write to. */
function outside(): { dir: string; state: () => unknown } {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, "sentinel.txt"), "OUTSIDE\n");
  return { dir, state: () => holds(dir, true) };
}

describe("what stands in the place of a record", () => {
  interface Planted {
    file: string;
    away: string;
    /** The record that was built there, and the text of its file. */
    text: string;
    other: string;
  }
  type Plant = [what: string, why: words.RecordProblem, plant: (p: Planted) => void];

  const put = (text: string) => (p: Planted) => fs.writeFileSync(p.file, text);
  /** The record changed, with a fingerprint that fits: only the rule about the changed field can refuse it. */
  const changed = (change: (r: DigestRecord) => Partial<DigestRecord>) => (p: Planted) => {
    const r = parseRecord(p.text) as DigestRecord;
    const next = { ...r, ...change(r) };
    fs.writeFileSync(p.file, recordText({ ...next, fingerprint: fingerprintOf(next) }));
  };
  const link = (to: (p: Planted) => string) => (p: Planted) => {
    const target = to(p);
    fs.rmSync(p.file);
    fs.symlinkSync(target, p.file);
  };

  const plants: Plant[] = [
    [
      "a link out of the project, to a good record",
      "link",
      (p) => {
        fs.writeFileSync(path.join(p.away, "r.json"), p.text);
        link(() => path.join(p.away, "r.json"))(p);
      },
    ],
    ["a link inside the project", "link", link((p) => path.join(path.dirname(p.file), "billing.json"))],
    ["a folder", "link", (p) => (fs.rmSync(p.file), fs.mkdirSync(p.file))],
    ["no JSON", "broken", put("<<<<<<< ours\n{}\n")],
    ["JSON nested very deep", "broken", put("[".repeat(500_000) + "]".repeat(500_000))],
    ["3 MB", "large", (p) => fs.writeFileSync(p.file, p.text + " ".repeat(3_000_000))],
    ["the record of another part", "other", (p) => fs.writeFileSync(p.file, p.other)],
    ["of a newer version", "newer", (p) => fs.writeFileSync(p.file, p.text.replace('"schemaVersion": 1', '"schemaVersion": 2'))],
    ["a record with a key dP does not know", "broken", (p) => fs.writeFileSync(p.file, p.text.replace("{\n", '{\n  "more": 1,\n'))],
    ["a record with a changed count", "broken", (p) => fs.writeFileSync(p.file, p.text.replace('"docs":1', '"docs":2'))],
    ["a file path that climbs", "broken", changed((r) => ({ files: [["../x", r.files[0]![1]!]] }))],
    ["an absolute file path", "broken", changed((r) => ({ files: [["/etc/x", r.files[0]![1]!]] }))],
    ["a code path that climbs", "broken", changed(() => ({ paths: ["../x"] }))],
    ["a path with a line break", "broken", changed((r) => ({ definitions: [...r.definitions, { path: "a\nb.ts", names: [] }] }))],
    ["a name with a direction character", "broken", changed(() => ({ definitions: [{ path: "a.ts", names: [["a\u202eb", "function", 1]] }] }))],
    ["a file it may not open", "shut", (p) => fs.chmodSync(p.file, 0)],
  ];
  const REPLACED: ReadonlySet<words.RecordProblem> = new Set(["broken", "large", "other"]);

  it.each(plants)("%s: it is not read, and a build replaces it only where it may", async (_what, why, plant) => {
    const project = await built();
    const away = outside();
    const file = recordFile(project.root, "orders");
    plant({ file, away: away.dir, text: fs.readFileSync(file, "utf-8"), other: fs.readFileSync(recordFile(project.root, "billing"), "utf-8") });
    const before = away.state();
    const planted = fs.lstatSync(file, { bigint: true });

    const { rows } = await look(project);
    expect(rows.orders).toMatchObject({ state: "unreadable", why: words.problemText(why), files: null, here: false });
    expect([partMarkdown(project, "orders"), partLines(project, "orders")]).toEqual([null, null]);
    expect(readPartDigest(project, "orders")).toMatchObject({ state: "unreadable", record: null });

    const result = await build(project);
    if (REPLACED.has(why)) {
      expect(result.refused).toEqual([]);
      expect((await look(project)).states.orders).toBe("current");
    } else {
      expect(result.refused).toEqual([{ id: "orders", why: words.problemText(why) }]);
      expect(fs.lstatSync(file, { bigint: true })).toMatchObject({ ino: planted.ino, mtimeNs: planted.mtimeNs, size: planted.size });
    }
    expect(away.state()).toEqual(before);
  });

  it("a link in the place of a text or of the map gives way to the file, and what it led to stays", async () => {
    const project = await built();
    const away = outside();
    const names = ["orders.md", "MAP.md"].map((name) => path.join(digestsDir(project.root), name));
    for (const file of names) {
      fs.rmSync(file);
      fs.symlinkSync(path.join(away.dir, "sentinel.txt"), file);
    }
    const before = away.state();
    expect((await look(project)).res.map.state).toBe("none");
    expect(await mapText(project)).not.toContain("OUTSIDE");
    await build(project);
    for (const file of names) expect(fs.lstatSync(file).isFile()).toBe(true);
    expect(away.state()).toEqual(before);
  });
});

describe("a folder of the digests that is no plain folder", () => {
  const places: [string, string, "link" | "file"][] = [
    ["architecture/import/digests as a link", "architecture/import/digests", "link"],
    ["architecture/import as a link", "architecture/import", "link"],
    ["architecture/import/digests as a file", "architecture/import/digests", "file"],
    ["architecture/import as a file", "architecture/import", "file"],
  ];

  it.each(places)("%s: nothing is read there and nothing written", async (_what, rel, kind) => {
    const project = await built();
    const away = outside();
    const at = path.join(project.root, rel);
    // Outside lies what was there: following the link would find good digests.
    fs.cpSync(at, away.dir, { recursive: true });
    fs.rmSync(at, { recursive: true });
    if (kind === "link") fs.symlinkSync(away.dir, at);
    else fs.writeFileSync(at, "a file\n");
    const before = away.state();

    const { res, states } = await look(project);
    expect(res.problem).toBe(words.folderRefused(rel));
    expect(new Set(Object.values(states))).toEqual(new Set(["not-checked"]));
    expect([partMarkdown(project, "orders"), await mapText(project)]).toEqual([null, null]);
    await expect(build(project)).rejects.toThrow(words.folderRefused(rel));
    expect(away.state()).toEqual(before);
  });
});

describe("an ID that is no file name", () => {
  const long = "a".repeat(5_000);
  const ids = ["../x", "../../../x", "a/b", "map", "MAP", "CON", "Kit", "kit", "Kït", "零", "a b", ".hidden", long];

  it("gives a file inside the folder, and two IDs never share one, also without letter case", () => {
    const names = ids.map((id) => path.basename(digestFile("/d", id, "record")));
    for (const id of ids) expect(path.dirname(digestFile("/d", id, "record"))).toBe("/d");
    for (const id of ids) expect(stemOf(id), id).toMatch(/^[a-z0-9_-]{1,81}$/);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(ids.length);
    expect(names).not.toContain("map.json");
  });

  it("is built into the folder; one too long for a record is refused and writes nothing", async () => {
    const paths = Object.fromEntries(ids.map((_, i) => [`c${i}`, [`src/c${i}`]]));
    const project = shop({ paths });
    project.edit((ws) => {
      const api = ws.model.softwareSystems[0]!.containers!.find((c) => c.id === "api")!;
      api.components!.push(
        ...ids.map((id) => ({
          ...structuredClone(api.components![0]!),
          id: id === "kit" ? "kit-2" : id,
          name: `Part ${id.slice(0, 20)}`,
          properties: { "dp.code.paths": JSON.stringify([`src/c${ids.indexOf(id)}`]) },
        })),
      );
    });
    write(project.root, Object.fromEntries(ids.map((_, i) => [`src/c${i}/a.ts`, `export function f${i}() {}\n`])));
    const rest = (): unknown => Object.keys(holds(project.root)).filter((n) => !/^(architecture\/import|\.dp)\//.test(n));
    const before = rest();
    const result = await build(project);
    expect(result.refused).toEqual([{ id: long, why: words.TOO_LARGE }]);
    expect(rest()).toEqual(before);
    const files = Object.keys(holds(digestsDir(project.root)));
    expect(files.filter((f) => f.includes("/"))).toEqual([]);
    const { rows } = await look(project);
    for (const id of ids.filter((x) => x !== long && x !== "kit")) expect(rows[id]?.state, id).toBe("current");
  });
});

describe("names that try to break a text", () => {
  const EVIL = "ZZ`ZZ|ZZ<!--ZZ](http://zz)\n# ZZ\u202eZZ";
  const FILE = "src/api/orders/zz`|<!--](zz)# zz.ts";

  /** Everything a text says outside its code spans, line by line, without the mark at its end. */
  const bare = (text: string): string[] =>
    text
      .replace(/\n<!-- dp [a-z0-9_-]+ [0-9a-f]{16} -->\n$/, "")
      .split("\n")
      .map((l) => l.replace(/`[^`]*`/g, "``"));
  const holdsNothing = (text: string): void => {
    for (const line of bare(text)) {
      expect(line).not.toMatch(/zz/i);
      // eslint-disable-next-line no-control-regex
      expect(line).not.toMatch(/[\u0000-\u001f\u202a-\u202e]|<!--|\]\(/);
    }
    for (const line of text.split("\n")) if (line.startsWith("| `")) expect([5, 6]).toContain(line.split("|").length);
    expect(
      text
        .split("\n")
        .filter((l) => l.startsWith("#"))
        .every((l) => /^## [A-Z]|^# (``|Map of the code)/.test(l.replace(/`[^`]*`/g, "``"))),
    ).toBe(true);
  };

  const evil = async () => {
    const project = shop();
    write(project.root, {
      [FILE]: "export function zzOne() {}\n",
      "src/web/zzuse.ts": `import { zzOne } from "../api/orders/zz\`|<!--](zz)# zz.js";\nexport const x = zzOne;\n`,
    });
    project.edit((ws) => {
      const system = ws.model.softwareSystems[0]!;
      system.name = `system ${EVIL}`;
      for (const c of system.containers!) {
        c.name = `${c.id} ${EVIL}`;
        for (const k of c.components ?? []) k.name = `${k.id} ${EVIL}`;
      }
      const orders = system.containers![1]!.components![0]!;
      const pin = { path: FILE, name: "zzOne", note: EVIL };
      orders.properties = { ...orders.properties, "dp.code.key": JSON.stringify([pin, pin]) };
    });
    await build(project);
    return project;
  };

  it("stay inside one code span in the text of a part and in the map", async () => {
    const project = await evil();
    const texts = ["web", "api", "orders"].map((id) => partMarkdown(project, id)!);
    const map = (await mapText(project))!;
    for (const t of [...texts, map]) {
      expect(t).toContain("ZZ");
      holdsNothing(t);
    }
    expect(texts[2]).toContain("## Key code");
    expect(map).toContain("## Which part imports which");
    holdsNothing(fs.readFileSync(path.join(digestsDir(project.root), "MAP.md"), "utf-8"));
  });

  it("and in the short lines, which stay within their room and name nothing twice", async () => {
    const project = await evil();
    for (const max of [0, 80, 300, 3_000]) {
      const lines = partLines(project, "orders", max)!;
      expect(lines.map((l) => `- ${l.id} | ${l.text}\n`).join("").length).toBeLessThanOrEqual(max);
      expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
      for (const l of lines) for (const bit of bare(l.text)) expect(bit).not.toMatch(/zz/i);
      if (max >= 300) expect(lines.length).toBeGreaterThan(1);
      if (max === 3_000) expect(lines.filter((l) => l.id.startsWith("key:"))).toHaveLength(1);
    }
  });
});
