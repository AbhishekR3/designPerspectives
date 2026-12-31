/** `dp export html --single-file` (Wave 21b): the same bytes for the same project, a page policy that names its own scripts and style by their hash, every data file as one block of the page, text that looks like the end of a script, where the file may be written, what it replaces, and the size it may have. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportAssetsDir } from "../../src/core/project.js";
import { ASSET_FILES, ExportRefused, GENERATOR_META, writeResult, writeSingleFile, type ExportResult } from "../../src/export/exportHtml.js";
import { contentHash, formatReport, readAnswers } from "../../src/export/exportReport.js";
import { inlineProblem, SINGLE_FILE_META, singleFileHtml } from "../../src/export/singleFile.js";
import { lazyFile } from "../../src/export/snapshot.js";
import type { CommentList, Decision } from "../../src/shared/types.js";
import { ok, tmpDir } from "./helpers.js";
import { filesProject, gitCommit, heldFiles, readOnePage, runExport, runOneFile, smallProject, stateOf } from "./exportFixture.js";

afterEach(() => vi.restoreAllMocks());

const sha256 = (b: Buffer | string, as: "hex" | "base64" = "hex") => crypto.createHash("sha256").update(b).digest(as);
const allowed = (text: string) => `'sha256-${sha256(text, "base64")}'`;
const WITH_FILES = { with: ["attachments"] };

describe("same input, same bytes", () => {
  /** Everything an export writes, as text that can be compared. */
  const written = (r: ExportResult) => (r.single ? sha256(r.single.page) : Object.fromEntries([...r.files].map(([name, b]) => [name, sha256(b)])));

  it("in both forms, from disk and from a commit, with and without the attached files, and from a copy of the project elsewhere", async () => {
    const { dir } = await filesProject();
    gitCommit(dir, "All of it", "2026-11-01T10:00:00Z");
    const copy = path.join(tmpDir(), "elsewhere");
    fs.cpSync(dir, copy, { recursive: true });
    const seen = new Set<string>();
    for (const run of [runExport, runOneFile])
      for (const version of ["main", "ref:HEAD"])
        for (const choice of [{}, WITH_FILES]) {
          const [first, again, there] = [await run(dir, { version, ...choice }), await run(dir, { version, ...choice }), await run(copy, { version, ...choice })];
          expect(written(again)).toEqual(written(first));
          expect(written(there)).toEqual(written(first));
          expect(again.report.hash).toBe(first.report.hash);
          seen.add(first.report.hash);
        }
    // Each of the eight is an export of its own: the hash tells them apart.
    expect(seen.size).toBe(8);
  });

  it("without the new options a folder is what it was: the fixed page, and no data file names a stored file's own path", async () => {
    const { dir } = await filesProject();
    const { files, single, report } = await runExport(dir);
    expect(single).toBeNull();
    expect(report).toMatchObject({ form: "folder", files: files.size, hash: contentHash(files) });
    expect(files.get("index.html")!.toString("utf8")).toBe(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'" />
    <meta name="generator" content="designPerspectives static export" />
    <title>${path.basename(dir)} (read-only snapshot)</title>
    <link rel="stylesheet" href="assets/app.css" />
    <script src="data/index.js"></script>
    <script src="assets/app.js" defer></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`);
    expect([...files].filter(([name, b]) => name.startsWith("data/") && b.includes("/attachments/")).map(([name]) => name)).toEqual([]);
    // With the files, the page may show pictures from blob: addresses, and nothing else of it changes.
    const more = await runExport(dir, WITH_FILES);
    expect(more.files.get("index.html")!.toString("utf8")).toBe(files.get("index.html")!.toString("utf8").replace("img-src 'self' data:;", "img-src 'self' data: blob:;"));
  });
});

describe("the page", () => {
  it("allows its own scripts and style by their hash and no address at all, and pictures from blob: only when a file is in it", async () => {
    const { dir } = await filesProject();
    for (const [choice, images] of [
      [{}, ["data:"]],
      [WITH_FILES, ["blob:", "data:"]],
    ] as const) {
      const { single } = await runOneFile(dir, choice);
      const { policy, style, scripts } = readOnePage(single!.page);
      const [index, app] = scripts.filter((s) => s.type === null);
      const layout = scripts.find((s) => s.type === "text/plain")!;
      // Nothing else is allowed: no 'self', no 'unsafe-inline', no address.
      expect(policy).toEqual({
        "default-src": ["'none'"],
        "script-src": [index!, app!, layout].map((s) => allowed(s.text)).sort(),
        "style-src": [allowed(style)],
        "img-src": images,
        "base-uri": ["'none'"],
        "form-action": ["'none'"],
      });
    }
    // Asked for the files, but none is attached.
    const none = await smallProject();
    expect(readOnePage((await runOneFile(none.dir, WITH_FILES)).single!.page).policy["img-src"]).toEqual(["data:"]);
  });

  it("holds the three built files as they are, the app as the last script, a sentence for a reader without scripts, and a marker of its own", async () => {
    const { dir } = await smallProject();
    const folder = await runExport(dir);
    const one = await runOneFile(dir);
    const page = readOnePage(one.single!.page);
    const built = Object.fromEntries(ASSET_FILES.map((name) => [name, fs.readFileSync(path.join(exportAssetsDir()!, name), "utf8")]));
    expect(page.style).toBe(built["app.css"]);
    expect(page.scripts.filter((s) => s.type !== "application/json")).toEqual([
      { id: "assets/diagram-layout.js", type: "text/plain", text: built["diagram-layout.js"] },
      { id: null, type: null, text: folder.files.get("data/index.js")!.toString("utf8") },
      { id: null, type: null, text: built["app.js"] },
    ]);
    expect(page.scripts.at(-1)!.text).toBe(built["app.js"]);
    expect(page.rest).toMatch(/<div id="root"><\/div>\s*<noscript>[^<]*save the file and open it in a browser[^<]*<\/noscript>/);
    expect(page.rest).toContain(SINGLE_FILE_META);
    expect(page.rest).not.toContain(GENERATOR_META);
    expect(folder.files.get("index.html")!.toString("utf8")).not.toContain(SINGLE_FILE_META);
    // It loads nothing: no address in an element of its own.
    expect(page.rest).not.toMatch(/\s(src|href)=/);
  });

  it("has one block for each data file of the folder, by its name, with the same answer in it", async () => {
    const { dir } = await filesProject();
    const { files } = await runExport(dir, WITH_FILES);
    const { data, scripts } = readOnePage((await runOneFile(dir, WITH_FILES)).single!.page);
    const names = [...files.keys()].filter((name) => name.startsWith("data/") && name !== "data/index.js");
    expect(Object.values(data.lazy).sort()).toEqual(names);
    expect(scripts.flatMap((s) => (s.type === "application/json" ? [s.id] : [])).sort()).toEqual(names);
    const { answers } = readAnswers(files);
    for (const [apiPath, name] of Object.entries(data.lazy)) {
      const value: unknown = JSON.parse(scripts.find((s) => s.id === name)!.text);
      if (answers.has(apiPath)) expect(value, apiPath).toEqual(answers.get(apiPath));
      else expect(apiPath).toMatch(/^\/attachments\/[0-9a-f]{64}$/);
      expect(files.get(name)!.toString("utf8")).toBe(`window.__DP_EXPORT__.answers[${JSON.stringify(apiPath)}] = ${scripts.find((s) => s.id === name)!.text};\n`);
    }
    expect(names.length).toBeGreaterThanOrEqual(12);
  });
});

describe("text that looks like a part of the page", () => {
  const NASTY = "one </script> two <!-- three </style> four\r\nfive\rsix \u2028 seven </SCRIPT > <script> eight";

  it("in names, notes, a comment, a decision, the title and an attached text file stays as it was typed, and the page stays whole", async () => {
    const { dir, c, ids } = await smallProject();
    const name = "Web </script><!-- </title></style>";
    await ok(c.patch(`/api/elements/${ids.web}`, { name, notes: NASTY, description: NASTY }));
    await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.web }, text: NASTY, author: "Dana" }));
    const title = "Close </script> and <!-- carry on";
    await ok(c.post("/api/decisions", { title, context: "Because </script> and <!-- and </style>." }));
    const { hash } = await ok(c.upload(NASTY, "nasty.txt"));
    await ok(c.post(`/api/elements/${ids.web}/attachments`, { add: [{ hash, name: "nasty.txt" }] }));
    const file = path.join(dir, "architecture", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(file, "utf8")) as { name: string };
    fs.writeFileSync(file, JSON.stringify({ ...ws, name }, null, 2));

    const one = await runOneFile(dir, WITH_FILES);
    const { data, scripts, policy, rest } = readOnePage(one.single!.page);
    const web = (data.answers["/state"] as ReturnType<typeof stateOf>).elements.find((e) => e.id === ids.web)!;
    expect([web.name, web.notes, web.description]).toEqual([name, NASTY, NASTY]);
    // dp keeps one kind of line break in a comment: what it stored is what the page has.
    const [comment] = ((await ok(c.get("/api/comments"))) as CommentList).threads;
    expect(comment!.text.replace(/\n/g, " ")).toBe(NASTY.replace(/\r\n?/g, " "));
    expect((data.answers["/comments"] as CommentList).threads.map((t) => t.text)).toEqual([comment!.text]);
    expect(data.answers["/decisions"] as Decision[]).toMatchObject([{ title, context: "Because </script> and <!-- and </style>." }]);
    expect(heldFiles(one).get(hash)!.bytes.toString("utf8")).toBe(NASTY);
    // The page is made of its own parts only: as many scripts as there are data files, and the three that every page has.
    expect(scripts).toHaveLength(Object.keys(data.lazy).length + 3);
    expect(rest).toContain("<title>Web &lt;/script&gt;&lt;!-- &lt;/title&gt;&lt;/style&gt; (read-only snapshot)</title>");
    expect(rest).not.toContain("eight");
    expect(policy["script-src"]).toHaveLength(3);
    // A comment that is opened anywhere in it would swallow the end of its script.
    expect(one.single!.page.includes("<!--")).toBe(false);
    expect(one.single!.page.includes("\r")).toBe(false);
    // Older browsers end a line of a script at U+2028: it is written as an escape.
    for (const [file, text] of one.files) if (file.startsWith("data/")) expect(text.includes("\u2028"), file).toBe(false);
  });

  it("nothing in the built files of the page is in its way, and each thing that would be is found, whatever its letters", () => {
    for (const name of ASSET_FILES) expect(inlineProblem(fs.readFileSync(path.join(exportAssetsDir()!, name))), name).toBeNull();
    for (const text of ["", "<script> < / script style> <! --", "\u2028 \n\t Grüße 你好 🙂", "<\\/script>"]) expect(inlineProblem(Buffer.from(text)), JSON.stringify(text)).toBeNull();
    for (const [text, says] of [
      ["a</script>", 'holds "</script"'],
      ["a</ScRiPt x", 'holds "</ScRiPt"'],
      ["a</STYLE\n>", 'holds "</STYLE"'],
      ["a<!-- b", 'holds "<!--"'],
      ["a\r\nb", "holds a carriage return"],
      ["a\0b", "holds a NUL character"],
    ])
      expect(inlineProblem(Buffer.from(text!)), JSON.stringify(text)).toBe(says);
    for (const bytes of [[0x61, 0xff], [0xc3], [0xed, 0xa0, 0x80]]) expect(inlineProblem(Buffer.from(bytes)), String(bytes)).toBe("is not UTF-8 text");
  });

  it("no page is made of files that cannot stand in one", async () => {
    const { files } = await runExport((await smallProject()).dir);
    const lazy = [...files.keys()].find((name) => /^data\/d-/.test(name))!;
    const page = (change: [string, Buffer | null]) => {
      const changed = new Map(files);
      if (change[1]) changed.set(change[0], change[1]);
      else changed.delete(change[0]);
      return () => singleFileHtml(changed, "A title", { files: false });
    };
    expect(page(["assets/app.js", Buffer.from("let a = '</script>';")])).toThrow('The export cannot be one file: assets/app.js holds "</script".');
    expect(page(["assets/app.css", Buffer.from("a{}\r\n")])).toThrow("The export cannot be one file: assets/app.css holds a carriage return.");
    expect(page(["assets/diagram-layout.js", null])).toThrow("The export has no assets/diagram-layout.js.");
    expect(page([lazy, Buffer.from("something else")])).toThrow(`The export has no ${lazy}.`);
  });
});

describe("where the one file is written", () => {
  /** Everything under `folder`: each file by its bytes, each link by where it leads. */
  const listing = (folder: string): Record<string, string> =>
    Object.fromEntries(
      fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map((e) => {
        const at = path.join(e.parentPath, e.name);
        return [path.relative(folder, at), e.isSymbolicLink() ? `-> ${fs.readlinkSync(at)}` : e.isFile() ? sha256(fs.readFileSync(at)) : "folder"];
      }),
    );
  /** The refusal of an export as one file, with nothing changed in `folder`. */
  const refused = async (dir: string, out: string, folder: string, o: { singleFile?: boolean } = {}): Promise<string> => {
    const before = listing(folder);
    const e: unknown = await runOneFile(dir, { out, ...o }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(e, `${out} was not refused`).toBeInstanceOf(ExportRefused);
    expect(listing(folder)).toEqual(before);
    return (e as Error).message;
  };
  const write = async (dir: string, out: string, o: Parameters<typeof runOneFile>[1] = {}) => {
    const r = await runOneFile(dir, { out, ...o });
    writeResult(r);
    return r;
  };

  it("needs a name that ends in .html, and takes one in any letters, in folders that are not there yet", async () => {
    const { dir } = await smallProject();
    const to = tmpDir();
    for (const name of ["site", "page.htm", ".html", "page.html.txt", "html", ""]) expect(await refused(dir, path.join(to, name), to), name).toContain("has to be a file name that ends in .html");
    const out = path.join(to, "a", "b c", "Snapshot.HTML");
    const { report, single } = await write(dir, out);
    expect(fs.readdirSync(path.dirname(out))).toEqual(["Snapshot.HTML"]);
    // What the report says of the file is true of the one that was written.
    const bytes = fs.readFileSync(out);
    expect(bytes.equals(single!.page)).toBe(true);
    expect(report).toMatchObject({ form: "file", files: 1, bytes: bytes.length, hash: sha256(bytes), out: fs.realpathSync(out) });
    expect(formatReport(report)).toContain(`One file (${(bytes.length / 1024 / 1024).toFixed(1)} MB); SHA-256 of the file, as \`shasum -a 256\` gives it: ${sha256(bytes)}`);
  });

  it("refuses a folder, a link, and any place in architecture/ or .dp/, also through a link", async () => {
    const { dir } = await smallProject();
    const to = tmpDir();
    fs.mkdirSync(path.join(to, "folder.html"));
    expect(await refused(dir, path.join(to, "folder.html"), to)).toContain("is a folder, not a file");
    const earlier = path.join(to, "earlier.html");
    await write(dir, earlier);
    for (const [name, target] of [
      ["link.html", earlier],
      ["dangling.html", path.join(to, "nothing-here.html")],
    ] as const) {
      fs.symlinkSync(target, path.join(to, name));
      expect(await refused(dir, path.join(to, name), to), name).toContain("is a link");
    }
    fs.symlinkSync(path.join(dir, "architecture"), path.join(to, "way-in"));
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    for (const out of [path.join(dir, "architecture", "x.html"), path.join(dir, "architecture", "decisions", "new", "x.html"), path.join(to, "way-in", "x.html")])
      expect(await refused(dir, out, dir), out).toContain("inside the project's architecture/ folder");
    expect(await refused(dir, path.join(dir, ".dp", "x.html"), dir)).toContain("inside the project's .dp/ folder");
    // Beside them, in the project folder itself, is fine.
    await write(dir, path.join(dir, "snapshot.html"));
    expect(fs.existsSync(path.join(dir, "snapshot.html"))).toBe(true);
  });

  it("replaces an earlier export as one file, and never another program's page or the page of a folder", async () => {
    const { dir, c, ids } = await smallProject();
    const to = tmpDir();
    const out = path.join(to, "snapshot.html");
    const first = await write(dir, out);
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: "A later word." }));
    const second = await write(dir, out);
    expect(second.report.hash).not.toBe(first.report.hash);
    expect(sha256(fs.readFileSync(out))).toBe(second.report.hash);
    expect(fs.readdirSync(to)).toEqual(["snapshot.html"]);

    for (const text of ["<!doctype html><title>Mine</title>", "", `<!doctype html>${" ".repeat(5000)}${SINGLE_FILE_META}`]) {
      const mine = path.join(to, "mine.html");
      fs.writeFileSync(mine, text);
      expect(await refused(dir, mine, to)).toContain("is there already and is not an earlier export as one file");
    }
    const site = path.join(to, "site");
    writeResult(await runExport(dir, { out: site }));
    expect(await refused(dir, path.join(site, "index.html"), site)).toContain("is the page of an export as a folder");
  });

  it("a folder export takes no name of a file, and no folder that holds an export as one file", async () => {
    const { dir } = await smallProject();
    const to = tmpDir();
    const folder = { singleFile: false };
    expect(await refused(dir, path.join(to, "x.html"), to, folder)).toMatch(/names a file.*Add --single-file to write one file/);
    const one = path.join(to, "index.html");
    await write(dir, one);
    expect(await refused(dir, one, to, folder)).toContain("Add --single-file");
    expect(await refused(dir, to, to, folder)).toContain("is not empty and does not hold an earlier export");
  });

  it("a write that fails leaves the earlier file as it was and no other file beside it", async () => {
    const { dir, c, ids } = await smallProject();
    const to = tmpDir();
    const out = path.join(to, "snapshot.html");
    const { report } = await write(dir, out);
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: "A later word." }));
    const later = await runOneFile(dir, { out });
    const stays = () => {
      expect(fs.readdirSync(to)).toEqual(["snapshot.html"]);
      expect(sha256(fs.readFileSync(out))).toBe(report.hash);
    };
    const full = () => {
      throw new Error("The disk is full.");
    };
    const really = fs.writeFileSync;
    // Half of it is written, or all of it and it cannot take its place.
    for (const fail of [
      () =>
        vi.spyOn(fs, "writeFileSync").mockImplementationOnce((to) => {
          really(to, "half of it");
          full();
        }),
      () => vi.spyOn(fs, "renameSync").mockImplementationOnce(full),
    ]) {
      const spy = fail();
      expect(() => writeResult(later)).toThrow("The disk is full.");
      expect(spy).toHaveBeenCalledOnce();
      spy.mockRestore();
      stays();
    }
    writeResult(later);
    expect(sha256(fs.readFileSync(out))).toBe(later.report.hash);
    // Between the check and the write somebody saved a page of their own there.
    fs.writeFileSync(out, "mine");
    expect(() => writeSingleFile(out, later.single!.page)).toThrow(ExportRefused);
    expect(fs.readdirSync(to)).toEqual(["snapshot.html"]);
    expect(fs.readFileSync(out, "utf8")).toBe("mine");
  });
});

describe("the size of the page", () => {
  it("over 100 MB it is refused, and the sentence says the limit and what to do; from 20 MB on the report speaks of mail", async () => {
    const { files } = await runExport((await smallProject()).dir);
    // The same 33 MB under several names, so that they are in memory once.
    const big = Buffer.concat([Buffer.from('window.__DP_EXPORT__.answers["/attachments/x"] = "'), Buffer.alloc(33 * 1024 * 1024, 0x61), Buffer.from('";\n')]);
    const page = (n: number) => () => singleFileHtml(new Map([...files, ...Array.from({ length: n }, (_, i) => [lazyFile(`/attachments/${i}`), big] as const)]), "Large", { files: true });
    expect(page(3)).toThrow(ExportRefused);
    expect(page(3)).toThrow(
      /^The export as one file would be 10[0-9]\.\d MB, and dP writes at most 100\.0 MB into one file\. Leave out --single-file: .* folder has no such limit\. Nothing was written\.$/,
    );

    const { report } = await runOneFile((await smallProject()).dir);
    const mail = "Many mail servers refuse a message this large";
    expect(formatReport(report)).not.toContain(mail);
    expect(formatReport({ ...report, bytes: 20 * 1024 * 1024 })).toContain(mail);
    expect(formatReport({ ...report, form: "folder", bytes: 20 * 1024 * 1024 })).not.toContain(mail);
  });
});
