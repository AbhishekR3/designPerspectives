/** The home page lists one line per decision that needs a look, so its count equals the top-bar badge's (CAN-10, HUB-03). */
import { describe, expect, it } from "vitest";
import { decisionFlags, decisionNeedsLook, isoDay } from "../../src/shared/decisionAlerts.js";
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
});
