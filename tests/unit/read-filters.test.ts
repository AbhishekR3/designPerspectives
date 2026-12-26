/** Every route says how it leaves out what a role cannot see (Wave 19, src/server/readFilters.ts): one entry for each route of the app and the hub, no entry without a route, and what is refused for good. */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { SURFACE_FILE, type Surface } from "../../scripts/surface.js";
import { needsWhole, READ_FILTERS } from "../../src/server/readFilters.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import { WITHHELD } from "../../src/shared/permissions.js";

const surface = JSON.parse(fs.readFileSync(SURFACE_FILE, "utf8")) as Surface;
const ROUTES = [...new Set([...surface.routes, ...surface.hubRoutes].map((r) => `${r.method} ${r.path}`))].sort();

describe("the registry of read filters", () => {
  it("has an entry for every route of the app and the hub", () => {
    expect(
      ROUTES.filter((key) => !Object.hasOwn(READ_FILTERS, key)),
      "say in src/server/readFilters.ts how these routes leave out what a person cannot see",
    ).toEqual([]);
  });

  it("has no entry without a route", () => {
    expect(Object.keys(READ_FILTERS).filter((key) => !ROUTES.includes(key))).toEqual([]);
  });

  it("an entry that filters itself says where", () => {
    for (const [key, f] of Object.entries(READ_FILTERS)) if (typeof f === "object") expect(f.own.trim().length, key).toBeGreaterThan(10);
  });

  it("a route nobody declared is refused, as one that needs the whole project", () => {
    expect(needsWhole("GET /api/something-new")).toBe(true);
    expect(needsWhole("GET toString")).toBe(true);
    expect(needsWhole("toString")).toBe(true);
    expect(needsWhole("GET /api/import")).toBe(true);
    expect(needsWhole("GET /api/state")).toBe(false);
  });

  it("the code import, the scan's figures, System Testing, traces, commit and push need the whole project for good", () => {
    const whole = [/ \/api\/import(\/|$)/, / \/api\/metrics\/scan$/, / \/api\/testing(\/|$)/, / \/api\/traces(\/|$)/, / \/api\/commit(\/|$)/, / \/api\/push(\/|$)/, / \/api\/bmo\/command\/accept$/];
    const more = ["POST /api/bmo/conversations/:id/cards", "POST /api/bmo/conversations/:id/draft"];
    const found = ROUTES.filter((key) => whole.some((re) => re.test(key)) || more.includes(key));
    expect(found.length).toBeGreaterThan(40);
    expect(found.filter((key) => READ_FILTERS[key] !== "whole")).toEqual([]);
  });

  it("a change that needs a withheld permission is on a route that is refused anyway, or says nothing about the model", () => {
    const odd = Object.entries(ROUTE_RULES).filter(([key, action]) => (WITHHELD as readonly string[]).includes(action) && !needsWhole(key) && READ_FILTERS[key] !== "none");
    expect(odd).toEqual([]);
  });
});
