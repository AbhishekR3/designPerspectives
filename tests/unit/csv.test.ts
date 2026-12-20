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

  it("does not touch such a character inside a part of the text, nor a semicolon with no formula character after it", () => {
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell("user@host-name+1")).toBe("user@host-name+1");
    expect(csvCell("a;b")).toBe("a;b");
    expect(csvCell("a; b;")).toBe("a; b;");
  });

  it("puts the apostrophe first when the text starts with spaces or no-break spaces before the character", () => {
    expect(csvCell(" =2+2")).toBe("' =2+2");
    expect(csvCell("   +1")).toBe("'   +1");
    expect(csvCell("\u00A0@SUM(A1)")).toBe("'\u00A0@SUM(A1)");
    expect(csvCell(" \u00A0-1")).toBe("' \u00A0-1");
    expect(csvCell(" x =1")).toBe(" x =1");
  });

  it("puts an apostrophe before such a character after a semicolon or a tab, and any spaces after it, where a spreadsheet may start a cell", () => {
    expect(csvCell("Ann;=1+1;")).toBe("Ann;'=1+1;");
    expect(csvCell("orders;=HYPERLINK(CHAR(104)&CHAR(116)&CHAR(116)&CHAR(112));")).toBe("orders;'=HYPERLINK(CHAR(104)&CHAR(116)&CHAR(116)&CHAR(112));");
    expect(csvCell("a;  +1")).toBe("a;  '+1");
    expect(csvCell("a;\u00A0@x")).toBe("a;\u00A0'@x");
    expect(csvCell("x\t=1")).toBe("x\t'=1");
    expect(csvCell("a;-1;+2;@3")).toBe("a;'-1;'+2;'@3");
    // A tab at the start gets both: the leading apostrophe, and one after the tab.
    expect(csvCell("\t=1")).toBe("'\t'=1");
    expect(csvCell("=a;=b")).toBe("'=a;'=b");
    // A semicolon followed by a tab: the apostrophe goes where the formula character is.
    expect(csvCell("a;\t=1")).toBe("a;\t'=1");
  });

  it("does the same after a line break, which starts a row where the quotes are not read, and quotes the cell as before", () => {
    expect(csvCell("lf\n=4+4")).toBe(`"lf\n'=4+4"`);
    expect(csvCell("cr\r-1")).toBe(`"cr\r'-1"`);
    expect(csvCell("crlf\r\n @x")).toBe(`"crlf\r\n '@x"`);
    expect(csvCell("\n=1")).toBe(`"\n'=1"`);
  });

  it("needs no apostrophe after a comma: the cell is quoted, and a spreadsheet that splits on commas keeps it whole", () => {
    expect(csvCell("a,=1+1")).toBe(`"a,=1+1"`);
    expect(csvCell('say "=1"')).toBe(`"say ""=1"""`);
  });

  it("leaves numbers, quoting and line ends as they were", () => {
    expect(toCsv(["n", "t"], [[-5, "a;=1"]])).toBe("n,t\r\n-5,a;'=1\r\n");
    expect(toCsv(["h"], [["x,y;=z"]])).toBe(`h\r\n"x,y;'=z"\r\n`);
  });

  it("leaves no cell that starts with a formula character, read as a spreadsheet splitting on semicolons, tabs or commas reads it, spaces trimmed", () => {
    const hostile = ["Ann;=1+1;", "orders;=HYPERLINK(CHAR(104)&CHAR(116));", "a;  +1", "x\t=1", " =2+2", "\u00A0=3", "lf\n=4+4", "cr\r=5", "a,=6", "=7", "a;\t =8", ' "=9', "-x;@y\t+z"];
    const text = toCsv(["Data", "Name"], [hostile, [...hostile].reverse()]);
    const trimmed = (cell: string) => cell.replace(/^[ \u00A0\t]+|[ \u00A0\t]+$/g, "");
    // A reading on semicolons or tabs does not see the comma reading's quotes: rows end at every line break; a cell that
    // starts with a quote is a quoted cell, its opening quote not part of the text.
    for (const split of [";", "\t"]) {
      for (const row of text.split(/\r\n|\r|\n/)) {
        for (const cell of row.split(split)) expect(trimmed(cell).replace(/^"/, ""), `split on ${JSON.stringify(split)}: ${JSON.stringify(cell)}`).not.toMatch(/^[=+\-@]/);
      }
    }
    // The comma reading, as RFC 4180 has it: quoted cells whole.
    for (const cell of parseCsv(text)) expect(trimmed(cell), `split on ",": ${JSON.stringify(cell)}`).not.toMatch(/^[=+\-@]/);
  });
});

/** Every cell of a CSV text read as RFC 4180 has it (comma-separated, quoted cells whole, "" a quote inside them). */
function parseCsv(text: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\n") {
      cells.push(cell);
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell) cells.push(cell);
  return cells;
}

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

  it("writes a person and a data item named with a formula after a semicolon so that no part of the cell runs", () => {
    const link = "orders;=HYPERLINK(CHAR(104)&CHAR(116)&CHAR(116)&CHAR(112)&CHAR(58)&CHAR(47)&CHAR(47)&CHAR(101)&CHAR(120));";
    const people: AccessElement[] = [
      { ...els[0]!, id: "ann", name: "Ann;=1+1;" },
      { ...els[3]!, data: [{ name: link, kind: "table", description: "", owner: "", sensitive: false }] as AccessElement["data"] },
    ];
    const lines: AccessRelationship[] = [{ id: "ann--db", sourceId: "ann", destinationId: "db", dataAccess: [{ asset: link, mode: "write", ops: "CRUD" }] }];
    expect(accessCsv(accessMatrix(people, lines, null)).split("\r\n")[1]).toBe(`Person,ann,Ann;'=1+1;,db,'=Database,${link.replace(";=", ";'=")},,CRUD,,`);
  });
});

describe("control characters (security re-check)", () => {
  it("removes a NUL and the other C0 controls (not tab, LF, CR) and DEL before the formula rule, at the start and after a semicolon", () => {
    expect(csvCell("\u0000=1+1")).toBe("'=1+1");
    expect(csvCell("orders;\u0000=2+2;")).toBe("orders;'=2+2;");
    for (const c of ["\u0001", "\u0008", "\u000B", "\u000C", "\u000E", "\u001F", "\u007F"]) {
      expect(csvCell(`${c}=1+1`)).toBe("'=1+1");
      expect(csvCell(`a;${c}@b`)).toBe("a;'@b");
      expect(csvCell(` ${c}-5`)).toBe("' -5");
    }
    expect(csvCell("a\u0000b\u007Fc")).toBe("abc");
  });

  it("keeps tab, LF and CR, writes a cell of only controls as empty, and leaves numbers alone", () => {
    expect(csvCell("\u0000\u0001\u007F")).toBe("");
    expect(csvCell("a\tb")).toBe("a\tb");
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("\u0000\t=1")).toBe("'\t'=1");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(-5)).toBe("-5");
  });
});
