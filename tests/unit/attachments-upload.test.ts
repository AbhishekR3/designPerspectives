/** Wave 16a upload and download: the cross-site rule (headers, content types, origin, host, preflight), a body that stops part way, what each file type must be, the rate limit, a read-only server, a hub that forwards the bytes, and the headers of every kind of download. */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { attachmentsPath, UPLOADS_PER_MINUTE } from "../../src/core/attachments.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir } from "./helpers.js";
import { docx, JPEG, PDF, PNG, xlsx, zip } from "./attachmentFiles.js";

const folder = (dir: string) => (fs.existsSync(attachmentsPath(dir)) ? fs.readdirSync(attachmentsPath(dir)) : []);
const SANDBOX = "sandbox; default-src 'none'";

describe("the cross-site rule of the upload", () => {
  const refused: [string, Record<string, string | null>, number][] = [
    ["no X-DP-Upload", { "X-DP-Upload": null }, 403],
    ["X-DP-Upload with another value", { "X-DP-Upload": "yes" }, 403],
    ["multipart/form-data", { "Content-Type": "multipart/form-data; boundary=x" }, 415],
    ["text/plain", { "Content-Type": "text/plain" }, 415],
    ["application/json", { "Content-Type": "application/json" }, 415],
    ["no content type", { "Content-Type": null }, 415],
    ["a cross-origin Origin", { Origin: "http://evil.example" }, 403],
    ["Origin null", { Origin: "null" }, 403],
    ["Sec-Fetch-Site: cross-site", { "Sec-Fetch-Site": "cross-site" }, 403],
    ["a Host that is not this machine", { Host: "evil.example" }, 403],
    ["a Content-Length that is not a number", { "Content-Length": "abc" }, 400],
    ["a Content-Length over 10 MB", { "Content-Length": String(10 * 1024 * 1024 + 1) }, 413],
  ];
  for (const [why, headers, status] of refused) {
    it(`refuses ${why}, and writes nothing`, async () => {
      const dir = demoDir();
      const r = await client(dir).upload(PNG, "a.png", headers);
      expect(r.status, r.text).toBe(status);
      expect(folder(dir)).toEqual([]);
    });
  }

  it("accepts the same request from this origin and with Sec-Fetch-Site: same-origin", async () => {
    const dir = demoDir();
    const r = await client(dir).upload(PNG, "a.png", { Origin: "http://localhost", "Sec-Fetch-Site": "same-origin", Host: "localhost" });
    expect(r.status, r.text).toBe(200);
  });

  it("a multipart form is not read at all, even with the header", async () => {
    const dir = demoDir();
    const r = await client(dir).upload(Buffer.from('--x\r\nContent-Disposition: form-data; name="f"; filename="a.png"\r\n\r\n' + PNG.toString("latin1") + "\r\n--x--"), "a.png", {
      "Content-Type": "multipart/form-data; boundary=x",
    });
    expect(r.status).toBe(415);
    expect(folder(dir)).toEqual([]);
  });

  it("an OPTIONS preflight gets no Access-Control-Allow-* header", async () => {
    const c = client(demoDir());
    const r = await c.app.request("/api/attachments", {
      method: "OPTIONS",
      headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-dp-upload,x-dp-name,content-type" },
    });
    expect([...r.headers.keys()].filter((k) => k.startsWith("access-control-"))).toEqual([]);
    expect(r.status).not.toBe(200);
  });

  it("a name that is missing, not URL-encoded properly, a path or too long is refused before the body is read", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect((await c.upload(PNG, "a.png", { "X-DP-Name": null })).status).toBe(422);
    expect((await c.upload(PNG, "a.png", { "X-DP-Name": "%E0%A4%A" })).status).toBe(422);
    expect((await c.upload(PNG, "../a.png")).status).toBe(422);
    expect((await c.upload(PNG, "dir\\a.png")).status).toBe(422);
    expect((await c.upload(PNG, "a‮txt.png")).status).toBe(422);
    expect((await c.upload(PNG, "x".repeat(300) + ".png")).status).toBe(422);
    expect(folder(dir)).toEqual([]);
  });

  it("a body that stops part way leaves no file and no part file", async () => {
    const dir = demoDir();
    const c = client(dir);
    const body = new ReadableStream<Uint8Array>({
      start(ctl) {
        ctl.enqueue(PNG.subarray(0, 30));
      },
      pull() {
        throw new Error("reset");
      },
    });
    const h = { "content-type": "application/octet-stream", "x-dp-upload": "1", "x-dp-name": "half.png" };
    let status: number;
    try {
      const r = await c.app.request("/api/attachments", { method: "POST", headers: h, body, duplex: "half" } as RequestInit);
      status = r.status;
    } catch {
      status = -1; // the failed body reached the caller
    }
    expect(status).not.toBe(200);
    expect(folder(dir).filter((f) => f.endsWith(".png") || f.endsWith(".part"))).toEqual([]);
  });
});

describe("what each file must be", () => {
  const cases: [string, Buffer | string, string, string | RegExp][] = [
    ["a PNG named .pdf", PNG, "photo.pdf", /contents are an? .*PNG|but its name ends in \.pdf/i],
    ["a JPEG named .png", JPEG, "photo.png", /name ends in \.png/],
    ["a PDF named .png", PDF, "doc.png", /name ends in \.png/],
    ["an SVG named .svg", '<svg xmlns="http://www.w3.org/2000/svg"/>', "a.svg", /SVG files cannot be attached/],
    ["an SVG in a .txt", '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', "a.txt", /SVG files cannot be attached/],
    ["an SVG with an XML header in a .md", '<?xml version="1.0"?><svg/>', "a.md", /SVG files cannot be attached/],
    ["an SVG after white space in a .txt", '\n\t <svg onload="1"/>', "a.txt", /SVG files cannot be attached/],
    ["HTML in a .txt", "<!DOCTYPE html><html><script>1</script></html>", "a.txt", /Web pages/],
    ["HTML named .html", "<html></html>", "a.html", /Web pages/],
    ["markup in a .md", "<b>hello</b>", "a.md", /starts with "<"/],
    ["a .docm", docx(), "a.docm", /macros/],
    ["a .doc", "x", "a.doc", /Older Office/],
    ["a .zip", zip({ "a.txt": "x" }), "a.zip", /Archives/],
    ["a script", "echo hi", "a.sh", /Scripts cannot/],
    ["an .exe", "MZ", "a.exe", /Programs/],
    ["a file with no extension", "hello", "README", /no extension/],
    ["an unknown extension", "hello", "a.xyz", /cannot attach \.xyz/],
    ["a .docx that is a plain zip", zip({ "a.txt": "x" }), "a.docx", /not a Word/i],
    ["an .xlsx holding xl/vbaProject.bin", xlsx({ "xl/vbaProject.bin": "macros" }), "budget.xlsx", /macros/],
    ["a .docx holding word/vbaProject.bin", docx({ "word/vbaProject.bin": "macros" }), "a.docx", /macros/],
    [
      "a macro-enabled content type in a .docx",
      zip({ "[Content_Types].xml": '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>', "word/document.xml": "<d/>" }),
      "a.docx",
      /macros/,
    ],
    ["a non-UTF-8 .txt", Buffer.from([0x68, 0x69, 0xff, 0xfe, 0x80]), "a.txt", /not UTF-8/],
    ["an invalid .json", "{not json", "a.json", /not valid JSON/],
    ["a NUL in text", Buffer.from("hello\0world"), "a.txt", /NUL/],
    ["an empty file", "", "a.txt", /empty/],
    ["a gzip named .txt", Buffer.from([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0]), "a.txt", /Archives/],
    ["an ELF named .png", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), "a.png", /Programs/],
  ];
  for (const [what, bytes, name, why] of cases) {
    it(`refuses ${what}`, async () => {
      const dir = demoDir();
      const r = await client(dir).upload(bytes, name);
      expect(r.status, r.text).toBe(422);
      expect(r.json().detail).toMatch(why);
      expect(folder(dir)).toEqual([]);
    });
  }

  it("the name's letter case does not matter, and a double extension is judged by the last", async () => {
    const dir = demoDir();
    const c = client(dir);
    expect((await c.upload(PNG, "PHOTO.PNG")).status).toBe(200);
    expect((await c.upload(PNG, "photo.svg.png")).status).toBe(200);
    expect((await c.upload(PNG, "photo.png.svg")).status).toBe(422);
    expect((await c.upload("plain", "a.TXT")).status).toBe(200);
  });

  it("a text file with a byte order mark, and JSON that is valid, are accepted", async () => {
    const c = client(demoDir());
    expect((await c.upload(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("hello")]), "bom.txt")).status).toBe(200);
    expect((await c.upload('{"a": [1, 2]}', "ok.json")).status).toBe(200);
    expect((await c.upload("a,b\n1,2\n", "t.csv")).status).toBe(200);
  });
});

describe("downloads: the type, the disposition and the headers of every kind", () => {
  // All text types are one stored type (`text`, stored as <hash>.txt), so a .md, .csv or .json downloads as <hash>.txt.
  const kinds: [string, Buffer | string, string, string, string, string][] = [
    ["a PNG", PNG, "a.png", "image/png", "inline", "png"],
    ["a JPEG", JPEG, "a.jpg", "image/jpeg", "inline", "jpg"],
    ["a PDF", PDF, "a.pdf", "application/pdf", 'inline; filename="HASH.pdf"', "pdf"],
    ["a .txt", "plain words <b>x</b>", "a.txt", "text/plain; charset=utf-8", 'attachment; filename="HASH.txt"', "txt"],
    ["a .md", "# Title\n", "a.md", "text/plain; charset=utf-8", 'attachment; filename="HASH.txt"', "md"],
    ["a .csv", "a,b\n1,2\n", "a.csv", "text/plain; charset=utf-8", 'attachment; filename="HASH.txt"', "csv"],
    ["a .json", '{"a":1}', "a.json", "text/plain; charset=utf-8", 'attachment; filename="HASH.txt"', "json"],
    ["a .docx", docx(), "a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 'attachment; filename="HASH.docx"', "docx"],
    ["an .xlsx", xlsx(), "a.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 'attachment; filename="HASH.xlsx"', "xlsx"],
  ];
  for (const [what, bytes, name, mime, disposition] of kinds) {
    it(`${what}: ${mime}, ${disposition.split(";")[0]}, nosniff, the sandbox policy and an ETag`, async () => {
      const c = client(demoDir());
      const up = await ok(c.upload(bytes, name));
      const r = await c.app.request(`/api/attachments/${up.hash}`);
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);
      expect(r.headers.get("content-type")).toBe(mime);
      expect(r.headers.get("content-disposition")).toBe(disposition.replace("HASH", up.hash));
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("content-security-policy")).toBe(SANDBOX);
      expect(r.headers.get("content-security-policy")).not.toMatch(/self/);
      expect(r.headers.get("cache-control")).toBe("private, no-cache");
      expect(r.headers.get("etag")).toBe(`"${up.hash}"`);
      const again = await c.app.request(`/api/attachments/${up.hash}`, { headers: { "If-None-Match": `"${up.hash}"` } });
      expect(again.status).toBe(304);
      expect(again.headers.get("content-security-policy")).toBe(SANDBOX);
      expect(again.headers.get("x-content-type-options")).toBe("nosniff");
      expect((await c.app.request(`/api/attachments/${up.hash}`, { headers: { "If-None-Match": '"other"' } })).status).toBe(200);
    });
  }

  it("the type is the one the server found: a claimed type and the name's letter case change nothing", async () => {
    const c = client(demoDir());
    const up = await ok(c.upload(PNG, "A.PNG", { "X-DP-Type": "text/html" }));
    const r = await c.app.request(`/api/attachments/${up.hash}`);
    expect(r.headers.get("content-type")).toBe("image/png");
  });

  it("the app's other answers keep the app's own policy", async () => {
    const c = client(demoDir());
    const r = await c.app.request("/api/attachments");
    expect(r.headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});

describe("the rate of uploads", () => {
  it("the 21st upload in a minute is 429 with the time to wait, and a minute later it goes on", async () => {
    let now = 1_700_000_000_000;
    const c = client(demoDir(), { now: () => now });
    for (let i = 0; i < UPLOADS_PER_MINUTE; i++) expect((await c.upload(`note ${i}`, `n${i}.txt`)).status, String(i)).toBe(200);
    const r = await c.upload("one more", "more.txt");
    expect(r.status).toBe(429);
    expect(r.json().detail).toMatch(/at most 20 a minute.*Try again in \d+ seconds?/);
    now += 30_000;
    expect((await c.upload("one more", "more.txt")).status).toBe(429);
    now += 31_000;
    expect((await c.upload("one more", "more.txt")).status).toBe(200);
  });

  it("a refused upload (a bad name) does not count, and each signed-in person has a count of their own", async () => {
    const now = 1_700_000_000_000;
    const base = client(demoDir(), { now: () => now, users: true });
    const eng = await base.as("engineer");
    const arch = await base.as("architect");
    for (let i = 0; i < UPLOADS_PER_MINUTE; i++) await eng.upload("x", "bad.exe");
    expect((await eng.upload("ok", "a.txt")).status).toBe(200);
    for (let i = 1; i < UPLOADS_PER_MINUTE; i++) expect((await eng.upload(`n${i}`, `n${i}.txt`)).status).toBe(200);
    expect((await eng.upload("late", "late.txt")).status).toBe(429);
    expect((await arch.upload("mine", "mine.txt")).status).toBe(200);
  });
});

describe("a read-only server", () => {
  it("refuses an upload, but serves the stored files", async () => {
    const dir = demoDir();
    const up = await ok(client(dir).upload(PNG, "a.png"));
    const ro = client(dir, { readOnly: true });
    const r = await ro.upload("new", "b.txt");
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(folder(dir)).toEqual([`${up.hash}.png`]);
    const get = await ro.app.request(`/api/attachments/${up.hash}`);
    expect(get.status).toBe(200);
    expect(get.headers.get("content-security-policy")).toBe(SANDBOX);
    expect((await ro.delete(`/api/attachments/${up.hash}`)).status).toBeGreaterThanOrEqual(400);
    expect(folder(dir)).toEqual([`${up.hash}.png`]);
  });
});

describe("through a hub", () => {
  function hubClient(): Client {
    const dir = tmpDir();
    copyDemoHub(dir);
    const { app } = createHubApp(dir);
    return new Client("", {}, app, { "X-DP-Project": "payments" });
  }

  it("the uploaded bytes arrive intact, and a stored file keeps the sandbox policy and nosniff", async () => {
    const c = hubClient();
    const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024, 7)]);
    const up = await c.upload(PNG, "a.png");
    expect(up.status, up.text).toBe(200);
    const r = await c.app.request(`/api/attachments/${up.json().hash}`, { headers: { "X-DP-Project": "payments" } });
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(PNG)).toBe(true);
    expect(r.headers.get("content-security-policy")).toBe(SANDBOX);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-type")).toBe("image/png");
    // A multi-megabyte binary body arrives byte for byte (here a docx with a large part).
    const file = docx({ "word/big.bin": big.toString("latin1") });
    const up2 = await c.upload(file, "big.docx");
    expect(up2.status, up2.text).toBe(200);
    const r2 = await c.app.request(`/api/attachments/${up2.json().hash}`, { headers: { "X-DP-Project": "payments" } });
    expect(Buffer.from(await r2.arrayBuffer()).equals(file)).toBe(true);
  });

  it("the cross-site rule and the 10 MB cap hold through the hub", async () => {
    const c = hubClient();
    expect((await c.upload(PNG, "a.png", { "X-DP-Upload": null })).status).toBe(403);
    expect((await c.upload(PNG, "a.png", { Origin: "http://evil.example" })).status).toBe(403);
    expect((await c.upload(PNG, "a.png", { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await c.upload(Buffer.alloc(10 * 1024 * 1024 + 1, 0x61), "over.txt")).status).toBe(413);
    expect((await c.upload("fits", "fits.txt")).status).toBe(200);
  });

  it("an upload to a project that is not named is refused", async () => {
    const dir = tmpDir();
    copyDemoHub(dir);
    const c = new Client("", {}, createHubApp(dir).app);
    expect((await c.upload(PNG, "a.png")).status).toBe(422);
  });
});
