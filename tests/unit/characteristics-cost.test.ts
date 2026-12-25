/** Stage A3: architecture characteristics (ratings 1 to 5 in steps of 0.25) and cost line items with roll-up. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULT_CHARACTERISTICS, emptySidecar, makeLens, sidecarData } from "../../src/core/designPerspectivesFile.js";
import { errors } from "../../src/core/validate.js";
import { diagramCost } from "../../ui/src/diagramCost.js";
import { buildIndex, CHARS_KEY, setJson } from "../../src/core/modelEdits.js";
import { dumpWorkspace } from "../../src/core/workspace.js";
import { withoutPerson } from "../../src/shared/characteristics.js";
import { client, Client, demoDir, demoWs, element, ok } from "./helpers.js";

describe("characteristics and cost", () => {
  test("default characteristics and cost settings", async () => {
    const s = await ok(client().get("/api/state"));
    const names = s.characteristics.map((c: any) => c.name);
    for (const n of ["Scalability", "Deployability", "Testability"]) expect(names).toContain(n);
    expect(s.costSettings.currency).toBe("USD");
    expect(s.costSettings.bands[s.costSettings.bands.length - 1].max).toBeNull();
    expect(s.sections).toContain("characteristics");
    expect(s.sections).toContain("cost");
  });

  test("rate characteristics", async () => {
    const c = client();
    await ok(
      c.patch("/api/elements/web-application", {
        characteristics: [
          { name: "Scalability", rating: 4, driving: true, note: " stateless " },
          { name: "Testability", rating: "2" },
          { name: "Security" }, // nothing set: dropped
        ],
      }),
    );
    const rated = (await element(c, "web-application")).characteristics;
    // Who set the stars and when are in the rows too (Wave 9), and differ on every machine.
    expect(withoutPerson(rated)).toEqual([
      { name: "Scalability", rating: 4, driving: true, note: "stateless" },
      { name: "Testability", rating: 2 },
    ]);
    for (const row of rated) expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const rows of [[{ name: "Scalability", rating: 6 }], [{ name: "Scalability", rating: "high" }], [{ name: "Prettiness", rating: 3 }]]) {
      expect((await c.patch("/api/elements/web-application", { characteristics: rows })).status).toBe(422);
    }
  });

  test("ratings are 1 to 5 in steps of 0.25 and are never rounded", async () => {
    const c = client();
    for (const rating of [1, 1.25, 3.5, "3.75", 5]) {
      await ok(c.patch("/api/elements/web-application", { characteristics: [{ name: "Scalability", rating }] }));
      expect(withoutPerson((await element(c, "web-application")).characteristics)).toEqual([{ name: "Scalability", rating: Number(rating) }]);
    }
    for (const rating of [0.3, 3.1, 5.25, 0.75, 6, 0, "high", true]) {
      const res = await c.patch("/api/elements/web-application", { characteristics: [{ name: "Scalability", rating }] });
      expect(res.status, String(rating)).toBe(422);
      expect(res.text).toContain("steps of 0.25");
    }
    expect(withoutPerson((await element(c, "web-application")).characteristics)).toEqual([{ name: "Scalability", rating: 5 }]);
  });

  test("a stored rating that is not a quarter step is reported, and does not block edits to other rows", async () => {
    const dir = demoDir();
    const ws = demoWs(dir);
    setJson(buildIndex(ws).elements.get("web-application")!, CHARS_KEY, [{ name: "Security", rating: 3.1 }]);
    fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), dumpWorkspace(ws));
    expect(errors(ws, emptySidecar()).filter((e) => e.includes("rating of"))).toEqual([expect.stringContaining('"Web Application" has a rating of 3.1 for Security')]);
    const c = client(dir);
    await ok(
      c.patch("/api/elements/web-application", {
        characteristics: [
          { name: "Security", rating: 3.1 },
          { name: "Scalability", driving: true },
        ],
      }),
    );
    expect((await element(c, "web-application")).characteristics).toEqual([
      { name: "Security", rating: 3.1 },
      { name: "Scalability", driving: true },
    ]);
    const res = await c.patch("/api/elements/web-application", { characteristics: [{ name: "Security", rating: 3.2 }] });
    expect(res.status).toBe(422);
  });

  test("cost items, total and roll-up", async () => {
    const c = client();
    await ok(c.patch("/api/elements/sign-in-controller", { cost: [{ item: "Licence", monthly: "12.5" }] }));
    const api = await element(c, "api-application");
    const own = api.cost.reduce((a: number, x: any) => a + x.monthly, 0);
    expect(api.costTotal).toBe(own);
    expect(api.costRollup).toBe(Math.round((own + 12.5) * 100) / 100);
    const system = await element(c, "internet-banking-system");
    expect(system.costTotal).toBe(0);
    expect(system.costRollup).toBeGreaterThanOrEqual(api.costRollup);
    expect((await c.patch("/api/elements/web-application", { cost: [{ item: "x", monthly: -1 }] })).status).toBe(422);
    expect((await c.patch("/api/elements/web-application", { cost: [{ item: "", monthly: 5 }] })).status).toBe(422);
    await ok(c.patch("/api/elements/web-application", { cost: [{ item: "", monthly: "" }] }));
    expect((await element(c, "web-application")).cost).toEqual([]);
  });

  test("rename and remove characteristics", async () => {
    const dir = demoDir();
    const c = new Client(dir);
    const defs = (await ok(c.get("/api/state"))).characteristics;
    const body: any[] = [];
    for (const d of defs) {
      if (d.name === "Testability") continue; // removed
      if (d.name === "Scalability") body.push({ name: "Scale", description: d.description, previousName: "Scalability" });
      else body.push(d);
    }
    body.push({ name: "Observability", description: "How well it can be monitored." });
    await ok(c.put("/api/characteristics", body));
    const names = (await element(c, "api-application")).characteristics.map((r: any) => r.name);
    expect(names).toContain("Scale");
    expect(names).not.toContain("Scalability");
    expect(names).not.toContain("Testability");
    const sc = JSON.parse(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8"));
    expect(sc.characteristics.some((x: any) => x.name === "Observability")).toBe(true);
    expect((await c.put("/api/characteristics", [{ name: "A" }, { name: "A" }])).status).toBe(422);
  });

  test("cost settings", async () => {
    const c = client();
    const s = (await ok(c.get("/api/state"))).costSettings;
    s.currency = "EUR";
    s.bands[1].max = 50;
    await ok(c.put("/api/cost-settings", s));
    expect((await ok(c.get("/api/state"))).costSettings.currency).toBe("EUR");
    const unordered = {
      currency: "EUR",
      bands: [
        { name: "A", max: 10, color: "#000000" },
        { name: "B", max: 5, color: "#000000" },
        { name: "C", color: "#000000" },
      ],
    };
    expect((await c.put("/api/cost-settings", unordered)).status).toBe(422);
    expect((await c.put("/api/cost-settings", { currency: "EUR", bands: [{ name: "A", max: 10, color: "#000000" }] })).status).toBe(422);
  });

  test("defaults are not written", () => {
    let data = sidecarData(emptySidecar());
    expect(data).not.toHaveProperty("characteristics");
    expect(data).not.toHaveProperty("cost");
    const sc = emptySidecar();
    sc.characteristics = DEFAULT_CHARACTERISTICS.slice(0, 2);
    sc.cost.currency = "GBP";
    data = sidecarData(sc);
    expect((data.characteristics as unknown[]).length).toBe(2);
    expect((data.cost as any).currency).toBe("GBP");
  });

  test("lens default overlay may be cost or a characteristic", () => {
    const ws = demoWs();
    const lensErrors = (lenses: ReturnType<typeof makeLens>[]) => {
      const sc = emptySidecar();
      sc.lenses = lenses;
      return errors(ws, sc).filter((e) => e.includes("Lens"));
    };
    expect(
      lensErrors([
        makeLens({ id: "a", name: "A", defaultOverlay: "@cost" }),
        makeLens({ id: "b", name: "B", defaultOverlay: "@char:Scalability" }),
        makeLens({ id: "c", name: "C", defaultOverlay: "@findings" }),
      ]),
    ).toEqual([]);
    expect(lensErrors([makeLens({ id: "c", name: "C", defaultOverlay: "@char:Nope" })]).some((e) => e.includes("Nope"))).toBe(true);
  });

  test("lens default overlay may be one of the four metric figures, and nothing else after @metric:", () => {
    const ws = demoWs();
    const problemsOf = (defaultOverlay: string) => {
      const sc = emptySidecar();
      sc.lenses = [makeLens({ id: "m", name: "M", defaultOverlay })];
      return errors(ws, sc).filter((e) => e.includes("Lens"));
    };
    for (const f of ["ca", "ce", "instability", "cycle"]) expect(problemsOf(`@metric:${f}`), f).toEqual([]);
    for (const overlay of ["@metric:lcom", "@metric:"]) {
      const found = problemsOf(overlay);
      expect(found, overlay).toEqual([`Lens "M" uses "${overlay}", which is no figure: use @metric:ca, @metric:ce, @metric:instability, @metric:cycle.`]);
    }
  });

  test("create typed element with unique name", async () => {
    const c = client();
    const a = await ok(c.post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Database", archType: "database", uniqueName: true }));
    const el = await element(c, a.id);
    expect([el.name, el.archType]).toEqual(["Database 2", "database"]);
    expect((await c.post("/api/elements", { kind: "container", parentId: "internet-banking-system", name: "Database" })).status).toBe(422);
  });
});

describe("diagram cost", () => {
  test("a diagram shows the cost of its scope; costly boxes around it get their own figure", async () => {
    const c = client();
    const state = await ok(c.get("/api/state"));
    const land = await ok(c.get("/api/diagrams/landscape"));
    const ibs = land.nodes.find((n: any) => n.name === "Internet Banking System");
    const cont = await ok(c.get(`/api/diagrams/${ibs.drillKey}`));

    // The landscape has no scope: the boxes shown add up.
    const sum = Math.round(land.nodes.reduce((s: number, n: any) => s + (n.costRollup ?? 0), 0) * 100) / 100;
    expect(diagramCost(land, state.elements)).toEqual({ total: sum, outside: 0, outsideLabel: "" });

    // The containers of Internet Banking System add up to 8,690; the Mainframe's 9,500 is outside, not inside.
    const own = diagramCost(cont, state.elements);
    expect(own.total).toBe(8690);
    expect(own.outside).toBeGreaterThanOrEqual(9500);
    expect(own.outsideLabel).toBe("Outside this system");
    expect(cont.nodes.reduce((s: number, n: any) => s + (n.costRollup ?? 0), 0)).toBeGreaterThan(own.total);

    // The context diagram of the same system shows the same figure.
    const ctx = await ok(c.get(`/api/diagrams/context-${ibs.id}`));
    expect(diagramCost(ctx, state.elements).total).toBe(8690);

    // Components: a container's own roll-up, with its sibling containers as "outside".
    const api = cont.nodes.find((n: any) => n.name === "API Application");
    const comp = await ok(c.get(`/api/diagrams/${api.drillKey}`));
    const compCost = diagramCost(comp, state.elements);
    expect(compCost.total).toBe(api.costRollup);
    expect(compCost.outsideLabel).toBe("Outside this container");
  });
});
