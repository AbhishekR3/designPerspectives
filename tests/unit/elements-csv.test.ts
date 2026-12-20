/** The elements CSV text (Wave 27, PRO-24): header and column order, tag columns, the two owner columns, the parent columns, quoting and the formula rule, byte stability and the empty model. */
import { describe, expect, it } from "vitest";
import { elementsCsv, ELEMENT_COLUMNS, tagColumnNames } from "../../src/shared/elementsCsv.js";
import type { ElementSummary, TagGroup } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";

const el = (e: Partial<ElementSummary> & { id: string }): ElementSummary =>
  ({ name: e.id, kind: "container", parentId: null, owner: "", technologies: [], tags: {}, ...e }) as unknown as ElementSummary;
const group = (name: string): TagGroup => ({ name, values: [] });
const lines = (csv: string) => csv.split("\r\n");

describe("the header", () => {
  it("is ID, Name, Type, Parent ID, Parent, Technology, Owner, Owner inherited from, then one Tag column per group", () => {
    expect([...ELEMENT_COLUMNS]).toEqual(["ID", "Name", "Type", "Parent ID", "Parent", "Technology", "Owner", "Owner inherited from"]);
    const csv = elementsCsv([el({ id: "a", tags: { Tier: "1" } })], [group("Tier"), group("Risk")]);
    expect(lines(csv)[0]).toBe("ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,Tag: Tier,Tag: Risk");
  });

  it("an empty model gives the header line alone, ending in CRLF; with no tag groups it is the fixed columns", () => {
    expect(elementsCsv([], [])).toBe("ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from\r\n");
    expect(elementsCsv([], [group("Tier")])).toBe("ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,Tag: Tier\r\n");
  });
});

describe("the tag columns", () => {
  it("are the sidecar's groups in their order, then groups found only on elements in code-unit order", () => {
    const elements = [el({ id: "a", tags: { zeta: "1", Beta: "2", alpha: "3", Tier: "x" } }), el({ id: "b", tags: { Ångström: "4", "": "no", Zed: "5" } })];
    expect(tagColumnNames(elements, [group("Tier"), group("Risk")])).toEqual(["Tier", "Risk", "", "Beta", "Zed", "alpha", "zeta", "Ångström"]);
    // Plain code-unit order, whatever the machine's locale: capitals before small letters, accented letters last.
    const csv = elementsCsv(elements, [group("Tier"), group("Risk")]);
    expect(lines(csv)[0]).toBe("ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,Tag: Tier,Tag: Risk,Tag: ,Tag: Beta,Tag: Zed,Tag: alpha,Tag: zeta,Tag: Ångström");
  });

  it("a group in the sidecar listed twice is one column; an element's value sits in its column and the others are empty", () => {
    expect(tagColumnNames([], [group("T"), group("T")])).toEqual(["T"]);
    const csv = elementsCsv([el({ id: "a", tags: { Risk: "High" } }), el({ id: "b", tags: { Tier: "1", Risk: "Low" } }), el({ id: "c" })], [group("Tier"), group("Risk")]);
    const rows = lines(csv);
    expect(rows[1]).toBe("a,a,Container,,,,,,,High");
    expect(rows[2]).toBe("b,b,Container,,,,,,1,Low");
    expect(rows[3]).toBe("c,c,Container,,,,,,,");
  });
});

describe("the rows", () => {
  const rows = [
    el({ id: "sys", name: "Core", kind: "softwareSystem", owner: "Core team" }),
    el({ id: "box", name: "Web", kind: "container", parentId: "sys", technologies: ["TypeScript", "React"] }),
    el({ id: "part", name: "Page", kind: "component", parentId: "box", owner: "Page team" }),
    el({ id: "who", name: "Ann", kind: "person" }),
    el({ id: "orphan", name: "Lost", kind: "component", parentId: "missing" }),
  ];

  it("has one row per element in the order given, with Type in words and the technologies joined", () => {
    const l = lines(elementsCsv(rows, []));
    expect(l.slice(1, 6)).toEqual([
      "sys,Core,Software system,,,,Core team,",
      'box,Web,Container,sys,Core,"TypeScript, React",Core team,sys',
      "part,Page,Component,box,Web,,Page team,",
      "who,Ann,Person,,,,,",
      "orphan,Lost,Component,missing,,,,",
    ]);
    expect(l[6]).toBe("");
    expect(l).toHaveLength(7);
  });

  it("Owner holds the shown owner and Owner inherited from the ancestor's ID, empty for an own owner", () => {
    const l = lines(elementsCsv([...rows, el({ id: "deep", name: "Deep", kind: "component", parentId: "box" })], []));
    expect(l.find((x) => x.startsWith("part,"))).toBe("part,Page,Component,box,Web,,Page team,");
    expect(l.find((x) => x.startsWith("deep,"))).toBe("deep,Deep,Component,box,Web,,Core team,sys");
    expect(l.find((x) => x.startsWith("who,"))).toBe("who,Ann,Person,,,,,");
  });

  it("an unknown kind is written as it is", () => {
    expect(lines(elementsCsv([el({ id: "u", kind: "queue" as never })], []))[1]).toBe("u,u,queue,,,,,");
  });
});

describe("quoting and the formula rule", () => {
  it("quotes a cell with a comma, a quote or a line break, and doubles the quotes", () => {
    const csv = elementsCsv([el({ id: "q", name: 'He said "hi", twice', technologies: ["a\nb"] })], []);
    expect(csv).toContain('q,"He said ""hi"", twice",Container,,,"a\nb",,');
  });

  it("a name starting with = gets an apostrophe, also after spaces", () => {
    const l = lines(elementsCsv([el({ id: "f", name: "=SUM(A1)" }), el({ id: "g", name: "  +cmd" }), el({ id: "h", name: "@x" })], []));
    expect(l[1]).toBe("f,'=SUM(A1),Container,,,,,");
    expect(l[2]).toBe("g,'  +cmd,Container,,,,,");
    expect(l[3]).toBe("h,'@x,Container,,,,,");
  });

  it("a tag value starting with - is neutralised, and a value with an inner ;= too, in its own column", () => {
    const csv = elementsCsv([el({ id: "t", tags: { Tier: "-5", Risk: "a;=b", Mixed: "x; -y" } })], [group("Tier"), group("Risk"), group("Mixed")]);
    expect(lines(csv)[1]).toBe("t,t,Container,,,,,,'-5,a;'=b,x; '-y");
  });

  it("the formula rule reaches the owner, the parent name and the technology too", () => {
    const l = lines(elementsCsv([el({ id: "p", name: "=P", kind: "softwareSystem", owner: "-Boss" }), el({ id: "c", parentId: "p", technologies: ["+Net"] })], []));
    expect(l[2]).toBe("c,c,Container,p,'=P,'+Net,'-Boss,p");
  });
});

describe("the bytes", () => {
  it("are the same twice, with no date or locale in them", () => {
    const elements = [el({ id: "a", name: "A, B", tags: { T: "é" } }), el({ id: "b", parentId: "a", owner: "x" })];
    expect(elementsCsv(elements, [group("T")])).toBe(elementsCsv(structuredClone(elements), [group("T")]));
  });

  it("start with a byte order mark only with bom: true, and are otherwise the same", () => {
    const elements = [el({ id: "a" })];
    const plain = elementsCsv(elements, []);
    const withBom = elementsCsv(elements, [], { bom: true });
    expect(plain.charCodeAt(0)).not.toBe(0xfeff);
    expect(withBom.charCodeAt(0)).toBe(0xfeff);
    expect(withBom.slice(1)).toBe(plain);
    expect(Buffer.from(withBom).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(elementsCsv(elements, [], { bom: false })).toBe(plain);
  });
});

describe("the demo through /api/state", () => {
  it("has a row for each element, parents before children, the demo's tag groups as columns and inherited owners", async () => {
    const c = client(demoDir());
    const st = await ok(c.get("/api/state"));
    const csv = elementsCsv(st.elements, st.tagGroups);
    const l = lines(csv);
    expect(l).toHaveLength(st.elements.length + 2);
    expect(l[0]).toBe(`ID,Name,Type,Parent ID,Parent,Technology,Owner,Owner inherited from,${st.tagGroups.map((g: any) => `Tag: ${g.name}`).join(",")}`);
    expect(st.tagGroups.map((g: any) => g.name)).toEqual(expect.arrayContaining(["Risk", "Tier"]));
    const row = (id: string) => l.find((x) => x.startsWith(`${id},`))!;
    expect(row("sign-in-controller")).toContain(",api-application,API Application,Spring MVC Rest Controller,Digital Channels team,api-application,");
    expect(row("api-application")).toContain(",Digital Channels team,,");
    expect(row("currency-converter")).toContain(",Digital Channels team,internet-banking-system,");
    // A parent comes before its children.
    const order = st.elements.map((e: any) => e.id);
    for (const e of st.elements) if (e.parentId) expect(order.indexOf(e.parentId)).toBeLessThan(order.indexOf(e.id));
  });
});
