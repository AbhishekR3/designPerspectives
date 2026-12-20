/**
 * The CSV writer (Wave 4): text a spreadsheet opens, as RFC 4180 describes it. The Data access page's download uses it,
 * and Waves 7 (`dp metrics --csv`) and 27 (`dp export csv`) call the same writer; none of them writes a second one.
 *
 * The rules:
 * - Lines. Every line ends with CRLF, the header line included. Cells are separated by commas and written in the order
 *   given: the header as given, then the rows in the caller's order, each row's cells as given (no padding to the
 *   header's width). An empty table is the header line alone.
 * - Quoting. A cell that holds a comma, a double quote, a CR or an LF is put in double quotes, and each double quote
 *   inside it is doubled. No other cell is quoted.
 * - Formula rule (a security control). A text cell (a string, header cells included) that starts with "=", "+", "-",
 *   "@", a tab or a carriage return gets a leading apostrophe ("'") before any quoting, so a spreadsheet shows it as text
 *   and never runs it as a formula. A number cell is written as it is (`String(n)`): -5 the number stays a number, while
 *   "-5" the text gets the apostrophe. A number that is not finite (NaN, Infinity) is an empty cell.
 * - Byte order mark. A UTF-8 byte order mark (U+FEFF) leads the text only with `bom: true` (a download for a spreadsheet
 *   asks for it, so the spreadsheet reads the text as UTF-8, as tests/TESTS.csv has it).
 * - The same input gives the same text: no dates, no locale, nothing but the input and `bom`.
 *
 * Pure: no Node and no DOM imports (the page, the static export and the command line share it).
 */

/** A cell: text, or a number written as it is. */
export type CsvCell = string | number;

export interface CsvOptions {
  /** Start the text with a UTF-8 byte order mark (U+FEFF). Default: no. */
  bom?: boolean;
}

/** A text cell starting with one of these could run as a formula in a spreadsheet: =, +, -, @, tab, carriage return. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** A cell holding one of these is quoted: comma, double quote, CR, LF. */
const NEEDS_QUOTES = /[",\r\n]/;

/** One cell as CSV text: a number as it is (empty when not finite); text with the formula rule applied, then quoted if it needs it. */
export function csvCell(value: CsvCell): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  // Text: a value of another type from a JavaScript caller is written as its text, and nothing (null, undefined) as "".
  let text = value === null || value === undefined ? "" : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The table as CSV text: the header line, then one line per row, each ending with CRLF. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[], opts: CsvOptions = {}): string {
  const line = (cells: readonly CsvCell[]): string => `${cells.map(csvCell).join(",")}\r\n`;
  return `${opts.bom ? "\uFEFF" : ""}${line(header)}${rows.map(line).join("")}`;
}
