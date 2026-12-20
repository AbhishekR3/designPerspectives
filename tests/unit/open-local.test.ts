/** Opening a file on this computer in its default app (Wave 16b, SEC-03): POST /api/open-local with a stand-in opener (the exact program and arguments, one start per click), every refusal (no header, another address, a proxy, no opener, a hub, a path not referenced here, a folder, an .app bundle, a missing file, a link to a type dp never opens, a program or script in disguise, a Linux execute bit, the macOS check), the added types, can.openLocal, and the loopback, command, start and macOS checks underneath. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isLoopback } from "../../src/core/hosts.js";
import {
  A_FOLDER,
  AN_APP,
  extOf,
  holdsProgram,
  localTarget,
  NEVER_OPEN,
  neverReason,
  NO_FILE,
  ODD_PATH,
  OPEN_BUILT_IN,
  PICK_TEXT,
  PROGRAM_INSIDE,
  RUNNABLE,
  SCRIPT_INSIDE,
  SOURCE_TEXT,
} from "../../src/core/openTypes.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import { NOT_REFERENCED } from "../../src/server/routes/attachments.js";
import {
  type ChildLike,
  finderInfoMarks,
  MAC_ALIAS,
  MAC_CANNOT_CHECK,
  MAC_OWN_APP,
  macInspect,
  NEEDS_HEADER,
  NOT_FROM_HERE,
  NOT_HERE,
  openCommand,
  type Opener,
  startOpener,
  systemOpener,
} from "../../src/server/openLocal.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { MSI_CLSID, oleWithRoot, peProgram, put, stubOpener, zipStartingWith, type StubOpener } from "./openerFixture.js";

const OPTIONS = { shell: false, detached: true, stdio: "ignore" };
const real = (p: string) => fs.realpathSync.native(p);

/** A demo project served with a stand-in opener; `c` asks from this computer with the header, `base` from nowhere. */
function setup(o: { opener?: StubOpener | null; readOnly?: boolean } = {}) {
  const dir = demoDir();
  const files = tmpDir();
  const opener = o.opener === undefined ? stubOpener("darwin") : o.opener;
  const base = client(dir, { opener, ...(o.readOnly ? { readOnly: true } : {}) });
  const c = base.from("127.0.0.1").header("X-DP-Open", "1");
  const attach = async (p: string, to = "payments-service") => ok(base.post(`/api/elements/${to}/attachments`, { add: [{ local: p }] }));
  const open = (p: string, who: Client = c) => who.post("/api/open-local", { path: p });
  return { dir, files, opener, base, c, attach, open };
}

const refused = async (r: Promise<{ status: number; json(): any; text: string }>, status: number, detail: string | RegExp) => {
  const res = await r;
  expect(res.status, res.text).toBe(status);
  if (typeof detail === "string") expect(res.json().detail).toBe(detail);
  else expect(res.json().detail).toMatch(detail);
};

describe("POST /api/open-local", () => {
  it("opens a file a local attachment names: one start of /usr/bin/open with the real path as its one argument, no shell, detached, let go", async () => {
    const s = setup();
    const file = put(s.files, "plan.pdf", "%PDF-1.4\n");
    await s.attach(file);
    expect(await ok(s.open(file))).toEqual({ ok: true });
    expect(s.opener!.calls).toEqual([{ command: "/usr/bin/open", args: [real(file)], options: OPTIONS }]);
    expect((s.opener as StubOpener).unrefs).toBe(1);
    // One click, one start.
    await ok(s.open(file));
    expect(s.opener!.calls).toHaveLength(2);
  });

  it("on Linux starts xdg-open with the real path; from ::1 and an IPv4-mapped loopback address too", async () => {
    const s = setup({ opener: stubOpener("linux") });
    const file = put(s.files, "notes.txt", "plain notes\n", 0o644);
    await s.attach(file);
    for (const from of ["::1", "::ffff:127.0.0.1", "127.0.0.2"]) await ok(s.open(file, s.base.from(from).header("X-DP-Open", "1")));
    expect(s.opener!.calls.map((x) => [x.command, x.args])).toEqual(Array(3).fill(["xdg-open", [real(file)]]));
  });

  it("is refused before the path is looked at: no header, another address, a proxy, a request made in process, no opener, a hub", async () => {
    const s = setup();
    const file = put(s.files, "plan.pdf", "%PDF-1.4\n");
    await s.attach(file);
    await refused(s.open(file, s.base.from("127.0.0.1")), 403, NEEDS_HEADER);
    await refused(s.open(file, s.base.from("127.0.0.1").header("X-DP-Open", "yes")), 403, NEEDS_HEADER);
    for (const from of ["10.0.0.5", "::ffff:10.0.0.5", "192.168.1.20", "fe80::1"]) await refused(s.open(file, s.base.from(from).header("X-DP-Open", "1")), 403, NOT_FROM_HERE);
    await refused(s.open(file, s.base.header("X-DP-Open", "1")), 403, NOT_FROM_HERE);
    for (const proxy of ["X-Forwarded-For", "Forwarded", "X-Real-IP", "Via"]) await refused(s.open(file, s.c.header(proxy, "203.0.113.9")), 403, NOT_FROM_HERE);
    expect(s.opener!.calls).toEqual([]);

    // dp serve passes no opener (another platform, a non-loopback address, --allow-host): Copy path only.
    const none = setup({ opener: null });
    await none.attach(file);
    await refused(none.open(file), 403, NOT_HERE);

    // A hub never opens, even when it is handed an opener.
    const hubDir = tmpDir();
    initHub(hubDir);
    const opener = stubOpener();
    const { app } = createHubApp(hubDir, { opener });
    const hc = new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }).from("127.0.0.1").header("X-DP-Open", "1");
    await ok(hc.get("/api/state"));
    await refused(hc.post("/api/open-local", { path: file }), 403, NOT_HERE);
    expect((await ok(hc.get("/api/state"))).can.openLocal).toBe(false);
    expect(opener.calls).toEqual([]);
  });

  it("opens only a path the version shown refers to: objects, views, decisions, their local: links, comments and replies", async () => {
    const s = setup();
    const pdf = (n: string) => put(s.files, `${n}.pdf`, "%PDF-1.4\n");
    await refused(s.open(pdf("nowhere")), 422, NOT_REFERENCED);
    // A relationship, a diagram, a decision's attachment and link, a comment and a reply.
    const rel = (await ok(s.base.get("/api/state"))).relationships[0].id as string;
    await ok(s.base.post(`/api/relationships/${rel}/attachments`, { add: [{ local: pdf("on-a-line") }] }));
    await ok(s.base.post("/api/diagrams/landscape/attachments", { add: [{ local: pdf("on-a-diagram") }] }));
    await ok(
      s.base.post("/api/decisions", { title: "Keep a plan", attachments: { add: [{ local: pdf("on-a-decision") }] }, links: [{ title: "Plan", kind: "local", target: pdf("linked"), note: "" }] }),
    );
    const thread = await ok(
      s.base.post("/api/comments", { kind: "comment", target: { type: "element", id: "payments-service" }, text: "See this", attachments: { add: [{ local: pdf("on-a-comment") }] } }),
    );
    await ok(s.base.post(`/api/comments/${thread.id}/replies`, { text: "And this", attachments: { add: [{ local: pdf("on-a-reply") }] } }));
    for (const n of ["on-a-line", "on-a-diagram", "on-a-decision", "linked", "on-a-comment", "on-a-reply"]) await ok(s.open(path.join(s.files, `${n}.pdf`)));
    // A path the stored text does not hold exactly is not referenced.
    await refused(s.open(`${s.files}//on-a-line.pdf`), 422, NOT_REFERENCED);

    // A path attached only in a draft opens only when the request shows that draft.
    const { id } = await ok(s.base.post("/api/drafts", { title: "D" }));
    const inDraft = pdf("in-a-draft");
    await ok(s.base.at(`draft:${id}`).post("/api/elements/payments-service/attachments", { add: [{ local: inDraft }] }));
    await refused(s.open(inDraft), 422, NOT_REFERENCED);
    await ok(s.open(inDraft, s.base.at(`draft:${id}`).from("127.0.0.1").header("X-DP-Open", "1")));
  });

  it("refuses a folder, an .app bundle, a missing file, a type dp never opens (also through a link) and a type not on the list, with the reason", async () => {
    const s = setup();
    const folder = path.join(s.files, "docs");
    fs.mkdirSync(folder);
    const app = path.join(s.files, "Viewer.app");
    fs.mkdirSync(path.join(app, "Contents"), { recursive: true });
    const script = put(s.files, "run.sh", "echo hi\n");
    const disguised = path.join(s.files, "report.pdf");
    fs.symlinkSync(script, disguised);
    const exe = put(s.files, "setup.exe", "x");
    const page = put(s.files, "page.html", "<p>hi</p>");
    const drawing = put(s.files, "flow.drawio", "<mxfile/>");
    const missing = path.join(s.files, "gone.pdf");
    for (const p of [folder, app, disguised, exe, page, drawing, missing]) await s.attach(p);
    await refused(s.open(folder), 422, A_FOLDER);
    await refused(s.open(app), 422, AN_APP);
    await refused(s.open(missing), 422, NO_FILE);
    await refused(s.open(disguised), 422, neverReason("sh")!);
    expect(neverReason("sh")).toBe("dp never opens .sh files: scripts are programs: the app that opens one may run it.");
    await refused(s.open(exe), 422, neverReason("exe")!);
    await refused(s.open(page), 422, /^dp never opens \.html files: web pages and markup can run script/);
    await refused(
      s.open(drawing),
      422,
      /^dp opens only these types of file here: pdf, doc, docx, .*\. It does not open \.drawio files; someone who manages this project can add a type on this computer\.$/,
    );
    expect(s.opener!.calls).toEqual([]);
  });

  it("refuses a file whose bytes are a program or a script, whatever its name; a document as it should be opens", async () => {
    const s = setup();
    const cases: [string, Buffer | string, string | null][] = [
      ["elf.pdf", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), PROGRAM_INSIDE],
      ["macho.png", Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7, 0, 0, 1]), PROGRAM_INSIDE],
      ["fat.jpg", Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2]), PROGRAM_INSIDE],
      ["pe.docx", peProgram(), PROGRAM_INSIDE],
      ["java.docx", zipStartingWith("META-INF/MANIFEST.MF"), PROGRAM_INSIDE],
      ["android.xlsx", zipStartingWith("AndroidManifest.xml"), PROGRAM_INSIDE],
      ["installer.doc", oleWithRoot(MSI_CLSID), PROGRAM_INSIDE],
      ["script.txt", "#!/bin/sh\necho hi\n", SCRIPT_INSIDE],
      ["bom-script.md", "\uFEFF#!/usr/bin/env node\n", SCRIPT_INSIDE],
      ["launcher.txt", "[Desktop Entry]\nExec=xterm\n", SCRIPT_INSIDE],
      ["real.docx", zipStartingWith("[Content_Types].xml"), null],
      ["real.doc", oleWithRoot(Buffer.alloc(16)), null],
      ["notes.md", "# Notes\nNothing to run.\n", null],
      ["mz-notes.txt", "MZ is a country code\n", null],
    ];
    for (const [name, bytes, why] of cases) {
      const file = put(s.files, name, bytes);
      await s.attach(file);
      if (why) await refused(s.open(file), 422, why);
      else await ok(s.open(file));
    }
    expect(s.opener!.calls.map((x) => path.basename(x.args[0]!))).toEqual(["real.docx", "real.doc", "notes.md", "mz-notes.txt"]);
  });

  it("on Linux refuses a file that can be run as a program and a real path with $ or `; on macOS the execute bit is no reason", async () => {
    const s = setup({ opener: stubOpener("linux") });
    const runnable = put(s.files, "notes.txt", "plain\n", 0o755);
    const dollar = put(s.files, "a$HOME.txt", "plain\n", 0o644);
    const tick = put(s.files, "a`b`.txt", "plain\n", 0o644);
    for (const p of [runnable, dollar, tick]) await s.attach(p);
    await refused(s.open(runnable), 422, RUNNABLE);
    await refused(s.open(dollar), 422, ODD_PATH);
    await refused(s.open(tick), 422, ODD_PATH);
    expect(s.opener!.calls).toEqual([]);

    const mac = setup();
    const onMac = put(mac.files, "notes.txt", "plain\n", 0o755);
    await mac.attach(onMac);
    await ok(mac.open(onMac));
  });

  it("on macOS refuses what the check of the file finds (an app of its own, an alias), and nothing starts", async () => {
    for (const why of [MAC_OWN_APP, MAC_ALIAS, MAC_CANNOT_CHECK]) {
      const seen: string[] = [];
      const inspect = async (r: string) => {
        seen.push(r);
        return why;
      };
      const s = setup({ opener: stubOpener("darwin", { inspect }) });
      const file = put(s.files, "plan.pdf", "%PDF-1.4\n");
      await s.attach(file);
      await refused(s.open(file), 422, why);
      expect(seen).toEqual([real(file)]);
      expect(s.opener!.calls).toEqual([]);
    }
  });

  it("an added type opens once someone who manages the project saved it here; one written into .dp/open-types.json by hand does not", async () => {
    const s = setup();
    const drawing = put(s.files, "flow.drawio", "<mxfile/>");
    await s.attach(drawing);
    fs.mkdirSync(path.join(s.dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(s.dir, ".dp", "open-types.json"), JSON.stringify({ added: ["drawio"] }, null, 2) + "\n");
    await refused(s.open(drawing), 422, /It does not open \.drawio files/);
    await ok(s.c.put("/api/attachments/open-types", { added: ["drawio"] }));
    await ok(s.open(drawing));
    expect(s.opener!.calls.map((x) => x.args)).toEqual([[real(drawing)]]);
  });

  it("works on a read-only server (it changes nothing), and says so in can.openLocal only where it would work", async () => {
    const s = setup();
    const file = put(s.files, "plan.pdf", "%PDF-1.4\n");
    await s.attach(file);
    const ro = client(s.dir, { opener: stubOpener(), readOnly: true });
    await ok(ro.from("127.0.0.1").header("X-DP-Open", "1").post("/api/open-local", { path: file }));
    expect((await ok(s.c.get("/api/state"))).can.openLocal).toBe(true);
    expect((await ok(ro.from("::1").get("/api/state"))).can.openLocal).toBe(true);
    expect((await ok(s.base.from("10.0.0.5").get("/api/state"))).can.openLocal).toBe(false);
    expect((await ok(s.base.get("/api/state"))).can.openLocal).toBe(false);
    expect((await ok(client(s.dir).from("127.0.0.1").get("/api/state"))).can.openLocal).toBe(false);
  });

  it("takes {path} only, and reports a start that failed", async () => {
    const s = setup({ opener: stubOpener("darwin", { fail: "ENOENT" }) });
    const file = put(s.files, "plan.pdf", "%PDF-1.4\n");
    await s.attach(file);
    await refused(s.c.post("/api/open-local", { path: file, app: "/bin/sh" }), 422, '"app" is not part of an open request: send "path" only.');
    await refused(s.c.post("/api/open-local", {}), 422, /"path" is required/);
    await refused(s.open(file), 422, "dp could not start open to open the file (ENOENT).");
  });
});

describe("the checks underneath", () => {
  it("isLoopback: 127.0.0.0/8, ::1 and localhost, also IPv4-mapped and in brackets; nothing else", () => {
    for (const h of [
      "localhost",
      "LOCALHOST",
      "localhost.",
      "127.0.0.1",
      "127.255.255.254",
      "::1",
      "[::1]",
      "0:0:0:0:0:0:0:1",
      "::ffff:127.0.0.1",
      "[::ffff:7f00:1]",
      "::ffff:7f00:1",
      "[0:0:0:0:0:ffff:7f00:1]",
    ])
      expect(isLoopback(h), h).toBe(true);
    for (const h of [
      "10.0.0.1",
      "127.0.0.256",
      "localhost.example.com",
      "example.com",
      "[::2]",
      "0.0.0.0",
      "::ffff:10.0.0.1",
      "[::ffff:a00:1]",
      "::127.0.0.1",
      "[::ffff:8000:1]",
      "[::ffff:7f00:1]x",
      "::",
      "",
    ])
      expect(isLoopback(h), h).toBe(false);
  });

  it("the open command: /usr/bin/open (with -t for the text editor) on macOS, xdg-open on Linux, an absolute path only", () => {
    expect(openCommand("darwin", "/a/b.pdf")).toEqual(["/usr/bin/open", ["/a/b.pdf"]]);
    expect(openCommand("darwin", "/a/b.ts", true)).toEqual(["/usr/bin/open", ["-t", "/a/b.ts"]]);
    expect(openCommand("linux", "/a/b.ts", true)).toEqual(["xdg-open", ["/a/b.ts"]]);
    expect(() => openCommand("darwin", "-a/Calculator")).toThrow(ModelError);
    expect(systemOpener("darwin")?.platform).toBe("darwin");
    expect(systemOpener("linux")?.platform).toBe("linux");
    expect(systemOpener("win32")).toBeNull();
    expect(systemOpener("freebsd")).toBeNull();
  });

  it("a start that throws is reported; an error after the start is caught", async () => {
    const throwing: Opener = {
      platform: "darwin",
      inspect: async () => null,
      spawn: () => {
        throw Object.assign(new Error("no"), { code: "EACCES" });
      },
    };
    await expect(startOpener(throwing, "/a/b.pdf")).rejects.toThrow("dp could not start open to open the file (EACCES).");
    let late: ((e: Error) => void) | null = null;
    const child: ChildLike = {
      once: (_e, l) => {
        queueMicrotask(l);
        return child;
      },
      on: (_e, l) => {
        late = l;
        return child;
      },
      unref: () => undefined,
    };
    await startOpener({ platform: "linux", inspect: async () => null, spawn: () => child }, "/a/b.pdf");
    expect(late).not.toBeNull();
    expect(() => late!(new Error("after the start"))).not.toThrow();
  });

  it("macInspect: an Open with or a resource fork of its own, a Finder alias or an application type are refused; an attribute that cannot be read refuses", async () => {
    const exec = (names: string, info?: string) => async (_f: string, args: string[]) => {
      if (args[0] !== "-px") return names;
      if (info === undefined) throw new Error("No such xattr");
      return info;
    };
    expect(await macInspect("/a.pdf", exec("com.apple.provenance\ncom.apple.quarantine\n"))).toBeNull();
    expect(await macInspect("/a.pdf", exec("com.apple.LaunchServices.OpenWith\n"))).toBe(MAC_OWN_APP);
    expect(await macInspect("/a.pdf", exec("com.apple.ResourceFork\n"))).toBe(MAC_OWN_APP);
    const alias = "61 6C 69 73 4D 41 43 53 80 00 00 00 00 00 00 00\n00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00\n";
    expect(await macInspect("/a.pdf", exec("com.apple.FinderInfo\n", alias))).toBe(MAC_ALIAS);
    const appType = "41 50 50 4C 3F 3F 3F 3F 00 00 00 00 00 00 00 00\n00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00\n";
    expect(await macInspect("/a.pdf", exec("com.apple.FinderInfo\n", appType))).toBe(MAC_ALIAS);
    const pdfType = "50 44 46 20 70 72 76 77 00 00 00 00 00 00 00 00\n00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00\n";
    expect(await macInspect("/a.pdf", exec("com.apple.FinderInfo\n", pdfType))).toBeNull();
    expect(await macInspect("/a.pdf", exec("com.apple.FinderInfo\n"))).toBe(MAC_CANNOT_CHECK);
    expect(await macInspect("/a.pdf", exec("com.apple.FinderInfo\n", "zz"))).toBe(MAC_CANNOT_CHECK);
    expect(await macInspect("/a.pdf", async () => Promise.reject(new Error("no xattr")))).toBe(MAC_CANNOT_CHECK);
    expect(finderInfoMarks(Buffer.alloc(4))).toBe(false);
  });

  it.skipIf(process.platform !== "darwin")("macInspect on this Mac reads the file's real attributes with /usr/bin/xattr", async () => {
    const dir = tmpDir();
    const plain = put(dir, "plain.pdf", "%PDF-1.4\n");
    expect(await macInspect(real(plain))).toBeNull();
    const own = put(dir, "own.pdf", "%PDF-1.4\n");
    const { execFileSync } = await import("node:child_process");
    execFileSync("/usr/bin/xattr", ["-w", "com.apple.LaunchServices.OpenWith", "x", own]);
    expect(await macInspect(real(own))).toBe(MAC_OWN_APP);
    const alias = put(dir, "alias.pdf", "bookmark");
    execFileSync("/usr/bin/xattr", ["-wx", "com.apple.FinderInfo", "616C69734D4143538000".padEnd(64, "0"), alias]);
    expect(await macInspect(real(alias))).toBe(MAC_ALIAS);
    expect(await systemOpener("darwin")!.inspect(real(alias))).toBe(MAC_ALIAS);
    expect(await macInspect(path.join(dir, "missing.pdf"))).toBe(MAC_CANNOT_CHECK);
  });

  it("the lists: the never list shares nothing with what opens, the editor's list or BMO's; every never type has its reason", () => {
    for (const ext of [...OPEN_BUILT_IN, ...SOURCE_TEXT, ...PICK_TEXT]) expect(NEVER_OPEN, ext).not.toContain(ext);
    for (const ext of ["app", "exe", "command", "sh", "py", "js", "html", "svg", "xml", "docm", "xlsm", "zip", "dmg", "pkg", "jar", "lnk", "webloc", "desktop", "terminal", "workflow", "scpt", "pem"])
      expect(neverReason(ext), ext).toMatch(new RegExp(`^dp never opens \\.${ext} files: .+\\.$`));
    expect(neverReason("pdf")).toBeNull();
    expect(neverReason("SH")).toBe(neverReason("sh"));
    expect([...NEVER_OPEN]).toEqual([...NEVER_OPEN].sort());
  });

  it("extOf takes the part after the last dot of the last name, in lower case; ~/ is the home folder", () => {
    expect(extOf("/a/b/Report.PDF")).toBe("pdf");
    expect(extOf("/a/archive.tar.gz")).toBe("gz");
    expect(extOf("/a/report.pdf.app")).toBe("app");
    expect(extOf("/a/Makefile")).toBe("");
    expect(extOf("/a/.env")).toBe("");
    expect(extOf("/a/trailing.")).toBe("");
    expect(extOf("/a.b/c")).toBe("");
    expect(localTarget("~/docs/plan.pdf", "/home/ana")).toBe("/home/ana/docs/plan.pdf");
    expect(localTarget("/x/../y/plan.pdf")).toBe("/y/plan.pdf");
    expect(() => localTarget("docs/plan.pdf")).toThrow(ModelError);
    expect(() => localTarget("~/plan.pdf", "")).toThrow(/home folder/);
  });

  it("holdsProgram reads a PE header where the DOS header points, and an OLE root past the first 4 KB", () => {
    const at = (b: Buffer) => (p: number, n: number) => b.subarray(p, p + n);
    const pe = peProgram();
    expect(holdsProgram(pe, at(pe))).toBe(true);
    const mzOnly = Buffer.from("MZ" + " ".repeat(200));
    expect(holdsProgram(mzOnly, at(mzOnly))).toBe(false);
    const big = Buffer.alloc(4096 * 3);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(big, 0);
    big.writeUInt16LE(12, 0x1e); // 4096-byte sectors: the root entry is past the first 4 KB
    big.writeUInt32LE(0, 0x30);
    MSI_CLSID.copy(big, 4096 + 0x50);
    expect(holdsProgram(big.subarray(0, 4096), at(big))).toBe(true);
  });
});
