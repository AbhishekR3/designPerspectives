/**
 * Words of the guided import that the page and the command line share (COD-17, Wave 15a): what a stored answer is about when its
 * question is gone, and what is left of a level. Pure, no Node and no DOM.
 */

import { readBmoId } from "./interviewIds.js";
import type { InterviewDropped, LevelAnalysis, ScanEcosystem } from "./types.js";

/** The packages of each kind of build file, as people call them. */
const PACKAGE: Readonly<Record<ScanEcosystem, string>> = {
  npm: "npm package",
  pypi: "Python package",
  go: "Go package",
  maven: "Maven package",
  cargo: "Rust package",
  gem: "Ruby package",
  composer: "PHP package",
  nuget: ".NET package",
};

/** The questions of step 1. */
const ABOUT: Readonly<Record<string, string>> = {
  name: "name of the system",
  purpose: "what the system is for",
  users: "who uses the system",
  repos: "repositories of the system",
  "own-system": "which system this code belongs to",
  runtime: "where the system runs",
  depth: "how much detail you want",
  owner: "owner of the system",
  glossary: "words of the project",
  audience: "who reads the diagrams",
  material: "documents about the system",
  closed: "files dp must not open",
  folders: "folders that were left out",
  exclude: "folders to leave out",
};

/** What stands behind the card, the row or the element an ID is about. */
const SUFFIXES: readonly [suffix: string, words: string, on: RegExp][] = [
  ["~line", "line with", /^c1:(system|host|var|dep):./],
  ["~owner", "owner of", /^(c2:|c3:|el:)./],
  ["~about", "description of", /^(c1:|c2:|c3:|el:)./],
  ["~files", "files to open first in", /^(c3:|el:)./],
];

const UNKNOWN = "something dp does not know any more";

/** What comes from BMO. An end of a line stands in the ID as a slug alone, which is all there is to say of it here. */
function bmoWords(id: string): string | null {
  const bmo = readBmoId(id);
  if (!bmo) return null;
  if (bmo.kind === "check") return "a question from BMO";
  const end = (slug: string): string => (slug === "own" ? "the system" : slug);
  return bmo.kind === "object" ? `BMO: ${bmo.slug}` : `BMO: the line from ${end(bmo.from)} to ${end(bmo.to)}`;
}
const folder = (path: string): string => (path === "." ? "the top folder" : `folder ${path}`);

/** The same for what a line ends at, or what a description or an owner is of: there a card stands for the thing it makes, and a row of a layers card can be one. */
export const thingWords = (id: string): string => (id === "c2:ask:root" ? "the code in the top folder" : (/^c3:layers:.*#([^#/]+)$/s.exec(id)?.[1] ?? cardWords(id)));

/**
 * What a card ID holds, in words: "npm package left-pad", "folder api/orders", "setting FRAUD_URL". The ID of a card is no text for
 * a reader, and once its question is gone nothing else says what it was about. The IDs are those of `cardIds`
 * (src/import/interviewFamilies.ts); a test holds this against every family there.
 */
export function cardWords(id: string): string {
  const bmo = bmoWords(id);
  if (bmo !== null) return bmo;
  if (id.startsWith("rel:")) return "what passes along a line";
  for (const [suffix, words, on] of SUFFIXES) if (id.endsWith(suffix) && on.test(id.slice(0, -suffix.length))) return `${words} ${thingWords(id.slice(0, -suffix.length))}`;
  if (id.startsWith("el:")) return id.slice(3);
  // A row a person typed, or a file they ticked: "c3:ask:shop:missing#server".
  const row = /^c[123]:(?:ask:[^#]*|callers)#(.+)$/s.exec(id)?.[1];
  if (row !== undefined) return row;
  if (id.startsWith("about:")) return Object.hasOwn(ABOUT, id.slice(6)) ? ABOUT[id.slice(6)]! : UNKNOWN;
  if (id === "c1:callers") return "systems that call it";
  const level = /^c[123](?=:.)/.exec(id)?.[0];
  if (level === undefined) return UNKNOWN;
  const rest = id.slice(3);
  const i = rest.indexOf(":");
  const [kind, name] = i < 0 ? ["", rest] : [rest.slice(0, i), rest.slice(i + 1)];
  if (!name) return UNKNOWN;
  if (kind === "ask") {
    if (name === "root") return "what the code in the top folder is";
    if (name === "choose") return "containers to look inside";
    const j = name.lastIndexOf(":");
    return level === "c3" && j > 0 ? `question about the parts of ${name.slice(0, j)}` : `question about ${level.toUpperCase()}`;
  }
  if (kind === "line") {
    const at = name.indexOf(">");
    /** An end as the ID of a line has it: an element of the model, a system, or a card without its level. */
    const end = (text: string): string => (text.startsWith("system:") ? text.slice(7) : thingWords(text.startsWith("el:") ? text : `${level}:${text}`));
    return at < 0 ? UNKNOWN : `line from ${end(name.slice(0, at))} to ${end(name.slice(at + 1))}`;
  }
  if (level === "c1") {
    if (kind === "system") return `system ${name}`;
    if (kind === "host") return `address ${name}`;
    if (kind === "var") return `setting ${name}`;
    if (kind === "webhook") return `address ${name} in the code`;
    if (kind === "person") return `users: ${name.replace(/^new:/, "")}`;
    if (kind === "deps") return `packages of ${name === "*" ? "the whole repository" : folder(name)}`;
    const j = name.indexOf(":");
    const of = name.slice(0, Math.max(j, 0));
    return kind === "dep" && Object.hasOwn(PACKAGE, of) ? `${PACKAGE[of as ScanEcosystem]} ${name.slice(j + 1)}` : UNKNOWN;
  }
  if (level === "c2") {
    if (kind === "shared") return `parts with the same code: ${name.startsWith("image:") ? `image ${name.slice(6)}` : folder(name)}`;
    if (kind === "folder") return folder(name);
    if (kind === "from") return `part ${name}`;
    if (kind === "uses") return `parts that ${name} uses`;
    if (kind === "touch") return `parts that talk to ${name}`;
    return kind ? UNKNOWN : `part ${name}`;
  }
  // A folder can have a ":" in its name.
  return kind === "layers" ? `layers in ${folder(name)}` : folder(rest);
}

/** What an answer says of another thing, with that thing's ID in front: "its line". null for an answer about the thing itself. */
function partOfThing(id: string): { of: string; what: string } | null {
  for (const [suffix, words, on] of SUFFIXES) {
    const of = id.slice(0, -suffix.length);
    if (id.endsWith(suffix) && on.test(of)) return { of, what: `its ${words.replace(/ (with|of|in)$/, "")}` };
  }
  return null;
}

/**
 * What an entry under "Answers without a question" is about. Everything that was said of one thing is one entry: "system Stripe, with
 * its line and its description".
 */
export function droppedWords({ id, also = [] }: Pick<InterviewDropped, "id" | "also">): string {
  if (!also.length) return cardWords(id);
  // The questions about the parts of one container differ only in what they ask.
  const container = /^c3:ask:(.+):[^:]*$/s.exec(id)?.[1];
  if (container !== undefined) return `questions about the parts of ${container}`;
  const about = partOfThing(id);
  const list = [...(about ? [id] : []), ...also].flatMap((x) => partOfThing(x)?.what ?? []);
  const said = list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  return about ? `${thingWords(about.of)}: ${said}` : `${cardWords(id)}, with ${said}`;
}

/**
 * What is left of a level: "3 to decide and 2 descriptions missing". A number alone would stand beside "4 candidates, 4 decided"
 * and say the opposite, since most of it can be descriptions and labels. "" for nothing.
 */
export function leftWords(l: Pick<LevelAnalysis, "undecided" | "needDescription" | "needLabel">): string {
  const missing = (n: number, word: string): string[] => (n > 0 ? [`${n} ${word}${n === 1 ? "" : "s"} missing`] : []);
  const parts = [...(l.undecided > 0 ? [`${l.undecided} to decide`] : []), ...missing(l.needDescription, "description"), ...missing(l.needLabel, "label")];
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
