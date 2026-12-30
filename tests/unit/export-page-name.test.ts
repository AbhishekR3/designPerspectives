/** What the export from the app is called when it is downloaded (Wave 38b): plain letters, digits and dashes of the project's name, whatever stands in it, and a day or a commit; a header that no name can break or add to. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exportName } from "../../src/server/routes/export.js";
import type { ExportFacts, ExportSecret } from "../../src/shared/types.js";
import { smallProject } from "./exportFixture.js";
import { fetched, made, served } from "./exportPageFixture.js";

const TODAY = "2026-12-29";
const named = (project: string | null, more: Partial<Pick<ExportFacts, "commit" | "date" | "refused">> = {}): string =>
  exportName({ project, commit: null, date: null, refused: [], ...more } as unknown as ExportFacts, TODAY);
const flagged = (field: string): ExportSecret => ({ field, reason: "", place: null, mark: "" });
const NONE = `designperspectives-export-${TODAY}.html`;

describe("the name of the file", () => {
  it.each<[project: string, name: string]>([
    ["The shop", "The-shop"],
    ['Say "hi"; filename="x.exe', "Say-hi-filename-x-exe"],
    ["Shop\r\nSet-Cookie: a=b\r\n\r\n<script>", "Shop-Set-Cookie-a-b-script"],
    ["../../etc/passwd", "etc-passwd"],
    ["C:\\Windows\\system32", "C-Windows-system32"],
    ["~/.ssh/id_rsa", "ssh-id-rsa"],
    ["--allow", "allow"],
    ["Café Ångström naïve", "Cafe-Angstrom-naive"],
    ["\ufb01le \u2460", "file-1"], // a ligature and a digit in a circle
    ["Магазин 2", "2"],
    ["\u202egnp.exe\u0000\u001b[31m", "gnp-exe-31m"],
    ["\ud83d\ude00 Shop \ud800", "Shop"], // a smiley, and half of one
    ["shop.html", "shop-html"],
  ])("%j is called %s", (project, name) => {
    expect(named(project)).toBe(`${name}-${TODAY}.html`);
  });

  it.each(["", "   ", "...", "/", "商店", "Магазин", "\ud83d\ude00", "\r\n", "-"])("of a project called %j, of which nothing is left, is dp's own", (project) => {
    expect(named(project)).toBe(NONE);
  });

  it("has at most 60 letters of a long name, does not end in a dash there, and takes no time for one", () => {
    expect(named("a".repeat(5000))).toBe(`${"a".repeat(60)}-${TODAY}.html`);
    expect(named(`${"a".repeat(59)} shop`)).toBe(`${"a".repeat(59)}-${TODAY}.html`);
    // One letter that is written as eighteen in plain ones, and one with very many marks on it.
    expect(named("\ufdfa".repeat(5000))).toBe(NONE);
    expect(named(`a${"\u0301".repeat(1_000_000)}b`)).toBe(`a-${TODAY}.html`);
    const from = performance.now();
    named("- ".repeat(2_000_000));
    expect(performance.now() - from).toBeLessThan(500);
  });

  it("holds nothing of a name that looks like a secret, also when it is ticked; another field that does says nothing about the name", () => {
    expect(named(null)).toBe(NONE);
    expect(named("The shop", { refused: [flagged("workspace.name")] })).toBe(NONE);
    expect(named("The shop", { refused: [flagged("workspace.description")] })).toBe(`The-shop-${TODAY}.html`);
  });

  it("has the commit, else the day that the page shows, else today", () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    expect(named("Shop", { commit, date: "2026-11-05" })).toBe("Shop-0123456.html");
    expect(named("Shop", { date: "2026-11-05" })).toBe("Shop-2026-11-05.html");
    expect(named("Shop")).toBe("Shop-2026-12-29.html");
  });

  it("is the one name in the header, and the header is the one that was sent, also of a project that is called like a header", async () => {
    const { dir } = await smallProject();
    const file = path.join(dir, "architecture", "workspace.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), name: "x.html\"; filename*=UTF-8''%2e%2e%2fevil.exe\r\nX-Evil: 1" }));
    const c = served(dir);
    const { hash, name } = await made(c, { date: "2026-12-17" });
    expect(name).toBe("x-html-filename-UTF-8-2e-2e-2fevil-exe-X-Evil-1-2026-12-17.html");
    const { headers } = await fetched(c, hash);
    expect(headers.get("Content-Disposition")).toBe(`attachment; filename="${name}"`);
    expect(headers.get("X-Evil")).toBeNull();
  });
});
