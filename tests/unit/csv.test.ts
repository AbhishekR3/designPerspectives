/** The shared CSV writer (Wave 4, src/shared/csv.ts) and the access matrix's CSV: RFC 4180 quoting, CRLF, the formula rule for text and not for numbers, the byte order mark only on request, the column order and the same bytes twice. */
import { describe, expect, it } from "vitest";
import { ACCESS_CSV_HEADER, accessCsv, accessCsvRows, accessMatrix, type AccessElement, type AccessRelationship } from "../../src/shared/dataAccess.js";
import { csvCell, toCsv } from "../../src/shared/csv.js";

describe("quoting", () => {
  it("quotes a cell with a comma, a quote, a CR or an LF, doubles the quotes, and quotes nothing else", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("one\ntwo")).toBe('"one\ntwo"');
    expect(csvCell("one\rtwo")).toBe('"one\rtwo"');
    expect(csvCell("one\r\ntwo")).toBe('"one\r\ntwo"');
    expect(csvCell("with space and ; semicolon")).toBe("with space and ; semicolon");
    expect(csvCell("")).toBe("");
  });

  it("writes a whole table with commas between cells and CRLF after every line", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          ["1", "x,y"],
          ["2", 'q"'],
        ],
      ),
    ).toBe('a,b\r\n1,"x,y"\r\n2,"q"""\r\n');
  });
});

describe("the formula rule", () => {
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])("puts an apostrophe before the text %j", (text) => {
    const cell = csvCell(text);
    expect(cell.replace(/^"|"$/g, "").startsWith("'")).toBe(true);
    expect(cell.replace(/^"|"$/g, "")).toBe(`'${text}`.replace(/"/g, '""'));
  });

  it("applies it before quoting, and to header cells", () => {
    expect(csvCell("=a,b")).toBe(`"'=a,b"`);
    expect(toCsv(["=h"], [])).toBe("'=h\r\n");
  });

  it('leaves a number as it is: -5 the number has no apostrophe, "-5" the text has one', () => {
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell(3.5)).toBe("3.5");
    expect(csvCell(0)).toBe("0");
    expect(toCsv(["n", "t"], [[-5, "-5"]])).toBe("n,t\r\n-5,'-5\r\n");
  });

  it("does not touch text with such a character anywhere but the start", () => {
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell(" =x")).toBe(" =x");
  });
});

describe("the table", () => {
  it("is only the header when there are no rows", () => {
    expect(toCsv(["A", "B"], [])).toBe("A,B\r\n");
  });

  it("starts with a byte order mark only when asked", () => {
    expect(toCsv(["A"], [["x"]]).charCodeAt(0)).toBe("A".charCodeAt(0));
    expect(toCsv(["A"], [["x"]], { bom: false }).startsWith("﻿")).toBe(false);
    expect(toCsv(["A"], [["x"]], { bom: true })).toBe("﻿A\r\nx\r\n");
  });

  it("gives the same bytes twice", () => {
    const rows = [
      ["é", 1, "a,b"],
      ["=x", -2, "line\nbreak"],
    ];
    expect(toCsv(["h1", "h2", "h3"], rows, { bom: true })).toBe(toCsv(["h1", "h2", "h3"], rows, { bom: true }));
  });
});

describe("the access matrix as CSV", () => {
  const els: AccessElement[] = [
    { id: "p", kind: "person", name: 'Pat, the "admin"', parentId: null, external: false, catalogId: undefined as unknown as string, data: [] },
    { id: "s", kind: "softwareSystem", name: "Shop", parentId: null, external: false, catalogId: undefined as unknown as string, data: [] },
    { id: "api", kind: "container", name: "Api", parentId: "s", external: false, catalogId: undefined as unknown as string, data: [] },
    {
      id: "db",
      kind: "container",
      name: "=Database",
      parentId: "s",
      external: false,
      catalogId: undefined as unknown as string,
      data: [{ name: "orders", kind: "table", description: "", owner: "", sensitive: true }] as AccessElement["data"],
    },
  ];
  const rels: AccessRelationship[] = [
    { id: "p--api", sourceId: "p", destinationId: "api", dataAccess: [] },
    { id: "api--db", sourceId: "api", destinationId: "db", dataAccess: [{ asset: "orders", mode: "write", ops: "CU" }] },
  ];

  it("has the columns in a fixed order, the ID columns included", () => {
    expect([...ACCESS_CSV_HEADER]).toEqual(["Row type", "Row ID", "Row", "Held by ID", "Held by", "Data", "Sensitive", "Own letters", "Can reach", "Legacy write"]);
    const text = accessCsv(accessMatrix(els, rels, null));
    expect(text.split("\r\n")[0]).toBe(ACCESS_CSV_HEADER.join(","));
  });

  it("is one line per row and data item with letters: people first, own letters and reach apart, text safe in a spreadsheet", () => {
    const m = accessMatrix(els, rels, null);
    expect(accessCsvRows(m)).toEqual([
      ["Person", "p", 'Pat, the "admin"', "db", "=Database", "orders", "yes", "", "CU", ""],
      ["Container", "api", "Api", "db", "=Database", "orders", "yes", "CU", "", ""],
    ]);
    expect(accessCsv(m)).toBe(`${ACCESS_CSV_HEADER.join(",")}\r\n` + `Person,p,"Pat, the ""admin""",db,'=Database,orders,yes,,CU,\r\n` + `Container,api,Api,db,'=Database,orders,yes,CU,,\r\n`);
  });

  it("is the header alone with no letters, has the BOM only when asked, and is the same twice", () => {
    const empty = accessMatrix(els, [], null);
    expect(accessCsv(empty)).toBe(`${ACCESS_CSV_HEADER.join(",")}\r\n`);
    const m = accessMatrix(els, rels, null);
    expect(accessCsv(m, { bom: true }).startsWith("﻿")).toBe(true);
    expect(accessCsv(m).startsWith("﻿")).toBe(false);
    expect(accessCsv(m, { bom: true })).toBe(accessCsv(accessMatrix(els, rels, null), { bom: true }));
  });

  it("marks a cell whose letters only an old write gives", () => {
    const old: AccessRelationship[] = [rels[0]!, { id: "api--db", sourceId: "api", destinationId: "db", dataAccess: [{ asset: "orders", mode: "write", ops: "CUD", legacy: true }] }];
    expect(accessCsvRows(accessMatrix(els, old, null)).map((r) => r.at(-1))).toEqual(["yes", "yes"]);
  });
});
