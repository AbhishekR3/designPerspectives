/** `GET /api/contracts` and `POST /api/contracts/checked` (Wave 13): each state, marking and its refusals, drafts, git refs, permissions, and what a person with a "Cannot see" list is told. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACT_SEEN_KEY, storedMarks } from "../../src/core/contractData.js";
import { buildIndex, updateElement } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { PROJECT_PERMISSIONS, type RoleDef } from "../../src/shared/permissions.js";
import type { ContractItem, ContractsResponse, ContractState } from "../../src/shared/types.js";
import { git } from "./commitFixture.js";
import { API, checkedShop, openApi, PAID, PAYMENTS, payShop, write } from "./contractFixture.js";
import { client, ok, type Client } from "./helpers.js";

const list = async (c: Client): Promise<ContractsResponse> => ok(c.get("/api/contracts"));
const itemsOf = (r: ContractsResponse): ContractItem[] => r.contracts.flatMap((c) => c.items);
const states = (r: ContractsResponse): string[] => itemsOf(r).map((i) => `${i.consumer.relationshipId}, ${i.what}: ${i.state}`);
const on = (r: ContractsResponse, relationshipId: string): ContractItem[] => itemsOf(r).filter((i) => i.consumer.relationshipId === relationshipId);
const stateOf = (r: ContractsResponse, relationshipId: string): ContractState[] => on(r, relationshipId).map((i) => i.state);
const asked = (items: ContractItem[]) => items.map(({ id, hash }) => ({ id, hash }));
const mark = (c: Client, relationshipId: string, items: unknown) => c.post("/api/contracts/checked", { relationshipId, items });
const change = (dir: string, post: Record<string, unknown> | null): void =>
  write(dir, "api/payments.json", openApi(post ? { ...PAYMENTS, "POST /api/payments": post } : { "GET /api/payments/{id}": PAYMENTS["GET /api/payments/{id}"]! }));
const marksOn = (dir: string, id: string) => storedMarks(buildIndex(new Project(dir).workspace).rel(id));

describe("GET /api/contracts", () => {
  it("gives each use with its state, and each state is reached", async () => {
    const dir = checkedShop();
    const c = client(dir);
    expect(states(await list(c))).toEqual([
      "web--payments, POST /api/payments: same",
      "web--payments, GET /api/payments/{id}: same",
      "app--payments, POST /api/payments: same",
      "stats--events, Order: same",
    ]);
    expect((await list(c)).contracts.map((x) => [x.relationshipId, x.cannotTell])).toEqual([
      ["web--payments", 1],
      ["orders--events", 0],
    ]);
    change(dir, { id: "string" });
    expect(stateOf(await list(c), "app--payments")).toEqual(["breaking"]);
    change(dir, { ...PAID, extra: "string" });
    expect(stateOf(await list(c), "app--payments")).toEqual(["changed"]);
    write(dir, "api/payments.json", "openapi: 3.0.0");
    expect(stateOf(await list(c), "app--payments")).toEqual(["unreadable"]);
    expect(stateOf(await list(client(payShop())), "app--payments")).toEqual(["unchecked"]);
    const none = await list(client(dir, { codeRoot: path.join(dir, "nowhere") }));
    expect(stateOf(none, "app--payments")).toEqual(["not-checked"]);
    expect(none.notChecked).toContain("Contract files were not checked");
  });
});

describe("POST /api/contracts/checked", () => {
  it("marks what was shown, and answers with the new list", async () => {
    const dir = payShop();
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "Local Git Name"], { cwd: dir });
    const c = client(dir, { now: () => Date.parse("2026-12-27T10:00:00Z") });
    const before = await list(c);
    const answer: ContractsResponse = await ok(mark(c, "web--payments", asked(on(before, "web--payments"))));
    expect(stateOf(answer, "web--payments")).toEqual(["same", "same"]);
    expect(stateOf(answer, "app--payments")).toEqual(["unchecked"]);
    // Sign-in off: the name git has in the folder, as on an acknowledgement.
    expect(on(answer, "web--payments")[0]!.checked).toEqual({ by: "Local Git Name", date: "2026-12-27" });
    expect(marksOn(dir, "web--payments")).toHaveLength(2);
    expect(marksOn(dir, "web--payments")[0]!.by).toBe("Local Git Name");
  });

  it("is one step of undo, and redo makes the same mark again", async () => {
    const dir = payShop();
    const c = client(dir);
    const file = path.join(dir, "architecture", "workspace.json");
    const before = fs.readFileSync(file, "utf-8");
    await ok(mark(c, "web--payments", asked(on(await list(c), "web--payments"))));
    const marked = fs.readFileSync(file, "utf-8");
    await ok(c.post("/api/undo", {}));
    expect(fs.readFileSync(file, "utf-8")).toBe(before);
    expect(stateOf(await list(c), "web--payments")).toEqual(["unchecked", "unchecked"]);
    await ok(c.post("/api/redo", {}));
    expect(fs.readFileSync(file, "utf-8")).toBe(marked);
    expect(stateOf(await list(c), "web--payments")).toEqual(["same", "same"]);
  });

  it('an operation that is gone is marked with the fingerprint "gone", and its mark goes', async () => {
    const dir = checkedShop();
    change(dir, null);
    const c = client(dir);
    const gone = on(await list(c), "app--payments");
    expect(gone.map((i) => [i.state, i.hash])).toEqual([["breaking", "gone"]]);
    await ok(mark(c, "app--payments", asked(gone)));
    expect(marksOn(dir, "app--payments")).toHaveLength(0);
  });

  it("is a 409 when the contract changed since it was shown, or is not there, and nothing is written", async () => {
    const dir = payShop();
    const c = client(dir);
    const shown = asked(on(await list(c), "app--payments"));
    change(dir, { id: "string" });
    const moved = await mark(c, "app--payments", shown);
    expect([moved.status, moved.json().detail]).toEqual([409, "POST /api/payments changed since you looked at it. Look at it again, then mark it as checked."]);
    const unknown = await mark(c, "app--payments", [{ id: "0000000000000000", hash: "1:x" }]);
    expect([unknown.status, unknown.json().detail]).toEqual([409, "That contract is not here any more. Look at the list again."]);
    expect(marksOn(dir, "app--payments")).toHaveLength(0);
  });

  it("is a 422 for a body that is not right, and for a thing dP cannot read", async () => {
    const dir = payShop();
    const c = client(dir);
    const [item] = asked(on(await list(c), "app--payments"));
    const bodies: unknown[] = [
      {},
      { relationshipId: "app--payments", items: [] },
      { relationshipId: "app--payments", items: Array.from({ length: 61 }, (_, i) => ({ id: `i${i}`, hash: null })) },
      { relationshipId: "app--payments", items: [item], by: "Mallory" },
      { relationshipId: "app--payments", items: [{ ...item, date: "2000-01-01" }] },
      { relationshipId: "app--payments", items: [{ id: item!.id }] },
      { relationshipId: "app--payments", items: [{ id: 1, hash: item!.hash }] },
      { relationshipId: "app--payments", items: [{ id: item!.id, hash: "x".repeat(101) }] },
      { relationshipId: "app--payments", items: [item, item] },
      { relationshipId: 5, items: [item] },
    ];
    for (const body of bodies) expect((await c.post("/api/contracts/checked", body)).status, JSON.stringify(body)).toBe(422);
    expect(marksOn(dir, "app--payments")).toHaveLength(0);
    const checked = checkedShop();
    write(checked, "api/payments.json", "nope");
    const later = client(checked);
    const unreadable = await mark(later, "app--payments", asked(on(await list(later), "app--payments")));
    expect(unreadable.status).toBe(422);
    expect(unreadable.json().detail).toContain("cannot be marked as checked");
  });

  it("is refused on a read-only server and on a git version, and marks in a draft only there", async () => {
    const dir = payShop();
    git(dir, "init", "-q", "-b", "main", "--template=");
    git(dir, "add", "-A");
    git(dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "start");
    const c = client(dir);
    const items = asked(on(await list(c), "app--payments"));
    expect((await mark(client(dir, { readOnly: true }), "app--payments", items)).status).toBe(403);
    expect(stateOf(await list(c.at("ref:HEAD")), "app--payments")).toEqual(["unchecked"]);
    expect((await mark(c.at("ref:HEAD"), "app--payments", items)).status).toBe(403);
    const id = (await ok(c.post("/api/drafts", { title: "Try" }))).id as string;
    await ok(mark(c.at(`draft:${id}`), "app--payments", items));
    expect(stateOf(await list(c.at(`draft:${id}`)), "app--payments")).toEqual(["same"]);
    expect(stateOf(await list(c), "app--payments")).toEqual(["unchecked"]);
  });

  it("takes the permission edit, and names the signed-in person", async () => {
    const dir = payShop();
    const c = client(dir, { users: true });
    const [viewer, architect] = [await c.as("viewer"), await c.as("architect")];
    const items = asked(on(await list(viewer), "app--payments"));
    expect((await mark(c, "app--payments", items)).status).toBe(401);
    const no = await mark(viewer, "app--payments", items);
    expect(no.status).toBe(403);
    expect(no.json().detail).toContain("`edit`");
    const answer: ContractsResponse = await ok(mark(architect, "app--payments", items));
    expect(on(answer, "app--payments")[0]!.checked).toMatchObject({ by: "architect" });
    expect(marksOn(dir, "app--payments")[0]!.by).toBe("architect");
  });
});

describe('for a person with a "Cannot see" list', () => {
  const GUEST: RoleDef = { id: "guest", name: "Guest", permissions: [...PROJECT_PERMISSIONS], defaultLens: "architect", cannotSee: ["Access: Secret"] };

  /** The shop with sign-in on, in which `hide` carries a tag that the guest cannot see. */
  async function place(dir: string, hide: string): Promise<{ gina: Client; ada: Client }> {
    new Project(dir).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
      updateElement(ws, sc, hide, { tags: { Access: "Secret" } });
    });
    saveRoles(dir, [...presetRoles(), GUEST], null);
    const c = client(dir, {
      users: [
        { name: "ada", role: "architect" },
        { name: "gina", role: "guest" as never },
      ],
    });
    return { gina: await c.as("gina"), ada: await c.as("ada") };
  }

  it("marks what they see, and a hidden contract is as one that never was", async () => {
    const dir = payShop();
    const { gina, ada } = await place(dir, "app");
    const all = await list(ada);
    const seen = await list(gina);
    expect(states(seen)).toEqual(["web--payments, POST /api/payments: unchecked", "web--payments, GET /api/payments/{id}: unchecked", "stats--events, Order: unchecked"]);
    expect(JSON.stringify(seen)).not.toMatch(/\bApp\b|app--payments/);
    const hidden = await mark(gina, "app--payments", asked(on(all, "app--payments")));
    const never = await mark(gina, "no--such", asked(on(all, "app--payments")));
    expect([hidden.status, hidden.json()]).toEqual([409, never.json()]);
    const answer: ContractsResponse = await ok(mark(gina, "web--payments", asked(on(seen, "web--payments"))));
    expect(stateOf(answer, "web--payments")).toEqual(["same", "same"]);
    expect(JSON.stringify(answer)).not.toMatch(/\bApp\b|app--payments/);
    expect(marksOn(dir, "web--payments").map((m) => m.by)).toEqual(["gina", "gina"]);
    expect(marksOn(dir, "app--payments")).toHaveLength(0);
  });

  it("is not told what a file that moved was called; marks it as it is now, and what they cannot see stays", async () => {
    const dir = checkedShop();
    const { gina, ada } = await place(dir, "app");
    fs.renameSync(path.join(dir, "api/payments.json"), path.join(dir, "api/pay.json"));
    write(dir, "api/pay.json", openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    await ok(ada.patch("/api/relationships/web--payments", { contract: [{ ...API, file: "api/pay.json" }] }));
    const seen = await list(gina);
    // Those who see everything are told what changed since the old file; the guest only that nobody has checked this one.
    expect(stateOf(await list(ada), "web--payments")).toEqual(["breaking", "same"]);
    expect(stateOf(seen, "web--payments")).toEqual(["unchecked", "unchecked"]);
    expect(JSON.stringify(seen)).not.toContain("api/payments.json");
    const answer: ContractsResponse = await ok(mark(gina, "web--payments", asked(on(seen, "web--payments"))));
    expect(stateOf(answer, "web--payments")).toEqual(["same", "same"]);
    expect(stateOf(await list(ada), "web--payments")).toEqual(["same", "same"]);
    // What they could not see was not taken away with what they did.
    expect(marksOn(dir, "app--payments")).toHaveLength(1);
    expect(new Project(dir).loadErrors).toEqual([]);
    expect(buildIndex(new Project(dir).workspace).rel("web--payments").properties?.[CONTRACT_SEEN_KEY]).toContain("api/pay.json");
  });

  it("is told nothing of a contract whose producer is hidden", async () => {
    const dir = payShop();
    const { gina } = await place(dir, "payments");
    const seen = await list(gina);
    expect(seen.contracts.map((c) => c.relationshipId)).toEqual(["orders--events"]);
    expect(JSON.stringify(seen)).not.toMatch(/payments/i);
  });
});
