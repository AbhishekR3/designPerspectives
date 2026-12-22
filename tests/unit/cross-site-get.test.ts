/** A read of /api/* that the browser says came from another site or another origin on this site is refused (403); the app, a typed address, the CLI and scripts pass; the page itself is not covered. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHubApp } from "../../src/server/hub.js";
import { initProject } from "../../src/core/project.js";
import { Client, client, demoDir, tmpDir, type Res } from "./helpers.js";

const REFUSED = { detail: "Cross-site requests are not allowed." };

/** The same request with each value of Sec-Fetch-Site; `null` sends none. */
async function bySite(c: Client, send: (c: Client) => Promise<Res>): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const site of ["cross-site", "same-site", "same-origin", "none", null]) out[String(site)] = (await send(c.header("Sec-Fetch-Site", site))).status;
  return out;
}

describe("reads of the API", () => {
  it("refuses cross-site and same-site, and lets same-origin, none and no header through", async () => {
    const c = client(demoDir());
    for (const url of ["/api/state", "/api/code/tree", "/api/notes"]) {
      expect(await bySite(c, (x) => x.get(url)), url).toEqual({ "cross-site": 403, "same-site": 403, "same-origin": 200, none: 200, null: 200 });
    }
    expect((await c.header("Sec-Fetch-Site", "cross-site").get("/api/state")).json()).toEqual(REFUSED);
    expect((await c.header("Sec-Fetch-Site", "same-site").get("/api/state")).json()).toEqual(REFUSED);
  });

  it("covers HEAD and ignores the letter case of the value", async () => {
    const c = client(demoDir());
    expect((await c.header("Sec-Fetch-Site", "Cross-Site").req("HEAD", "/api/state")).status).toBe(403);
    expect((await c.header("Sec-Fetch-Site", "SAME-SITE").get("/api/state")).status).toBe(403);
  });

  it("holds for the code search and the code file routes", async () => {
    const c = client(demoDir()).header("Sec-Fetch-Site", "same-site");
    expect((await c.get("/api/code/search", { q: "summary" })).status).toBe(403);
    expect((await c.get("/api/code/file", { path: "sample_code/api/accounts.py" })).status).toBe(403);
    expect((await c.header("Sec-Fetch-Site", "same-origin").get("/api/code/search", { q: "summary" })).status).toBe(200);
  });

  it("holds with sign-in on: the refusal comes before the sign-in", async () => {
    const c = client(demoDir(), { users: true });
    const r = await c.header("Sec-Fetch-Site", "cross-site").get("/api/state");
    expect([r.status, r.json()]).toEqual([403, REFUSED]);
  });
});

describe("changes and the page", () => {
  it("a cross-site POST is refused as before, and a same-site POST is not newly refused", async () => {
    const c = client(demoDir());
    const body = { kind: "softwareSystem", name: "Zed" };
    expect((await c.header("Sec-Fetch-Site", "cross-site").post("/api/elements", body)).status).toBe(403);
    expect((await c.header("Sec-Fetch-Site", "same-site").post("/api/elements", body)).status).toBe(200);
  });

  it("the page and its files answer whatever the header says", async () => {
    const c = client(demoDir());
    for (const site of ["cross-site", "same-site", "same-origin", "none", null]) {
      const r = await c.header("Sec-Fetch-Site", site).get("/");
      expect(r.status, String(site)).not.toBe(403);
    }
  });
});

describe("in a hub", () => {
  function hub(): Client {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, "hub.json"), JSON.stringify({ version: 1, name: "Hub", projects: [{ id: "alpha", path: "alpha" }] }));
    initProject(path.join(dir, "alpha"), { name: "alpha" });
    const { app } = createHubApp(dir, {});
    return new Client("", {}, app, { "X-DP-Project": "alpha" });
  }

  it("the hub's own routes and a project's routes refuse the same reads", async () => {
    const c = hub();
    expect(await bySite(c, (x) => x.get("/api/state"))).toEqual({ "cross-site": 403, "same-site": 403, "same-origin": 200, none: 200, null: 200 });
    expect(await bySite(c, (x) => x.get("/api/hub"))).toEqual({ "cross-site": 403, "same-site": 403, "same-origin": 200, none: 200, null: 200 });
    expect((await c.header("Sec-Fetch-Site", "same-site").get("/")).status).not.toBe(403);
  });
});
