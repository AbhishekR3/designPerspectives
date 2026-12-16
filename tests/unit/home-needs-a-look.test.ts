/** The home page lists one line per decision that needs a look, so its count equals the top-bar badge's (CAN-10, HUB-03). */
import { describe, expect, it } from "vitest";
import { decisionNeedsLook, isoDay } from "../../src/shared/decisionAlerts.js";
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
});
