/** "Used by" on a shared resource (Wave 27, MOD-02): `usedByIndex` and the three-user threshold: distinct sources, lines into a child, lines from inside, people, an ancestor's line, and the demo's three marked elements. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSharedResource, subtreeOf, USED_BY_MIN, usedByIndex, type UsedByElement, type UsedByRelationship } from "../../src/shared/usedBy.js";
import { client, demoDir, ok } from "./helpers.js";
import { readFolder } from "./exportFixture.js";

type K = UsedByElement["kind"];
const el = (id: string, kind: K = "softwareSystem", parentId: string | null = null): UsedByElement => ({ id, kind, parentId }) as UsedByElement;
const line = (s: string, d: string): UsedByRelationship => ({ sourceId: s, destinationId: d });
const users = (elements: UsedByElement[], relationships: UsedByRelationship[], id: string) => usedByIndex(elements, relationships).get(id) ?? [];

describe("the threshold", () => {
  const target = el("db");
  const callers = ["a", "b", "c", "d"].map((id) => el(id));

  it("is three users", () => {
    expect(USED_BY_MIN).toBe(3);
    const two = usedByIndex([target, ...callers], [line("a", "db"), line("b", "db")]);
    expect(two.get("db")).toEqual(["a", "b"]);
    expect(isSharedResource(two, "db")).toBe(false);
    const three = usedByIndex([target, ...callers], [line("a", "db"), line("b", "db"), line("c", "db")]);
    expect(isSharedResource(three, "db")).toBe(true);
    const four = usedByIndex([target, ...callers], [line("a", "db"), line("b", "db"), line("c", "db"), line("d", "db")]);
    expect(four.get("db")).toEqual(["a", "b", "c", "d"]);
    expect(isSharedResource(four, "db")).toBe(true);
  });

  it("an element nobody uses is not in the index, and reads as no users", () => {
    const index = usedByIndex([target, ...callers], [line("a", "db")]);
    expect(index.has("b")).toBe(false);
    expect(isSharedResource(index, "b")).toBe(false);
    expect(isSharedResource(index, "nope")).toBe(false);
  });
});

describe("distinct sources", () => {
  it("two lines from one source count once", () => {
    const elements = [el("db"), el("a"), el("b"), el("c")];
    const rels = [line("a", "db"), line("a", "db"), line("b", "db")];
    expect(users(elements, rels, "db")).toEqual(["a", "b"]);
    expect(isSharedResource(usedByIndex(elements, rels), "db")).toBe(false);
    // Two lines from a, one from b and one from c: three users.
    expect(isSharedResource(usedByIndex(elements, [...rels, line("c", "db")]), "db")).toBe(true);
  });

  it("the users are sorted as plain strings, and a source counts as itself, not as the box it is in", () => {
    const elements = [el("db"), el("sys"), el("sys-box", "container", "sys"), el("Z"), el("a")];
    expect(users(elements, [line("sys", "db"), line("sys-box", "db"), line("Z", "db"), line("a", "db")], "db")).toEqual(["Z", "a", "sys", "sys-box"]);
  });
});

describe("lines into a child count for the parent", () => {
  const elements = [el("sys"), el("box", "container", "sys"), el("part", "component", "box"), el("a"), el("b"), el("c")];

  it("a line into a container or a component is a use of each element that holds it", () => {
    const rels = [line("a", "part"), line("b", "box"), line("c", "sys")];
    expect(users(elements, rels, "part")).toEqual(["a"]);
    expect(users(elements, rels, "box")).toEqual(["a", "b"]);
    expect(users(elements, rels, "sys")).toEqual(["a", "b", "c"]);
    expect(isSharedResource(usedByIndex(elements, rels), "sys")).toBe(true);
    expect(isSharedResource(usedByIndex(elements, rels), "box")).toBe(false);
  });

  it("two lines from one source into different children of one element are one user of it", () => {
    const more = [...elements, el("part2", "component", "box")];
    expect(users(more, [line("a", "part"), line("a", "part2")], "box")).toEqual(["a"]);
  });
});

describe("what is not a use", () => {
  it("a line from inside the element does not count for it, and does for the ones outside", () => {
    const elements = [el("sys"), el("box", "container", "sys"), el("other", "container", "sys"), el("part", "component", "box"), el("outside")];
    const rels = [line("part", "box"), line("other", "box"), line("outside", "box")];
    // `part` is inside `box`; `other` is a sibling and counts.
    expect(users(elements, rels, "box")).toEqual(["other", "outside"]);
    // A line from a component of `other` into `box`: a use of `box`, not of `sys` (which holds both).
    const deep = [...elements, el("otherPart", "component", "other")];
    expect(users(deep, [line("otherPart", "box")], "box")).toEqual(["otherPart"]);
    expect(users(deep, [line("otherPart", "box")], "sys")).toEqual([]);
  });

  it("people are not counted, as source or as target", () => {
    const elements = [el("db"), el("ann", "person"), el("bob", "person"), el("cy", "person"), el("sys")];
    expect(usedByIndex(elements, [line("ann", "db"), line("bob", "db"), line("cy", "db")]).size).toBe(0);
    expect(usedByIndex(elements, [line("sys", "ann"), line("db", "bob")]).size).toBe(0);
    expect(users(elements, [line("ann", "db"), line("sys", "db")], "db")).toEqual(["sys"]);
    // A person is never a shared resource, even when three systems talk to them.
    const many = [el("ann", "person"), el("s1"), el("s2"), el("s3")];
    expect(isSharedResource(usedByIndex(many, [line("s1", "ann"), line("s2", "ann"), line("s3", "ann")]), "ann")).toBe(false);
  });

  it("a line from a person into a child of a system is no use of it or of the child", () => {
    const elements = [el("ann", "person"), el("sys"), el("box", "container", "sys")];
    expect(usedByIndex(elements, [line("ann", "box")]).size).toBe(0);
  });

  it("a line between an element and its own ancestor does not count, either way round, and neither does a line to itself", () => {
    const elements = [el("sys"), el("box", "container", "sys"), el("part", "component", "box")];
    expect(usedByIndex(elements, [line("sys", "box"), line("box", "sys"), line("sys", "part"), line("part", "sys"), line("box", "part"), line("part", "box")]).size).toBe(0);
    expect(usedByIndex(elements, [line("box", "box")]).size).toBe(0);
  });

  it("a line with an end that is not an element is ignored", () => {
    const elements = [el("db"), el("a")];
    expect(usedByIndex(elements, [line("ghost", "db"), line("a", "ghost")]).size).toBe(0);
  });

  it("a cycle in hand-made parents ends", () => {
    const elements = [el("a", "container", "b"), el("b", "container", "a"), el("c")];
    expect(() => usedByIndex(elements, [line("c", "a")])).not.toThrow();
  });
});

describe("subtreeOf", () => {
  it("is the element and everything inside it", () => {
    const elements = [el("sys"), el("box", "container", "sys"), el("part", "component", "box"), el("other")];
    expect([...subtreeOf(elements, "sys")].sort()).toEqual(["box", "part", "sys"]);
    expect([...subtreeOf(elements, "part")]).toEqual(["part"]);
    expect([...subtreeOf(elements, "nope")]).toEqual(["nope"]);
  });
});

describe("the demo", () => {
  it("marks exactly Mainframe Banking System (6), E-mail System (3) and Monitoring Platform (3), and no other element", async () => {
    const dir = demoDir();
    const c = client(dir);
    const before = JSON.stringify([...readFolder(dir)].map(([k, v]) => [k, v.toString("base64")]));
    const st = await ok(c.get("/api/state"));
    const index = usedByIndex(st.elements, st.relationships);
    const marked = st.elements.filter((e: any) => isSharedResource(index, e.id)).map((e: any) => [e.id, index.get(e.id)!.length]);
    expect(marked).toEqual([
      ["mainframe-banking-system", 6],
      ["e-mail-system", 3],
      ["monitoring-platform", 3],
    ]);
    // Computing it writes nothing: not in the model, and not in a fresh read of the files.
    const after = JSON.stringify([...readFolder(dir)].map(([k, v]) => [k, v.toString("base64")]));
    expect(after).toBe(before);
    expect(fs.readFileSync(path.join(dir, "architecture", "workspace.json"), "utf-8")).not.toMatch(/used.?by/i);
    expect(fs.readFileSync(path.join(dir, "architecture", "designperspectives.json"), "utf-8")).not.toMatch(/usedBy/);
    // The elements still have one parent each.
    for (const e of st.elements) expect(typeof (e.parentId ?? "")).toBe("string");
    // Counting software only, as the owner chose: every user is not a person.
    const kinds = new Map<string, string>(st.elements.map((e: any) => [e.id, e.kind]));
    for (const ids of index.values()) for (const id of ids) expect(kinds.get(id)).not.toBe("person");
  });
});
