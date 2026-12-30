/** Giving out the export that was made in the app (Wave 38b): every field that looks like a secret has to be ticked, by its name and no other; no answer and no log holds the value of one; the page belongs to who made it, is given once, and only as it was reported. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { addUser, removeUser, usersPath } from "../../src/core/users.js";
import type { ExportMade } from "../../src/shared/types.js";
import { gitCommit, smallProject } from "./exportFixture.js";
import { detailOf, fetched, made, ownTmp, served } from "./exportPageFixture.js";
import { ok, testPassword, writeTestUsers, type Client } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const GONE = "This export is not there any more. dp keeps one for 10 minutes, until it is downloaded or the next one is made. Make it again.";

/** What the tests plant, by where: each looks like a secret, and each is another text. */
const PLANTED = {
  note: "sk_live_" + "51NoteAbcdefghijklmnopq",
  description: "ghp_" + "Descriptionabcdefghijklmnopqrstuvwxyz012",
  comment: "AKIA" + "COMMENTABCDEFGHI",
  file: "sk_live_" + "51FileAbcdefghijklmnopq",
};
const words = (what: keyof typeof PLANTED): string => `The key is ${PLANTED[what]} for now`;

/** The small project with a secret in four places. */
async function secrets(): Promise<{ dir: string; c: Client; ids: Record<string, string> }> {
  const { dir, c, ids } = await smallProject();
  await ok(c.patch(`/api/elements/${ids.web}`, { notes: words("note") }));
  await ok(c.patch(`/api/elements/${ids.api}`, { description: words("description") }));
  await ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.web }, text: words("comment"), author: "Dana" }));
  const { hash } = await ok(c.upload(words("file"), "runbook.md"));
  await ok(c.post(`/api/elements/${ids.db}/attachments`, { add: [{ hash, name: "runbook.md" }] }));
  return { dir, c, ids };
}

const NOT_TICKED = (n: string): string => `${n} not ticked. Tick each of them, or change the model and make the export again.`;
const CHANGED =
  "Something in the project was changed after this export was made. A text that you ticked as no secret can be another one by now, so dp does not give this file out. Make it again: the ticks of texts that did not change stay.";
const NOT_LISTED = '"allow" names a field that the report does not list as one that looks like a secret.';

describe("fields that look like a secret", () => {
  it("have to be ticked, each by its name and no other name; until then the page waits, and no answer says what is in one", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir, ids } = await secrets();
    const c = served(dir);
    const said: string[] = [];
    const post = async (url: string, body: unknown): Promise<{ status: number; detail: string }> => {
      const r = await c.post(url, body);
      said.push(r.text, JSON.stringify([...r.headers]));
      return { status: r.status, detail: detailOf(r) };
    };
    const first = await c.post("/api/export", { with: ["attachments"] });
    said.push(first.text);
    const { hash, report } = first.json() as ExportMade;
    const fields = report.refused.map((r) => r.field);
    expect(fields).toHaveLength(4);
    expect(fields).toEqual(
      expect.arrayContaining([`element:${ids.web}.dp.notes`, `element:${ids.api}.description`, expect.stringMatching(/^comment:/), expect.stringMatching(/^attachment:[0-9a-f]{12}$/)]),
    );

    const give = (allow: unknown) => post("/api/export/file", { hash, allow });
    expect(await give([])).toEqual({ status: 422, detail: NOT_TICKED("4 fields look like a secret and are") });
    for (const open of fields) expect(await give(fields.filter((f) => f !== open)), open).toEqual({ status: 422, detail: NOT_TICKED("One field looks like a secret and is") });
    // Ticking one of them twice, or a name beside them, ticks none of the others.
    expect((await give([fields[0], fields[0], fields[1], fields[2]])).status).toBe(422);
    for (const wrong of [`element:${ids.web}.name`, `${fields[0]} `, fields[0]!.toUpperCase(), "", "*"]) expect(await give([...fields, wrong]), wrong).toEqual({ status: 422, detail: NOT_LISTED });
    for (const wrong of [undefined, null, "all", { 0: fields[0] }, [1], [[...fields]]]) expect((await give(wrong)).status).toBe(422);

    const file = await fetched(c, hash, [...fields, fields[0]!]);
    expect(file.status).toBe(200);
    expect(file.bytes.toString("utf-8")).toContain(PLANTED.note);
    said.push(JSON.stringify([...file.headers]), JSON.stringify(log.mock.calls));
    for (const [where, value] of Object.entries(PLANTED)) expect(said.join("\n"), where).not.toContain(value);
  });

  it("the name of an element that looks like a secret is not in the lists of the report", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.api}`, { name: words("note"), cost: [{ item: "Hosting", monthly: 5 }], runUrl: "http://localhost:4710/", owner: "Team A" }));
    const { report } = await made(served(dir));
    expect(report.refused.map((r) => r.field)).toContain(`element:${ids.api}.name`);
    expect(JSON.stringify(report)).not.toContain(PLANTED.note);
  });

  it("a secret that became the ID of an element, because it is one in small letters and dashes, is not in the names of the fields", async () => {
    const { dir, c } = await smallProject();
    const secret = "xoxb-" + "123456789012-123456789012-abcdefghijklmnopqrstuvwx";
    await ok(c.post("/api/elements", { kind: "softwareSystem", name: secret }));
    const { report } = await made(served(dir));
    expect(report.refused).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain(secret);
  });

  it("the name of a project that looks like a secret is in no answer, in the name of the file neither", async () => {
    const { dir } = await smallProject();
    const file = path.join(dir, "architecture", "workspace.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), name: words("note") }));
    const c = served(dir);
    const answer = await made(c, { date: "2026-12-17" });
    expect(answer.report).toMatchObject({ project: null, refused: [{ field: "workspace.name" }] });
    expect(answer.name).toBe("designperspectives-export-2026-12-17.html");
    expect(JSON.stringify(answer)).not.toContain(PLANTED.note);
    const { status, headers } = await fetched(c, answer.hash, ["workspace.name"]);
    expect([status, headers.get("Content-Disposition")]).toEqual([200, 'attachment; filename="designperspectives-export-2026-12-17.html"']);
  });

  it("an export with none takes no name at all", async () => {
    const { dir, ids } = await smallProject();
    const c = served(dir);
    const { hash } = await made(c);
    const r = await c.post("/api/export/file", { hash, allow: [`element:${ids.web}.name`] });
    expect([r.status, detailOf(r)]).toEqual([422, NOT_LISTED]);
    expect((await fetched(c, hash)).status).toBe(200);
  });
});

describe("something is changed after the export was made", () => {
  const tried = async (c: Client, hash: string, allow: string[]): Promise<[number, string]> => {
    const r = await c.post("/api/export/file", { hash, allow });
    return [r.status, r.status === 200 ? "the file" : detailOf(r)];
  };

  it("with a ticked text: by another window, by hand on the disk or as a comment, the file is not given and is gone; made again it is the project as it is now", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: words("note") }));
    const mine = served(dir);
    const allow = [`element:${ids.web}.dp.notes`];
    const workspace = path.join(dir, "architecture", "workspace.json");
    const changes: [string, () => unknown][] = [
      ["another window", () => ok(c.patch(`/api/elements/${ids.web}`, { notes: "Uses the vault" }))],
      ["by hand", () => fs.writeFileSync(workspace, fs.readFileSync(workspace, "utf-8").replace("Uses the vault", words("description")))],
      ["a comment", () => ok(c.post("/api/comments", { kind: "comment", target: { type: "element", id: ids.web }, text: "Is this right?", author: "Dana" }))],
    ];
    for (const [how, change] of changes) {
      const { hash, report } = await made(mine);
      if (!report.refused.length) await ok(c.patch(`/api/elements/${ids.web}`, { notes: words("note") }));
      const { hash: next } = report.refused.length ? { hash } : await made(mine);
      await change();
      expect(await tried(mine, next, allow), how).toEqual([409, CHANGED]);
      expect(await tried(mine, next, allow), how).toEqual([404, GONE]);
    }
    const { hash, report } = await made(mine);
    expect(report.refused.map((r) => r.field)).toEqual(allow);
    expect((await fetched(mine, hash, allow)).bytes.toString("utf-8")).toContain("Is this right?");
  });

  it("with a ticked text in a git version: when its branch moved, and not when the disk changed", async () => {
    const { dir, c, ids } = await smallProject();
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: words("note") }));
    gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    const mine = served(dir);
    const allow = [`element:${ids.web}.dp.notes`];
    const first = await made(mine, { version: "ref:HEAD" });
    await ok(c.patch(`/api/elements/${ids.web}`, { notes: "Uses the vault" }));
    expect((await fetched(mine, first.hash, allow)).status).toBe(200);
    const second = await made(mine, { version: "ref:HEAD" });
    gitCommit(dir, "Two", "2026-11-06T10:00:00Z");
    expect(await tried(mine, second.hash, allow)).toEqual([409, CHANGED]);
  });

  it("without one: the file is given as it was reported", async () => {
    const { dir, c, ids } = await smallProject();
    const mine = served(dir);
    const { hash } = await made(mine);
    await ok(c.patch(`/api/elements/${ids.web}`, { description: "Another text" }));
    const file = await fetched(mine, hash);
    expect(file.status).toBe(200);
    expect(file.bytes.toString("utf-8")).not.toContain("Another text");
  });
});

describe("the page that waits", () => {
  const people = async (): Promise<{ dir: string; app: Client; ann: Client; ben: Client }> => {
    const { dir } = await smallProject();
    saveRoles(dir, presetRoles(), null);
    const app = served(dir, {
      users: [
        { name: "manager", role: "architect" },
        { name: "ann", role: "engineer" },
        { name: "ben", role: "engineer" },
      ],
    });
    return { dir, app, ann: await app.as("ann"), ben: await app.as("ben") };
  };

  it("is not there for another person, in the words of one that is gone; its own person gets it, on another sign-in too, and once", async () => {
    const { app, ann, ben } = await people();
    const { hash } = await made(ann);
    const ask = async (c: Client, h = hash): Promise<[number, string]> => {
      const r = await c.post("/api/export/file", { hash: h, allow: [] });
      return [r.status, r.text.slice(0, 200)];
    };
    const gone = [404, JSON.stringify({ detail: GONE })];
    expect(await ask(ben)).toEqual(gone);
    expect(await ask(ann, "0".repeat(64))).toEqual(gone);
    expect(await ask(ann, hash.toUpperCase())).toEqual(gone);
    expect(await ask(ann, "")).toEqual(gone);

    expect((await fetched(await app.as("ann"), hash)).status).toBe(200);
    expect(await ask(ann)).toEqual(gone);
    expect(await ask(ben)).toEqual(gone);
  });

  // An account has an ID of its own because a name can be given again: BMO's conversations go by it (`ownerOf`).
  it("is not there for a new account that has the name of a removed one", async () => {
    const { dir, app, ben } = await people();
    const file = usersPath(dir);
    addUser(file, "kim", "engineer", testPassword("kim"));
    const kim = await app.as("kim");
    const { hash } = await made(kim);
    removeUser(file, "kim");
    expect((await fetched(kim, hash)).status).toBe(401);
    expect((await fetched(ben, hash)).status).toBe(404);
    addUser(file, "kim", "engineer", testPassword("kim"));
    expect((await fetched(await app.as("kim"), hash)).status).toBe(404);
  });

  it("goes when another person makes one, and stays when that one is not made", async () => {
    const { ann, ben } = await people();
    const mine = await made(ann);
    expect((await ben.post("/api/export", { version: "ref:nowhere" })).status).toBe(422);
    expect((await ben.post("/api/export/file", { hash: mine.hash, allow: [] })).status).toBe(404);
    const theirs = await made(ben, { date: "2026-12-17" });
    expect(theirs.hash).not.toBe(mine.hash);
    expect((await fetched(ann, mine.hash)).status).toBe(404);
    expect((await fetched(ben, theirs.hash)).status).toBe(200);
  });

  it("two downloads at the same time: one gets the file, and the other is told that it is gone", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const { hash } = await made(c);
    const both = await Promise.all([fetched(c, hash), fetched(c, hash)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(both.find((r) => r.status === 404)!.bytes.toString("utf-8")).toBe(JSON.stringify({ detail: GONE }));
  });

  it("made before sign-in was turned on, it belongs to nobody who signs in", async () => {
    const { dir } = await smallProject();
    const c = served(dir);
    const { hash } = await made(c);
    writeTestUsers(dir, [{ name: "ann", role: "architect" }]);
    const ann = await c.as("ann");
    expect((await fetched(ann, hash)).status).toBe(404);
  });

  it("a file that was changed, exchanged for a link or removed in the temporary folder is not given out, and is gone after that", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { dir } = await smallProject();
    const tmp = ownTmp();
    const c = served(dir);
    const page = (): string => path.join(tmp.dir, tmp.left()[0]!, "page.html");
    const NOT_THE_SAME = "The file is not the one that was reported any more, so dp does not give it out. Make the export again.";
    const cases: [change: () => void, status: number, detail: string][] = [
      [() => fs.appendFileSync(page(), " "), 409, NOT_THE_SAME],
      [() => fs.rmSync(page()), 404, GONE],
      [
        () => {
          const same = path.join(dir, "same.html");
          fs.copyFileSync(page(), same);
          fs.rmSync(page());
          fs.symlinkSync(same, page());
        },
        404,
        GONE,
      ],
    ];
    for (const [change, status, detail] of cases) {
      const { hash } = await made(c);
      expect(tmp.left()).toHaveLength(1);
      change();
      const r = await c.post("/api/export/file", { hash, allow: [] });
      expect([r.status, detailOf(r)]).toEqual([status, detail]);
      expect(tmp.left()).toEqual([]);
      expect((await fetched(c, hash)).status).toBe(404);
    }
    expect(log).toHaveBeenCalledTimes(2);
  });
});
