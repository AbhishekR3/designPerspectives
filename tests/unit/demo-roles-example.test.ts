/** The example role file of the demo (demo/roles-example.json, stop 34 of the tour): it can be accepted as it is, and Partner sees the same diagrams without what is planned. No network. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_DIR } from "../../src/core/project.js";
import { acceptRoles, acceptedPath, parseRolesText, presetRoles, rolesPath, serializeRoles, usedRoles } from "../../src/core/roles.js";
import { client, demoDir, ok, type Client, type TestUser } from "./helpers.js";

const EXAMPLE = path.join(DEMO_DIR, "roles-example.json");
const USERS: TestUser[] = [
  { name: "architect", role: "architect" },
  { name: "pat", role: "partner" },
];

/** A new demo project after the tour's commands: the example copied, then accepted. */
function accepted(): Client {
  const dir = demoDir();
  fs.copyFileSync(EXAMPLE, rolesPath(dir));
  acceptRoles(dir, null);
  return client(dir, { users: USERS });
}

const boxes = async (c: Client, key: string): Promise<string[]> => (await ok(c.get(`/api/diagrams/${key}`))).nodes.map((n: any) => n.id);
/** What is only planned: a system on the landscape and a container of the main system. */
const PLANNED = ["analytics-platform", "mobile-app"];

describe("the example role file of the demo", () => {
  it("holds the presets as they are and Partner, and is written as dp writes a role file", () => {
    const text = fs.readFileSync(EXAMPLE, "utf-8");
    const roles = parseRolesText(text);
    expect(roles.slice(0, -1)).toEqual(presetRoles());
    expect(roles.at(-1)).toEqual({ id: "partner", name: "Partner", permissions: ["open", "comment", "bmo.run"], defaultLens: "business", cannotSee: ["Lifecycle: Planned"] });
    expect(serializeRoles(roles)).toBe(text);
  });

  it("is not in a new demo project, which uses the presets", () => {
    const dir = demoDir({ withSampleDraft: true, withSampleNotes: true, withSampleRecords: true, withSampleAttachments: true });
    expect([rolesPath(dir), acceptedPath(dir)].filter((f) => fs.existsSync(f))).toEqual([]);
    expect(usedRoles(dir).roles).toEqual(presetRoles());
  });

  it("leaves what is planned out of Partner's diagrams, and everything else in", async () => {
    const c = accepted();
    const [architect, pat] = [await c.as("architect"), await c.as("pat")];
    for (const key of ["landscape", "containers-internet-banking-system"]) {
      const all = await boxes(architect, key);
      expect(PLANNED.some((id) => all.includes(id))).toBe(true);
      expect(await boxes(pat, key)).toEqual(all.filter((id) => !PLANNED.includes(id)));
    }
    expect((await ok(pat.get("/api/state"))).defaultLens).toBe("business");
    expect((await ok(architect.get("/api/state"))).audience.hidden).toMatchObject({ "analytics-platform": ["partner"], "mobile-app": ["partner"] });
  });
});
