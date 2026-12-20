/** Wave 16a attachment store: one copy per hash, paths that never leave the folder, the 10 MB file cap and the project cap with its 80% warning, stale part files, no part file left by a refusal, links never followed, a file changed on disk refused on read, and the day of grace before a file nothing refers to counts as unused. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AttachmentError, AttachmentStore, attachmentsPath, MAX_FILE_BYTES, MAX_PROJECT_BYTES, STALE_PART_MS, UNUSED_GRACE_MS, nearCap } from "../../src/core/attachments.js";
import { checkProject } from "../../src/core/cliReports.js";
import { Project } from "../../src/core/project.js";
import { ageStoredFiles } from "./attachmentFiles.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const sha = (b: Uint8Array) => crypto.createHash("sha256").update(b).digest("hex");
/** A text file of exactly `n` bytes. */
const text = (n: number) => Buffer.alloc(n, 0x61);
const parts = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".part")) : []);

describe("storing", () => {
  it("stores the same bytes once, whatever the name, and reports `existed`", async () => {
    const dir = demoDir();
    const c = client(dir);
    const a = await ok(c.upload(PNG, "one.png"));
    const b = await ok(c.upload(PNG, "other name.png"));
    expect(a.existed).toBe(false);
    expect(b).toMatchObject({ hash: a.hash, existed: true, name: "other name.png" });
    expect(fs.readdirSync(attachmentsPath(dir))).toEqual([`${a.hash}.png`]);
    expect(a.hash).toBe(sha(PNG));
  });

  it("a hash path never escapes the folder: a bad hash, `../`, upper case and a short hash are 404", async () => {
    const dir = demoDir();
    const c = client(dir);
    const up = await ok(c.upload(PNG, "a.png"));
    for (const bad of ["../workspace.json", "..%2Fworkspace.json", up.hash.toUpperCase(), up.hash.slice(1), `${up.hash}.png`, "%2e%2e", "zz".repeat(32), `${up.hash}%00`]) {
      const r = await c.get(`/api/attachments/${bad}`);
      expect(r.status, bad).toBe(404);
    }
    expect((await c.delete("/api/attachments/..%2Fworkspace.json")).status).toBe(404);
    expect((await c.get(`/api/attachments/${up.hash}`)).status).toBe(200);
    const store = new AttachmentStore(attachmentsPath(dir));
    expect(store.has("../workspace")).toBe(false);
    expect(store.info(up.hash.toUpperCase())).toBeNull();
    expect(store.path("../x")).toBeNull();
    expect(store.path(up.hash)).toBe(path.join(attachmentsPath(dir), `${up.hash}.png`));
  });

  it("a name in the folder that dp does not give is not an attachment: never listed, counted or served", async () => {
    const dir = demoDir();
    const folder = attachmentsPath(dir);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "notes.txt"), "by hand");
    fs.writeFileSync(path.join(folder, `${"A".repeat(64)}.png`), PNG);
    fs.writeFileSync(path.join(folder, `${sha(PNG)}.exe`), PNG);
    const store = new AttachmentStore(folder);
    expect(store.list()).toEqual([]);
    expect(store.totalBytes()).toBe(0);
  });
});

describe("the per-file cap", () => {
  it("exactly 10 MB is accepted, and 10 MB + 1 byte is refused, with a Content-Length and without", async () => {
    const dir = demoDir();
    const c = client(dir);
    const exact = await c.upload(text(MAX_FILE_BYTES), "big.txt");
    expect(exact.status, exact.text).toBe(200);
    expect(exact.json().size).toBe(MAX_FILE_BYTES);

    const over = text(MAX_FILE_BYTES + 1);
    // No Content-Length (as a chunked body): the store cuts the stream off at 10 MB + 1 byte.
    const noLength = await c.upload(over, "over.txt");
    expect(noLength.status).toBe(413);
    expect(noLength.json().detail).toBe("The file is larger than 10 MB.");
    // With one: refused before a byte is read.
    const withLength = await c.upload(over, "over2.txt", { "Content-Length": String(over.length) });
    expect(withLength.status).toBe(413);
    // A Content-Length that lies low does not let more than 10 MB through.
    const lies = await c.upload(over, "over3.txt", { "Content-Length": "100" });
    expect(lies.status).toBeGreaterThanOrEqual(400);
    expect(fs.readdirSync(attachmentsPath(dir))).toHaveLength(1);
    expect(parts(attachmentsPath(dir))).toEqual([]);
  });

  it("an oversized upload through the store leaves no part file, and an empty or refused one neither", async () => {
    const dir = path.join(tmpDir(), "attachments");
    const store = new AttachmentStore(dir);
    await expect(store.put(text(MAX_FILE_BYTES + 1), "x.txt")).rejects.toMatchObject({ status: 413 });
    await expect(store.put(new Uint8Array(0), "x.txt")).rejects.toBeInstanceOf(AttachmentError);
    await expect(store.put(PNG, "x.pdf")).rejects.toBeInstanceOf(AttachmentError);
    expect(parts(dir)).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("a body that stops part way leaves no file and no part file", async () => {
    const dir = path.join(tmpDir(), "attachments");
    const store = new AttachmentStore(dir);
    const body = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(PNG.subarray(0, 20));
      },
      pull() {
        throw new Error("connection reset");
      },
    });
    await expect(store.put(body, "half.png")).rejects.toThrow(/stopped before the whole file arrived/);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe("the project cap", () => {
  /** A sparse file the store counts as `size` bytes (its name is a hash and an extension, as dp gives). */
  const sparse = (dir: string, size: number, seed = "filler") => {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${sha(Buffer.from(seed))}.pdf`);
    fs.writeFileSync(file, "");
    fs.truncateSync(file, size);
    return file;
  };

  it("an upload that would pass 500 MB is refused with 413 and leaves nothing; one that fits is accepted", async () => {
    const dir = demoDir();
    sparse(attachmentsPath(dir), MAX_PROJECT_BYTES - PNG.length + 1);
    const c = client(dir);
    const r = await c.upload(PNG, "a.png");
    expect(r.status).toBe(413);
    expect(r.json().detail).toMatch(/would pass 500 MB/);
    expect(parts(attachmentsPath(dir))).toEqual([]);
    expect(fs.readdirSync(attachmentsPath(dir))).toHaveLength(1);
    // One byte less in the folder and the file fits exactly.
    fs.truncateSync(path.join(attachmentsPath(dir), fs.readdirSync(attachmentsPath(dir))[0]!), MAX_PROJECT_BYTES - PNG.length);
    const exact = await c.upload(PNG, "c.png");
    expect(exact.status, exact.text).toBe(200);
    expect(exact.json()).toMatchObject({ projectBytes: MAX_PROJECT_BYTES, nearCap: true });
  });

  it("says `nearCap` from 80% on, in the upload answer and in the usage", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect(nearCap(0.8 * MAX_PROJECT_BYTES - 1)).toBe(false);
    expect(nearCap(0.8 * MAX_PROJECT_BYTES)).toBe(true);
    sparse(attachmentsPath(dir), 0.8 * MAX_PROJECT_BYTES - 1000);
    expect((await ok(c.get("/api/attachments"))).nearCap).toBe(false);
    const up = await ok(c.upload(text(2000), "a.txt"));
    expect(up.nearCap).toBe(true);
    const usage = await ok(c.get("/api/attachments"));
    expect(usage).toMatchObject({ nearCap: true, capBytes: MAX_PROJECT_BYTES });
  });
});

describe("part files", () => {
  it("a part file is removed only once it is older than STALE_PART_MS", () => {
    const dir = path.join(tmpDir(), "attachments");
    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(dir, "tmp-0123456789abcdef.part");
    const young = path.join(dir, "tmp-fedcba9876543210.part");
    const other = path.join(dir, "tmp-notapart.part");
    for (const f of [old, young, other]) fs.writeFileSync(f, "x");
    const now = Date.now();
    fs.utimesSync(old, new Date(now - STALE_PART_MS - 5000), new Date(now - STALE_PART_MS - 5000));
    fs.utimesSync(young, new Date(now - STALE_PART_MS + 60_000), new Date(now - STALE_PART_MS + 60_000));
    fs.utimesSync(other, new Date(now - 10 * STALE_PART_MS), new Date(now - 10 * STALE_PART_MS));
    new AttachmentStore(dir, { now: () => now });
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(young)).toBe(true);
    expect(fs.existsSync(other)).toBe(true); // not a name dp gives: not dp's to delete
  });

  it("a read-only store removes nothing", () => {
    const dir = path.join(tmpDir(), "attachments");
    fs.mkdirSync(dir, { recursive: true });
    const old = path.join(dir, "tmp-0123456789abcdef.part");
    fs.writeFileSync(old, "x");
    fs.utimesSync(old, new Date(0), new Date(0));
    new AttachmentStore(dir, { readOnly: true });
    expect(fs.existsSync(old)).toBe(true);
  });
});

describe("the day of grace of a file just uploaded", () => {
  // A file is uploaded first and referred to when what it goes in is saved (a comment posted, a note saved, a decision on
  // Save): until then nothing refers to it, and it must not count as unused.
  const T0 = Date.parse("2026-12-01T10:00:00Z");
  const unusedOf = async (c: ReturnType<typeof client>) => (await ok(c.get("/api/attachments"))).unused as string[];
  const removeUnused = async (c: ReturnType<typeof client>) => (await ok(c.post("/api/attachments/remove-unused"))).removed as string[];

  it("a file younger than a day is not unused and remove-unused keeps it; older and referred to by nothing, it is removed", async () => {
    let now = T0;
    const dir = demoDir();
    const c = client(dir, { now: () => now });
    const up = await ok(c.upload(PNG, "pending.png"));
    const file = path.join(attachmentsPath(dir), `${up.hash}.png`);
    expect(await unusedOf(c)).toEqual([]);
    expect(await removeUnused(c)).toEqual([]);
    expect(fs.statSync(file).mtimeMs).toBeCloseTo(T0, -1); // its time is the store's clock
    now = T0 + UNUSED_GRACE_MS - 1000;
    expect(await unusedOf(c)).toEqual([]);
    expect(await removeUnused(c)).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
    now = T0 + UNUSED_GRACE_MS + 1000;
    expect(await unusedOf(c)).toEqual([up.hash]);
    expect(await removeUnused(c)).toEqual([up.hash]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("an upload of bytes already stored starts the day again", async () => {
    let now = T0;
    const dir = demoDir();
    const c = client(dir, { now: () => now });
    const up = await ok(c.upload(PNG, "a.png"));
    now = T0 + UNUSED_GRACE_MS + 1000;
    expect(await unusedOf(c)).toEqual([up.hash]);
    expect(await ok(c.upload(PNG, "b.png"))).toMatchObject({ hash: up.hash, existed: true });
    expect(fs.statSync(path.join(attachmentsPath(dir), `${up.hash}.png`)).mtimeMs).toBeCloseTo(now, -1);
    expect(await unusedOf(c)).toEqual([]);
    expect(await removeUnused(c)).toEqual([]);
    now += UNUSED_GRACE_MS + 1000;
    expect(await removeUnused(c)).toEqual([up.hash]);
  });

  it("the store counts the same way, and a file something refers to is never unused, however old", async () => {
    let now = T0;
    const store = new AttachmentStore(path.join(tmpDir(), "attachments"), { now: () => now });
    const kept = await store.put(PNG, "kept.png");
    const loose = await store.put(Buffer.from("loose notes"), "loose.txt");
    expect(store.inGrace(kept.hash)).toBe(true);
    expect(store.unused(new Set([kept.hash]))).toEqual([]);
    now += UNUSED_GRACE_MS;
    expect(store.inGrace(loose.hash)).toBe(false);
    expect(store.unused(new Set([kept.hash]))).toEqual([loose.hash]);
    expect(store.removeExcept(new Set([kept.hash]))).toEqual([loose.hash]);
    expect(store.list().map((i) => i.hash)).toEqual([kept.hash]);
  });

  it("a person may still delete the one file they pick, however new, unless something refers to it", async () => {
    const dir = demoDir();
    const c = client(dir);
    const young = await ok(c.upload(PNG, "young.png"));
    const used = await ok(c.upload(Buffer.from("used notes"), "used.txt"));
    await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: used.hash, name: "used.txt" }] }));
    expect((await c.delete(`/api/attachments/${used.hash}`)).status).toBe(422);
    expect(await ok(c.delete(`/api/attachments/${young.hash}`))).toEqual({ ok: true });
    expect(fs.existsSync(path.join(attachmentsPath(dir), `${young.hash}.png`))).toBe(false);
  });

  it("dp check does not call a file uploaded in the last day unused", async () => {
    const dir = demoDir();
    const c = client(dir);
    const up = await ok(c.upload(PNG, "pending.png"));
    const unusedWarning = () => checkProject(new Project(dir)).warnings.find((w) => w.includes("not used by anything"));
    expect(unusedWarning()).toBeUndefined();
    ageStoredFiles(dir);
    expect(unusedWarning()).toContain(up.hash);
  });
});

describe("links and changed files", () => {
  it("a link in place of the folder is never followed: nothing is written through it", async () => {
    const dir = demoDir();
    const elsewhere = tmpDir();
    fs.symlinkSync(elsewhere, attachmentsPath(dir));
    const c = client(dir);
    const r = await c.upload(PNG, "a.png");
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/not a folder/);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    // Even a file already behind the link is not listed or served.
    fs.writeFileSync(path.join(elsewhere, `${sha(PNG)}.png`), PNG);
    expect((await c.get(`/api/attachments/${sha(PNG)}`)).status).toBe(404);
    expect((await ok(c.get("/api/attachments"))).files).toEqual([]);
  });

  it("a link in place of a stored file is never followed: not served, not counted", async () => {
    const dir = demoDir();
    const folder = attachmentsPath(dir);
    fs.mkdirSync(folder, { recursive: true });
    const secret = path.join(tmpDir(), "secret.png");
    fs.writeFileSync(secret, PNG);
    fs.symlinkSync(secret, path.join(folder, `${sha(PNG)}.png`));
    const c = client(dir);
    expect((await c.get(`/api/attachments/${sha(PNG)}`)).status).toBe(404);
    expect((await ok(c.get("/api/attachments"))).totalBytes).toBe(0);
    expect((await c.delete(`/api/attachments/${sha(PNG)}`)).status).toBe(404);
    expect(fs.existsSync(secret)).toBe(true);
  });

  it("a file changed on disk is refused on read, and an upload of the right bytes replaces it", async () => {
    const dir = demoDir();
    const c = client(dir);
    const up = await ok(c.upload(PNG, "a.png"));
    const file = path.join(attachmentsPath(dir), `${up.hash}.png`);
    fs.writeFileSync(file, Buffer.concat([PNG, Buffer.from("tampered")]));
    const r = await c.get(`/api/attachments/${up.hash}`);
    expect(r.status).toBe(422);
    expect(r.json().detail).toMatch(/changed outside dp/);
    // Not a PNG any more: also refused, never served as one.
    fs.writeFileSync(file, "<html><script>alert(1)</script></html>");
    expect((await c.get(`/api/attachments/${up.hash}`)).status).toBe(422);
    const again = await ok(c.upload(PNG, "a.png"));
    expect(again.existed).toBe(false);
    expect((await c.get(`/api/attachments/${up.hash}`)).status).toBe(200);
  });

  it("a read-only store never writes", async () => {
    const store = new AttachmentStore(path.join(tmpDir(), "attachments"), { readOnly: true });
    await expect(store.put(PNG, "a.png")).rejects.toThrow(/read-only/);
    expect(() => store.remove(sha(PNG))).toThrow(/read-only/);
  });
});
