/** Reads `licences.txt`, which `npm run licences` writes (scripts/licences.ts): one entry for each licence, with the parts that it is of. Pure. */

export interface LicenceEntry {
  /** What the licence is of, with versions: "react 19.3.1". */
  names: string[];
  /** Its short name: "MIT". */
  licence: string;
  source: string;
  text: string;
}

const HEAD = /^=== (.+)\nLicence: (.+)\nSource: (.+)\n\n/;

export const licenceEntries = (file: string): LicenceEntry[] =>
  file.split(/^(?==== )/m).flatMap((part) => {
    const m = HEAD.exec(part);
    return m ? [{ names: m[1]!.split(", "), licence: m[2]!, source: m[3]!, text: part.slice(m[0].length).trimEnd() }] : [];
  });

/** What the address of an entry leads to. The logos of technologies have no source: theirs is where an owner writes to dp. */
export const sourceWords = ({ source }: LicenceEntry): string => (source.endsWith("/issues") ? "Open an issue" : "Source code");

/** Where a new line begins something: a list ("a)", "1.", "*") or a row of signs. */
const STARTS = /^\s*(?:[-*=•]|\(?\w{1,3}[).] )/;

/**
 * The text for a narrow card. Its lines were broken by hand at about 80 characters, and in a card each would break a second time: a line that
 * is that long goes on with the next one. Only line breaks change.
 */
export const flowing = (text: string): string =>
  text.split("\n").reduce((all, line, i, lines) => {
    const before = lines[i - 1] ?? "";
    return i === 0 ? line : all + (before.length >= 55 && line.trim() && !STARTS.test(line) ? ` ${line.trimStart()}` : `\n${line}`);
  }, "");

/** An entry in one line of the list: its first parts by name, and how many more there are. */
export function licenceTitle({ names }: LicenceEntry): string {
  const shown = names.slice(0, 2).map((n) => n.replace(/ \d[^ ]*$/, ""));
  const more = names.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` and ${more} more` : "");
}
