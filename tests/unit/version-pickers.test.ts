/** The pure rules of choosing the version shown and the one it is compared with (DRF-04, Wave 9): what is kept and offered, the words beside Apply, the version in an address, and what a change of version leaves behind. */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * The page's own modules are loaded by a path held in a variable: they are written for the page's build (imports with no file
 * extension), which the one-pass typecheck of the server, the tests and the scripts does not accept when it reads them.
 * The shapes below are what these tests use.
 */
interface Place {
  hub: string | null;
  project: string | null;
  version: string;
  key: string | null;
  page: string | null;
  selection: string | null;
}
type State = { git?: { refs: string[] } | null; model: { ref: string }; compare: { against: string } | null; drafts: { id: string; title: string }[] };
let keptCompare: (model: string, compare: string | null) => string | null;
let gitRefs: (state: { git?: { refs: string[] } | null }, recent: { m: string; c?: string }[], onScreen?: (string | null)[]) => string[];
let fixedComparisons: (model: string) => { value: string; label: string }[];
let applyNote: (state: State) => string | null;
let notShown: (what: "open" | "compare with", ref: string, why: string, drafts?: { id: string; title: string }[]) => string;
let draftTip: (d: { id: string; title: string; description: string; partial?: true }) => string;
let versionKey: (model: string, compare: string | null) => string;
let placeOf: (href: string, selection?: string | null) => Place;
let leaves: (from: Place, to: Place) => string[];
let fromHash: () => { key: string | null; model: string; compare: string | null; page: string | null };

const location = { hash: "" };
beforeAll(async () => {
  // The navigation module reads the address when it is loaded.
  vi.stubGlobal("window", { location });
  const versions = "../../ui/src/common/versions.js";
  const registry = "../../ui/src/common/unsavedRegistry.js";
  const navigation = "../../ui/src/hooks/useNavigation.js";
  ({ keptCompare, gitRefs, fixedComparisons, applyNote, notShown, draftTip } = await import(versions));
  ({ versionKey, placeOf, leaves } = await import(registry));
  ({ fromHash } = await import(navigation));
});
afterAll(() => void vi.unstubAllGlobals());

const read = (hash: string) => {
  location.hash = hash;
  return fromHash();
};

describe("the comparison that stays", () => {
  it("is never a version with itself", () => {
    for (const v of ["main", "draft:a", "ref:v1"]) expect(keptCompare(v, v), v).toBeNull();
  });

  it("keeps another draft, a git version or main", () => {
    expect(keptCompare("draft:a", "draft:b")).toBe("draft:b");
    expect(keptCompare("main", "draft:b")).toBe("draft:b");
    expect(keptCompare("ref:v1", "ref:v2")).toBe("ref:v2");
    expect(keptCompare("draft:a", "main")).toBe("main");
  });

  it("keeps the start of a draft for a draft only", () => {
    expect(keptCompare("draft:a", "base")).toBe("base");
    expect(keptCompare("main", "base")).toBeNull();
    expect(keptCompare("ref:v1", "base")).toBeNull();
  });

  it("is nothing when nothing was compared", () => {
    expect(keptCompare("draft:a", null)).toBeNull();
  });
});

describe("a version that cannot be shown", () => {
  const drafts = [
    { id: "plan", title: "Plan B" },
    { id: "hidden-0a", title: "A draft with parts you cannot see" },
  ];

  it("is named by its title when it is a draft that is gone, also where the server does not repeat the ID", () => {
    expect(notShown("open", "draft:plan", 'No draft "plan".', drafts)).toBe('The draft "Plan B" is gone: it may have been applied or discarded.');
    expect(notShown("open", "draft:plan", "This draft is not there any more.", drafts)).toBe('The draft "Plan B" is gone: it may have been applied or discarded.');
    // The one that is missing is the one compared with.
    expect(notShown("open", "draft:other", 'No draft "plan".', drafts)).toBe('The draft "Plan B" is gone: it may have been applied or discarded.');
  });

  it("has the ID, once, when the page never knew the draft, and then it may never have been there", () => {
    expect(notShown("compare with", "draft:nope", 'No draft "nope".', drafts)).toBe('There is no draft "nope": it may have been applied or discarded.');
    expect(notShown("open", "draft:nope", 'No draft "nope".')).toBe('There is no draft "nope": it may have been applied or discarded.');
  });

  it("has the server's reason for everything else, with one full stop", () => {
    expect(notShown("open", "ref:v9", 'No git commit "v9".')).toBe('Could not open git version "v9": No git commit "v9".');
    expect(notShown("compare with", "ref:v9", "Not a git repository")).toBe('Could not compare with git version "v9": Not a git repository.');
    expect(notShown("open", "draft:plan", "The model of this draft is gone (workspace.json in its folder).", drafts)).toBe(
      'Could not open draft "plan": The model of this draft is gone (workspace.json in its folder).',
    );
  });
});

describe("the git names offered", () => {
  it("are the repository's, then those typed before, then those on screen, each once", () => {
    const recent = [
      { m: "ref:v3", c: "ref:main" },
      { m: "draft:a", c: "ref:v4" },
    ];
    expect(gitRefs({ git: { refs: ["main", "v1"] } }, recent, ["ref:HEAD~2", "ref:v1", null, "draft:a"])).toEqual(["main", "v1", "v3", "v4", "HEAD~2"]);
  });

  it("are those typed before when the repository lists none, and none at all for none", () => {
    expect(gitRefs({ git: null }, [{ m: "ref:v3" }])).toEqual(["v3"]);
    expect(gitRefs({}, [{ m: "main", c: "base" }])).toEqual([]);
  });
});

describe("the comparisons always offered", () => {
  const values = (model: string) => fixedComparisons(model).map((o) => o.value);

  it("offers on main nothing but Nothing: never main with itself", () => {
    expect(values("main")).toEqual([""]);
  });

  it("offers a draft where it started and main as it is now", () => {
    expect(values("draft:a")).toEqual(["", "base", "main"]);
    // The words of the comparison itself (`src/server/routeContext.ts`): one name for one thing.
    expect(fixedComparisons("draft:a")[1]!.label).toBe("The main model when the draft was made");
    expect(fixedComparisons("draft:a")[2]!.label).toBe("Main model as it is now");
  });

  it("offers a git version the main model, and no base", () => {
    expect(values("ref:v1")).toEqual(["", "main"]);
    expect(fixedComparisons("ref:v1")[1]!.label).toBe("Main model");
  });
});

describe("the tooltip of a draft in the list", () => {
  it("has the title, the description and the folder", () => {
    expect(draftTip({ id: "sepa", title: "SEPA", description: "Faster" })).toBe("SEPA\nFaster\nDraft in architecture/drafts/sepa/");
    expect(draftTip({ id: "sepa", title: "SEPA", description: "" })).toBe("SEPA\nDraft in architecture/drafts/sepa/");
  });

  it("names no folder for a draft with parts that the person cannot see: its ID is a stand-in", () => {
    expect(draftTip({ id: "hidden-1a2b", title: "A draft with parts you cannot see", description: "", partial: true })).toBe("A draft with parts you cannot see");
  });
});

describe("the words beside Apply", () => {
  const drafts = [
    { id: "a", title: "Cards" },
    { id: "b", title: "SEPA" },
  ];
  const state = (ref: string, against: string | null): State => ({ model: { ref }, compare: against === null ? null : { against }, drafts });

  it("say which of two compared drafts goes into the main model", () => {
    expect(applyNote(state("draft:a", "draft:b"))).toBe('Applies "Cards" to the main model. "SEPA" does not change.');
    expect(applyNote(state("draft:b", "draft:a"))).toBe('Applies "SEPA" to the main model. "Cards" does not change.');
  });

  it("name a draft that is not listed by its ID", () => {
    expect(applyNote(state("draft:a", "draft:gone"))).toBe('Applies "Cards" to the main model. "gone" does not change.');
  });

  it("say nothing unless a draft is compared with another draft", () => {
    for (const [ref, against] of [
      ["draft:a", null],
      ["draft:a", "base"],
      ["draft:a", "main"],
      ["draft:a", "ref:v1"],
      ["main", "draft:b"],
      ["ref:v1", "draft:b"],
    ] as const)
      expect(applyNote(state(ref, against)), `${ref} against ${against}`).toBeNull();
  });
});

describe("the version in an address", () => {
  it("has no comparison when the version is compared with itself", () => {
    expect(read("#/d/landscape?m=draft%3Aa&c=draft%3Aa")).toMatchObject({ model: "draft:a", compare: null });
    expect(read("#/d/landscape?c=main")).toMatchObject({ model: "main", compare: null });
    expect(versionKey("draft:a", "draft:a")).toBe(versionKey("draft:a", null));
  });

  it("keeps another draft as the comparison", () => {
    expect(read("#/d/landscape?m=draft%3Aa&c=draft%3Ab")).toMatchObject({ model: "draft:a", compare: "draft:b" });
    expect(versionKey("draft:a", "draft:b")).not.toBe(versionKey("draft:a", null));
    expect(versionKey("draft:a", "draft:b")).not.toBe(versionKey("draft:b", "draft:a"));
  });

  it("names the characteristics page and its part, under a diagram or on its own", () => {
    expect(read("#/d/containers-shop?p=characteristics%2Fweb&m=draft%3Aa")).toMatchObject({ key: "containers-shop", page: "characteristics/web", model: "draft:a" });
    expect(read("#/characteristics/web?c=ref%3Av1")).toMatchObject({ key: null, page: "characteristics/web", model: "main", compare: "ref:v1" });
    expect(read("#/characteristics")).toMatchObject({ key: null, page: "characteristics" });
    expect(placeOf("http://x/#/characteristics/web?m=draft%3Aa").page).toBe("characteristics/web");
  });
});

describe("unsaved work on the characteristics page", () => {
  const at = (hash: string) => placeOf(`http://x/${hash}`);
  const page = "#/d/landscape?p=characteristics%2Fweb";

  it("is left by another version, another comparison, another part and by closing the page", () => {
    for (const to of [`${page}&m=draft%3Aa`, `${page}&c=ref%3Av1`, "#/d/landscape?p=characteristics%2Fdb", "#/d/landscape"]) expect(leaves(at(page), at(to)), to).toContain("page:characteristics");
  });

  it("is not left by the same place", () => {
    expect(leaves(at(page), at(page))).not.toContain("page:characteristics");
  });
});
