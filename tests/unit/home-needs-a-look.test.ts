/** The home page lists one line per decision that needs a look, so its count equals the top-bar badge's and the notices' decision count, and names broken contracts first in the line of the findings (CAN-10, HUB-03, Wave 34, Wave 13). */
import { describe, expect, it } from "vitest";
import { decisionFlags, decisionNeedsLook, isoDay } from "../../src/shared/decisionAlerts.js";
import { checkedShop, openApi, PAYMENTS, write } from "./contractFixture.js";
import { client, ok } from "./helpers.js";

describe("home page needs a look", () => {
  it("gives the same decision count as the badge, a proposed-only decision included, one line per decision", async () => {
    const c = client();
    const plain = await ok(c.post("/api/decisions", { title: "Only proposed" }));
    const two = await ok(c.post("/api/decisions", { title: "Proposed and overdue", reviewBy: "2020-01-01" }));
    const state = await ok(c.get("/api/state"));
    const now = isoDay();
    const badge = state.decisions.filter((d: any) => decisionNeedsLook(d, now));
    expect(badge.some((d: any) => d.id === plain.id)).toBe(true);
    const home = await ok(c.get("/api/home"));
    const lines = home.attention.filter((a: any) => a.kind === "decision");
    expect(lines).toHaveLength(badge.length);
    expect(lines.filter((a: any) => a.target.id === two.id)).toHaveLength(1);
    expect(lines.find((a: any) => a.target.id === two.id)).toMatchObject({ severity: "warn" });
    expect(lines.find((a: any) => a.target.id === plain.id)).toMatchObject({ severity: "info" });
  });

  it("takes the server's day for the state, so a review due today counts in both", async () => {
    const c = client();
    const made = await ok(c.post("/api/decisions", { title: "Review today", reviewBy: isoDay() }));
    const state = await ok(c.get("/api/state"));
    expect(state.today).toBe(isoDay());
    const d = state.decisions.find((x: any) => x.id === made.id);
    expect(decisionFlags(d, state.today).some((f) => f.kind === "review")).toBe(true);
    const home = await ok(c.get("/api/home"));
    expect(home.attention.find((a: any) => a.kind === "decision" && a.target.id === made.id)).toMatchObject({ severity: "warn" });
  });

  it("leaves 'proposed' out of the line when a warning already explains it", async () => {
    const c = client();
    const made = await ok(c.post("/api/decisions", { title: "Late proposal", reviewBy: "2020-01-01" }));
    const home = await ok(c.get("/api/home"));
    const line = home.attention.filter((a: any) => a.kind === "decision" && a.target.id === made.id);
    expect(line).toHaveLength(1);
    expect(line[0].text).toContain("review was due");
    expect(line[0].text).not.toContain("proposed");
  });

  it("gives the same decision count in the notices as the badge and the home page, flag for flag", async () => {
    const c = client();
    await ok(c.post("/api/decisions", { title: "Only proposed" }));
    await ok(c.post("/api/decisions", { title: "Proposed and overdue", reviewBy: "2020-01-01" }));
    const item = await ok(c.post("/api/checklist", { text: "It stays small", kind: "assumption" }));
    const cited = await ok(c.post("/api/decisions", { title: "Rests on an assumption", assumptions: [item.id] }));
    await ok(c.patch(`/api/checklist/${item.id}`, { status: "wrong" }));
    const state = await ok(c.get("/api/state"));
    const now = isoDay();
    const badge = state.decisions.filter((d: any) => decisionNeedsLook(d, now));
    const home = (await ok(c.get("/api/home"))).attention.filter((a: any) => a.kind === "decision");
    const notices = (await ok(c.get("/api/notices"))).notices.filter((n: any) => n.kind === "decision");
    expect(badge.length).toBeGreaterThan(3);
    expect(notices).toHaveLength(badge.length);
    expect(notices).toHaveLength(home.length);
    expect(notices.map((n: any) => n.target.id).sort()).toEqual(badge.map((d: any) => d.id).sort());
    expect(notices.map((n: any) => n.subject).sort()).toEqual(badge.map((d: any) => `decision:${d.id}`).sort());
    // The wrong assumption is a flag in all three.
    const flags = decisionFlags({ ...state.decisions.find((d: any) => d.id === cited.id), assumptionsWrong: [item.id] }, now);
    expect(flags.some((f) => f.kind === "assumption")).toBe(true);
    expect(notices.find((n: any) => n.target.id === cited.id).text).toContain("An assumption it rests on was marked wrong");
    // A decision with no flag is in none of them.
    const plain = state.decisions.filter((d: any) => !decisionNeedsLook(d, now));
    for (const d of plain) expect(notices.some((n: any) => n.target.id === d.id)).toBe(false);
  });
});

describe("home page, the line of the findings", () => {
  it("names the contracts that can break a consumer first, each contract once, and counts each finding once", async () => {
    const dir = checkedShop();
    const c = client(dir);
    const line = async () => (await ok(c.get("/api/home"))).attention.find((a: any) => a.kind === "finding");
    expect((await line())?.text ?? "").not.toContain("contract");
    // Web and App use the answer that lost its total: two findings, one contract.
    write(dir, "api/payments.json", openApi({ ...PAYMENTS, "POST /api/payments": { id: "string" } }));
    const open = (await ok(c.get("/api/findings"))).findings.filter((f: any) => !f.acknowledged && f.severity !== "info");
    expect(open.filter((f: any) => f.rule === "contract/breaking")).toHaveLength(2);
    expect((await line()).text).toBe(`${open.length} findings to look at: 1 contract changed in a way that can break a consumer`);
  });
});
