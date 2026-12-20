/** A local reference in what BMO sees (Wave 16b): the context pack, `dp context` and `GET /api/context` list the file by name and never hold its content (also for a decision's local: link and with --code), and a preview without a picked file does not either; with the pick the masked text is in. */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeBackend } from "../../src/assistant/fakeBackend.js";
import { client, demoDir, ok, tmpDir } from "./helpers.js";
import { put, stubOpener } from "./openerFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

const DISTINCT = "Zanzibar-protocol-7731";
const SECRET = "sk-demo-not-a-real-key-0000000000";
const NOTES = `# Runbook\n${DISTINCT} applies after midnight.\ntoken: ${SECRET}\n`;

async function setup() {
  const dir = demoDir();
  const files = tmpDir();
  const notes = put(files, "runbook-local.md", NOTES);
  const linked = put(files, "linked-notes.md", `${DISTINCT} linked\n`);
  const backend = fakeBackend({ explain: "x" });
  const base = client(dir, { bmoBackend: backend, opener: stubOpener() });
  await ok(base.post("/api/elements/payments-service/attachments", { add: [{ local: notes }] }));
  await ok(base.post("/api/decisions", { title: "Keep a runbook", links: [{ title: "Notes", kind: "local", target: linked, note: "" }] }));
  return { dir, files, notes, linked, base, here: base.from("127.0.0.1") };
}

describe("the context pack of an element with a local reference", () => {
  it("dp context lists the name and holds none of the file's content, with and without --code", async () => {
    const s = await setup();
    for (const extra of [[], ["--code"], ["--for", "review"]]) {
      const r = dp("context", "payments-service", s.dir, ...extra);
      expect(r.status, r.stderr).toBe(0);
      if (extra.length === 0) expect(r.stdout).toContain("runbook-local.md");
      for (const t of [DISTINCT, SECRET, "applies after midnight", s.files]) expect(r.stdout).not.toContain(t);
    }
  }, 30000);

  it("GET /api/context lists the name and never the content, as text and as JSON", async () => {
    const s = await setup();
    const queries: Record<string, string>[] = [{ target: "payments-service" }, { target: "payments-service", code: "1" }, { target: "payments-service", format: "json" }];
    for (const q of queries) {
      const r = await s.here.get("/api/context", q);
      expect(r.status, r.text).toBe(200);
      expect(r.text).toContain("runbook-local.md");
      for (const t of [DISTINCT, SECRET, "applies after midnight", s.files]) expect(r.text).not.toContain(t);
    }
  });

  it("a preview without a picked file holds neither the content nor the folders; with the pick the masked content is in", async () => {
    const s = await setup();
    const body = { task: "explain", element: "payments-service", lens: "architect" };
    const without = await ok(s.here.post("/api/bmo/preview", body));
    for (const t of [DISTINCT, SECRET, s.files, s.linked]) expect(without.user).not.toContain(t);
    expect(without.user).toContain("runbook-local.md");
    const picked = await ok(s.here.post("/api/bmo/preview", { ...body, localFile: s.notes }));
    expect(picked.user).toContain(DISTINCT);
    expect(picked.user).not.toContain(SECRET);
    expect(picked.user).not.toContain(s.files);
    expect(picked.localFile.redactions).toBe(1);
    // A file that is only a decision's link is never offered for a pick, so naming it is refused.
    const link = await s.here.post("/api/bmo/preview", { ...body, localFile: s.linked });
    expect(link.status).toBe(422);
  });
});
