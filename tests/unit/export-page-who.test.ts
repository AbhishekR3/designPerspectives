/** Who may make an export in the app and download it (Wave 38b, SEC-04): only a request from this computer, with dp's header, to a dp that serves one project to this computer alone, of a person who sees the whole project; on a read-only server and with the permission `open` alone too; never a coding agent. `can.exportHere` says the same. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { usersPath } from "../../src/core/users.js";
import { NO_ACCESS_HERE as NO_ACCESS, SIGN_IN } from "../../src/server/auth.js";
import { AGENT_NOT_LISTED } from "../../src/server/agentAuth.js";
import { createHubApp, DEMO_PROJECT_ID, initHub } from "../../src/server/hub.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { gitCommit, smallProject } from "./exportFixture.js";
import { detailOf, fetched, here, LOCAL, made, served } from "./exportPageFixture.js";
import { Client, client, ok, tmpDir } from "./helpers.js";

const FROM_HERE = "The app makes an export only in a browser on the computer that runs dp, while dp serve answers that computer alone. There, `dp export html` makes one too.";
const HEADER = "Making an export needs the header X-DP-Local: 1, which a page on another site cannot send.";
const HUB = "In a hub the app makes no export. On the computer that runs dp, `dp export html` makes one of this project.";

const exportHere = async (c: Client): Promise<unknown> => (await ok(c.get("/api/state"))).can.exportHere;

/** Neither route answers `c`, for this reason. `hash`: of a page that waits, so it is not refused because there is none. */
async function refusedBoth(c: Client, detail: string, hash = "0".repeat(64), status = 403): Promise<void> {
  for (const [url, body] of [
    ["/api/export", {}],
    ["/api/export/file", { hash, allow: [] }],
  ] as const) {
    const r = await c.post(url, body);
    expect([r.status, detailOf(r)], url).toEqual([status, detail]);
  }
}

/** Sees everything and may only look: no other permission. */
const LOOKS: RoleDef = { id: "looks", name: "Looks", permissions: ["open"], defaultLens: "architect", cannotSee: [] };
/** May do much, but does not see everything. */
const PART: RoleDef = { ...presetRoles()[0]!, id: "part", name: "Part", cannotSee: ["Access: Secret"] };

describe("an export in the app is for a person at the computer that runs dp", () => {
  it("not for a request from another address, through a proxy, with another host name or without the header; the page still waits after them", async () => {
    const { dir } = await smallProject();
    const app = client(dir, { localAdmin: true, allowedHosts: null });
    const c = here(app);
    expect(await exportHere(c)).toBe(true);
    const { hash } = await made(c);

    const elsewhere = [
      ...["10.0.0.5", "::ffff:10.0.0.5", "192.168.1.20", "fe80::1"].map((address) => app.from(address).header(LOCAL, "1")),
      app.header(LOCAL, "1"), // over no connection at all
      ...["Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP", "Via"].map((name) => c.header(name, "127.0.0.1")),
      c.header("Host", "dp.example.org"),
    ];
    for (const from of elsewhere) {
      await refusedBoth(from, FROM_HERE, hash);
      expect(await exportHere(from)).toBe(false);
    }
    for (const value of [null, "0", "true", ""]) await refusedBoth(c.header(LOCAL, value), HEADER, hash);

    // The other ways to say "this computer" count, and the page is still there.
    for (const address of ["::1", "::ffff:127.0.0.1", "127.0.0.2"]) expect(await exportHere(c.from(address))).toBe(true);
    expect((await fetched(c.from("::1"), hash)).status).toBe(200);
  });

  it("not on a server that answers other computers too", async () => {
    const { dir } = await smallProject();
    for (const opts of [{}, { localAdmin: false }]) {
      const c = here(client(dir, opts));
      await refusedBoth(c, FROM_HERE);
      expect(await exportHere(c)).toBe(false);
    }
  });

  it("not in a hub, which says that the command makes one", async () => {
    const dir = tmpDir();
    initHub(dir);
    const { app } = createHubApp(dir, { localAdmin: true });
    const c = here(new Client("", {}, app, { "X-DP-Project": DEMO_PROJECT_ID }));
    await refusedBoth(c, HUB);
    expect(await exportHere(c)).toBe(false);
  });

  it("not for a coding agent, whatever it acts as, also when its app is told that it answers this computer alone", async () => {
    const { dir } = await smallProject();
    for (const agent of [{ as: "architect" }, { reader: true }] as const) {
      const c = served(dir, { agent });
      await refusedBoth(c, AGENT_NOT_LISTED);
      expect(await exportHere(c)).toBe(false);
    }
  });

  it("whatever version the page shows: a draft or a git version on screen changes neither the answer nor the file", async () => {
    const { dir } = await smallProject();
    const commit = gitCommit(dir, "One", "2026-11-05T10:00:00Z");
    const c = served(dir);
    const { id } = await ok(c.post("/api/drafts", { title: "Later" }));
    const inDraft = c.header("X-DP-Model", `draft:${id}`);
    for (const shown of [inDraft, c.header("X-DP-Model", `ref:${commit}`)]) expect(await exportHere(shown)).toBe(true);
    const { hash, report } = await made(inDraft);
    expect(report.version).toBe("main");
    expect((await fetched(inDraft, hash)).status).toBe(200);
  });

  it("on a read-only server too", async () => {
    const { dir } = await smallProject();
    const c = served(dir, { readOnly: true });
    expect(await exportHere(c)).toBe(true);
    const { hash } = await made(c);
    expect((await fetched(c, hash)).status).toBe(200);
  });
});

describe("with sign-in on", () => {
  /** The small project with the roles LOOKS and PART, and one person for each. */
  async function signedIn() {
    const { dir } = await smallProject();
    saveRoles(dir, [...presetRoles(), LOOKS, PART], null);
    const app = served(dir, {
      users: [
        { name: "manager", role: "architect" },
        { name: "ann", role: LOOKS.id },
        { name: "ben", role: PART.id },
      ],
    });
    return { dir, app, ann: await app.as("ann"), ben: await app.as("ben") };
  }

  it("a person with `open` alone gets one, also on a read-only server; one who does not see everything and one who is signed out do not", async () => {
    const { dir, app, ann, ben } = await signedIn();
    expect((await ok(ann.get("/api/state"))).can).toMatchObject({ editThis: false, createDraft: false, exportHere: true });
    // Some role does not see everything, so the export has to say whom it is for.
    const { hash } = await made(ann, { role: LOOKS.id });

    await refusedBoth(ben, NEEDS_WHOLE, hash);
    expect(await exportHere(ben)).toBe(false);
    await refusedBoth(app, SIGN_IN, hash, 401);
    expect((await app.get("/api/state")).status).toBe(401);

    expect((await fetched(ann, hash)).status).toBe(200);
    const readOnly = await served(dir, { readOnly: true }).as("ann");
    expect(await exportHere(readOnly)).toBe(true);
    await made(readOnly, { role: LOOKS.id });
  });

  it("one whose role is given a list gets neither a new export nor the one that waits", async () => {
    const { dir, ann } = await signedIn();
    const { hash } = await made(ann, { role: "architect" });
    saveRoles(dir, [...presetRoles(), { ...LOOKS, cannotSee: ["Access: Secret"] }, PART], null);
    await refusedBoth(ann, NEEDS_WHOLE, hash);
    expect(await exportHere(ann)).toBe(false);
  });

  it("one whose role is removed from the project gets neither, nor one who got another role or signed out", async () => {
    const { dir, app, ann } = await signedIn();
    const { hash } = await made(ann, { role: "architect" });
    saveRoles(dir, [...presetRoles(), PART], null);
    await refusedBoth(ann, NO_ACCESS, hash);
    saveRoles(dir, [...presetRoles(), LOOKS, PART], null);

    // Another role ends the session.
    const users = fs.readFileSync(usersPath(dir), "utf-8");
    fs.writeFileSync(usersPath(dir), users.replace(`"${LOOKS.id}"`, '"viewer"'));
    await refusedBoth(ann, SIGN_IN, hash, 401);

    const again = await app.as("ann");
    await ok(again.post("/api/logout"));
    await refusedBoth(again, SIGN_IN, hash, 401);
  });
});
