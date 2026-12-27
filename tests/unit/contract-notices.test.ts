/** Notices of contracts that changed (Wave 13, REC-01): who is told, a key that changes with the content, gone when marked, acknowledged or switched off, nothing of hidden parts, and the home page's keys. */

import { describe, expect, it } from "vitest";
import { updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { HomeNotices, HomeSummary, Notice, NoticeList } from "../../src/shared/types.js";
import { checkedShop, mark, openApi, PAYMENTS, put, write } from "./contractFixture.js";
import { writeIntake } from "./findingsFixture.js";
import { client, ok, ROLE_USERS, writeTestUsers, type Client } from "./helpers.js";

/** `POST /api/payments` answers without `total`: a break for Web and App. */
const breakIt = (dir: string, more: Record<string, string> = {}): void => write(dir, "api/payments.json", openApi({ ...PAYMENTS, "POST /api/payments": { id: "string", ...more } }));
const brokenShop = (): string => {
  const dir = checkedShop();
  breakIt(dir);
  return dir;
};
const contracts = async (c: Client): Promise<Notice[]> => ((await ok(c.get("/api/notices"))) as NoticeList).notices.filter((n) => n.kind === "contract");
const WEB = 'What "Payments" answers (POST /api/payments) changed in a way that can break "Web".';
const APP = 'What "Payments" answers (POST /api/payments) changed in a way that can break "App".';
const texts = (list: Notice[]): string[] => list.map((n) => n.text).sort();

describe("a contract that changed, with sign-in off", () => {
  it("is one state notice per consumer, which names the finding, and there is none while nothing changed", async () => {
    const dir = checkedShop();
    const c = client(dir);
    expect(await contracts(c)).toEqual([]);
    breakIt(dir);
    const list = await contracts(c);
    expect(texts(list)).toEqual([APP, WEB]);
    const findings = (await ok(c.get("/api/findings"))).findings.filter((f: { rule: string }) => f.rule === "contract/breaking");
    expect(list.map((n) => n.target).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
      findings.map((f: { id: string }) => ({ type: "finding", id: f.id })).sort((a: object, b: object) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
    for (const n of list) {
      const id = n.target.type === "finding" ? n.target.id : "";
      expect(n).toMatchObject({ subject: `contract:${id}`, at: null, sig: id, change: "text" });
    }
  });

  it("has the same key on the next look and another one when the contract changes again", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const first = (await contracts(c)).map((n) => n.subject).sort();
    expect((await contracts(c)).map((n) => n.subject).sort()).toEqual(first);
    breakIt(dir, { more: "string" });
    const next = (await contracts(c)).map((n) => n.subject);
    expect(next).toHaveLength(2);
    for (const subject of next) expect(first).not.toContain(subject);
  });

  it("goes when it is marked as checked, acknowledged or its rule is off", async () => {
    const dir = brokenShop();
    const c = client(dir);
    expect(await contracts(c)).toHaveLength(2);
    mark(dir, "web--payments");
    expect(texts(await contracts(c))).toEqual([APP]);
    const [left] = await contracts(c);
    await ok(c.post("/api/findings/acknowledge", { finding: left!.target.type === "finding" ? left!.target.id : "", reason: "App does not read the total." }));
    expect(await contracts(c)).toEqual([]);

    const other = client(brokenShop());
    await ok(other.patch("/api/rules-settings", { overrides: { "contract/breaking": { off: true } } }));
    expect(await contracts(other)).toEqual([]);
  });

  it("goes when the import form closes the file, which changes neither the model nor the file", async () => {
    const dir = brokenShop();
    const c = client(dir);
    const onHome = async (): Promise<number> => ((await ok(c.get("/api/home"))) as HomeSummary).projects[0]!.problems.warnings;
    expect(await contracts(c)).toHaveLength(2);
    const before = await onHome();
    writeIntake(dir, { mustNotOpen: ["api/**"] });
    expect(await contracts(c)).toEqual([]);
    expect(await onHome()).not.toBe(before);
  });

  it("is among the home page's keys", async () => {
    const c = client(brokenShop());
    const home = (await ok(c.get("/api/home/notices"))) as HomeNotices;
    const keys = home.projects[0]!.notices.filter((n) => n.kind === "contract");
    expect(keys.map((n) => n.subject).sort()).toEqual((await contracts(c)).map((n) => n.subject).sort());
    expect(keys[0]).not.toHaveProperty("text");
  });
});

describe("a contract that changed, with sign-in on", () => {
  it("is for the owner of the part that uses it, and for everybody where it has none", async () => {
    const dir = brokenShop();
    put(dir, "web", "dp.owner", "architect");
    writeTestUsers(dir, ROLE_USERS);
    const c = client(dir);
    expect(texts(await contracts(await c.as("architect")))).toEqual([APP, WEB]);
    // Web has an owner, so its notice is theirs; App has none.
    expect(texts(await contracts(await c.as("engineer")))).toEqual([APP]);
    expect(texts(await contracts(await c.as("viewer")))).toEqual([APP]);
  });

  it("takes the owner that the part shows from what it is in", async () => {
    const dir = brokenShop();
    put(dir, "shop", "dp.owner", "Engineer");
    writeTestUsers(dir, ROLE_USERS);
    const c = client(dir);
    expect(await contracts(await c.as("architect"))).toEqual([]);
    expect(await contracts(await c.as("engineer"))).toHaveLength(2);
  });

  it("tells a person with a rule nothing of a publisher they cannot see", async () => {
    const guest: RoleDef = { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };
    const dir = brokenShop();
    saveRoles(dir, [...presetRoles(), guest], null);
    writeTestUsers(dir, [...ROLE_USERS, { name: "guest", role: "guest" as never }]);
    const before = client(dir);
    expect(await contracts(await before.as("guest"))).toHaveLength(2);

    new Project(dir).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
      updateElement(ws, sc, "payments", { tags: { Access: "Secret" } });
    });
    const hidden = await client(dir).as("guest");
    expect(await contracts(hidden)).toEqual([]);
    expect(await contracts(await client(dir).as("architect"))).toHaveLength(2);
    const home = (await ok(hidden.get("/api/home/notices"))) as HomeNotices;
    expect(home.projects[0]!.notices.filter((n) => n.kind === "contract")).toEqual([]);
    expect(JSON.stringify(await ok(hidden.get("/api/notices")))).not.toContain("Payments");
  });
});
