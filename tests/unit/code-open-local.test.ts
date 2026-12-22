/** Code files (Wave 16b, items 13 and 14): POST /api/code/open-local opens a code folder's file in the text editor of this computer (the program and arguments, each refusal), code files are never changed on main, and in a draft a planned file carries the code folder's file as `original` until the draft is applied. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HIDDEN_MESSAGE, OUTSIDE_MESSAGE } from "../../src/core/codeFiles.js";
import { A_FOLDER, neverReason, NO_FILE, PROGRAM_INSIDE, RUNNABLE } from "../../src/core/openTypes.js";
import { MAC_OWN_APP, NEEDS_HEADER, NOT_FROM_HERE, NOT_HERE } from "../../src/server/openLocal.js";
import { CODE_ON_MAIN } from "../../src/server/routes/code.js";
import { type Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { put, stubOpener, type StubOpener } from "./openerFixture.js";

const OPTIONS = { shell: false, detached: true, stdio: "ignore" };
const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);

/** A demo project (its folder is the code folder) with a stand-in opener; `c` asks from this computer with the header. */
function setup(opener: StubOpener | null = stubOpener()) {
  const dir = demoDir();
  const base = client(dir, { opener });
  const c = base.from("127.0.0.1").header("X-DP-Open", "1");
  const open = (p: string, who: Client = c) => who.post("/api/code/open-local", { path: p });
  return { dir, base, c, open, opener };
}

const refused = async (r: Promise<{ status: number; json(): any; text: string }>, status: number, detail: string | RegExp) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};

describe("POST /api/code/open-local", () => {
  it("opens a source file in the text editor: /usr/bin/open -t with the real path, no shell, detached, let go", async () => {
    const s = setup();
    const file = put(s.dir, "src/app.ts", "export const x = 1;\n");
    expect(await ok(s.open("src/app.ts"))).toEqual({ ok: true });
    expect(s.opener!.calls).toEqual([{ command: "/usr/bin/open", args: ["-t", fs.realpathSync.native(file)], options: OPTIONS }]);
    expect(s.opener!.unrefs).toBe(1);
    // A source file that starts with #! opens in the editor too (it is never run), and a data file does.
    put(s.dir, "src/cli.ts", "#!/usr/bin/env node\nconsole.log(1);\n");
    put(s.dir, "config/settings.yaml", "port: 1\n");
    await ok(s.open("src/cli.ts"));
    await ok(s.open("./config//settings.yaml"));
    expect(s.opener!.calls.map((x) => path.basename(x.args[1]!))).toEqual(["app.ts", "cli.ts", "settings.yaml"]);
  });

  it("opens the code folder's file whatever version is shown, also on a read-only server; on Linux with xdg-open", async () => {
    const s = setup(stubOpener("linux"));
    const file = put(s.dir, "src/app.ts", "export const x = 1;\n", 0o644);
    const { id } = await ok(s.base.post("/api/drafts", { title: "D" }));
    await ok(s.open("src/app.ts", s.base.at(`draft:${id}`).from("::1").header("X-DP-Open", "1")));
    const ro = client(s.dir, { opener: s.opener, readOnly: true });
    await ok(ro.from("127.0.0.1").header("X-DP-Open", "1").post("/api/code/open-local", { path: "src/app.ts" }));
    expect(s.opener!.calls.map((x) => [x.command, x.args])).toEqual(Array(2).fill(["xdg-open", [fs.realpathSync.native(file)]]));
  });

  it("never opens a file in the project's own folders (the model, BMO's hand-off), as the viewer does not show them (Wave 5a)", async () => {
    const s = setup();
    put(s.dir, "architecture/import/handoff/bmo/prompt.md", "# A question someone asked\n");
    for (const p of ["architecture/workspace.json", "architecture/import/handoff/bmo/prompt.md", "./architecture//designperspectives.json"]) await refused(s.open(p), 422, NO_FILE);
    expect(s.opener!.calls).toEqual([]);
  });

  it("is refused before the path is looked at: no header, another address, no opener", async () => {
    const s = setup();
    put(s.dir, "src/app.ts", "x\n");
    await refused(s.open("src/app.ts", s.base.from("127.0.0.1")), 403, NEEDS_HEADER);
    await refused(s.open("src/app.ts", s.base.from("10.0.0.5").header("X-DP-Open", "1")), 403, NOT_FROM_HERE);
    await refused(s.open("src/app.ts", s.base.header("X-DP-Open", "1")), 403, NOT_FROM_HERE);
    const none = setup(null);
    await refused(none.open("src/app.ts"), 403, NOT_HERE);
    expect(s.opener!.calls).toEqual([]);
  });

  it("opens only a plain source or data file inside the code folder, with no hidden part, links followed", async () => {
    const s = setup();
    const outside = put(tmpDir(), "elsewhere.ts", "x\n");
    put(s.dir, ".hidden/key.ts", "x\n");
    put(s.dir, "src/run.sh", "echo hi\n");
    put(s.dir, "logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    put(s.dir, "page.html", "<p>hi</p>");
    put(s.dir, "src/binary.ts", ELF);
    fs.symlinkSync(outside, path.join(s.dir, "src", "out.ts"));
    fs.symlinkSync(path.join(s.dir, ".hidden", "key.ts"), path.join(s.dir, "src", "shown.ts"));
    fs.symlinkSync(path.join(s.dir, "src", "run.sh"), path.join(s.dir, "src", "notes.ts"));
    await refused(s.open("../elsewhere.ts"), 422, OUTSIDE_MESSAGE);
    await refused(s.open(outside), 422, OUTSIDE_MESSAGE);
    await refused(s.open("src/out.ts"), 422, OUTSIDE_MESSAGE);
    await refused(s.open(".hidden/key.ts"), 422, HIDDEN_MESSAGE);
    await refused(s.open("src/shown.ts"), 422, HIDDEN_MESSAGE);
    await refused(s.open("src/notes.ts"), 422, neverReason("sh")!);
    await refused(s.open("src/run.sh"), 422, neverReason("sh")!);
    await refused(s.open("sample_code/api/accounts.py"), 422, neverReason("py")!);
    await refused(s.open("page.html"), 422, neverReason("html")!);
    await refused(s.open("logo.png"), 422, /^"Open in your editor" opens only source and data files \(ts, tsx, .*\)\. This one stays in dp's viewer\.$/);
    await refused(s.open("src/binary.ts"), 422, PROGRAM_INSIDE);
    await refused(s.open("sample_code"), 422, A_FOLDER);
    await refused(s.open("src/missing.ts"), 422, NO_FILE);
    expect(s.opener!.calls).toEqual([]);
  });

  it("on Linux refuses a file that can be run; on macOS refuses what the check of the file finds; takes {path} only", async () => {
    const linux = setup(stubOpener("linux"));
    put(linux.dir, "src/tool.ts", "x\n", 0o755);
    await refused(linux.open("src/tool.ts"), 422, RUNNABLE);
    const mac = setup(stubOpener("darwin", { inspect: async () => MAC_OWN_APP }));
    put(mac.dir, "src/app.ts", "x\n");
    await refused(mac.open("src/app.ts"), 422, MAC_OWN_APP);
    await refused(mac.c.post("/api/code/open-local", { path: "src/app.ts", editor: "/bin/sh" }), 422, '"editor" is not part of an open request: send "path" only.');
    await refused(mac.c.post("/api/code/open-local", {}), 422, /"path" is required/);
    expect([...linux.opener!.calls, ...mac.opener!.calls]).toEqual([]);
  });
});

describe("code files are changed only through a draft", () => {
  const rel = "sample_code/api/accounts.py";

  it("on main a code file is read-only and a save is refused (403); writeCode is gone from the permissions", async () => {
    const s = setup();
    const before = fs.readFileSync(path.join(s.dir, rel), "utf-8");
    const f = await ok(s.base.get("/api/code/file", { path: rel }));
    expect(f).toMatchObject({ path: rel, content: before, planned: null, readOnly: true });
    expect(f).not.toHaveProperty("original");
    await refused(s.base.put("/api/code/file", { path: rel, content: "# changed\n", mtime: f.mtime }), 403, CODE_ON_MAIN);
    expect(CODE_ON_MAIN).toBe("dp no longer changes code files on main: open a draft and plan the change there; it is written when the draft is applied.");
    expect(fs.readFileSync(path.join(s.dir, rel), "utf-8")).toBe(before);
    expect((await ok(s.base.get("/api/state"))).can).not.toHaveProperty("writeCode");
  });

  it("in a draft a planned file carries the code folder's file as original; the planned edit is written on apply", async () => {
    const s = setup();
    const disk = path.join(s.dir, rel);
    const before = fs.readFileSync(disk, "utf-8");
    const { id } = await ok(s.base.post("/api/drafts", { title: "Code" }));
    const d = s.base.at(`draft:${id}`);
    const opened = await ok(d.get("/api/code/file", { path: rel }));
    expect(opened).toMatchObject({ content: before, planned: null, readOnly: false });
    expect(opened).not.toHaveProperty("original");

    await ok(d.put("/api/code/file", { path: rel, content: "# v2\n", mtime: opened.mtime }));
    await ok(d.post("/api/code/file", { path: "sample_code/api/audit.py", content: "x = 1\n" }));
    await ok(d.delete("/api/code/file?path=sample_code/api/email_sender.py"));
    const changed = await ok(d.get("/api/code/file", { path: rel }));
    expect(changed).toMatchObject({ content: "# v2\n", planned: "changed", original: { content: before, mtime: opened.mtime } });
    expect(await ok(d.get("/api/code/file", { path: "sample_code/api/audit.py" }))).toMatchObject({ content: "x = 1\n", planned: "added", original: null });
    const mail = fs.readFileSync(path.join(s.dir, "sample_code/api/email_sender.py"), "utf-8");
    expect(await ok(d.get("/api/code/file", { path: "sample_code/api/email_sender.py" }))).toMatchObject({ content: mail, planned: "deleted", original: { content: mail } });
    // The code folder is untouched until the draft is applied; then the planned edit is the file.
    expect(fs.readFileSync(disk, "utf-8")).toBe(before);
    await ok(s.base.post(`/api/drafts/${id}/apply`, { code: true }));
    expect(fs.readFileSync(disk, "utf-8")).toBe("# v2\n");
    expect(fs.readFileSync(path.join(s.dir, "sample_code/api/audit.py"), "utf-8")).toBe("x = 1\n");
    expect(fs.existsSync(path.join(s.dir, "sample_code/api/email_sender.py"))).toBe(false);
    expect(await ok(s.base.get("/api/code/file", { path: rel }))).toMatchObject({ content: "# v2\n", readOnly: true });
  });
});
