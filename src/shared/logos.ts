/**
 * Which logo a technology has (Wave 38c, MOD-23): the text that a person typed into a Technology field, or nothing. The rows are in logoTable.ts,
 * the drawings in a file of their own (scripts/make-logos.ts). Nothing of this is stored: a technology stays the text that people type.
 *
 * A whole tag decides, never a word in it: "Go" has the logo of Go and "Go live" has none, because a wrong logo says something untrue and a
 * missing one says nothing. What makes no difference: capital letters, spaces, dots, hyphens and slashes, a version number behind the name, and
 * whether a service of Amazon is written with "AWS" or "Amazon". A few names are something else in capitals (`IN_CAPITALS`) or with a number (`OTHERS`).
 *
 * Pure: no Node and no DOM imports. It is asked for each box and row at each drawing, so it keeps its answers.
 */
import { LOGO_ROWS, type LogoNeeds } from "./logoTable.js";

export interface Logo {
  /** The name of its drawing in the file of drawings. */
  id: string;
  /** The technology, as its owner writes it. */
  name: string;
  needs: LogoNeeds;
}

/** One form for all spellings of a name: "Node.js", "NodeJS" and "node-js"; "AWS S3" and "Amazon S3". */
export const nameKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[\s/_\-\u2010-\u2015]+/g, " ")
    .trim()
    .replace(/^(?:aws|amazon web services) (?=\S)/, "amazon ")
    .replace(/^microsoft azure (?=\S)/, "azure ")
    .replace(/^(?:gcp|google cloud platform) (?:cloud )?(?=\S)/, "google cloud ")
    .replace(/^\./, "dot")
    // Not the dot of a number: "Angular 1.7" is not "Angular 17".
    .replace(/[ '\u2019]+|(?<!\d)\.|\.(?!\d)/g, "");

const BY_KEY = new Map<string, Logo>();
/** Every logo, in the order of the table. */
export const LOGOS: readonly Logo[] = LOGO_ROWS.map(([name, , also, needs]) => {
  const logo: Logo = { id: nameKey(name), name, needs: needs ?? {} };
  for (const spelling of [name, ...(also ? also.split(", ") : [])]) BY_KEY.set(nameKey(spelling), logo);
  return logo;
});

/** No name of a technology is longer. */
const LONGEST = 80;
/** A version behind a name: "PostgreSQL 16.3", "Angular v17+", "Python 3.x", "redis:7", "Java 21 LTS", "Oracle 19c". */
const VERSION = /^(.+?)(?:\s*[@:]\s*|\s+)(?:v|version )?\d{1,4}(?:\.(?:\d{1,5}|x|\*)){0,3}(?:c|g|ai|\+)?(?: lts)?$/i;
/** The same without a space: "Python3", "PHP8.3". Not for a short name, where the digits belong to it: "C4", "R2", "Go2". */
const CLOSE_VERSION = /^(\D{3,}?)\d{1,4}(?:\.\d{1,5}){0,3}$/;
/** Letters that are a name of their own in capitals: the network that banks send payments with, what shares out the work in a Hadoop cluster, a standard of telephone networks. */
const IN_CAPITALS: ReadonlySet<string> = new Set(["SWIFT", "YARN", "CAMEL"]);
const inCapitals = (text: string): boolean => IN_CAPITALS.has(text.replace(/[^A-Za-z]+/g, ""));
/** With these numbers the name before them is something else: Angular was AngularJS before 2, the shield is that of HTML 5, and JSON5 is a format of its own. */
const OTHERS: readonly (readonly [text: RegExp, name: string | null])[] = [
  [/^angular[\s@:_-]*(?:v|version )?1(?:\.(?:\d{1,5}|x|\*)){0,3}\+?(?: lts)?$/i, "AngularJS"],
  [/^html[\s@:_-]*(?:v|version )?[1-4](?:\.\d{1,2})?$/i, null],
  [/^json[\s@:_-]*5$/i, null],
];

function find(text: string): Logo | null {
  const whole = text.trim().replace(/\s+/g, " ");
  if (!whole || whole.length > LONGEST || inCapitals(whole)) return null;
  const other = OTHERS.find(([is]) => is.test(whole));
  if (other) return other[1] === null ? null : (BY_KEY.get(nameKey(other[1])) ?? null);
  const known = BY_KEY.get(nameKey(whole));
  if (known) return known;
  const name = (VERSION.exec(whole) ?? CLOSE_VERSION.exec(whole))?.[1];
  // Of one letter only the whole tag counts: "C 4" is no version of C.
  return name && name.length > 1 && !inCapitals(name) ? (BY_KEY.get(nameKey(name)) ?? null) : null;
}

/** More different texts than this are not kept: the answers are then found anew. */
const KEPT = 5000;
const answers = new Map<string, Logo | null>();

/** The logo of one technology as it was typed, or null. */
export function logoOf(technology: string): Logo | null {
  const kept = answers.get(technology);
  if (kept !== undefined) return kept;
  const found = find(technology);
  if (answers.size >= KEPT) answers.clear();
  answers.set(technology, found);
  return found;
}

/** The first words of the services of a cloud, where they are not its name. */
const FIRST_WORDS: Readonly<Record<string, readonly string[]>> = { AWS: ["AWS", "Amazon"], "Google Cloud": ["Google"] };

/**
 * The names to offer where a technology is typed: each one with a logo, then its products that go by its name too, such as "Azure Event Hubs" and
 * "Amazon ECR". Of "Azure Event Hub" and "Azure Event Hubs" only the second.
 */
export const LOGO_NAMES: readonly string[] = (() => {
  const itself = new Set(["Amazon Web Services", "Amazon AWS", "Google Cloud Platform"]);
  const products = LOGO_ROWS.flatMap(([name, , also]) => {
    const first = FIRST_WORDS[name] ?? [name];
    return (also ? also.split(", ") : []).filter((s) => !itself.has(s) && first.some((f) => s.startsWith(`${f} `)));
  });
  const all = [...new Set([...LOGO_ROWS.map(([name]) => name), ...products])];
  const there = new Set(all);
  return all.filter((n) => !there.has(`${n}s`));
})();

/** One form for all names of a technology, the short ones too: "Kafka" and "Apache Kafka", "SQS" and "Amazon SQS". A product of a cloud stays its own. */
export function technologyKey(name: string): string {
  const key = nameKey(name);
  const logo = logoOf(name);
  return logo && logo.id.includes(key) ? logo.id : key;
}

/** A drawing in the file of drawings (`LOGOS_FILE`): the SVG inside `<svg viewBox>`, and what differs where the logo is drawn in white or in black. */
export interface LogoDrawing {
  box: string;
  art: string;
  dark?: string;
  light?: string;
}
/** The drawings by the ID of their logo. */
export type LogoDrawings = Record<string, LogoDrawing>;

/** The file with the drawings, beside the app's own files. An export has those that it shows as an answer of its own, `LOGOS_ANSWER`. */
export const LOGOS_FILE = "assets/logos.json";
export const LOGOS_ANSWER = "/logos";
