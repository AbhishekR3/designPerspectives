/** The export from the app gives the file of the command (Wave 38b, PRO-18): for main, a commit, a role, choices and a ticked secret the download has the bytes of `dp export html --single-file`, the hash and the report that were shown before, and nothing of the project changes. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { exportHtml, type ExportOptions } from "../../src/export/exportHtml.js";
import { factsOf } from "../../src/export/exportReport.js";
import type { ExportAsk, ExportMade } from "../../src/shared/types.js";
import { filesProject, FILES, gitCommit, PLANT, richProject, smallProject, snapshotOfFolder } from "./exportFixture.js";
import { fetched, made, served, sha256 } from "./exportPageFixture.js";
import { ok, tmpDir } from "./helpers.js";
import { GUEST } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

/** The page that `dp export html --single-file --yes` writes, and its report. */
async function byCommand(root: string, o: Partial<ExportOptions> = {}): Promise<{ page: Buffer; facts: ExportMade["report"] }> {
  const { single, report } = await exportHtml({ root, out: path.join(tmpDir(), "snapshot.html"), singleFile: true, ...o });
  return { page: single!.page, facts: factsOf(report) };
}

/** Make an export in the app and download it: the file has to be that of the command with the same choices. */
async function sameFile(root: string, ask: ExportAsk, o: Partial<ExportOptions>): Promise<{ page: string; name: string; report: ExportMade["report"] }> {
  const c = served(root);
  const { hash, name, report } = await made(c, ask);
  const file = await fetched(
    c,
    hash,
    report.refused.map((r) => r.field),
  );
  expect(file.status, file.bytes.toString("utf-8", 0, 300)).toBe(200);
  const command = await byCommand(root, o);
  // Not `toEqual`: the difference of two pages of a megabyte says nothing to a reader.
  expect(file.bytes.equals(command.page)).toBe(true);
  expect(hash).toBe(sha256(command.page));
  expect(report).toEqual(command.facts);
  expect(report.bytes).toBe(file.bytes.length);
  return { page: file.bytes.toString("utf-8"), name, report };
}

describe("the file that the app gives is the file of the command", () => {
  it("of the main model, as it is, and nothing of the project changes", async () => {
    const { dir } = await richProject();
    const before = snapshotOfFolder(dir);
    const { page, report } = await sameFile(dir, {}, {});
    expect(page).toContain(PLANT.note);
    expect(page).not.toContain(PLANT.checklist);
    expect(report).toMatchObject({ version: "main", commit: null, date: null, refused: [], largeForMail: false });
    expect(snapshotOfFolder(dir)).toEqual(before);
  });

  it("with parts added and left out, and a date", async () => {
    const { dir } = await richProject();
    const [added, without] = [["checklist", "metrics"] as const, ["notes", "costs", "owners"] as const];
    const { page, name, report } = await sameFile(dir, { version: "main", with: [...added], without: [...without, "notes"], date: "2026-12-17" }, { with: added, without, date: "2026-12-17" });
    expect(page).toContain(PLANT.checklist);
    for (const left of [PLANT.note, PLANT.cost, PLANT.owner]) expect(page).not.toContain(left);
    expect(name).toMatch(/-2026-12-17\.html$/);
    expect(report.leftOut.byChoice.map((l) => l.name)).toEqual(["costs", "notes", "owners"]);
  });

  it("with the attached files themselves", async () => {
    const { dir, hashes } = await filesProject();
    const { page, report } = await sameFile(dir, { with: ["attachments"] }, { with: ["attachments"] });
    expect(page).toContain(FILES["spec.pdf"].toString("base64"));
    expect(report.counts.attachedFiles).toMatchObject({ held: Object.keys(hashes).length });
  });

  it("of a commit, by its hash and by its branch, and not of what is on the disk by now", async () => {
    const { dir, c, ids } = await smallProject();
    const commit = gitCommit(dir, "The shop", "2026-11-05T10:00:00Z");
    await ok(c.patch(`/api/elements/${ids.web}`, { description: "Written after the commit" }));
    for (const ref of [`ref:${commit}`, "ref:main"]) {
      const { page, name, report } = await sameFile(dir, { version: ref }, { version: ref });
      expect(page).not.toContain("Written after the commit");
      expect(report).toMatchObject({ version: ref, commit, date: "2026-11-05" });
      expect(name).toMatch(new RegExp(`-${commit.slice(0, 7)}\\.html$`));
    }
  });

  it("for a role, by its ID and by its name, without what that role cannot see", async () => {
    const { root } = shop();
    saveRoles(root, [...presetRoles(), GUEST], null);
    const hidden = "The vault's own words";
    for (const role of [GUEST.id, GUEST.name]) {
      const { page, report } = await sameFile(root, { role }, { as: GUEST.id });
      expect(page).not.toContain(hidden);
      expect(report.audience.role).toBe(GUEST.name);
    }
    expect((await sameFile(root, { role: "architect" }, { as: "architect" })).page).toContain(hidden);
  });

  it("with a field that looks like a secret, once it is ticked", async () => {
    const { dir, c, ids } = await smallProject();
    const secret = "sk_live_" + "51Habcdefghijklmnopqrstuv";
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: `key ${secret}` }));
    const field = `element:${ids.web}.dp.notes`;
    const app = served(dir);
    const { hash, report } = await made(app);
    expect(report.refused.map((r) => r.field)).toEqual([field]);
    const file = await fetched(app, hash, [field]);
    const command = await exportHtml({ root: dir, out: path.join(tmpDir(), "snapshot.html"), singleFile: true, allowSecretLooking: [field] });
    expect(command.report.secrets).toMatchObject({ refused: [], allowed: [{ field }] });
    expect(file.bytes.equals(command.single!.page)).toBe(true);
    expect(sha256(file.bytes)).toBe(hash);
    expect(file.bytes.toString("utf-8")).toContain(secret);
  });

  it("is a download that a browser neither shows nor keeps", async () => {
    const { dir } = await smallProject();
    fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8").replace(/"name": "[^"]*"/, '"name": "The shop"'));
    const c = served(dir, { now: () => new Date(2026, 11, 29, 9).getTime() });
    const { hash, name } = await made(c);
    // The main model has no day of its own: the file is called by the day on which it was made.
    expect(name).toBe("The-shop-2026-12-29.html");
    const { headers } = await fetched(c, hash);
    expect(headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(headers.get("Content-Disposition")).toBe('attachment; filename="The-shop-2026-12-29.html"');
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Cache-Control")).toBe("no-store");
  });
});
