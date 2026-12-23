/** The addresses of the Import page and of the guided import (COD-17, ui/src/pages/importRoute.ts): what each shows, round trips of IDs with a slash, a colon, an arrow or a percent sign, and which of them count as another place for the question about unsaved work (`leaves` in unsavedRegistry.ts). */

import { beforeAll, describe, expect, it } from "vitest";
import { importPagePath, importPlace, importRoute, interviewPath, opensAtLevel, type ImportRoute } from "../../ui/src/pages/importRoute.js";

interface Place {
  hub: string | null;
  project: string | null;
  version: string;
  key: string | null;
  page: string | null;
  selection: string | null;
}
// Written for the page's build (imports with no file extension), so it is loaded by a path held in a variable (see save-shortcut.test.ts).
let leaves: (from: Place, to: Place, by?: "app" | "browser") => string[];
let placeOf: (href: string) => Place;
beforeAll(async () => {
  const registry = "../../ui/src/common/unsavedRegistry.js";
  ({ leaves, placeOf } = await import(registry));
});

describe("importRoute", () => {
  it("is null for every other page", () => {
    for (const page of [null, "", "decisions", "decisions/import", "imports", "important", "notes"]) expect(importRoute(page)).toBeNull();
  });

  it("reads the Import page, with or without a level", () => {
    expect(importRoute("import")).toEqual({ view: "page", level: null, container: null });
    expect(importRoute("import/c1")).toEqual({ view: "page", level: "c1", container: null });
    expect(importRoute("import/c2")).toEqual({ view: "page", level: "c2", container: null });
    expect(importRoute("import/c3")).toEqual({ view: "page", level: "c3", container: null });
    expect(importRoute("import/c3/web-app")).toEqual({ view: "page", level: "c3", container: "web-app" });
  });

  it("shows the Import page for an address it does not know, and a container only for C3", () => {
    for (const page of ["import/", "import/c4", "import/interviews", "import/x/y"]) expect(importRoute(page), page).toEqual({ view: "page", level: null, container: null });
    expect(importRoute("import/c2/web-app")).toEqual({ view: "page", level: "c2", container: null });
  });

  it("reads the guided import: where the person left off, a part, a question", () => {
    expect(importRoute("import/interview")).toEqual({ view: "interview", section: null, page: null });
    expect(importRoute("import/interview/")).toEqual({ view: "interview", section: null, page: null });
    expect(importRoute("import/interview/about")).toEqual({ view: "interview", section: "about", page: null });
    expect(importRoute("import/interview/about/")).toEqual({ view: "interview", section: "about", page: null });
    expect(importRoute("import/interview/c1/c1:system:Stripe")).toEqual({ view: "interview", section: "c1", page: "c1:system:Stripe" });
  });

  it("takes everything after the part as the question's ID", () => {
    const page = "c3:api:part:src/api/a b/c";
    expect(importRoute(`import/interview/c3:api/${page}`)).toEqual({ view: "interview", section: "c3:api", page });
  });
});

describe("importPagePath", () => {
  const routes: ImportRoute[] = [
    { view: "page", level: null, container: null },
    { view: "page", level: "c2", container: null },
    { view: "page", level: "c3", container: null },
    { view: "page", level: "c3", container: "web/app" },
    { view: "interview", section: null, page: null },
    { view: "interview", section: "about", page: null },
    { view: "interview", section: "c1", page: "c1:system:Amazon S3" },
    { view: "interview", section: "c2", page: "c2:api>c2:web~line" },
    { view: "interview", section: "c2", page: "rows:lines" },
    { view: "interview", section: "c3:services/api", page: "c3:services/api:part:src/a%2Fb" },
    { view: "interview", section: "c3:100%", page: "c3:100%/x" },
    { view: "interview", section: "c3:a%2Fb", page: null },
  ];

  it("is read back as the same place", () => {
    for (const r of routes) expect(importRoute(importPagePath(r)), importPagePath(r)).toEqual(r);
  });

  it("survives the address bar: the hash parameter escapes the rest", () => {
    for (const r of routes) {
      const q = new URLSearchParams();
      q.set("p", importPagePath(r));
      expect(importRoute(new URLSearchParams(q.toString()).get("p"))).toEqual(r);
      expect(importRoute(placeOf(`http://127.0.0.1:1/#/d/landscape?${q}`).page)).toEqual(r);
    }
  });

  it("escapes only the part's own slash and percent sign", () => {
    expect(interviewPath()).toBe("import/interview");
    expect(interviewPath("c1")).toBe("import/interview/c1");
    expect(interviewPath("c1", "c1:system:S3/EU")).toBe("import/interview/c1/c1:system:S3/EU");
    expect(interviewPath("c3:a/b%", "x")).toBe("import/interview/c3:a%2Fb%25/x");
    // No part, so no question either.
    expect(interviewPath(null, "x")).toBe("import/interview");
  });
});

describe("an address with a level", () => {
  const page = (p: string) => importRoute(p) as Extract<ImportRoute, { view: "page" }>;
  it("opens the page there, but not when the page wrote the address itself", () => {
    expect(opensAtLevel(page("import/c2"), null)).toBe(true);
    expect(opensAtLevel(page("import/c3/web-app"), null)).toBe(true);
    expect(opensAtLevel(page("import"), null)).toBe(false);
    // A level picked on the page.
    expect(opensAtLevel(page("import/c2"), "import/c2")).toBe(false);
    // Another address typed after that.
    expect(opensAtLevel(page("import/c3/web-app"), "import/c3/api")).toBe(true);
  });
});

describe("the place an address is", () => {
  const at = (page: string | null): Place => ({ hub: null, project: null, version: "main|", key: "landscape", page, selection: null });

  it("importPlace: one place for the Import page whatever level it names, one for each question", () => {
    for (const page of ["import", "import/c1", "import/c2", "import/c3/api", "import/other"]) expect(importPlace(page), page).toBe("import");
    expect(importPlace("import/interview/c1/x")).toBe("import/interview/c1/x");
    expect(importPlace("decisions/0003")).toBe("decisions/0003");
    expect(importPlace(null)).toBeNull();
  });

  it("picking a level leaves nothing, in the app and by Back", () => {
    expect(leaves(at("import"), at("import/c2"))).toEqual([]);
    expect(leaves(at("import/c2"), at("import/c3/api"))).toEqual([]);
    expect(leaves(at("import/c3/api"), at("import"))).toEqual([]);
    // Back still leaves an open dialog, as everywhere.
    expect(leaves(at("import/c2"), at("import"), "browser")).toEqual(["dialog"]);
  });

  it("another question, the way into the guided import and the way out leave the page's texts", () => {
    expect(leaves(at("import/interview/c1/a"), at("import/interview/c1/b"))).toEqual(["page:import", "dialog"]);
    expect(leaves(at("import/interview/c1/a"), at("import/interview/c1"))).toEqual(["page:import", "dialog"]);
    expect(leaves(at("import"), at("import/interview"))).toEqual(["page:import", "dialog"]);
    expect(leaves(at("import/interview/c1/a"), at("import"))).toEqual(["page:import", "dialog"]);
    expect(leaves(at("import/c2"), at(null))).toEqual(["page:import", "dialog"]);
    expect(leaves(at("import/interview/c1/a"), at("import/interview/c1/a"))).toEqual([]);
  });

  it("the Decisions page keeps its rule: each decision is a place", () => {
    expect(leaves(at("decisions/0001"), at("decisions/0002"))).toEqual(["page:decisions", "dialog"]);
    expect(leaves(at("decisions/0001"), { ...at("decisions/0001"), version: "draft:x|base" })).toEqual(["selection", "version", "page:decisions", "dialog"]);
  });
});
