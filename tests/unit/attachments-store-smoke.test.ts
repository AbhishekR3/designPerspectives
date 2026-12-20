/** Wave 16a smoke test of the attachment store and its routes: the same bytes stored once, a PNG round trip with its serving headers, SVG refused, no upload without X-DP-Upload. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AttachmentStore, attachmentsPath } from "../../src/core/attachments.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";

/** A 1x1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

describe("attachments (smoke)", () => {
  it("stores the same bytes once, whatever the name", async () => {
    const dir = path.join(tmpDir(), "attachments");
    const store = new AttachmentStore(dir);
    const a = await store.put(PNG, "one.png");
    const b = await store.put(PNG, "Two.PNG");
    expect(a).toMatchObject({ name: "one.png", type: "png", size: PNG.length, existed: false });
    expect(b).toMatchObject({ hash: a.hash, name: "Two.PNG", existed: true });
    expect(fs.readdirSync(dir)).toEqual([`${a.hash}.png`]);
  });

  it("a PNG uploads and comes back as it was, with the type found, nosniff and the sandbox policy", async () => {
    const c = client(demoDir());
    const up = await ok(c.upload(PNG, "whiteboard photo.png"));
    expect(up).toMatchObject({ name: "whiteboard photo.png", type: "png", size: PNG.length, existed: false, projectBytes: PNG.length, nearCap: false });
    const r = await c.app.request(`/api/attachments/${up.hash}`);
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(PNG)).toBe(true);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("content-disposition")).toBe("inline");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
  });

  it("refuses an SVG, by its name and by its contents", async () => {
    const c = client(demoDir());
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    for (const name of ["logo.svg", "logo.txt"]) {
      const r = await c.upload(svg, name);
      expect(r.status, name).toBe(422);
      expect(r.json().detail).toBe("SVG files cannot be attached: a saved SVG can run script when opened.");
    }
  });

  it("refuses an upload without X-DP-Upload, and writes nothing", async () => {
    const dir = demoDir();
    const r = await client(dir).upload(PNG, "a.png", { "X-DP-Upload": null });
    expect(r.status).toBe(403);
    expect(r.json().detail).toMatch(/X-DP-Upload/);
    expect(fs.existsSync(attachmentsPath(dir))).toBe(false);
  });
});
